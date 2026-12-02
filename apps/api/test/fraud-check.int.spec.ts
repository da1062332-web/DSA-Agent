// P4-16 the fraud and risk check against a real database and the production ports: the internal checks over the last 30 days (the same mobile, e-mail, PAN or
// address, the negative list, the name against KYC), the hold on HIGH, the override, the vendor (a scripted fraud vendor behind the real adapter, port and
// registry), and the stage job with its retries. Synthetic data only.
import { createIdGenerator } from '@dsa/kernel';
import { AppError, type RequestContext } from '@dsa/contracts';
import type { DomainEventEnvelope, PermissionCode } from '@dsa/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { panHash } from '../src/modules/crm/customers/identity-crypto';
import { computeEmailHash, computeMobileHash } from '../src/modules/crm/customers/normalizer';
import {
  FRAUD_CHECK_JOB,
  FRAUD_MAX_ATTEMPTS,
  bookFraudCheck,
  createFraudCheckHandler,
  createFraudStageSubscriber,
  fraudJobId,
} from '../src/modules/integrations/fraud/jobs';
import {
  FRAUD_CONSENT_TARGET,
  addNegativeEntry,
  deactivateNegativeEntry,
  fraudContext,
  fraudDeps,
  overrideFraudCheck,
  runFraudCheck,
} from '../src/modules/integrations/fraud/service';
import { checkHits, latestCheck, toCheckResource } from '../src/modules/integrations/fraud/store';
import { createFraudVendorPort } from '../src/modules/integrations/fraud-vendor-port';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import { FraudRestAdapter, type FraudFetch } from '../src/modules/integrations/providers/fraud-rest-adapter';
import { DevelopmentVaultAdapter } from '../src/modules/integrations/vault-port';
import { globalJobQueue } from '../src/modules/platform/job-queue';
import { testPrincipal } from './support/fake-auth';

const ids = createIdGenerator();
const API_KEY = 'fraud-api-key-synthetic-live-0001';
const DAY = 86_400_000;

// The scripted fraud vendor.
interface VendorCall {
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}
const vendor: { calls: VendorCall[]; answers: Array<{ status: number; body?: unknown } | Error> } = {
  calls: [],
  answers: [],
};
const fetchImpl: FraudFetch = async (url, init) => {
  vendor.calls.push({ url, headers: init.headers, body: init.body });
  const next = vendor.answers.shift() ?? { status: 200, body: { riskBand: 'LOW' } };
  if (next instanceof Error) throw next;
  return { status: next.status, text: async () => JSON.stringify(next.body ?? {}) };
};

let env: IsolationEnv;
let T = '';
let U = '';
let BRANCH = '';
let connectionRef = '';
const logged: string[] = [];
const spies: Array<ReturnType<typeof vi.spyOn>> = [];

const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
const ctxOf = (
  codes: PermissionCode[],
  over: { tenantId?: string; branchIds?: string[]; scope?: 'TENANT' | 'BRANCH' } = {},
): RequestContext => ({
  principal: testPrincipal({
    id: U,
    tenantId: over.tenantId ?? T,
    primaryBranchId: BRANCH,
    grants: codes.map((code) => ({ code, scope: over.scope ?? 'TENANT', branchIds: over.branchIds ?? [] })),
  }),
  correlationId: `corr_${ids.next('chk')}`,
  now: new Date(),
});
const reader = () => ctxOf(['fraud.read']);
const manager = () => ctxOf(['fraud.read', 'fraud.override']);
const inTx = <T2>(ctx: RequestContext, fn: (tx: Parameters<typeof runFraudCheck>[1]) => Promise<T2>) =>
  env.deps.txRunner.withTenantTx(ctx, fn);
const check = (applicationId: string, ctx = reader(), trigger: 'MANUAL' | 'STAGE' | 'RETRY' = 'MANUAL') =>
  inTx(ctx, (tx) => runFraudCheck(fraudDeps(env.deps), tx, ctx, { applicationId, trigger }));

let seq = 0;
async function customer(
  name: string,
  o: {
    mobile?: string;
    email?: string;
    pan?: string;
    address?: { line1: string; pincode: string };
    employer?: string;
  } = {},
): Promise<string> {
  const id = ids.next('cust');
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by) values ($1, $2, 'INDIVIDUAL', $3, $4, $5, $5)`,
    [id, T, name, BRANCH, U],
  );
  if (o.mobile) {
    await q(
      `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by) values ($1, $2, $3, 'MOBILE', $4, $5, true, $6)`,
      [ids.next('ccp'), T, id, o.mobile, computeMobileHash(T, o.mobile), U],
    );
  }
  if (o.email) {
    await q(
      `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by) values ($1, $2, $3, 'EMAIL', $4, $5, true, $6)`,
      [ids.next('ccp'), T, id, o.email, computeEmailHash(T, o.email), U],
    );
  }
  if (o.pan) {
    await q(
      `insert into app.customer_identity (tenant_id, customer_id, pan_ciphertext, pan_hash, pan_masked, created_by, updated_by) values ($1, $2, $3, $4, $5, $6, $6)`,
      [
        T,
        id,
        Buffer.from('synthetic-ciphertext'),
        panHash(T, o.pan),
        `${o.pan.slice(0, 5)}****${o.pan.slice(9)}`,
        U,
      ],
    );
  }
  if (o.address) {
    await q(
      `insert into app.customer_address (id, tenant_id, customer_id, address_type, line1, city, state, pincode, created_by, updated_by) values ($1, $2, $3, 'CURRENT', $4, 'Pune', 'Maharashtra', $5, $6, $6)`,
      [ids.next('ccp'), T, id, o.address.line1, o.address.pincode, U],
    );
  }
  if (o.employer) {
    await q(
      `insert into app.customer_profile (tenant_id, customer_id, employer_name, created_by, updated_by) values ($1, $2, $3, $4, $4)`,
      [T, id, o.employer, U],
    );
  }
  return id;
}
async function application(
  customerId: string,
  o: { daysAgo?: number; cancelled?: boolean; branchId?: string } = {},
): Promise<string> {
  const id = ids.next('app');
  seq += 1;
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, tenure_months, applicant_type, status, cancel_reason, sales_owner_id, created_by, updated_by, created_at)
     values ($1, $2, $3, $4, 'PL', 300000.00, 36, 'SALARIED', $5, $6, $7, $7, $7, $8)`,
    [
      id,
      T,
      o.branchId ?? BRANCH,
      customerId,
      o.cancelled ? 'CANCELLED' : 'DRAFT',
      o.cancelled ? 'OTHER' : null,
      U,
      new Date(Date.now() - (o.daysAgo ?? 0) * DAY - seq),
    ],
  );
  return id;
}
const appRow = async (id: string) =>
  (await q(`select on_hold, hold_reason, lock_version, status from app.loan_application where id = $1`, [id]))
    .rows[0]!;
const phone = (n: number) => `+9190000${String(n).padStart(5, '0')}`;
let phoneSeq = 100;
const freshPhone = () => phone(++phoneSeq);
const freshPan = () => {
  phoneSeq += 1;
  return `QWERT${String(1000 + (phoneSeq % 9000))}Z`;
};
const auditOf = async (action: string, entityId: string) =>
  (
    await q(
      `select action, after, reason from app.audit_event where action = $1 and entity_id = $2 order by occurred_at, id`,
      [action, entityId],
    )
  ).rows;

beforeAll(async () => {
  env = await startIsolationEnv();
  T = env.A.tenantId;
  U = env.A.userIds[0];
  BRANCH = env.A.branchId;
  connectionRef = `vault://tenants/${T}/sandbox/fraud-vendor/credentials`;
  const vault = new DevelopmentVaultAdapter();
  vault.setSecret(connectionRef, { apiKey: API_KEY });
  const registry = new IntegrationRegistry(vault, { nodeEnv: () => 'test' });
  registry.registerAdapter(new FraudRestAdapter({ fetchImpl }));
  env.deps.fraudVendorPort = createFraudVendorPort({ registry });
  globalJobQueue.registerHandler(FRAUD_CHECK_JOB, createFraudCheckHandler(env.deps));
}, 300_000);

afterAll(async () => {
  await env?.stop();
});

beforeEach(() => {
  vendor.calls = [];
  vendor.answers = [];
  logged.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    spies.push(
      vi
        .spyOn(console, method)
        .mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' '))),
    );
  }
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

describe('P4-16 the internal checks', () => {
  it('TEST-FRD-070 an application nobody else shares anything with is LOW, complete, not held and cleared; the check, its audit event and its outbox event are written together', async () => {
    const c = await customer('Clean Person', {
      mobile: freshPhone(),
      email: `clean${seq}@example.test`,
      pan: freshPan(),
      address: { line1: '12 Quiet Lane Unique', pincode: '411001' },
    });
    const a = await application(c);
    const { row } = await check(a);
    expect(row).toMatchObject({
      band: 'LOW',
      status: 'COMPLETE',
      internal_band: 'LOW',
      vendor_status: 'NOT_CONFIGURED',
      hold_applied: false,
      trigger: 'MANUAL',
    });
    expect(checkHits(row)).toEqual([]);
    expect(toCheckResource(row)).toMatchObject({
      cleared: true,
      holdApplied: false,
      override: null,
      applicationId: a,
    });
    expect((await appRow(a)).on_hold).toBe(false);
    const audit = await auditOf('fraud_check.completed', a);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({
      checkId: row.id,
      band: 'LOW',
      status: 'COMPLETE',
      hits: [],
      holdApplied: false,
    });
    const events = await q(
      `select event_type, payload from app.outbox_event where event_type = 'fraud_check.completed' and subject_id = $1`,
      [a],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]!.payload).toMatchObject({
      applicationId: a,
      checkId: row.id,
      band: 'LOW',
      holdApplied: false,
    });
  });

  it('TEST-FRD-071 the third application with the same mobile number in ten days is HIGH, and the application is put on hold with the reason (audited as an application hold)', async () => {
    const mobile = freshPhone();
    const c1 = await customer('Velocity One', { mobile });
    const c2 = await customer('Velocity Two', { mobile });
    const c3 = await customer('Velocity Three', { mobile });
    await application(c1, { daysAgo: 10 });
    await application(c2, { daysAgo: 3 });
    const third = await application(c3);
    const { row } = await check(third);
    expect(row).toMatchObject({
      band: 'HIGH',
      internal_band: 'HIGH',
      status: 'COMPLETE',
      hold_applied: true,
    });
    expect(checkHits(row)).toEqual([
      {
        code: 'SAME_MOBILE',
        severity: 'HIGH',
        count: 2,
        reason: 'The same mobile number is on 2 other applications in the last 30 days.',
      },
    ]);
    expect(await appRow(third)).toMatchObject({
      on_hold: true,
      hold_reason: 'Fraud check HIGH: same mobile number on other applications',
    });
    expect(toCheckResource(row)).toMatchObject({ cleared: false, holdApplied: true });
    const held = await auditOf('application.hold_set', third);
    expect(held).toHaveLength(1);
    expect(held[0]!.reason).toBe('Fraud check HIGH: same mobile number on other applications');
    // The check's own audit event names the hit by code and count, never by value.
    const audit = (await auditOf('fraud_check.completed', third))[0]!;
    expect(JSON.stringify(audit.after)).not.toContain(mobile);
  });

  it('TEST-FRD-072 only the last 30 days count: applications older than that are not found, and one of 29 days ago is', async () => {
    const mobile = freshPhone();
    const a = await customer('Window A', { mobile });
    const b = await customer('Window B', { mobile });
    const c = await customer('Window C', { mobile });
    await application(a, { daysAgo: 31 });
    await application(b, { daysAgo: 45 });
    const subject = await application(c);
    expect((await check(subject)).row.band).toBe('LOW');
    const d = await customer('Window D', { mobile });
    await application(d, { daysAgo: 29 });
    const second = (await check(subject)).row;
    expect(checkHits(second)).toMatchObject([{ code: 'SAME_MOBILE', severity: 'MEDIUM', count: 1 }]);
    expect(second.band).toBe('MEDIUM');
    expect(second.hold_applied).toBe(false);
    expect((await appRow(subject)).on_hold).toBe(false);
  });

  it('TEST-FRD-073 the same customer applying twice is no hit; the same e-mail address under another customer is MEDIUM; the same PAN under another customer is HIGH', async () => {
    const once = await customer('Applies Twice', { mobile: freshPhone(), email: `twice${seq}@example.test` });
    await application(once);
    expect((await check(await application(once))).row.band).toBe('LOW');
    const email = `shared${seq}@example.test`;
    await application(await customer('Shared One', { email }));
    const seen = await application(await customer('Shared Two', { email }));
    expect(checkHits((await check(seen)).row)).toMatchObject([
      { code: 'SAME_EMAIL', severity: 'MEDIUM', count: 1 },
    ]);
    const pan = freshPan();
    await application(await customer('Same Pan One', { pan }));
    const third = await application(await customer('Same Pan Two', { pan }));
    const row = (await check(third)).row;
    expect(row.band).toBe('HIGH');
    expect(checkHits(row).map((h) => h.code)).toEqual(['SAME_PAN']);
    expect(row.hold_applied).toBe(true);
  });

  it('TEST-FRD-074 an address (the same first line and pincode, however spelled) is MEDIUM with two other customers, HIGH with four, and no hit with one', async () => {
    const pincode = '560001';
    const spellings = [
      'Flat 12, Green Park Residency',
      'flat 12 green park residency',
      'FLAT-12 GREEN PARK  RESIDENCY',
      'Flat 12 Green Park Residency.',
      'Flat 12 Green Park Residency',
    ];
    const subjectCustomer = await customer('Address Subject', { address: { line1: spellings[0]!, pincode } });
    const subject = await application(subjectCustomer);
    const neighbour = async (i: number, over: { line1?: string; pincode?: string } = {}) => {
      const c = await customer(`Neighbour ${i}`, {
        address: { line1: over.line1 ?? spellings[i]!, pincode: over.pincode ?? pincode },
      });
      await application(c, { daysAgo: i });
      return c;
    };
    await neighbour(1);
    expect((await check(subject)).row.band).toBe('LOW');
    await neighbour(2);
    expect(checkHits((await check(subject)).row)).toMatchObject([
      { code: 'SAME_ADDRESS', severity: 'MEDIUM', count: 2 },
    ]);
    await neighbour(3, { pincode: '560002' });
    expect(checkHits((await check(subject)).row)[0]).toMatchObject({ count: 2 });
    await neighbour(3);
    await neighbour(4);
    const high = (await check(subject)).row;
    expect(checkHits(high)).toMatchObject([{ code: 'SAME_ADDRESS', severity: 'HIGH', count: 4 }]);
    expect(high.hold_applied).toBe(true);
  });

  it('TEST-FRD-075 a short first line is never an address match: two customers on "1" in the same pincode share nothing', async () => {
    const a = await customer('Short A', { address: { line1: 'No 1', pincode: '600001' } });
    const subject = await application(a);
    for (let i = 0; i < 4; i += 1)
      await application(await customer(`Short N${i}`, { address: { line1: 'No 1', pincode: '600001' } }));
    expect((await check(subject)).row.band).toBe('LOW');
  });

  it('TEST-FRD-076 a name that does not match the latest provider KYC result is a hit (under 40 HIGH, 40 to 74 MEDIUM), the latest result wins, and a manual verification is not read', async () => {
    const c = await customer('Kyc Subject', { mobile: freshPhone() });
    const a = await application(c);
    const consent = ids.next('cnst');
    await q(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel, captured_by, captured_at)
       values ($1, $2, 'CUSTOMER', $3, 'VERIFICATION_CHECK', 'PAN', 'V1', 'IN_PERSON', $4, now())`,
      [consent, T, c, U],
    );
    const verification = (
      score: number | null,
      over: { method?: string; at?: string; checkType?: string } = {},
    ) =>
      q(
        `insert into app.verification (id, tenant_id, subject_type, subject_id, check_type, method, purpose, consent_record_id, result, minimal_result, evidence_ref, performed_by, performed_at)
         values ($1, $2, 'CUSTOMER', $3, $4, $5, 'KYC', $6, 'FLAGGED', $7::jsonb, 'ev_1', $8, $9::timestamptz)`,
        [
          ids.next('ver'),
          T,
          c,
          over.checkType ?? 'PAN',
          over.method ?? 'PROVIDER_AUTOMATED',
          consent,
          JSON.stringify(
            score === null ? { statusDescription: 'x' } : { nameMatchScore: score, statusDescription: 'x' },
          ),
          U,
          over.at ?? new Date().toISOString(),
        ],
      );
    expect((await check(a)).row.band).toBe('LOW');
    await verification(null);
    expect((await check(a)).row.band).toBe('LOW');
    await verification(10, { method: 'MANUAL', at: new Date(Date.now() - 1000).toISOString() });
    expect((await check(a)).row.band).toBe('LOW');
    await verification(60, { at: new Date(Date.now() - 5000).toISOString() });
    const medium = (await check(a)).row;
    expect(checkHits(medium)).toMatchObject([{ code: 'NAME_MISMATCH', severity: 'MEDIUM', count: 60 }]);
    expect(medium.band).toBe('MEDIUM');
    await verification(20, { at: new Date(Date.now() - 2000).toISOString() });
    const high = (await check(a)).row;
    expect(checkHits(high)).toMatchObject([{ code: 'NAME_MISMATCH', severity: 'HIGH', count: 20 }]);
    expect(high.hold_applied).toBe(true);
    await verification(97);
    expect((await check(a)).row.band).toBe('LOW');
  });
});

describe('P4-16 the negative list', () => {
  const add = (kind: 'MOBILE' | 'EMAIL' | 'PAN' | 'EMPLOYER', value: string, reason = 'Known defaulter') => {
    const ctx = manager();
    return inTx(ctx, (tx) => addNegativeEntry(fraudDeps(env.deps), tx, ctx, { kind, value, reason }));
  };

  it('TEST-FRD-077 an applicant on the negative list by mobile, e-mail or PAN is HIGH and held; the entry holds a keyed hash and a masked hint, never the value', async () => {
    const mobile = freshPhone();
    const email = `listed${seq}@example.test`;
    const pan = freshPan();
    const c = await customer('Listed Person', { mobile, email, pan });
    const a = await application(c);
    expect((await check(a)).row.band).toBe('LOW');
    const m = await add('MOBILE', mobile);
    expect(m.created).toBe(true);
    expect(m.row.display_hint).toMatch(/^\+91 \*{6} \d{4}$/);
    const hit = (await check(a)).row;
    expect(hit).toMatchObject({ band: 'HIGH', hold_applied: true });
    expect(checkHits(hit)).toEqual([
      {
        code: 'NEGATIVE_MOBILE',
        severity: 'HIGH',
        reason: "The applicant's mobile number is on the negative list.",
      },
    ]);
    await add('EMAIL', email);
    await add('PAN', pan.toLowerCase());
    const all = (await check(a)).row;
    expect(
      checkHits(all)
        .map((h) => h.code)
        .sort(),
    ).toEqual(['NEGATIVE_EMAIL', 'NEGATIVE_MOBILE', 'NEGATIVE_PAN']);
    const stored = JSON.stringify(
      (await q(`select * from app.negative_list where tenant_id = $1`, [T])).rows.map((r) => ({
        ...r,
        match_key: undefined,
      })),
    );
    for (const secret of [mobile, email, pan]) expect(stored).not.toContain(secret);
    const hints = (
      await q(`select kind, display_hint from app.negative_list where tenant_id = $1 order by kind`, [T])
    ).rows;
    expect(hints.find((h) => h.kind === 'PAN')!.display_hint).toMatch(/^QWERT\*{4}Z$/);
    expect(hints.find((h) => h.kind === 'EMAIL')!.display_hint).toMatch(/^l\*\*\*\w@example\.test$/);
  });

  it("TEST-FRD-078 an employer on the negative list is HIGH however its name is written, and another tenant's list never matches", async () => {
    const c = await customer('Employed Person', {
      mobile: freshPhone(),
      employer: 'Shady Traders Pvt. Ltd.',
    });
    const a = await application(c);
    await add('EMPLOYER', 'private limited  SHADY traders');
    expect(checkHits((await check(a)).row).map((h) => h.code)).toEqual(['NEGATIVE_EMPLOYER']);
    // The same value on tenant B's list is not tenant A's.
    const mobile = freshPhone();
    const other = await customer('Other Tenant Match', { mobile });
    const oa = await application(other);
    await q(
      `insert into app.negative_list (id, tenant_id, kind, match_key, display_hint, reason, created_by, updated_by) values ($1, $2, 'MOBILE', $3, '+91 ****** 0000', 'Not ours', $4, $4)`,
      [ids.next('nlt'), env.B.tenantId, computeMobileHash(env.B.tenantId, mobile), env.B.userIds[0]],
    );
    expect((await check(oa)).row.band).toBe('LOW');
  });

  it('TEST-FRD-079 an entry is added once (a second add of an active one is 409), switched off with a reason, no longer matches, and switched on again by adding it', async () => {
    const mobile = freshPhone();
    const c = await customer('Toggle Person', { mobile });
    const a = await application(c);
    const first = await add('MOBILE', mobile, 'Chargeback fraud');
    await expect(add('MOBILE', `+91 ${mobile.slice(3)}`, 'Again')).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    expect((await check(a)).row.band).toBe('HIGH');
    const ctx = manager();
    await expect(
      inTx(ctx, (tx) =>
        deactivateNegativeEntry(fraudDeps(env.deps), tx, ctx, {
          id: first.row.id,
          version: first.row.lock_version + 7,
          reason: 'Cleared',
        }),
      ),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    const off = await inTx(ctx, (tx) =>
      deactivateNegativeEntry(fraudDeps(env.deps), tx, ctx, {
        id: first.row.id,
        version: first.row.lock_version,
        reason: 'Cleared by compliance',
      }),
    );
    expect(off).toMatchObject({ active: false, deactivated_reason: 'Cleared by compliance' });
    await expect(
      inTx(ctx, (tx) =>
        deactivateNegativeEntry(fraudDeps(env.deps), tx, ctx, {
          id: first.row.id,
          version: off.lock_version,
          reason: 'Again',
        }),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(
      inTx(ctx, (tx) =>
        deactivateNegativeEntry(fraudDeps(env.deps), tx, ctx, {
          id: 'nlt_nope',
          version: 0,
          reason: 'Nothing',
        }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await check(a)).row.band).toBe('LOW');
    const back = await add('MOBILE', mobile, 'Fraud again');
    expect(back).toMatchObject({ created: false });
    expect(back.row.id).toBe(first.row.id);
    expect(back.row).toMatchObject({ active: true, reason: 'Fraud again', deactivated_at: null });
    expect((await check(a)).row.band).toBe('HIGH');
    expect((await auditOf('negative_list.added', first.row.id))[0]!.reason).toBe('Chargeback fraud');
    expect(await auditOf('negative_list.deactivated', first.row.id)).toHaveLength(1);
    expect(await auditOf('negative_list.reactivated', first.row.id)).toHaveLength(1);
  });

  it('TEST-FRD-080 a value that cannot be hashed is a 422 and nothing is stored', async () => {
    const before = (await q(`select count(*)::int as n from app.negative_list where tenant_id = $1`, [T]))
      .rows[0]!.n;
    await expect(add('MOBILE', 'abc')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(add('PAN', 'ABCDE12345')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(
      (await q(`select count(*)::int as n from app.negative_list where tenant_id = $1`, [T])).rows[0]!.n,
    ).toBe(before);
  });
});

/** An application that is HIGH on the same mobile number, held by the check, ready to be overridden. */
async function highApplication() {
  const mobile = freshPhone();
  const a = await customer(`High A${seq}`, { mobile });
  const b = await customer(`High B${seq}`, { mobile });
  const c = await customer(`High C${seq}`, { mobile });
  await application(a, { daysAgo: 5 });
  await application(b, { daysAgo: 2 });
  const app = await application(c);
  const { row } = await check(app);
  return { app, mobile, row, customerId: c };
}

describe('P4-16 the hold and the override', () => {
  it('TEST-FRD-081 an application that is already held keeps its hold and its reason (the check says it did not hold it), and a closed application is not held', async () => {
    const h = await highApplication();
    await q(`update app.loan_application set on_hold = false, hold_reason = null where id = $1`, [h.app]);
    await q(
      `update app.loan_application set on_hold = true, hold_reason = 'Customer asked us to wait' where id = $1`,
      [h.app],
    );
    const again = (await check(h.app)).row;
    expect(again).toMatchObject({ band: 'HIGH', hold_applied: false });
    expect((await appRow(h.app)).hold_reason).toBe('Customer asked us to wait');
    const mobile = freshPhone();
    const c1 = await customer('Closed A', { mobile });
    const c2 = await customer('Closed B', { mobile });
    const c3 = await customer('Closed C', { mobile });
    await application(c1);
    await application(c2);
    const closed = await application(c3, { cancelled: true });
    expect((await check(closed)).row).toMatchObject({ band: 'HIGH', hold_applied: false });
    expect((await appRow(closed)).on_hold).toBe(false);
  });

  it('TEST-FRD-082 an override needs fraud.override, a reason and the version; it lifts the hold the check put, is audited with its reason, and is written once', async () => {
    const h = await highApplication();
    expect(await appRow(h.app)).toMatchObject({ on_hold: true });
    const ctx = manager();
    const run = (over: Partial<{ checkId: string; version: number; reason: string }> = {}, c = ctx) =>
      inTx(c, (tx) =>
        overrideFraudCheck(fraudDeps(env.deps), tx, c, {
          applicationId: h.app,
          checkId: h.row.id,
          version: h.row.lock_version,
          reason: 'relative, verified',
          ...over,
        }),
      );
    // Holding fraud.read alone is not enough.
    await expect(run({}, reader())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(run({ version: h.row.lock_version + 3 })).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
    });
    await expect(run({ checkId: 'frc_nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await appRow(h.app)).on_hold).toBe(true);
    const done = await run();
    expect(done.holdReleased).toBe(true);
    expect(done.row).toMatchObject({ override_reason: 'relative, verified', overridden_by: U });
    expect(toCheckResource(done.row)).toMatchObject({
      cleared: true,
      override: { reason: 'relative, verified', overriddenBy: U },
    });
    expect(await appRow(h.app)).toMatchObject({ on_hold: false, hold_reason: null });
    const audit = await auditOf('fraud_check.overridden', h.app);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      reason: 'relative, verified',
      after: { checkId: h.row.id, holdReleased: true },
    });
    expect(await auditOf('application.hold_cleared', h.app)).toHaveLength(1);
    expect(
      (
        await q(
          `select 1 from app.outbox_event where event_type = 'fraud_check.overridden' and subject_id = $1`,
          [h.app],
        )
      ).rows,
    ).toHaveLength(1);
    await expect(run({ version: done.row.lock_version })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('TEST-FRD-083 only the latest HIGH check can be overridden: an older one, and a check that is not HIGH, are refused', async () => {
    const h = await highApplication();
    const second = (await check(h.app)).row;
    const ctx = manager();
    const run = (checkId: string, version: number) =>
      inTx(ctx, (tx) =>
        overrideFraudCheck(fraudDeps(env.deps), tx, ctx, {
          applicationId: h.app,
          checkId,
          version,
          reason: 'checked by hand',
        }),
      );
    await expect(run(h.row.id, h.row.lock_version)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await run(second.id, second.lock_version)).row.override_reason).toBe('checked by hand');
    const clean = await application(await customer('Clean For Override', { mobile: freshPhone() }));
    const low = (await check(clean)).row;
    await expect(
      inTx(ctx, (tx) =>
        overrideFraudCheck(fraudDeps(env.deps), tx, ctx, {
          applicationId: clean,
          checkId: low.id,
          version: low.lock_version,
          reason: 'no need',
        }),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('TEST-FRD-084 an override lifts only the hold the check put: a hold a person set for another reason stays', async () => {
    const h = await highApplication();
    await q(`update app.loan_application set hold_reason = 'Customer asked us to wait' where id = $1`, [
      h.app,
    ]);
    const ctx = manager();
    const done = await inTx(ctx, (tx) =>
      overrideFraudCheck(fraudDeps(env.deps), tx, ctx, {
        applicationId: h.app,
        checkId: h.row.id,
        version: h.row.lock_version,
        reason: 'verified in person',
      }),
    );
    expect(done.holdReleased).toBe(false);
    expect(await appRow(h.app)).toMatchObject({ on_hold: true, hold_reason: 'Customer asked us to wait' });
    expect(done.row.override_reason).toBe('verified in person');
  });

  it('TEST-FRD-085 after an override, a check with the very same hits is HIGH but not held again; a new hit (another application on the same mobile) holds it again', async () => {
    const h = await highApplication();
    const ctx = manager();
    await inTx(ctx, (tx) =>
      overrideFraudCheck(fraudDeps(env.deps), tx, ctx, {
        applicationId: h.app,
        checkId: h.row.id,
        version: h.row.lock_version,
        reason: 'relative, verified',
      }),
    );
    const same = (await check(h.app)).row;
    expect(same).toMatchObject({ band: 'HIGH', hold_applied: false, suppressed_by_check_id: h.row.id });
    expect(toCheckResource(same)).toMatchObject({ suppressedByCheckId: h.row.id, cleared: false });
    expect((await appRow(h.app)).on_hold).toBe(false);
    const newcomer = await customer('Newcomer', { mobile: h.mobile });
    await application(newcomer);
    const fresh = (await check(h.app)).row;
    expect(checkHits(fresh)[0]).toMatchObject({ code: 'SAME_MOBILE', count: 3 });
    expect(fresh).toMatchObject({ hold_applied: true, suppressed_by_check_id: null });
    expect((await appRow(h.app)).on_hold).toBe(true);
  });

  it("TEST-FRD-086 another tenant's application and one out of scope are 404; a user with the right in another branch only is 404, and without the code is 403", async () => {
    const h = await highApplication();
    const stranger = ctxOf(['fraud.read', 'fraud.override'], { tenantId: env.B.tenantId });
    await expect(
      inTx(stranger, (tx) =>
        runFraudCheck(fraudDeps(env.deps), tx, stranger, { applicationId: h.app, trigger: 'MANUAL' }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const elsewhere = ctxOf(['fraud.read'], { scope: 'BRANCH', branchIds: ['br_somewhere_else'] });
    await expect(check(h.app, elsewhere)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const here = ctxOf(['fraud.read'], { scope: 'BRANCH', branchIds: [BRANCH] });
    expect((await check(h.app, here)).row.band).toBe('HIGH');
    await expect(check(h.app, ctxOf(['application.read']))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(check('app_nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(
      await q(`select 1 from app.fraud_check where tenant_id = $1`, [env.B.tenantId]).then((r) => r.rows),
    ).toHaveLength(0);
  });

  it('TEST-FRD-087 two checks of one application at the same moment both finish, one after the other', async () => {
    const h = await highApplication();
    const [x, y] = await Promise.all([check(h.app), check(h.app)]);
    expect(x.row.id).not.toBe(y.row.id);
    const rows = (await q(`select id from app.fraud_check where application_id = $1`, [h.app])).rows;
    expect(rows.length).toBeGreaterThanOrEqual(3);
    const latest = await inTx(reader(), (tx) => latestCheck(tx, T, h.app));
    expect([x.row.id, y.row.id]).toContain(latest!.id);
  });
});

describe('P4-16 the fraud vendor', () => {
  let connectionId = '';
  const connect = async (status: 'ACTIVE' | 'INACTIVE') => {
    if (!connectionId) {
      connectionId = ids.next('itc');
      await q(
        `insert into app.integration_connection (id, tenant_id, provider, capability, environment, credential_ref, config, status, created_by, updated_by)
         values ($1, $2, 'FRAUD_REST', 'FRAUD.CHECK', 'SANDBOX', $3, $4::jsonb, $5, $6, $6)`,
        [
          connectionId,
          T,
          connectionRef,
          JSON.stringify({ apiEndpoint: 'https://api.fraud-vendor.example.test' }),
          status,
          U,
        ],
      );
    } else {
      await q(`update app.integration_connection set status = $2 where id = $1`, [connectionId, status]);
    }
  };
  const consent = async (customerId: string) =>
    q(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel, captured_by, captured_at)
       values ($1, $2, 'CUSTOMER', $3, 'VERIFICATION_CHECK', $4, 'V1', 'IN_PERSON', $5, now())`,
      [ids.next('cnst'), T, customerId, FRAUD_CONSENT_TARGET, U],
    );
  const subject = async (name = 'Vendor Person') => {
    const mobile = freshPhone();
    const email = `vendor${seq}@example.test`;
    const customerId = await customer(name, {
      mobile,
      email,
      pan: freshPan(),
      address: { line1: `${seq} Vendor Street Unique`, pincode: '411045' },
    });
    return { customerId, mobile, email, app: await application(customerId) };
  };

  it('TEST-FRD-090 with no fraud vendor connected only the internal checks run: NOT_CONFIGURED, complete, and nobody is called', async () => {
    const s = await subject();
    const row = (await check(s.app)).row;
    expect(row).toMatchObject({ vendor_status: 'NOT_CONFIGURED', status: 'COMPLETE', band: 'LOW' });
    expect(vendor.calls).toHaveLength(0);
  });

  it('TEST-FRD-091 a connected vendor is asked only for a customer who has consented (VERIFICATION_CHECK for FRAUD_CHECK); without it the check says NO_CONSENT and the vendor is not called', async () => {
    await connect('ACTIVE');
    const s = await subject();
    const row = (await check(s.app)).row;
    expect(row).toMatchObject({
      vendor_status: 'NO_CONSENT',
      status: 'COMPLETE',
      band: 'LOW',
      vendor_provider: null,
    });
    expect(vendor.calls).toHaveLength(0);
    // A consent for another purpose target is not this consent.
    await q(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel, captured_by, captured_at)
       values ($1, $2, 'CUSTOMER', $3, 'VERIFICATION_CHECK', 'PAN', 'V1', 'IN_PERSON', $4, now())`,
      [ids.next('cnst'), T, s.customerId, U],
    );
    expect((await check(s.app)).row.vendor_status).toBe('NO_CONSENT');
    expect(vendor.calls).toHaveLength(0);
  });

  it("TEST-FRD-092 with consent the vendor gets the applicant's name, mobile, e-mail and pincode, the product and the amount: never a PAN, a date of birth or a document; its LOW is a LOW", async () => {
    await connect('ACTIVE');
    const s = await subject();
    await consent(s.customerId);
    vendor.answers.push({ status: 200, body: { riskBand: 'LOW', checkId: 'RC-1' } });
    const row = (await check(s.app)).row;
    expect(row).toMatchObject({
      vendor_status: 'OK',
      vendor_band: 'LOW',
      vendor_provider: 'FRAUD_REST',
      vendor_reference: 'RC-1',
      band: 'LOW',
      status: 'COMPLETE',
    });
    expect(vendor.calls).toHaveLength(1);
    const call = vendor.calls[0]!;
    expect(call.url).toBe('https://api.fraud-vendor.example.test/v1/risk-checks');
    expect(call.headers.authorization).toBe(`Bearer ${API_KEY}`);
    const body = JSON.parse(call.body!) as {
      reference: string;
      applicant: Record<string, string>;
      loan: Record<string, string>;
    };
    expect(body.reference).toBe(s.app);
    expect(body.applicant).toEqual({
      name: 'Vendor Person',
      mobile: s.mobile,
      email: s.email,
      pincode: '411045',
    });
    expect(body.loan).toEqual({ productCategory: 'PL', requestedAmount: '300000.00' });
    expect(call.body).not.toMatch(/[A-Z]{5}[0-9]{4}[A-Z]/);
    expect(call.body).not.toMatch(/dob|birth|aadhaar/i);
  });

  it("TEST-FRD-093 a vendor's HIGH makes the check HIGH and holds the application; a MEDIUM makes it MEDIUM with the vendor's signals counted and no text of the vendor's kept", async () => {
    await connect('ACTIVE');
    const s = await subject();
    await consent(s.customerId);
    vendor.answers.push({
      status: 200,
      body: {
        riskBand: 'HIGH',
        signals: ['DEVICE_FARM', 'SYNTHETIC_ID'],
        checkId: 'RC-2',
        note: 'free text from the vendor',
      },
    });
    const row = (await check(s.app)).row;
    expect(row).toMatchObject({
      band: 'HIGH',
      internal_band: 'LOW',
      vendor_band: 'HIGH',
      hold_applied: true,
    });
    expect(checkHits(row)).toEqual([
      {
        code: 'VENDOR_FLAG',
        severity: 'HIGH',
        count: 2,
        reason: 'The fraud vendor rated this application HIGH (2 signals).',
      },
    ]);
    expect(JSON.stringify(row)).not.toContain('free text from the vendor');
    expect(JSON.stringify(row)).not.toContain('DEVICE_FARM');
    expect(await appRow(s.app)).toMatchObject({
      on_hold: true,
      hold_reason: 'Fraud check HIGH: fraud vendor rated it HIGH',
    });
    const s2 = await subject('Vendor Medium');
    await consent(s2.customerId);
    vendor.answers.push({ status: 200, body: { riskBand: 'medium', signals: ['X'] } });
    expect((await check(s2.app)).row).toMatchObject({ band: 'MEDIUM', hold_applied: false });
  });

  it('TEST-FRD-094 a vendor that does not answer is VENDOR_ERROR, never LOW and never a pass: MEDIUM at least, not cleared, retryable only when the vendor can recover; an internal HIGH still holds', async () => {
    await connect('ACTIVE');
    const s = await subject();
    await consent(s.customerId);
    for (const [answer, retryable] of [
      [{ status: 503 }, true],
      [{ status: 429 }, true],
      [Object.assign(new Error('timeout'), { name: 'TimeoutError' }), true],
      [{ status: 401 }, false],
      [{ status: 422 }, false],
      [{ status: 200, body: { nothing: true } }, true],
    ] as const) {
      vendor.answers.push(answer);
      const outcome = await check(s.app);
      expect(outcome.row, JSON.stringify(answer)).toMatchObject({
        status: 'VENDOR_ERROR',
        vendor_status: 'ERROR',
        band: 'MEDIUM',
        internal_band: 'LOW',
        vendor_band: null,
        hold_applied: false,
      });
      expect(outcome.retryVendor).toBe(retryable);
      expect(toCheckResource(outcome.row)).toMatchObject({ cleared: false });
      expect(checkHits(outcome.row).map((h) => h.code)).toEqual(['VENDOR_UNAVAILABLE']);
    }
    const h = await subject('Vendor Down But Listed');
    await consent(h.customerId);
    await inTx(manager(), (tx) =>
      addNegativeEntry(fraudDeps(env.deps), tx, manager(), {
        kind: 'MOBILE',
        value: h.mobile,
        reason: 'Known defaulter',
      }),
    );
    vendor.answers.push({ status: 503 });
    const down = (await check(h.app)).row;
    expect(down).toMatchObject({ status: 'VENDOR_ERROR', band: 'HIGH', hold_applied: true });
  });

  it('TEST-FRD-095 a connection the registry refuses (a simulated provider in production) is a vendor error, not a pass and not a crash; a switched-off connection is NOT_CONFIGURED', async () => {
    const prod = new IntegrationRegistry(new DevelopmentVaultAdapter(), { nodeEnv: () => 'production' });
    const port = createFraudVendorPort({ registry: prod });
    await q(
      `insert into app.integration_connection (id, tenant_id, provider, capability, environment, credential_ref, config, status, created_by, updated_by)
       values ($1, $2, 'MOCK', 'FRAUD.CHECK', 'PRODUCTION', $3, '{}'::jsonb, 'ACTIVE', $4, $4)`,
      [ids.next('itc'), T, `vault://tenants/${T}/production/fraud-mock/credentials`, U],
    );
    const ctx = reader();
    const outcome = await inTx(ctx, (tx) =>
      port.check(tx, ctx, {
        applicationRef: 'app_x',
        customerName: 'Synthetic Person',
        mobile: '+919999900001',
        email: null,
        pincode: null,
        productCategory: 'PL',
        requestedAmount: '1.00',
        correlationId: 'c',
      }),
    );
    expect(outcome).toEqual({
      kind: 'ERROR',
      provider: 'MOCK',
      reason: 'CONNECTION_UNUSABLE',
      retryable: false,
    });
    await q(
      `delete from app.integration_connection where environment = 'PRODUCTION' and provider = 'MOCK'`,
    ).catch(() => undefined);
    await connect('INACTIVE');
    const s = await subject();
    expect((await check(s.app)).row.vendor_status).toBe('NOT_CONFIGURED');
    await connect('ACTIVE');
  });

  it('TEST-FRD-096 nothing identifying reaches the logs, the audit trail, the outbox or the tables of the check: no mobile number, e-mail address, PAN or name', async () => {
    await connect('ACTIVE');
    const s = await subject('Hygiene Person');
    const pan = (
      await q(`select pan_masked from app.customer_identity where customer_id = $1`, [s.customerId])
    ).rows[0]!.pan_masked as string;
    await consent(s.customerId);
    vendor.answers.push({ status: 200, body: { riskBand: 'LOW' } });
    await check(s.app);
    vendor.answers.push({ status: 503 });
    await check(s.app);
    const secrets = [s.mobile, s.email, 'Hygiene Person', 'QWERT'];
    const dump = JSON.stringify([
      (await q(`select * from app.fraud_check where application_id = $1`, [s.app])).rows,
      (await q(`select action, before, after, reason from app.audit_event where entity_id = $1`, [s.app]))
        .rows,
      (await q(`select payload from app.outbox_event where subject_id = $1`, [s.app])).rows,
      logged,
    ]);
    for (const secret of secrets) expect(dump, secret).not.toContain(secret);
    expect(pan).toMatch(/\*{4}/);
  });
});

describe('P4-16 the stage job', () => {
  const event = (applicationId: string, to: string): DomainEventEnvelope => ({
    id: ids.next('evt'),
    type: 'application.state_changed',
    version: 1,
    tenantId: T,
    occurredAt: new Date().toISOString(),
    correlationId: 'corr_stage',
    causationId: null,
    chainDepth: 0,
    subject: { type: 'LOAN_APPLICATION', id: applicationId },
    data: { applicationId, from: 'DOCUMENTS_PENDING', to, transitionCode: 'T-APP-03' },
  });
  const jobsFor = async (applicationId: string) =>
    (
      await q(
        `select id, status, attempts, run_at, payload from job_queue where job_type = $1 and payload->>'applicationId' = $2 order by created_at, id`,
        [FRAUD_CHECK_JOB, applicationId],
      )
    ).rows;
  const runNext = async (applicationId: string) => {
    const [pending] = (await jobsFor(applicationId)).filter(
      (j) => j.status === 'PENDING' || j.status === 'FAILED',
    );
    await q(`update job_queue set run_at = now() where id = $1`, [pending!.id]);
    await env.deps.txRunner.withTenantTx(fraudContext(T, 'corr_run'), (tx) =>
      globalJobQueue.processJob(tx, pending!.id as string),
    );
    return pending!;
  };
  const stage = (e: DomainEventEnvelope) =>
    createFraudStageSubscriber(env.deps)(fraudContext(T, 'corr_sub'), e);
  const checksOf = async (applicationId: string) =>
    (
      await q(
        `select trigger, status, band, vendor_status from app.fraud_check where application_id = $1 order by checked_at, id`,
        [applicationId],
      )
    ).rows;

  it('TEST-FRD-100 an application that reaches review or is ready for a lender books one check job per event; any other stage books nothing; a redelivered event books nothing more', async () => {
    const a = await application(await customer('Stage Person', { mobile: freshPhone() }));
    for (const to of ['DRAFT', 'DOCUMENTS_PENDING', 'SUBMITTED', 'SANCTIONED', 'CANCELLED'])
      await stage(event(a, to));
    expect(await jobsFor(a)).toHaveLength(0);
    const review = event(a, 'UNDER_REVIEW');
    await stage(review);
    await stage(review);
    expect(await jobsFor(a)).toHaveLength(1);
    await stage(event(a, 'READY_FOR_SUBMISSION'));
    expect(await jobsFor(a)).toHaveLength(2);
    await createFraudStageSubscriber(env.deps)(fraudContext(T, 'x'), {
      ...review,
      type: 'application.created',
    });
    expect(await jobsFor(a)).toHaveLength(2);
  });

  it('TEST-FRD-101 the job runs the check as the stage (trigger STAGE), holds a HIGH application, and a missing application is left alone', async () => {
    const mobile = freshPhone();
    const c1 = await customer('Stage A', { mobile });
    const c2 = await customer('Stage B', { mobile });
    const c3 = await customer('Stage C', { mobile });
    await application(c1);
    await application(c2);
    const a = await application(c3);
    await stage(event(a, 'UNDER_REVIEW'));
    await runNext(a);
    expect(await checksOf(a)).toEqual([
      { trigger: 'STAGE', status: 'COMPLETE', band: 'HIGH', vendor_status: expect.any(String) },
    ]);
    expect((await appRow(a)).on_hold).toBe(true);
    const holder = await auditOf('application.hold_set', a);
    expect(holder).toHaveLength(1);
    // An application that is not there is not an error.
    await env.deps.txRunner.withTenantTx(fraudContext(T, 'c'), async (tx) => {
      await bookFraudCheck(tx, T, 'app_gone', 'n1');
    });
    const [gone] = await jobsFor('app_gone');
    await q(`update job_queue set run_at = now() where id = $1`, [gone!.id]);
    await env.deps.txRunner.withTenantTx(fraudContext(T, 'c'), (tx) =>
      globalJobQueue.processJob(tx, gone!.id as string),
    );
    expect((await jobsFor('app_gone'))[0]!.status).toBe('COMPLETED');
  });

  it('TEST-FRD-102 a vendor that did not answer is recorded and the job books one more attempt a little later (RETRY), up to three attempts in all, and a vendor that cannot recover books none', async () => {
    await q(
      `update app.integration_connection set status = 'ACTIVE' where capability = 'FRAUD.CHECK' and environment = 'SANDBOX'`,
    );
    const s = await application(await customer('Retry Person', { mobile: freshPhone() }));
    const customerId = (await q(`select customer_id from app.loan_application where id = $1`, [s])).rows[0]!
      .customer_id as string;
    await q(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel, captured_by, captured_at)
       values ($1, $2, 'CUSTOMER', $3, 'VERIFICATION_CHECK', $4, 'V1', 'IN_PERSON', $5, now())`,
      [ids.next('cnst'), T, customerId, FRAUD_CONSENT_TARGET, U],
    );
    vendor.answers.push({ status: 503 }, { status: 503 }, { status: 503 });
    await stage(event(s, 'UNDER_REVIEW'));
    await runNext(s);
    let jobs = await jobsFor(s);
    expect(jobs).toHaveLength(2);
    expect(jobs[1]!.payload).toMatchObject({ attempt: 2 });
    expect(new Date(jobs[1]!.run_at as string).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    await runNext(s);
    jobs = await jobsFor(s);
    expect(jobs).toHaveLength(3);
    expect(jobs[2]!.payload).toMatchObject({ attempt: 3 });
    await runNext(s);
    expect(await jobsFor(s)).toHaveLength(FRAUD_MAX_ATTEMPTS);
    expect(await checksOf(s)).toEqual([
      { trigger: 'STAGE', status: 'VENDOR_ERROR', band: 'MEDIUM', vendor_status: 'ERROR' },
      { trigger: 'RETRY', status: 'VENDOR_ERROR', band: 'MEDIUM', vendor_status: 'ERROR' },
      { trigger: 'RETRY', status: 'VENDOR_ERROR', band: 'MEDIUM', vendor_status: 'ERROR' },
    ]);
    const refused = await application(await customer('Refused Person', { mobile: freshPhone() }));
    const rc = (await q(`select customer_id from app.loan_application where id = $1`, [refused])).rows[0]!
      .customer_id as string;
    await q(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel, captured_by, captured_at)
       values ($1, $2, 'CUSTOMER', $3, 'VERIFICATION_CHECK', $4, 'V1', 'IN_PERSON', $5, now())`,
      [ids.next('cnst'), T, rc, FRAUD_CONSENT_TARGET, U],
    );
    vendor.answers.push({ status: 401 });
    await stage(event(refused, 'READY_FOR_SUBMISSION'));
    await runNext(refused);
    expect(await jobsFor(refused)).toHaveLength(1);
    expect(await checksOf(refused)).toMatchObject([{ status: 'VENDOR_ERROR', band: 'MEDIUM' }]);
    expect(fraudJobId(s, 'x', 1)).not.toBe(fraudJobId(s, 'x', 2));
  });

  it("TEST-FRD-103 a check that fails for another reason is the queue's to retry: nothing is recorded and the job is not completed", async () => {
    const a = await application(await customer('Broken Person', { mobile: freshPhone() }));
    await stage(event(a, 'UNDER_REVIEW'));
    const saved = env.deps.applicationHoldPort;
    env.deps.applicationHoldPort = undefined;
    try {
      await runNext(a);
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
    } finally {
      env.deps.applicationHoldPort = saved;
    }
    expect(await checksOf(a)).toEqual([]);
    const [job] = await jobsFor(a);
    expect(job!.status).not.toBe('COMPLETED');
  });
});

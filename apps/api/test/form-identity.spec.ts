// TEST-FRM-ID: POST /v1/lender-cases/{id}/form-identity, the clear PAN, date of birth, mobile and email for the bank application form.
// Synthetic values only. The database is a fake that answers the route's two reads; the ports are fakes that record what they were asked.
import {
  ErrorEnvelope,
  type AuditEventInput,
  type ConsentPort,
  type FormIdentity,
  type FormIdentityPort,
  type LenderCasePackagePort,
  type LenderCasePackageView,
  type PermissionCode,
  type RequestContext,
  type Tx,
  type TxRunner,
} from '@dsa/contracts';
import {
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from 'kysely';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const CASE = 'lcs_01JD8Y3Z4K5M6N7P8Q9R0S1T2V';
const LENDER = 'lnd_01JD8Y3Z4K5M6N7P8Q9R0S1T2V';
const APP = 'app_01JD8Y3Z4K5M6N7P8Q9R0S1T2V';
const PAN = 'ZZZPZ9999Z';
const DOB = '1988-03-14';
const MOBILE = '9876543210';
const EMAIL = 'asha.synthetic@example.com';
const BOTH: PermissionCode[] = ['lender_case.submit', 'customer.reveal_sensitive'];
const REASON = { reason: 'Submission to the banking partner' };

const PARTIES = [
  { id: 'pty_primary', customer_id: 'cus_primary', role: 'PRIMARY' },
  { id: 'pty_co', customer_id: 'cus_co', role: 'CO_APPLICANT' },
  { id: 'pty_guarantor', customer_id: 'cus_guarantor', role: 'GUARANTOR' },
];

interface World {
  inScope: boolean;
  view: LenderCasePackageView | null;
  consented: Set<string>;
  /** Customers the identity port will return; the others are outside the caller's customer.reveal_sensitive scope. */
  readable: Set<string>;
  consentAsks: { customerId: string; purposeTarget?: string }[];
  portCalls: { ids: readonly string[]; reason: string }[];
  audit: AuditEventInput[];
  sql: string[];
}

const frozenView = (over: Partial<LenderCasePackageView> = {}): LenderCasePackageView => ({
  lenderCaseId: CASE,
  lenderId: LENDER,
  applicationId: APP,
  packageId: 'pkg_1',
  frozenAt: new Date('2026-12-15T10:00:00Z'),
  manifestSha256: 'a'.repeat(64),
  manifestIntact: true,
  documents: [],
  ...over,
});

let world: World;
let envBefore: { mfa: string | undefined; disable: string | undefined };

function appFor(opts: { codes?: PermissionCode[]; authTime?: string | null; withPort?: boolean } = {}) {
  const fakeDb = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createQueryCompiler: () => new PostgresQueryCompiler(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createDriver: (): Driver => ({
        async init() {},
        async acquireConnection(): Promise<DatabaseConnection> {
          return {
            async executeQuery<R>(q: CompiledQuery): Promise<QueryResult<R>> {
              world.sql.push(q.sql);
              let rows: unknown[] = [];
              if (q.sql.includes('from loan_application')) rows = world.inScope ? [{ id: APP }] : [];
              if (q.sql.includes('from application_party')) rows = PARTIES;
              return { rows: rows as R[] };
            },
            // eslint-disable-next-line require-yield
            async *streamQuery() {
              throw new Error('not used');
            },
          };
        },
        async beginTransaction() {},
        async commitTransaction() {},
        async rollbackTransaction() {},
        async releaseConnection() {},
        async destroy() {},
      }),
    },
  });
  const txRunner: TxRunner = {
    async withTenantTx<T>(_ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
      return fn(fakeDb as unknown as Tx);
    },
  };
  const lenderCasePackagePort: LenderCasePackagePort = { currentPackage: async () => world.view };
  const consentPort = {
    findActive: async (_tx: Tx, q: { customerId: string; purposeTarget?: string }) => {
      world.consentAsks.push({
        customerId: q.customerId,
        ...(q.purposeTarget ? { purposeTarget: q.purposeTarget } : {}),
      });
      return world.consented.has(q.customerId) ? { consentId: `con_${q.customerId}` } : null;
    },
  } as unknown as ConsentPort;
  const formIdentityPort: FormIdentityPort = {
    readForForm: async (_tx, _ctx, ids, reason) => {
      world.portCalls.push({ ids, reason });
      return ids
        .filter((id) => world.readable.has(id))
        .map((customerId): FormIdentity => ({
          customerId,
          pan: PAN,
          dateOfBirth: DOB,
          mobile: MOBILE,
          email: EMAIL,
        }));
    },
  };
  const principal = testPrincipal({
    grants: (opts.codes ?? BOTH).map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })),
    authTime: opts.authTime === undefined ? new Date().toISOString() : opts.authTime,
  });
  return createTestApp({
    auth: fakeAuth(principal),
    deps: {
      txRunner,
      lenderCasePackagePort,
      consentPort,
      ...(opts.withPort === false ? {} : { formIdentityPort }),
      audit: {
        record: async (_tx, _ctx, e) => {
          world.audit.push(e);
          return `aud_${world.audit.length}`;
        },
      },
    },
  });
}

const post = (app: ReturnType<typeof appFor>, body: unknown = REASON) =>
  request(app)
    .post(`/v1/lender-cases/${CASE}/form-identity`)
    .send(body as object);
const code = (res: request.Response) => ErrorEnvelope.parse(res.body).error.code;

beforeEach(() => {
  envBefore = { mfa: process.env.SUPABASE_MFA_ENABLED, disable: process.env.DISABLE_MFA };
  delete process.env.SUPABASE_MFA_ENABLED;
  delete process.env.DISABLE_MFA;
  world = {
    inScope: true,
    view: frozenView(),
    consented: new Set(['cus_primary', 'cus_co']),
    readable: new Set(['cus_primary', 'cus_co', 'cus_guarantor']),
    consentAsks: [],
    portCalls: [],
    audit: [],
    sql: [],
  };
});
afterEach(() => {
  for (const [key, value] of [
    ['SUPABASE_MFA_ENABLED', envBefore.mfa],
    ['DISABLE_MFA', envBefore.disable],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('TEST-FRM-ID permissions and input', () => {
  it('TEST-FRM-ID-01 needs both lender_case.submit and customer.reveal_sensitive; either alone is 403 and nothing is read', async () => {
    for (const codes of [
      ['lender_case.submit'],
      ['customer.reveal_sensitive'],
      ['customer.read', 'lender_case.read'],
    ] as PermissionCode[][]) {
      const res = await post(appFor({ codes }));
      expect(res.status, codes.join()).toBe(403);
      expect(code(res)).toBe('FORBIDDEN');
    }
    expect(world.portCalls).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('TEST-FRM-ID-02 a missing reason, a reason holding a PAN, or an unknown or tenant field is 422', async () => {
    for (const body of [
      {},
      { reason: 'abc' },
      { reason: `for ${PAN}` },
      { ...REASON, tenantId: 'ten_other' },
      { ...REASON, field: 'PAN' },
    ]) {
      const res = await post(appFor(), body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(code(res)).toBe('VALIDATION_ERROR');
    }
    expect(world.portCalls).toEqual([]);
  });
});

describe('TEST-FRM-ID the case and the second factor', () => {
  it('TEST-FRM-ID-03 an unknown case or one outside the caller scope is 404, and a case without a locked package is 409', async () => {
    world.view = null;
    expect((await post(appFor())).status).toBe(404);
    world.view = frozenView();
    world.inScope = false;
    expect((await post(appFor())).status).toBe(404);
    world.inScope = true;
    world.view = frozenView({ packageId: null, frozenAt: null, manifestSha256: null });
    const none = await post(appFor());
    expect(none.status).toBe(409);
    expect(none.body.error.details[0].issue).toBe('NO_PACKAGE');
    world.view = frozenView({ frozenAt: null });
    const unfrozen = await post(appFor());
    expect(unfrozen.status).toBe(409);
    expect(unfrozen.body.error.details[0].issue).toBe('PACKAGE_NOT_FROZEN');
    expect(world.portCalls).toEqual([]);
  });

  it('TEST-FRM-ID-04 with the project second factor off it is refused outright, even with a fresh login', async () => {
    process.env.SUPABASE_MFA_ENABLED = 'false';
    const res = await post(appFor());
    expect(res.status).toBe(403);
    expect(res.body.error.details[0].issue).toBe('PROJECT_SECOND_FACTOR_OFF');
    expect(world.portCalls).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('TEST-FRM-ID-05 with the second factor on, a caller without a step-up in the last 15 minutes is 401 STEP_UP_REQUIRED', async () => {
    process.env.SUPABASE_MFA_ENABLED = 'true';
    for (const authTime of [null, new Date(Date.now() - 16 * 60 * 1000).toISOString()]) {
      const res = await post(appFor({ authTime }));
      expect(res.status, String(authTime)).toBe(401);
      expect(code(res)).toBe('STEP_UP_REQUIRED');
    }
    expect(world.portCalls).toEqual([]);
    expect(world.audit).toEqual([]);
  });

  it('TEST-FRM-ID-06 without the identity port the route is 503 and the form is built without details', async () => {
    process.env.SUPABASE_MFA_ENABLED = 'true';
    const res = await post(appFor({ withPort: false }));
    expect(res.status).toBe(503);
    expect(code(res)).toBe('DEPENDENCY_UNAVAILABLE');
  });
});

describe('TEST-FRM-ID what comes back', () => {
  beforeEach(() => {
    process.env.SUPABASE_MFA_ENABLED = 'true';
  });

  it('TEST-FRM-ID-07 returns the clear values of each person who consented, no-store, with the case banking partner named in the consent check', async () => {
    const res = await post(appFor());
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.lenderCaseId).toBe(CASE);
    const [primary, co] = res.body.people;
    expect(primary).toMatchObject({
      partyId: 'pty_primary',
      customerId: 'cus_primary',
      role: 'PRIMARY',
      withheld: null,
      pan: PAN,
      dateOfBirth: DOB,
      mobile: MOBILE,
      email: EMAIL,
    });
    expect(co).toMatchObject({ role: 'CO_APPLICANT', withheld: null, pan: PAN });
    // Each person's consent is looked for under this case's banking partner.
    expect(world.consentAsks).toEqual(
      PARTIES.map((p) => ({ customerId: p.customer_id, purposeTarget: LENDER })),
    );
  });

  it('TEST-FRM-ID-08 a person without the banking partner consent is withheld with every value null, and the port is not asked for them', async () => {
    const res = await post(appFor());
    const guarantor = res.body.people[2];
    expect(guarantor).toMatchObject({
      role: 'GUARANTOR',
      withheld: 'NO_CONSENT',
      pan: null,
      dateOfBirth: null,
      mobile: null,
      email: null,
    });
    expect(world.portCalls).toEqual([{ ids: ['cus_primary', 'cus_co'], reason: REASON.reason }]);
  });

  it('TEST-FRM-ID-09 a person outside the caller customer.reveal_sensitive scope is withheld as NOT_PERMITTED, not an error', async () => {
    world.consented.add('cus_guarantor');
    world.readable.delete('cus_co');
    const res = await post(appFor());
    expect(res.status).toBe(200);
    const byRole = Object.fromEntries(res.body.people.map((p: { role: string }) => [p.role, p]));
    expect(byRole.CO_APPLICANT).toMatchObject({ withheld: 'NOT_PERMITTED', pan: null, mobile: null });
    expect(byRole.PRIMARY.withheld).toBeNull();
    expect(byRole.GUARANTOR.withheld).toBeNull();
  });

  it('TEST-FRM-ID-10 one audit row for the case with counts and the reason, and no identity value in any audit payload', async () => {
    const res = await post(appFor());
    expect(res.status).toBe(200);
    expect(world.audit).toHaveLength(1);
    expect(world.audit[0]).toMatchObject({
      action: 'lender_case.form_identity_read',
      entityType: 'LENDER_CASE',
      entityId: CASE,
      reason: REASON.reason,
      permissionUsed: 'lender_case.submit',
      after: { applicationId: APP, people: 3, read: 2, withheld: 1 },
    });
    const text = JSON.stringify(world.audit);
    for (const value of [PAN, DOB, MOBILE, EMAIL]) expect(text).not.toContain(value);
  });

  it('TEST-FRM-ID-11 takes no Idempotency-Key and the same call can be made again, each time asking the port again', async () => {
    const app = appFor();
    expect((await post(app)).status).toBe(200);
    expect((await post(app)).status).toBe(200);
    expect(world.portCalls).toHaveLength(2);
    expect(world.audit).toHaveLength(2);
    expect(world.sql.some((s) => /idempotency/i.test(s))).toBe(false);
  });
});

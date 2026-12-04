// TEST-RPT-MIS-INT: P4-05 standard MIS extracts against a real database (owner: Bhushan). A seeded month (November 2026) in tenant A;
// each extract must equal a direct SQL query, mobile and email must be masked, a branch manager sees only their branch, 50,000 rows
// stream without timing out, every extract is audited with its filter, and a weekly SUD schedule emails the CSV to two addresses.
// Tenant B holds look-alike rows that must never appear. Synthetic data only.
import type {
  ChannelProviderPort,
  EmailSend,
  PermissionCode,
  PermissionGrant,
  RequestContext,
} from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { deliverMisSchedule, REPORT_SCHEDULE_JOB } from '../src/modules/reporting/mis/schedule';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const NOV = 'from=2026-11-01&to=2026-11-30';
const BR_PUNE = 'br_mis_pune';
const RAW_MOBILE = '+919876500001';
const RAW_EMAIL = 'synthetic.borrower@example.com';
const MIS_CODES: PermissionCode[] = ['report.read', 'export.run'];
const CRLF = '\r\n';
/** reason_master ids are ULIDs: 'rsn_' + 26 Crockford characters. */
const rsnId = (s: string, n: number) => `rsn_${'0'.repeat(24)}${s.toUpperCase()}${n}`;

const rows = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await env.admin.query(text, values)).rows as T[];

/** CSV text → header + rows as objects keyed by header. */
function parseCsv(text: string): Array<Record<string, string>> {
  const body = text.startsWith(String.fromCharCode(0xfeff)) ? text.slice(1) : text;
  const lines = body.split('\r\n').filter((l) => l !== '');
  const split = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (inQ) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') inQ = false;
        else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const header = split(lines[0]!);
  return lines.slice(1).map((l) => {
    const cells = split(l);
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
  });
}

const textParser = (
  r: NodeJS.ReadableStream & { setEncoding(e: string): void },
  cb: (e: Error | null, b: string) => void,
) => {
  let data = '';
  r.setEncoding('utf8');
  r.on('data', (c: string) => (data += c));
  r.on('end', () => cb(null, data));
};

async function extract(app: ReturnType<typeof createApp>, code: string, qs = '', expectStatus = 200) {
  const res = await request(app)
    .get(`/v1/reports/${code}/extract${qs ? `?${qs}` : ''}`)
    .buffer(true)
    .parse(textParser as never);
  expect(res.status, String(res.body).slice(0, 400)).toBe(expectStatus);
  return { raw: res.body as string, rows: expectStatus === 200 ? parseCsv(res.body as string) : [] };
}

const branchManagerApp = (extra: PermissionCode[] = []) =>
  createApp({
    deps: env.deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: env.A.userIds[1],
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: [...MIS_CODES, ...extra].map((code): PermissionGrant => ({
          code,
          scope: 'BRANCH',
          branchIds: [env.A.branchId],
        })),
      }),
    ),
  });

async function seedTenant(t: IsolationEnv['A'], s: string, withPune: boolean) {
  const u = t.userIds[0];
  const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
  const pune = withPune ? BR_PUNE : t.branchId;
  if (withPune) {
    await q(
      `insert into app.branch (id, tenant_id, organisation_id, code, name, created_by, updated_by)
       values ($1, $2, $3, 'PUN01', 'Pune', 'iso', 'iso')`,
      [BR_PUNE, t.tenantId, t.orgId],
    );
  }
  for (const [i, lender] of [`lnd_${s}_one`, `lnd_${s}_two`].entries()) {
    await q(
      `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, $3, 'NBFC', $4, $4)`,
      [lender, t.tenantId, i === 0 ? 'Synthetic Bank One' : 'Synthetic Finance Two', u],
    );
    await q(
      `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
       values ($1, $2, $3, 'Synthetic PL', 'PL', '{SALARIED}', false, 'ACTIVE', $4, $4)`,
      [`prd_${s}_${i}`, t.tenantId, lender, u],
    );
    await q(
      `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                             currency, tenure_min_months, tenure_max_months, created_by)
       values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 5000000, 'INR', 12, 60, $4)`,
      [`prv_${s}_${i}`, t.tenantId, `prd_${s}_${i}`, u],
    );
    await q(
      `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                                    status, created_by, updated_by)
       values ($1, $2, $3, $4, $5, daterange('2026-01-01', '2027-12-31'), array['PL'], 'ACTIVE', $6, $6)`,
      [`emp_${s}_${i}`, t.tenantId, t.orgId, lender, `DSA_${s.toUpperCase()}_${i}`, u],
    );
  }
  for (let i = 1; i <= 8; i++) {
    const cust = `cust_${s}_${i}`;
    await q(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', $3, $4, $5, $5)`,
      [cust, t.tenantId, `Synthetic Borrower ${i}`, t.branchId, u],
    );
    await q(
      `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by)
       values ($1, $2, $3, 'MOBILE', $4, decode(md5($1), 'hex'), true, $5),
              ($6, $2, $3, 'EMAIL', $7, decode(md5($6), 'hex'), true, $5)`,
      [`ccp_${s}_m${i}`, t.tenantId, cust, RAW_MOBILE, u, `ccp_${s}_e${i}`, RAW_EMAIL],
    );
  }
  // app, branch, status, created, requested, history [status, at]
  const apps: Array<[number, string, string, string, number, Array<[string, string]>]> = [
    [
      1,
      t.branchId,
      'UNDER_REVIEW',
      '2026-11-05T05:00:00Z',
      300000,
      [
        ['DRAFT', '2026-11-05T05:00:00Z'],
        ['DOCUMENTS_PENDING', '2026-11-06T05:00:00Z'],
        ['UNDER_REVIEW', '2026-11-10T05:00:00Z'],
      ],
    ],
    [
      2,
      pune,
      'SANCTIONED',
      '2026-11-08T05:00:00Z',
      500000,
      [
        ['DRAFT', '2026-11-08T05:00:00Z'],
        ['SUBMITTED', '2026-11-12T05:00:00Z'],
        ['SANCTIONED', '2026-11-20T05:00:00Z'],
      ],
    ],
    [
      3,
      t.branchId,
      'SANCTIONED',
      '2026-11-09T05:00:00Z',
      450000,
      [
        ['DRAFT', '2026-11-09T05:00:00Z'],
        ['SANCTIONED', '2026-11-21T05:00:00Z'],
      ],
    ],
    [
      4,
      t.branchId,
      'DISBURSED',
      '2026-11-02T05:00:00Z',
      250000,
      [
        ['DRAFT', '2026-11-02T05:00:00Z'],
        ['DISBURSED', '2026-11-25T05:00:00Z'],
      ],
    ],
    [
      5,
      pune,
      'REJECTED',
      '2026-11-03T05:00:00Z',
      200000,
      [
        ['DRAFT', '2026-11-03T05:00:00Z'],
        ['REJECTED', '2026-11-15T05:00:00Z'],
      ],
    ],
    [
      6,
      t.branchId,
      'REJECTED',
      '2026-11-04T05:00:00Z',
      150000,
      [
        ['DRAFT', '2026-11-04T05:00:00Z'],
        ['REJECTED', '2026-11-18T05:00:00Z'],
      ],
    ],
    // October: outside the seeded month (a stage that starts 31 Oct 20:00 IST = 14:30Z is still October in IST).
    [
      7,
      t.branchId,
      'UNDER_REVIEW',
      '2026-10-10T05:00:00Z',
      100000,
      [
        ['DRAFT', '2026-10-10T05:00:00Z'],
        ['UNDER_REVIEW', '2026-10-31T14:30:00Z'],
      ],
    ],
  ];
  for (const [n, branch, status, created, amount, history] of apps) {
    const app = `app_${s}_${n}`;
    await q(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id, requested_amount,
                                         applicant_type, status, sales_owner_id, created_at, created_by, updated_by)
       values ($1, $2, $3, $4, 'PL', $5, $6, 'SALARIED', $7, $8, $9, $8, $8)`,
      [app, t.tenantId, branch, `cust_${s}_${n}`, `prv_${s}_0`, amount, status, u, created],
    );
    let prev: string | null = null;
    for (const [k, [to, at]] of history.entries()) {
      await q(
        `insert into app.application_status_history (id, tenant_id, application_id, from_status, to_status, transition_code, actor, occurred_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [`ash_${s}_${n}_${k}`, t.tenantId, app, prev, to, k === 0 ? 'CREATE' : 'T-APP-02', u, at],
      );
      prev = to;
    }
  }
  const lcase = async (
    id: string,
    app: number,
    lenderIdx: number,
    attempt: number,
    status: string,
    decline: string | null,
    at: string,
  ) =>
    q(
      `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status,
                                    submission_channel, submitted_at, last_status_at, decline_reason_code, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'PORTAL', '2026-11-12T05:00:00Z', $9, $10, $11, $11)`,
      [
        id,
        t.tenantId,
        `app_${s}_${app}`,
        [`lnd_${s}_one`, `lnd_${s}_two`][lenderIdx],
        `prv_${s}_${lenderIdx}`,
        `emp_${s}_${lenderIdx}`,
        attempt,
        status,
        at,
        decline,
        u,
      ],
    );
  await lcase(`lc_${s}_2`, 2, 0, 1, 'SANCTIONED', null, '2026-11-20T05:00:00Z');
  await lcase(`lc_${s}_3`, 3, 1, 1, 'SANCTIONED', null, '2026-11-21T05:00:00Z');
  await lcase(`lc_${s}_4`, 4, 0, 1, 'DISBURSED', null, '2026-11-25T05:00:00Z');
  await lcase(`lc_${s}_5`, 5, 0, 1, 'REJECTED', 'POLICY', '2026-11-15T05:00:00Z');
  await lcase(`lc_${s}_6a`, 6, 0, 1, 'REJECTED', 'POLICY', '2026-11-12T05:00:00Z');
  await lcase(`lc_${s}_6b`, 6, 1, 2, 'REJECTED', 'INCOME', '2026-11-18T05:00:00Z');
  const sanction = async (id: string, lc: string, amount: number, date: string) =>
    q(
      `insert into app.sanction (id, tenant_id, lender_case_id, version, amount, tenure_months, rate_value, rate_type, sanction_date,
                                 valid_until, created_by, updated_by)
       values ($1, $2, $3, 1, $4, 36, 12.5, 'FIXED', $5, '2027-02-28', $6, $6)`,
      [id, t.tenantId, lc, amount, date, u],
    );
  await sanction(`san_${s}_2`, `lc_${s}_2`, 500000, '2026-11-20');
  await sanction(`san_${s}_3`, `lc_${s}_3`, 400000, '2026-11-21');
  await sanction(`san_${s}_4`, `lc_${s}_4`, 250000, '2026-11-24');
  const tranche = async (id: string, san: string, no: number, amount: number, status: string) =>
    q(
      `insert into app.disbursement_tranche (id, tenant_id, sanction_id, tranche_no, amount, disbursed_on, status, recorded_by,
                                             verified_by, verified_at, voided_by, void_reason, created_by, updated_by)
       values ($1, $2, $3, $4, $5, '2026-11-26', $6, $7, $8, $9, $10, $11, $7, $7)`,
      [
        id,
        t.tenantId,
        san,
        no,
        amount,
        status,
        u,
        status === 'VERIFIED' ? t.userIds[1] : null,
        status === 'VERIFIED' ? '2026-11-26T05:00:00Z' : null,
        status === 'VOIDED' ? t.userIds[1] : null,
        status === 'VOIDED' ? 'Synthetic void' : null,
      ],
    );
  await tranche(`dt_${s}_2`, `san_${s}_2`, 1, 200000, 'RECORDED');
  await tranche(`dt_${s}_3a`, `san_${s}_3`, 1, 100000, 'VERIFIED');
  await tranche(`dt_${s}_3b`, `san_${s}_3`, 2, 50000, 'VOIDED');
  await tranche(`dt_${s}_4`, `san_${s}_4`, 1, 250000, 'RECORDED');

  await q(
    `insert into app.reason_master (id, tenant_id, reason_type, code, label, sort_order, created_by, updated_by)
     values ($1, $2, 'NOT_INTERESTED', 'RATE_TOO_HIGH', 'Rate too high', 10, $3, $3),
            ($4, $2, 'DISQUALIFIED', 'LOW_CIBIL', 'Low CIBIL score', 10, $3, $3),
            ($5, $2, 'LENDER_REJECT', 'POLICY', 'Tenant: outside policy', 10, $3, $3)`,
    [rsnId(s, 1), t.tenantId, u, rsnId(s, 2), rsnId(s, 3)],
  );
  // lead, branch, state, enquiry, reason, created, decided [state, at]
  const leads: Array<
    [number, string, string, string | null, string | null, string, [string, string] | null]
  > = [
    [
      1,
      t.branchId,
      'QUALIFIED',
      'INTERESTED',
      null,
      '2026-11-02T05:00:00Z',
      ['QUALIFIED', '2026-11-03T05:00:00Z'],
    ],
    [
      2,
      t.branchId,
      'DISQUALIFIED',
      null,
      rsnId(s, 2),
      '2026-11-04T05:00:00Z',
      ['DISQUALIFIED', '2026-11-05T05:00:00Z'],
    ],
    [3, pune, 'CONTACT_ATTEMPTED', 'NOT_INTERESTED', rsnId(s, 1), '2026-11-06T05:00:00Z', null],
    [
      4,
      t.branchId,
      'CONVERTED',
      'INTERESTED',
      null,
      '2026-11-07T05:00:00Z',
      ['QUALIFIED', '2026-11-08T05:00:00Z'],
    ],
    [5, pune, 'NEW', null, null, '2026-11-09T05:00:00Z', null],
    [6, t.branchId, 'NEW', null, null, '2026-10-20T05:00:00Z', null],
  ];
  for (const [n, branch, state, enquiry, reason, created, decided] of leads) {
    const id = `lead_${s}_${n}`;
    const converted = state === 'CONVERTED';
    await q(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, email, product_category, source, state,
                             disqualification_reason, qual_applicant_type, qual_requested_amount, owner_user_id, customer_id,
                             application_id, enquiry_outcome, reason_id, created_at, created_by, updated_by)
       values ($1, $2, $3, $4, $5, decode(md5($1), 'hex'), $6, 'PL', 'WEBSITE', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $11, $11)`,
      [
        id,
        t.tenantId,
        branch,
        `Synthetic Lead ${n}`,
        RAW_MOBILE,
        RAW_EMAIL,
        state,
        state === 'DISQUALIFIED' ? 'NOT_ELIGIBLE' : null,
        state === 'QUALIFIED' || converted ? 'SALARIED' : null,
        state === 'QUALIFIED' || converted ? 300000 : null,
        u,
        converted ? `cust_${s}_1` : null,
        converted ? `app_${s}_1` : null,
        enquiry,
        reason,
        created,
      ],
    );
    if (decided) {
      await q(
        `insert into app.lead_status_history (id, tenant_id, lead_id, from_state, to_state, transition_code, actor, occurred_at)
         values ($1, $2, $3, 'NEW', $4, 'T-LEAD-03', $5, $6)`,
        [`lsh_${s}_${n}`, t.tenantId, id, decided[0], u, decided[1]],
      );
    }
  }
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedTenant(env.A, 'a', true);
  await seedTenant(env.B, 'b', false);
}, 300_000);
afterAll(async () => {
  await env?.stop();
});

const owner = () => env.appAs(env.A, MIS_CODES);

describe('TEST-RPT-MIS-INT each extract equals a direct query for the seeded month', () => {
  it('TEST-RPT-MIS-INT-01 raw-data MIS: one row per stage started in November (IST), with its end and user', async () => {
    const { rows: csv } = await extract(owner(), 'RPT_MIS_RAW', NOV);
    const direct = await rows<{ id: string }>(
      `select h.id from app.application_status_history h
        where h.tenant_id = $1 and h.occurred_at >= '2026-10-31T18:30:00Z' and h.occurred_at < '2026-11-30T18:30:00Z'`,
      [env.A.tenantId],
    );
    expect(csv).toHaveLength(direct.length);
    expect(csv).toHaveLength(14);
    const app1 = csv.filter((r) => r['Application ID'] === 'app_a_1');
    expect(app1.map((r) => [r.Stage, r['Stage start (UTC)'], r['Stage end (UTC)']])).toEqual([
      ['DRAFT', '2026-11-05T05:00:00.000Z', '2026-11-06T05:00:00.000Z'],
      ['DOCUMENTS_PENDING', '2026-11-06T05:00:00.000Z', '2026-11-10T05:00:00.000Z'],
      ['UNDER_REVIEW', '2026-11-10T05:00:00.000Z', ''],
    ]);
    expect(app1[1]!['Days in stage']).toBe('4.00');
    expect(app1[0]!['Moved into stage by']).toBe('User 0');
    expect(csv.some((r) => r['Application ID']?.startsWith('app_b_'))).toBe(false);
    // Lender filter: only applications with a case at that lender.
    const { rows: two } = await extract(owner(), 'RPT_MIS_RAW', `${NOV}&lenderId=lnd_a_two`);
    expect(new Set(two.map((r) => r['Application ID']))).toEqual(new Set(['app_a_3', 'app_a_6']));
  });

  it('TEST-RPT-MIS-INT-02 WIP: open applications created in the month, mobile and email masked', async () => {
    const { raw, rows: csv } = await extract(owner(), 'RPT_WIP', NOV);
    const direct = await rows<{ id: string }>(
      `select id from app.loan_application
        where tenant_id = $1 and status not in ('DISBURSED','CLOSED','REJECTED','WITHDRAWN','CANCELLED')
          and created_at >= '2026-10-31T18:30:00Z' and created_at < '2026-11-30T18:30:00Z' order by id`,
      [env.A.tenantId],
    );
    expect(csv.map((r) => r['Application ID'])).toEqual(direct.map((d) => d.id));
    expect(direct.map((d) => d.id)).toEqual(['app_a_1', 'app_a_2', 'app_a_3']);
    expect(csv[0]!['Mobile (masked)']).toBe('91 ****** 0001');
    expect(csv[0]!['Email (masked)']).toBe('s***r@example.com');
    expect(raw).not.toContain(RAW_MOBILE);
    expect(raw).not.toContain('9876500001');
    expect(raw).not.toContain(RAW_EMAIL);
    const app2 = csv.find((r) => r['Application ID'] === 'app_a_2')!;
    expect([app2['Branch'], app2['Lender (latest case)'], app2['Lender case status']]).toEqual([
      'Pune',
      'Synthetic Bank One',
      'SANCTIONED',
    ]);
    // Without a period: every open application, the October one too.
    const { rows: all } = await extract(owner(), 'RPT_WIP');
    expect(all.map((r) => r['Application ID'])).toEqual(['app_a_1', 'app_a_2', 'app_a_3', 'app_a_7']);
  });

  it('TEST-RPT-MIS-INT-03 SUD: active sanctions with money still to disburse; totals equal the direct query', async () => {
    const { raw, rows: csv } = await extract(owner(), 'RPT_SUD', NOV);
    const [direct] = await rows<{ n: number; pending: string }>(
      `select count(*)::int as n, sum(s.amount - coalesce(d.amt, 0))::numeric(18,2)::text as pending
         from app.sanction s
         join app.lender_case lc on lc.id = s.lender_case_id
         left join lateral (select sum(amount) amt from app.disbursement_tranche t
                             where t.sanction_id = s.id and t.status in ('RECORDED','VERIFIED')) d on true
        where s.tenant_id = $1 and s.status = 'ACTIVE' and lc.status in ('SANCTIONED','PARTIALLY_DISBURSED')
          and s.amount > coalesce(d.amt, 0) and s.sanction_date between '2026-11-01' and '2026-11-30'`,
      [env.A.tenantId],
    );
    expect(csv).toHaveLength(direct!.n);
    const total = csv.reduce((n, r) => n + Number(r['Undisbursed (INR)']), 0);
    expect(total.toFixed(2)).toBe(direct!.pending);
    expect(direct!.pending).toBe('600000.00');
    const s3 = csv.find((r) => r['Sanction ID'] === 'san_a_3')!;
    // The voided tranche does not count as disbursed.
    expect([
      s3['Sanctioned (INR)'],
      s3['Disbursed (INR)'],
      s3['Undisbursed (INR)'],
      s3['Sanction date'],
    ]).toEqual(['400000.00', '100000.00', '300000.00', '2026-11-21']);
    expect(raw).not.toContain(RAW_MOBILE);
  });

  it('TEST-RPT-MIS-INT-04 Go/No-Go: the decision and reason per lead created in the month', async () => {
    const { raw, rows: csv } = await extract(owner(), 'RPT_GO_NO_GO', NOV);
    expect(
      csv.map((r) => [r['Lead ID'], r.Decision, r['Reason code'], r.Reason, r.Converted, r['Decided (UTC)']]),
    ).toEqual([
      ['lead_a_1', 'GO', '', '', 'N', '2026-11-03T05:00:00.000Z'],
      ['lead_a_2', 'NO_GO', 'LOW_CIBIL', 'Low CIBIL score', 'N', '2026-11-05T05:00:00.000Z'],
      ['lead_a_3', 'NO_GO', 'RATE_TOO_HIGH', 'Rate too high', 'N', ''],
      ['lead_a_4', 'GO', '', '', 'Y', '2026-11-08T05:00:00.000Z'],
      ['lead_a_5', 'PENDING', '', '', 'N', ''],
    ]);
    const [direct] = await rows<{ n: number }>(
      `select count(*)::int n from app.lead where tenant_id = $1 and state <> 'MERGED'
          and created_at >= '2026-10-31T18:30:00Z' and created_at < '2026-11-30T18:30:00Z'`,
      [env.A.tenantId],
    );
    expect(csv).toHaveLength(direct!.n);
    expect(raw).not.toContain(RAW_MOBILE);
    expect(raw).not.toContain(RAW_EMAIL);
  });

  it('TEST-RPT-MIS-INT-05 reject reasons: counted by lender and reason, with the tenant label when it has one', async () => {
    const { rows: csv } = await extract(owner(), 'RPT_REJECT_REASONS', NOV);
    expect(
      csv.map((r) => [
        r.Lender,
        r['Reason code'],
        r.Reason,
        r['Rejected cases'],
        r['Share of lender rejections (%)'],
        r['Requested amount (INR)'],
      ]),
    ).toEqual([
      ['Synthetic Bank One', 'POLICY', 'Tenant: outside policy', '2', '100.0', '350000.00'],
      ['Synthetic Finance Two', 'INCOME', 'Income not sufficient or not verified', '1', '100.0', '150000.00'],
    ]);
    const [direct] = await rows<{ n: number }>(
      `select count(*)::int n from app.lender_case where tenant_id = $1 and status = 'REJECTED'
          and last_status_at >= '2026-10-31T18:30:00Z' and last_status_at < '2026-11-30T18:30:00Z'`,
      [env.A.tenantId],
    );
    expect(csv.reduce((n, r) => n + Number(r['Rejected cases']), 0)).toBe(direct!.n);
  });
});

describe('TEST-RPT-MIS-INT scope, audit and volume', () => {
  it('TEST-RPT-MIS-INT-06 a branch manager sees only their branch, and another branch is refused', async () => {
    const app = branchManagerApp();
    const { rows: wip } = await extract(app, 'RPT_WIP', NOV);
    expect(wip.map((r) => r['Application ID'])).toEqual(['app_a_1', 'app_a_3']);
    const { rows: go } = await extract(app, 'RPT_GO_NO_GO', NOV);
    expect(go.map((r) => r['Lead ID'])).toEqual(['lead_a_1', 'lead_a_2', 'lead_a_4']);
    const { rows: rej } = await extract(app, 'RPT_REJECT_REASONS', NOV);
    expect(rej.map((r) => [r['Reason code'], r['Rejected cases']])).toEqual([
      ['POLICY', '1'],
      ['INCOME', '1'],
    ]);
    await extract(app, 'RPT_SUD', `branchId=${BR_PUNE}`, 403);
  });

  it('TEST-RPT-MIS-INT-07 every extract is audited with the filter used and the scope applied', async () => {
    const before = await rows<{ n: number }>(
      `select count(*)::int n from app.audit_event where action = 'report.extracted'`,
    );
    await extract(branchManagerApp(), 'RPT_SUD', `${NOV}&lenderId=lnd_a_one`);
    const audit = await rows<{ actor_id: string; entity_id: string; after: any; tenant_id: string }>(
      `select * from app.audit_event where action = 'report.extracted' order by seq desc limit 1`,
    );
    const after = await rows<{ n: number }>(
      `select count(*)::int n from app.audit_event where action = 'report.extracted'`,
    );
    expect(after[0]!.n).toBe(before[0]!.n + 1);
    const row = audit[0]!;
    expect(row.tenant_id).toBe(env.A.tenantId);
    expect(row.entity_id).toBe('RPT_SUD');
    const payload = typeof row.after === 'string' ? JSON.parse(row.after) : row.after;
    expect(payload).toMatchObject({
      reportCode: 'RPT_SUD',
      channel: 'DOWNLOAD',
      filters: { from: '2026-11-01', to: '2026-11-30', lenderId: 'lnd_a_one' },
      scope: { branchIds: [env.A.branchId], ownRecordsOnly: false },
    });
    expect(JSON.stringify(payload)).not.toContain('9876500001');
  });

  it('TEST-RPT-MIS-INT-08 50,000 stage rows stream without a timeout', async () => {
    await env.admin.query(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id, requested_amount,
                                         applicant_type, status, sales_owner_id, created_at, created_by, updated_by)
       values ('app_a_bulk', $1, $2, 'cust_a_8', 'PL', 'prv_a_0', 100000, 'SALARIED', 'UNDER_REVIEW', $3, '2026-09-01T00:00:00Z', $3, $3)`,
      [env.A.tenantId, env.A.branchId, env.A.userIds[0]],
    );
    await env.admin.query(
      `insert into app.application_status_history (id, tenant_id, application_id, from_status, to_status, transition_code, actor, occurred_at)
       select 'ash_bulk_' || lpad(g::text, 6, '0'), $1, 'app_a_bulk', 'DOCUMENTS_PENDING', 'UNDER_REVIEW', 'T-APP-02', $2,
              timestamptz '2026-09-01T00:00:00Z' + make_interval(secs => g)
         from generate_series(1, 50000) g`,
      [env.A.tenantId, env.A.userIds[0]],
    );
    // A live database has planner statistics (autovacuum); a freshly bulk-loaded test table does not, and without them the
    // next-stage lookup is planned as a scan per row (about 20 s instead of 3 s).
    await env.admin.query('analyze app.application_status_history');
    // Timed on the HTTP response alone; parsing the CSV afterwards is the test's own cost.
    const started = Date.now();
    const res = await request(owner())
      .get('/v1/reports/RPT_MIS_RAW/extract?from=2026-09-01&to=2026-09-30')
      .buffer(true)
      .parse(textParser as never)
      .expect(200);
    expect(Date.now() - started).toBeLessThan(20_000);
    const lines = (res.body as string).split(CRLF).filter((l) => l !== '');
    expect(lines).toHaveLength(50_001);
    const [first, second] = parseCsv(lines.slice(0, 3).join(CRLF));
    expect(first!['Stage end (UTC)']).toBe(second!['Stage start (UTC)']);
  }, 120_000);
});

describe('TEST-RPT-MIS-INT scheduled delivery', () => {
  it('TEST-RPT-MIS-INT-09 SUD weekly to two emails: booked for Monday 09:00 IST, delivered with a CSV that matches the query', async () => {
    const created = await request(env.appAs(env.A, [...MIS_CODES, 'report.schedule']))
      .post('/v1/report-schedules')
      .send({
        reportCode: 'RPT_SUD',
        frequency: 'WEEKLY',
        recipientEmails: ['owner@example.com', 'auditor@example.com'],
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.filters).toEqual({});
    const nextRun = new Date(created.body.nextRunAt);
    expect(nextRun.getUTCDay()).toBe(1);
    expect(nextRun.toISOString().slice(11)).toBe('03:30:00.000Z');

    const [job] = await rows<{ payload: Record<string, unknown>; run_at: Date }>(
      `select payload, run_at from app.job_queue where tenant_id = $1 and job_type = $2`,
      [env.A.tenantId, REPORT_SCHEDULE_JOB],
    );
    expect(job!.payload.scheduleId).toBe(created.body.id);
    expect(new Date(job!.run_at).toISOString()).toBe(nextRun.toISOString());

    const sent: EmailSend[] = [];
    const channelPort: ChannelProviderPort = {
      isConfigured: async () => true,
      sendSms: async () => ({ kind: 'NOT_SENT', provider: null, reason: 'NO_ACTIVE_CONNECTION' }),
      sendEmail: async (_tx, _ctx, req) => {
        sent.push(req);
        return {
          kind: 'ACCEPTED',
          provider: 'MOCK',
          providerMessageId: `msg_${sent.length}`,
          status: 'SENT',
        };
      },
    };
    const service: RequestContext = {
      principal: {
        kind: 'SERVICE',
        id: 'SYSTEM:test',
        tenantId: env.A.tenantId,
        primaryBranchId: null,
        managedTeamMemberIds: [],
        queueIds: [],
        grants: [],
        authTime: null,
      },
      correlationId: 'corr_mis_sched',
      now: nextRun,
    };
    const outcome = await env.deps.txRunner.withTenantTx(service, (tx) =>
      deliverMisSchedule(tx, env.A.tenantId, job!.payload, { ...env.deps, channelPort }, nextRun),
    );
    expect(outcome).toMatchObject({ delivered: true, rowCount: 2, accepted: 2 });
    expect(sent.map((m) => m.to)).toEqual(['owner@example.com', 'auditor@example.com']);
    const csv = parseCsv(Buffer.from(sent[0]!.attachments![0]!.contentBase64, 'base64').toString('utf8'));
    expect(csv.reduce((n, r) => n + Number(r['Undisbursed (INR)']), 0).toFixed(2)).toBe('600000.00');
    expect(sent[0]!.body).not.toContain(RAW_MOBILE);
    expect(sent[0]!.correlationId).not.toBe(sent[1]!.correlationId);

    // The same job again does nothing (one email per run); the next one is booked a week later.
    const again = await env.deps.txRunner.withTenantTx(service, (tx) =>
      deliverMisSchedule(tx, env.A.tenantId, job!.payload, { ...env.deps, channelPort }, nextRun),
    );
    expect(again).toEqual({ delivered: false, reason: 'STALE' });
    const [sched] = await rows<{ next_run_at: Date; last_run_at: Date }>(
      `select * from app.report_schedule where id = $1`,
      [created.body.id],
    );
    expect(new Date(sched!.next_run_at).getTime() - nextRun.getTime()).toBe(7 * 86_400_000);
    const jobs = await rows(`select 1 from app.job_queue where tenant_id = $1 and job_type = $2`, [
      env.A.tenantId,
      REPORT_SCHEDULE_JOB,
    ]);
    expect(jobs).toHaveLength(2);
    const delivered = await rows<{ after: any }>(
      `select after from app.audit_event where action = 'report.delivered'`,
    );
    expect(JSON.stringify(delivered[0]!.after)).not.toContain('owner@example.com');
  });

  it('TEST-RPT-MIS-INT-10 a schedule cannot ask for a branch outside its creator’s scope or a filter the report lacks', async () => {
    const res = await request(branchManagerApp(['report.schedule']))
      .post('/v1/report-schedules')
      .send({
        reportCode: 'RPT_SUD',
        frequency: 'WEEKLY',
        recipientEmails: ['bm@example.com'],
        filters: { branchId: BR_PUNE },
      });
    expect(res.status).toBe(403);
    const lender = await request(env.appAs(env.A, [...MIS_CODES, 'report.schedule']))
      .post('/v1/report-schedules')
      .send({
        reportCode: 'RPT_GO_NO_GO',
        frequency: 'DAILY',
        recipientEmails: ['o@example.com'],
        filters: { lenderId: 'lnd_a_one' },
      });
    expect(lender.status).toBe(422);
  });
});

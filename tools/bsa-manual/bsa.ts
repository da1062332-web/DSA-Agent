// P4-15 bank-statement analysis — local manual test helper. LOCAL ONLY (refuses a non-loopback database). Synthetic data only.
//
//   npx tsx tools/bsa-manual/bsa.ts setup                 # connection + CLEAN bank-statement document on the test application
//   npx tsx tools/bsa-manual/bsa.ts config '{"pollResult":"FAILED"}'   # set the mock's test switches ({} = normal)
//   npx tsx tools/bsa-manual/bsa.ts status                # latest analyses, audit actions, PII checks
//   npx tsx tools/bsa-manual/bsa.ts poll-now              # make queued BANK_ANALYSIS_POLL jobs due now (skip the 1-minute wait)
//   npx tsx tools/bsa-manual/bsa.ts webhook               # signed webhook checks: valid, duplicate, bad signature, stale, garbled
//   npx tsx tools/bsa-manual/bsa.ts consent [email]       # record the consent via the API (web form lacks this purpose)
//   npx tsx tools/bsa-manual/bsa.ts revoke-consent       # withdraw the customer's BANK_STATEMENT_ANALYSIS consent
//
// Env: DATABASE_URL (default local stack), API_URL (default http://localhost:3100), BSA_APP (default app_alpha_007).
import crypto from 'node:crypto';
import pg from 'pg';
import { buildMockWebhook } from '../../apps/api/src/modules/integrations/providers/mock-banking-adapter';

const url = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54322/postgres';
const API = process.env.API_URL ?? 'http://localhost:3100';
const TENANT = 'ten_alpha';
const APP = process.env.BSA_APP ?? 'app_alpha_007';
const USER = 'usr_alpha_loanops';
const CONN = 'itc_bsa_local';
const CPI = 'cpi_bsa_local';

if (!/^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i.test(new URL(url).hostname)) throw new Error('Refusing: DATABASE_URL is not local');

const db = new pg.Client({ connectionString: url });

async function setup(): Promise<void> {
  await db.query(
    `insert into app.integration_connection (id, tenant_id, provider, capability, environment, credential_ref, config, status, created_by, updated_by)
     values ($1, $2, 'MOCK_BANKING', 'BANKING.ANALYSE', 'SANDBOX', $3, '{}'::jsonb, 'ACTIVE', $4, $4)
     on conflict (id) do update set config = '{}'::jsonb, status = 'ACTIVE'`,
    [CONN, TENANT, `vault://tenants/${TENANT}/sandbox/mock_banking/credentials`, USER],
  );
  const { rows } = await db.query<{ customer_id: string }>(`select customer_id from app.loan_application where id = $1`, [APP]);
  if (!rows[0]) throw new Error(`application ${APP} not found`);
  await db.query(
    `insert into app.document (id, tenant_id, owner_type, owner_id, application_id, document_type_code, created_by, updated_by)
     values ('doc_bsa_t1', $1, 'APPLICATION', $2, $2, 'BANK_STATEMENT', $3, $3) on conflict (id) do nothing`,
    [TENANT, APP, USER],
  );
  await db.query(
    `insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes, detected_mime, scan_status, uploaded_by, uploaded_via)
     values ('dvr_bsat1', $1, 'doc_bsa_t1', 1, 'k/t1', 'hdfc-may-oct.pdf', repeat('a',64), 1024, 'application/pdf', 'CLEAN', $2, 'STAFF')
     on conflict (id) do nothing`,
    [TENANT, USER],
  );
  // The Banking picker lists only documents attached to a BANK_STATEMENT checklist item, as an upload against that item does.
  const chk = await db.query<{ id: string }>(
    `select id from app.checklist_item where application_id = $1 and document_type_code = 'BANK_STATEMENT' order by ordinal limit 1`,
    [APP],
  );
  if (!chk.rows[0]) throw new Error(`${APP} has no BANK_STATEMENT checklist item`);
  // The demo seed's version ids (dv_…) do not match the API's id format (dvr_…), so a seeded statement on the item is detached
  // and replaced by this script's own document.
  const docId = 'doc_bsa_t1';
  await db.query(`update app.document set checklist_item_id = null where checklist_item_id = $1 and id <> $2`, [chk.rows[0].id, docId]);
  await db.query(`update app.document set current_version_id = 'dvr_bsat1', checklist_item_id = $1 where id = $2`, [
    chk.rows[0].id,
    docId,
  ]);
  // An upload sets the item's document_id (documents.ts); the demo seed leaves it empty.
  await db.query(`update app.checklist_item set document_id = $1, status = 'SUBMITTED' where id = $2`, [docId, chk.rows[0].id]);
  console.log(`checklist item ${chk.rows[0].id} -> document ${docId}`);
  console.log(`setup done: connection ${CONN}, document doc_bsa_t1 on ${APP} (customer ${rows[0].customer_id})`);
}

async function setConfig(json: string): Promise<void> {
  JSON.parse(json);
  await db.query(`update app.integration_connection set config = $1::jsonb where id = $2`, [json, CONN]);
  console.log(`config = ${json}`);
}

async function status(): Promise<void> {
  const a = await db.query(
    `select id, status, failure_code, avg_balance_paise, bounce_count, account_last4, report_document_id, created_at
       from app.bank_statement_analysis where tenant_id = $1 order by created_at desc limit 5`,
    [TENANT],
  );
  console.table(a.rows);
  const e = await db.query(
    `select action, occurred_at from app.audit_event where action like 'bank_analysis.%' order by occurred_at desc limit 10`,
  );
  console.table(e.rows);
  // The mock's synthetic full account number must appear nowhere.
  const leak = await db.query(
    `select (select count(*) from app.audit_event a where row_to_json(a)::text like '%000011114567%')::int as audit,
            (select count(*) from app.outbox_event where payload::text like '%000011114567%')::int as outbox,
            (select count(*) from app.bank_statement_analysis where row_to_json(bank_statement_analysis)::text like '%000011114567%')::int as analysis`,
  );
  console.log('full account number occurrences (must all be 0):', leak.rows[0]);
}

async function pollNow(): Promise<void> {
  const r = await db.query(
    `update app.job_queue set run_at = now() where job_type = 'BANK_ANALYSIS_POLL' and status = 'PENDING' returning id`,
  );
  console.log(`made ${r.rowCount} poll job(s) due now`);
}

async function revokeConsent(): Promise<void> {
  const r = await db.query(
    `update app.consent_record c set status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by = $3, withdrawal_reason = 'manual test'
       from app.loan_application a
      where a.id = $1 and a.tenant_id = $2 and c.subject_id = a.customer_id and c.purpose = 'BANK_STATEMENT_ANALYSIS' and c.status = 'ACTIVE'`,
    [APP, TENANT, USER],
  );
  console.log(`withdrew ${r.rowCount} consent(s)`);
}

/** A local test-login token (API with TEST_AUTH_ENABLED, code 000000). */
async function tokenFor(email: string): Promise<string> {
  const res = await fetch(`${API}/public/v1/auth/test-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp: '000000' }),
  });
  const body = (await res.json()) as { data?: { access_token?: string } };
  const t = body.data?.access_token;
  if (!res.ok || !t) throw new Error(`test login failed for ${email}: ${res.status}`);
  return t;
}

/** Record the BANK_STATEMENT_ANALYSIS consent through the API (the web consent form does not offer this purpose). */
async function consent(email = 'owner@alpha.example.com'): Promise<void> {
  const { rows } = await db.query<{ customer_id: string }>(`select customer_id from app.loan_application where id = $1`, [APP]);
  const res = await fetch(`${API}/v1/customers/${rows[0]!.customer_id}/consents`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await tokenFor(email)}`,
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify({ purpose: 'BANK_STATEMENT_ANALYSIS', noticeVersion: 'BSA-2026.11', channel: 'IN_PERSON' }),
  });
  console.log(`record consent as ${email} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
}

async function post(raw: string, headers: Record<string, string>): Promise<string> {
  const res = await fetch(`${API}/public/v1/webhooks/mock_banking/${CPI}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: raw,
  });
  return `${res.status} ${(await res.text()).slice(0, 200)}`;
}

async function webhook(): Promise<void> {
  const secret = crypto.randomBytes(32).toString('hex'); // synthetic, per run, never stored outside the local DB
  await db.query(
    `insert into app.public_entry_index (connection_path_id, tenant_id, provider, connection_id, signing_secret)
     values ($1, $2, 'mock_banking', $3, $4)
     on conflict (connection_path_id) do update set signing_secret = excluded.signing_secret`,
    [CPI, TENANT, CONN, secret],
  );
  const { rows } = await db.query<{ vendor_reference: string; status: string }>(
    `select vendor_reference, status from app.bank_statement_analysis where tenant_id = $1 order by created_at desc limit 1`,
    [TENANT],
  );
  const ref = rows[0]?.vendor_reference ?? 'mock_ref_unknown';
  console.log(`latest analysis: ${ref} (${rows[0]?.status ?? 'none'})`);
  const report = {
    reference: ref,
    state: 'DONE',
    report: {
      accountNumber: '000011114567',
      from: '2026-05-01',
      to: '2026-10-31',
      averageBalance: '42300.00',
      averageSalary: '85000.00',
      emiDebits: '12500.00',
      bounces: 3,
      cashDepositPercent: 7.5,
    },
  };
  const ok = buildMockWebhook(secret, report, new Date());
  console.log('valid            ->', await post(ok.raw, ok.headers));
  console.log('duplicate id     ->', await post(ok.raw, ok.headers));
  const bad = buildMockWebhook(secret, report, new Date());
  console.log('bad signature    ->', await post(bad.raw, { ...bad.headers, 'X-Webhook-Signature': 'v1=' + '0'.repeat(64) }));
  const stale = buildMockWebhook(secret, report, new Date(Date.now() - 6 * 60_000));
  console.log('stale timestamp  ->', await post(stale.raw, stale.headers));
  const garbled = buildMockWebhook(secret, { reference: ref, state: 'DONE' }, new Date());
  console.log('garbled payload  ->', await post(garbled.raw, garbled.headers));
}

async function main(): Promise<void> {
  await db.connect();
  try {
    const [cmd, arg] = process.argv.slice(2);
    if (cmd === 'setup') await setup();
    else if (cmd === 'config') await setConfig(arg ?? '{}');
    else if (cmd === 'status') await status();
    else if (cmd === 'poll-now') await pollNow();
    else if (cmd === 'webhook') await webhook();
    else if (cmd === 'revoke-consent') await revokeConsent();
    else if (cmd === 'consent') await consent(arg);
    else throw new Error('usage: bsa.ts setup|config <json>|status|poll-now|webhook|revoke-consent');
  } finally {
    await db.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

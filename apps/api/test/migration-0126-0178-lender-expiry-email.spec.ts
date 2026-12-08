// Migrations 0126 (task F-03, a task may link to a lender) and 0178 (task F-05, lender status from email): static checks. No database: runs in
// `npm test`. The behaviour is covered against Postgres by empanelment-expiry.int.spec.ts and lender-email.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const read = (prefix: string) =>
  readFileSync(
    path.join(
      MIGRATIONS,
      readdirSync(MIGRATIONS).find((f) => f.startsWith(prefix))!,
    ),
    'utf8',
  );
const m126 = read('20261001000126_');
const m178 = read('20261001000178_');
const manifest = readFileSync(path.join(ROOT, 'supabase/MANIFEST.md'), 'utf8');
const lock = JSON.parse(readFileSync(path.join(ROOT, 'supabase/migrations.lock.json'), 'utf8')) as Record<
  string,
  string
>;

describe('migration 0126 task link to a lender (static)', () => {
  it('TEST-M126-01 task.linked_type gains LENDER and keeps the three record kinds', () => {
    expect(m126).toMatch(/ALTER TABLE task DROP CONSTRAINT IF EXISTS task_linked_type_check/);
    expect(m126).toMatch(/CHECK \(linked_type IN \('LEAD', 'LOAN_APPLICATION', 'LENDER_CASE', 'LENDER'\)\)/);
  });

  it('TEST-M126-02 the first nightly run is booked once per tenant, only where none is pending, and no grant changes', () => {
    expect(m126).toMatch(/'EMPANELMENT_EXPIRY'/);
    expect(m126).toMatch(/WHERE NOT EXISTS/);
    expect(m126).toMatch(/ON CONFLICT \(id\) DO NOTHING/);
    expect(m126).not.toMatch(/\bGRANT\b/);
  });
});

describe('migration 0178 lender status from email (static)', () => {
  it('TEST-M178-01 RLS on the three tables, and dsa_app may never delete', () => {
    for (const t of ['lender_email_inbox', 'lender_email_rule', 'inbound_lender_email']) {
      expect(m178).toContain(`CALL enable_tenant_rls('app.${t}')`);
    }
    expect(m178).toMatch(
      /GRANT SELECT, INSERT, UPDATE ON lender_email_inbox, lender_email_rule, inbound_lender_email TO dsa_app/,
    );
    expect(m178).not.toMatch(/GRANT[^;]*DELETE/i);
  });

  it('TEST-M178-02 the same message twice is one row, and an inbox keeps only a sealed secret', () => {
    expect(m178).toMatch(/UNIQUE \(tenant_id, message_id\)/);
    expect(m178).toMatch(/secret_sealed\s+text NOT NULL/);
    expect(m178).not.toMatch(/\bsigning_secret\b/);
  });

  it('TEST-M178-03 an email row has no column for the body, the subject or an address; the domain cannot hold an @', () => {
    const table = m178.slice(
      m178.indexOf('CREATE TABLE IF NOT EXISTS inbound_lender_email'),
      m178.indexOf('CREATE INDEX IF NOT EXISTS inbound_lender_email_queue_idx'),
    );
    expect(table).not.toMatch(/^\s+(body|text|html|subject|from_address|sender)\s/m);
    expect(table).toMatch(/sender_domain !~ '@'/);
  });

  it('TEST-M178-04 status words may only name the statuses an email can set, and the path resolver is SECURITY DEFINER', () => {
    expect(m178).toMatch(/NOT IN \('UNDER_PROCESSING', 'QUERY_RAISED', 'SANCTIONED', 'REJECTED'\)/);
    expect(m178).toMatch(/resolve_lender_email_inbox[\s\S]*SECURITY DEFINER/);
    expect(m178).toMatch(/REVOKE ALL ON FUNCTION resolve_lender_email_inbox\(text\) FROM PUBLIC/);
  });
});

describe('records', () => {
  it('TEST-M126-M178-REC both are in the manifest and the lock file, with verify and rollback scripts', () => {
    expect(manifest).toMatch(/\| M-126 \| `20261001000126_task_link_lender\.sql`/);
    expect(manifest).toMatch(/\| M-178 \| `20261001000178_lender_email_status\.sql`/);
    expect(lock['20261001000126_task_link_lender.sql']).toMatch(/^[0-9a-f]{64}$/);
    expect(lock['20261001000178_lender_email_status.sql']).toMatch(/^[0-9a-f]{64}$/);
    for (const n of ['0126', '0178']) {
      expect(readFileSync(path.join(ROOT, `tools/sql/${n}/verify.sql`), 'utf8')).toMatch(/PASS/);
      expect(readFileSync(path.join(ROOT, `tools/sql/${n}/rollback.sql`), 'utf8')).toMatch(
        /BEGIN;[\s\S]*COMMIT;/,
      );
    }
  });
});

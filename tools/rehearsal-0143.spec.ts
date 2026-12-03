import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0143 (P4-09 lender fee tracking). Static, like rehearsal-0142.spec.ts, so it runs in
 * `npm test` without Docker.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step; that the one rule
 * the task exists to respect — the DSA records a fee paid to the LENDER and never takes a payment itself — is
 * structural rather than a convention the application could forget; that a UTR cannot be stored in receipt_ref by
 * any route; and the verify rules that cost a failed dry run and a false failure on the hosted applies of 0140/0141.
 */
describe('Rehearsal for migration 0143: lender fee tracking', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000143_lender_fee_record.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0143/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0143/rollback.sql'), 'utf8');

  const COLUMNS = [
    'id',
    'tenant_id',
    'lender_case_id',
    'fee_type',
    'amount',
    'mode',
    'receipt_ref',
    'paid_on',
    'status',
    'notes',
    'lock_version',
  ] as const;

  /** Statement text only: a rule about SQL should not be satisfied or broken by a comment. */
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0143-01 creates lender_fee_record idempotently and names every column in verify', () => {
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS lender_fee_record');
    for (const column of COLUMNS) {
      expect(code(migrationSql)).toContain(column);
      expect(verifySql).toContain(column);
    }
  });

  it('TEST-MIG-0143-02 records the amount as exact rupees, never a float and never paise', () => {
    expect(migrationSql).toMatch(/amount\s+numeric\(18,2\) NOT NULL CHECK \(amount > 0\)/);
    // A float amount would make a fee read back differ from the one recorded.
    expect(code(migrationSql)).not.toMatch(/double precision|\bfloat\b|\breal\b/i);
    // Paise is for commission, which this system computes. A fee is recorded as the lender reported it.
    expect(code(migrationSql)).not.toMatch(/paise|bigint/i);
    expect(verifySql).toContain('numeric_scale = 2');
  });

  it('TEST-MIG-0143-03 creates only, and alters no table, column or row that existed before', () => {
    const sql = code(migrationSql);
    expect(sql).not.toMatch(/ALTER COLUMN/i);
    expect(sql).not.toMatch(/DROP COLUMN|DROP TABLE|DROP CONSTRAINT/i);
    expect(sql).not.toMatch(/\bUPDATE\s+\w+\s+SET\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    // lender_case is another task's table in the same lane; 0143 references it and never changes it.
    expect(sql).not.toMatch(/ALTER TABLE lender_case/i);
  });

  it('TEST-MIG-0143-04 makes the RBI rule structural: no column can hold a DSA-side money movement', () => {
    // A DSA must never collect, hold or route borrower loan money. The table therefore has no gateway reference, no
    // settlement column and no DSA-side receipt: only the lender's own.
    const sql = code(migrationSql);
    expect(sql).not.toMatch(/utr|gateway|settlement|collected_by|account_number/i);
    // And verify fails the apply if such a column ever appears, so the absence cannot be undone quietly.
    expect(verifySql).toContain('compliance: no column can hold a DSA-side money movement');
    expect(verifySql).toContain("column_name LIKE '%utr%'");
  });

  it('TEST-MIG-0143-05 refuses an account-shaped or PAN-shaped receipt reference in the database itself', () => {
    // freeTextNoS3 guards the API, but an import or a backfill would not go through it, and CLAUDE.md's rule is
    // that UTR, loan account and bank details are not stored in the MVP.
    expect(migrationSql).toContain("receipt_ref !~ '[0-9]{9,}'");
    expect(migrationSql).toContain("receipt_ref !~* '[A-Z]{5}[0-9]{4}[A-Z]'");
    // Checked by its definition, so renaming the constraint cannot quietly satisfy verify.
    expect(verifySql).toContain("LIKE '%[0-9]{9,}%'");
  });

  it('TEST-MIG-0143-06 dates exactly the fees that reached the lender', () => {
    // PAID and REFUNDED both moved money on a day; EXPECTED and WAIVED never did.
    expect(migrationSql).toMatch(
      /CHECK \(\(status IN \('PAID', 'REFUNDED'\)\) = \(paid_on IS NOT NULL\)\)/,
    );
    expect(migrationSql).toMatch(/paid_on\s+date/);
    expect(verifySql).toContain('a paid or refunded fee is dated, an expected one is not');
  });

  it('TEST-MIG-0143-07 stores no OVERDUE status, so overdue stays derived', () => {
    // A stored flag would be a second source of truth and wrong for as long as the sweep had not run.
    expect(code(migrationSql)).not.toContain('OVERDUE');
    expect(verifySql).toContain('no stored OVERDUE status');
  });

  it('TEST-MIG-0143-08 a new fee starts EXPECTED, which is what the reminder sweep chases', () => {
    expect(migrationSql).toMatch(/status\s+text NOT NULL DEFAULT 'EXPECTED'/);
    expect(migrationSql).toMatch(/CHECK \(status IN \('EXPECTED', 'PAID', 'REFUNDED', 'WAIVED'\)\)/);
  });

  it('TEST-MIG-0143-09 indexes one case at a time, and only the fees still expected', () => {
    expect(migrationSql).toContain('CREATE INDEX IF NOT EXISTS lender_fee_record_case_idx');
    expect(migrationSql).toContain('CREATE INDEX IF NOT EXISTS lender_fee_record_expected_idx');
    expect(migrationSql).toMatch(/WHERE status = 'EXPECTED'/);
  });

  it('TEST-MIG-0143-10 guards enable_tenant_rls on pg_policies, so the apply can be retried', () => {
    // enable_tenant_rls runs a bare CREATE POLICY: called twice it fails and rolls the whole migration back.
    expect(migrationSql).toContain("CALL enable_tenant_rls('app.lender_fee_record')");
    expect(migrationSql).toContain('FROM pg_policies');
    expect(migrationSql).toContain("policyname = 'tenant_isolation'");
    expect(verifySql).toContain('relforcerowsecurity');
  });

  it('TEST-MIG-0143-11 grants read, insert and update, and never delete', () => {
    // A fee recorded in error is WAIVED. Deleting it would take the audit trail's subject with it.
    expect(migrationSql).toContain('GRANT SELECT, INSERT, UPDATE ON lender_fee_record TO dsa_app');
    expect(code(migrationSql)).not.toMatch(/GRANT[^;]*\bDELETE\b/i);
    expect(verifySql).toContain('dsa_app cannot delete a fee record');
  });

  it('TEST-MIG-0143-12 maintains updated_at behind a trigger guard', () => {
    expect(migrationSql).toContain("WHERE tgname = 'lender_fee_record_touch'");
    expect(migrationSql).toContain('EXECUTE FUNCTION touch_row()');
  });

  it('TEST-MIG-0143-13 ties a fee to its lender case within one tenant', () => {
    expect(migrationSql).toContain(
      'FOREIGN KEY (tenant_id, lender_case_id) REFERENCES lender_case (tenant_id, id)',
    );
    expect(migrationSql).toContain('UNIQUE (tenant_id, id)');
    expect(verifySql).toContain('a fee is tenant-scoped back to its lender case');
  });

  it('TEST-MIG-0143-14 rollback refuses while any fee is stored, and reads the table dynamically', () => {
    expect(rollbackSql).toContain('Refusing to roll back 0143');
    expect(rollbackSql).toMatch(/RAISE EXCEPTION/);
    expect(rollbackSql).toContain('DROP TABLE IF EXISTS lender_fee_record');
    // The guard has to parse on a database where 0143 was never applied, so the count goes through EXECUTE.
    expect(rollbackSql).toContain("to_regclass('app.lender_fee_record') IS NOT NULL");
    expect(rollbackSql).toContain("EXECUTE 'SELECT count(*) FROM lender_fee_record'");
  });

  it('TEST-MIG-0143-15 verify names a relation with to_regclass and reads no row of the new table', () => {
    // 'app.x'::regclass RAISES when the relation is absent, which took out the pre-apply dry run of 0140.
    expect(verifySql).toContain("to_regclass('app.lender_fee_record')");
    expect(code(verifySql)).not.toMatch(/::regclass/);
    expect(code(rollbackSql)).not.toMatch(/::regclass/);
    // Every check is a catalogue read, so verify parses before the table exists.
    expect(code(verifySql)).not.toMatch(/FROM\s+lender_fee_record\b/i);
    expect(verifySql).toContain('information_schema.columns');
  });

  it('TEST-MIG-0143-16 verify reads grants through aclexplode, never role_table_grants', () => {
    // role_table_grants is filtered to the querying role and reported nothing to the read-only account on 0141.
    expect(verifySql).toContain('aclexplode');
    expect(code(verifySql)).not.toMatch(/role_table_grants/);
  });
});

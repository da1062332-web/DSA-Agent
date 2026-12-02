import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0136 (P4-16 fraud and risk check: negative_list, fraud_check, the two permission codes). Static, like
 * rehearsal-0137.spec.ts, so it runs in `npm test` without Docker; the live apply on a throwaway Postgres is
 * apps/api/test/migration-0136-fraud-check.int.spec.ts.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step, that the migration stays additive, and that no raw
 * PAN, mobile number or e-mail address has a column to live in.
 */
describe('Rehearsal for migration 0136: the fraud and risk check', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000136_fraud_check.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0136/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0136/rollback.sql'), 'utf8');
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0136-01 both tables, their indexes, the guard function and every trigger are created only when missing, so a second run changes nothing', () => {
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS negative_list (');
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS fraud_check (');
    expect(migrationSql).toContain('CREATE INDEX IF NOT EXISTS negative_list_active_idx');
    expect(migrationSql).toContain('CREATE INDEX IF NOT EXISTS fraud_check_application_idx');
    expect(migrationSql).toContain('CREATE OR REPLACE FUNCTION fraud_check_guard()');
    for (const t of [
      'negative_list_touch',
      'negative_list_no_delete',
      'fraud_check_guard',
      'fraud_check_touch',
      'fraud_check_no_delete',
    ]) {
      expect(migrationSql, t).toContain(`tgname = '${t}'`);
    }
    expect(migrationSql).toContain("policyname = 'tenant_isolation'");
  });

  it('TEST-MIG-0136-02 a key is kept only as a 32-byte keyed hash with a masked hint, and the database itself refuses a hint shaped like a PAN or a long digit run', () => {
    expect(migrationSql).toContain('match_key      bytea NOT NULL CHECK (octet_length(match_key) = 32)');
    expect(migrationSql).toContain("display_hint !~ '[0-9]{9,}'");
    expect(migrationSql).toContain("display_hint !~ '[A-Za-z]{5}[0-9]{4}[A-Za-z]'");
    expect(migrationSql).toContain('UNIQUE (tenant_id, kind, match_key)');
    expect(migrationSql).toContain(
      "kind           text NOT NULL CHECK (kind IN ('MOBILE', 'EMAIL', 'PAN', 'EMPLOYER'))",
    );
  });

  it('TEST-MIG-0136-03 no raw PAN, mobile, e-mail, Aadhaar or date-of-birth column exists on either table', () => {
    const tables = migrationSql.slice(
      migrationSql.indexOf('CREATE TABLE IF NOT EXISTS negative_list'),
      migrationSql.indexOf('CREATE OR REPLACE FUNCTION fraud_check_guard'),
    );
    const columns = tables
      .split('\n')
      .map((l) => l.trim().split(/\s+/)[0]!)
      .filter(
        (w) =>
          /^[a-z_]+$/.test(w) &&
          !['create', 'unique', 'foreign', 'constraint', 'check', 'and', 'or'].includes(w),
      );
    expect(columns.length).toBeGreaterThan(30);
    for (const c of columns) expect(c, c).not.toMatch(/^(pan|mobile|email|phone|aadhaar|dob|value|raw)/);
  });

  it('TEST-MIG-0136-04 a vendor that did not answer is never a pass, the band is the worst of the two, and only a HIGH check can be overridden or held', () => {
    expect(migrationSql).toContain(
      "CONSTRAINT fraud_check_error_is_not_a_pass CHECK (vendor_status <> 'ERROR' OR band IN ('MEDIUM', 'HIGH'))",
    );
    expect(migrationSql).toContain('CONSTRAINT fraud_check_band_is_the_worst CHECK (');
    expect(migrationSql).toContain(
      "CONSTRAINT fraud_check_override_only_high CHECK (override_reason IS NULL OR band = 'HIGH')",
    );
    expect(migrationSql).toContain(
      "CONSTRAINT fraud_check_hold_only_high CHECK (NOT hold_applied OR band = 'HIGH')",
    );
    expect(migrationSql).toContain(
      "CONSTRAINT fraud_check_vendor_error_matches_status CHECK ((status = 'VENDOR_ERROR') = (vendor_status = 'ERROR'))",
    );
    expect(migrationSql).toContain('CONSTRAINT fraud_check_override_complete CHECK (');
    expect(migrationSql).toContain(
      'override_reason IS NULL OR char_length(override_reason) BETWEEN 5 AND 500',
    );
  });

  it('TEST-MIG-0136-05 a check is history: only the override can be written to it, once, and nothing is deleted', () => {
    expect(migrationSql).toContain(
      "'override_reason', 'overridden_by', 'overridden_at', 'lock_version', 'updated_at', 'updated_by'",
    );
    expect(migrationSql).toContain('a fraud check is overridden once');
    expect(migrationSql).toContain('GRANT SELECT, INSERT, UPDATE ON negative_list, fraud_check TO dsa_app;');
    expect(code(migrationSql)).not.toMatch(/GRANT[^;]*DELETE/);
    expect(migrationSql).toContain('fraud_check_no_delete');
    expect(migrationSql).toContain('negative_list_no_delete');
  });

  it('TEST-MIG-0136-06 a check belongs to an application and a customer of the same tenant', () => {
    expect(migrationSql).toContain(
      'FOREIGN KEY (tenant_id, application_id) REFERENCES loan_application (tenant_id, id)',
    );
    expect(migrationSql).toContain(
      'FOREIGN KEY (tenant_id, customer_id) REFERENCES customer (tenant_id, id)',
    );
  });

  it('TEST-MIG-0136-07 fraud.read goes to Loan operations, Compliance and the owner; fraud.override to the owner and Compliance only', () => {
    const pairs = [...migrationSql.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(fraud\.[a-z]+)'\s*\)/g)]
      .map((m) => `${m[1]} ${m[2]}`)
      .sort();
    expect(pairs).toEqual([
      'ROLE-COMPLIANCE fraud.override',
      'ROLE-COMPLIANCE fraud.read',
      'ROLE-LOAN-OPS fraud.read',
      'ROLE-ORG-OWNER fraud.override',
      'ROLE-ORG-OWNER fraud.read',
    ]);
    expect(migrationSql).toContain("t.tenant_type <> 'PLATFORM'");
    // The verify script holds the same five pairs.
    const verifyPairs = [...verifySql.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(fraud\.[a-z]+)'\s*\)/g)]
      .map((m) => `${m[1]} ${m[2]}`)
      .sort();
    expect(verifyPairs).toEqual(pairs);
  });

  it('TEST-MIG-0136-08 nothing is dropped or deleted, and the two other-lane indexes are additive', () => {
    const body = code(migrationSql);
    expect(body).not.toMatch(/DROP TABLE|DROP COLUMN|DROP CONSTRAINT|TRUNCATE|DELETE FROM/i);
    expect(migrationSql).toContain(
      'CREATE INDEX IF NOT EXISTS loan_application_customer_created_idx ON loan_application (tenant_id, customer_id, created_at DESC);',
    );
    expect(migrationSql).toContain(
      'CREATE INDEX IF NOT EXISTS customer_address_live_pincode_idx ON customer_address (tenant_id, pincode) WHERE removed_at IS NULL;',
    );
  });

  it('TEST-MIG-0136-09 the verify script uses to_regclass and the catalogue, never a regclass cast or the grants view', () => {
    const v = code(verifySql);
    expect(v).not.toMatch(/::regclass/);
    expect(v).not.toMatch(/role_table_grants/);
    expect(v).toMatch(/aclexplode/);
    expect(v).toMatch(/to_regclass\('app\.negative_list'\)/);
    expect(v).toMatch(/to_regclass\('app\.fraud_check'\)/);
  });

  it('TEST-MIG-0136-10 the rollback refuses while either table holds a row, before it changes anything, and says what it discards', () => {
    expect(rollbackSql).toContain('migration 0136 rollback refused');
    expect(rollbackSql.indexOf('rollback refused')).toBeLessThan(
      rollbackSql.indexOf('DROP TABLE IF EXISTS app.fraud_check'),
    );
    expect(rollbackSql.indexOf('rollback refused')).toBeLessThan(
      rollbackSql.indexOf('DELETE FROM app.role_permission'),
    );
    expect(rollbackSql).toContain('DATA LOSS');
    expect(rollbackSql).toMatch(/^BEGIN;$/m);
    expect(rollbackSql).toMatch(/^COMMIT;$/m);
    expect(migrationSql).toContain('Apply it BEFORE the application code of P4-16 is deployed');
  });
});

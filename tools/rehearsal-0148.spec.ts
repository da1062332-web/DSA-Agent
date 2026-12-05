import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0148 (F-01 tax on partner payouts). Static, like rehearsal-0146.spec.ts, so it runs in `npm test`
 * without Docker; apps/api/test/partner-tax.int.spec.ts runs verify against a migrated database.
 */
describe('Rehearsal for migration 0148: partner payout tax', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000148_partner_payout_tax.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0148/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0148/rollback.sql'), 'utf8');
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0148-01 creates both tables idempotently and verify names every column', () => {
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS connector_tax_profile');
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS payout_tax_line');
    for (const column of [
      'gst_registered',
      'pan_operative',
      'ldc_rate_bps',
      'ldc_valid_from',
      'ldc_valid_to',
    ]) {
      expect(verifySql).toContain(column);
    }
    for (const column of [
      'payable_id',
      'gross',
      'tds_rate_bps',
      'tds_amount',
      'gst_amount',
      'net',
      'financial_year',
      'quarter',
    ]) {
      expect(code(migrationSql)).toContain(column);
      expect(verifySql).toContain(column);
    }
  });

  it('TEST-MIG-0148-02 is additive: no existing table is altered and no row is changed or deleted', () => {
    const sql = code(migrationSql);
    expect(sql).not.toMatch(/ALTER TABLE/i);
    expect(sql).not.toMatch(/DROP (TABLE|COLUMN|CONSTRAINT)/i);
    expect(sql).not.toMatch(/\bUPDATE\s+\w+\s+SET\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
  });

  it('TEST-MIG-0148-03 the net always adds up and a paid line is dated', () => {
    expect(migrationSql).toContain('CHECK (net = gross + gst_amount - tds_amount)');
    expect(migrationSql).toContain("CHECK ((status IN ('PAID', 'REVERSED')) = (paid_on IS NOT NULL))");
    expect(migrationSql).toContain('connector_tax_profile_ldc_complete');
  });

  it('TEST-MIG-0148-04 RLS on both tables behind guards; grants never include DELETE', () => {
    expect(migrationSql).toContain("CALL enable_tenant_rls('app.connector_tax_profile')");
    expect(migrationSql).toContain("CALL enable_tenant_rls('app.payout_tax_line')");
    expect(migrationSql).toContain(
      'GRANT SELECT, INSERT, UPDATE ON connector_tax_profile, payout_tax_line TO dsa_app',
    );
    expect(code(migrationSql)).not.toMatch(/GRANT[^;]*\bDELETE\b/i);
    expect(verifySql).toContain('relforcerowsecurity');
  });

  it('TEST-MIG-0148-05 the rates are seeded as tenant settings, never overwriting a value a tenant set', () => {
    for (const key of [
      'finance.tdsRateBps',
      'finance.tdsThresholdRupees',
      'finance.tdsNoPanRateBps',
      'finance.partnerGstRateBps',
    ]) {
      expect(migrationSql).toContain(`'${key}'`);
      expect(rollbackSql).toContain(`'${key}'`);
    }
    expect(migrationSql).toContain('ON CONFLICT (tenant_id, scope_type, scope_id, key) DO NOTHING');
    // The rollback removes only seeded values nobody edited.
    expect(rollbackSql).toContain("created_by = 'system:migration-0148'");
    expect(rollbackSql).toContain('lock_version = 1');
  });

  it('TEST-MIG-0148-06 rollback refuses while any tax line or profile exists, and reads the tables dynamically', () => {
    expect(rollbackSql).toContain('Refusing to roll back 0148');
    expect(rollbackSql).toContain("to_regclass('app.payout_tax_line') IS NOT NULL");
    expect(rollbackSql).toContain("EXECUTE 'SELECT count(*) FROM payout_tax_line'");
    expect(rollbackSql).toContain('DROP TABLE IF EXISTS payout_tax_line');
  });

  it('TEST-MIG-0148-07 verify follows the rules learned on 0140-0146', () => {
    expect(code(verifySql)).not.toMatch(/::regclass/);
    expect(code(rollbackSql)).not.toMatch(/::regclass/);
    expect(code(verifySql)).not.toMatch(/role_table_grants/);
    expect(verifySql).toContain('aclexplode');
    expect(code(verifySql)).not.toMatch(/FROM\s+(payout_tax_line|connector_tax_profile)\b/i);
  });

  it('TEST-MIG-0148-08 re-runnable: policies and triggers go on behind guards', () => {
    const sql = code(migrationSql);
    expect(sql).toContain('FROM pg_policies');
    expect(sql).toContain('FROM pg_trigger');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS');
  });
});

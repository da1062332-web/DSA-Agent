import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0146 (P2-02 per-lender statement mapping). Static, like rehearsal-0143.spec.ts, so it runs
 * in `npm test` without Docker.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step; that the two things
 * a statement parser must be told rather than guess — the date format and how a reversal is written — are stated in
 * the table; that the migration is additive, so a lender with no mapping keeps today's behaviour; and the verify
 * rules that cost a failed dry run and a false failure on the hosted applies of 0140 and 0141.
 */
describe('Rehearsal for migration 0146: per-lender statement mapping', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000146_lender_statement_mapping.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0146/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0146/rollback.sql'), 'utf8');

  const COLUMNS = [
    'id',
    'tenant_id',
    'lender_id',
    'column_map',
    'date_format',
    'negative_notation',
    'has_header_row',
    'sheet_name',
    'version',
    'last_import_at',
    'lock_version',
  ] as const;

  /** Statement text only: a rule about SQL should not be satisfied or broken by a comment. */
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0146-01 creates the mapping table idempotently and names every column in verify', () => {
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS lender_statement_mapping');
    for (const column of COLUMNS) {
      expect(code(migrationSql)).toContain(column);
      expect(verifySql).toContain(column);
    }
  });

  it('TEST-MIG-0146-02 is additive: a lender with no mapping keeps the behaviour it has today', () => {
    const sql = code(migrationSql);
    // No ALTER at all. The parser falls back to its current guessing when no row exists, so nothing that
    // reconciles today changes on the day this ships.
    expect(sql).not.toMatch(/ALTER TABLE/i);
    expect(sql).not.toMatch(/DROP (TABLE|COLUMN|CONSTRAINT)/i);
    expect(sql).not.toMatch(/\bUPDATE\s+\w+\s+SET\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(verifySql).toContain('0146 left the statement tables exactly as they were');
  });

  it('TEST-MIG-0146-03 states the date format rather than sniffing it per row', () => {
    // A day-first date read month-first is a valid but wrong date on twelve days of every month, and nothing
    // downstream would flag it. Same list as lender_mis_mapping in 0140, so a tenant meets one vocabulary.
    expect(migrationSql).toMatch(/date_format\s+text NOT NULL DEFAULT 'DD-MM-YYYY'/);
    for (const format of ['DD-MM-YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD', 'DD-MMM-YYYY']) {
      expect(migrationSql).toContain(format);
    }
  });

  it('TEST-MIG-0146-04 states how the lender writes a reversal, which is the whole point of the task', () => {
    // A clawback arrives as a negative line. Read (1,234.00) as a positive and money taken back becomes money
    // received, which is the error P2-02 exists to catch.
    expect(migrationSql).toMatch(/negative_notation\s+text NOT NULL DEFAULT 'MINUS'/);
    expect(migrationSql).toMatch(/CHECK \(negative_notation IN \('MINUS', 'BRACKETS'\)\)/);
    expect(verifySql).toContain('a reversal is written either with a minus or in brackets');
  });

  it('TEST-MIG-0146-05 allows one mapping per lender per tenant', () => {
    expect(migrationSql).toContain('UNIQUE (tenant_id, lender_id)');
    expect(migrationSql).toContain('UNIQUE (tenant_id, id)');
    expect(migrationSql).toContain(
      'FOREIGN KEY (tenant_id, lender_id) REFERENCES lender (tenant_id, id)',
    );
  });

  it('TEST-MIG-0146-06 guards enable_tenant_rls on pg_policies, so the apply can be retried', () => {
    expect(migrationSql).toContain("CALL enable_tenant_rls('app.lender_statement_mapping')");
    expect(migrationSql).toContain('FROM pg_policies');
    expect(migrationSql).toContain("policyname = 'tenant_isolation'");
    expect(verifySql).toContain('relforcerowsecurity');
  });

  it('TEST-MIG-0146-07 grants read, insert and update, and never delete', () => {
    // A statement already imported recorded which mapping version read it; deleting the row would leave that
    // reference pointing at nothing.
    expect(migrationSql).toContain('GRANT SELECT, INSERT, UPDATE ON lender_statement_mapping TO dsa_app');
    expect(code(migrationSql)).not.toMatch(/GRANT[^;]*\bDELETE\b/i);
    expect(verifySql).toContain('dsa_app cannot delete a mapping an imported statement still cites');
  });

  it('TEST-MIG-0146-08 maintains updated_at behind a trigger guard', () => {
    expect(migrationSql).toContain("WHERE tgname = 'lender_statement_mapping_touch'");
    expect(migrationSql).toContain('EXECUTE FUNCTION touch_row()');
  });

  it('TEST-MIG-0146-09 adds no classification value, because the one it needs already exists', () => {
    // reconciliation_exception has allowed MISSING_REMITTANCE since 0049; no code ever produced it. P2-02 wires it
    // up rather than adding UNPAID beside it, which is why this migration touches no CHECK at all.
    expect(code(migrationSql)).not.toContain('UNPAID');
    expect(code(migrationSql)).not.toContain('reconciliation_exception');
    expect(verifySql).toContain('MISSING_REMITTANCE is still an allowed exception classification');
    expect(verifySql).toContain('no second value was added for what MISSING_REMITTANCE already means');
  });

  it('TEST-MIG-0146-10 rollback refuses while any mapping is stored, and reads the table dynamically', () => {
    expect(rollbackSql).toContain('Refusing to roll back 0146');
    expect(rollbackSql).toMatch(/RAISE EXCEPTION/);
    expect(rollbackSql).toContain('DROP TABLE IF EXISTS lender_statement_mapping');
    // The guard has to parse on a database where 0146 was never applied, so the count goes through EXECUTE.
    expect(rollbackSql).toContain("to_regclass('app.lender_statement_mapping') IS NOT NULL");
    expect(rollbackSql).toContain("EXECUTE 'SELECT count(*) FROM lender_statement_mapping'");
  });

  it('TEST-MIG-0146-11 verify names a relation with to_regclass and reads no row of the new table', () => {
    expect(verifySql).toContain("to_regclass('app.lender_statement_mapping')");
    expect(code(verifySql)).not.toMatch(/::regclass/);
    expect(code(rollbackSql)).not.toMatch(/::regclass/);
    // Every check is a catalogue read, so verify parses before the table exists.
    expect(code(verifySql)).not.toMatch(/FROM\s+lender_statement_mapping\b/i);
    expect(verifySql).toContain('information_schema.columns');
  });

  it('TEST-MIG-0146-12 verify reads grants through aclexplode, never role_table_grants', () => {
    expect(verifySql).toContain('aclexplode');
    expect(code(verifySql)).not.toMatch(/role_table_grants/);
  });

  it('TEST-MIG-0146-13 the migration is re-runnable, so an interrupted apply can be run again', () => {
    const sql = code(migrationSql);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS');
    // A policy and a trigger take no IF NOT EXISTS, so each goes on behind its own guard.
    expect(sql).toContain('FROM pg_policies');
    expect(sql).toContain('FROM pg_trigger');
  });
});

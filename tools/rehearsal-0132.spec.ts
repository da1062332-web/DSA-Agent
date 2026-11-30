import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0132 (P3-03 WhatsApp provider approval, read receipts, replies and opt-outs). Static, like rehearsal-0141.spec.ts, so
 * it runs in `npm test` without Docker; the live apply on a throwaway Postgres is apps/api/test/migration-0132-whatsapp.int.spec.ts.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step, and that the migration stays additive.
 */
describe('Rehearsal for migration 0132: WhatsApp provider approval, read receipts, replies and opt-outs', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000132_whatsapp_messaging.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0132/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0132/rollback.sql'), 'utf8');
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0132-01 every column is added with IF NOT EXISTS, so a second run changes nothing', () => {
    for (const [table, column] of [
      ['message_template', 'provider_status'],
      ['message_template', 'provider_status_reason'],
      ['message_template', 'provider_status_at'],
      ['message', 'body_redacted'],
    ] as const) {
      expect(migrationSql).toContain(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} `);
    }
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS message_opt_out');
    expect(migrationSql).toContain('CREATE OR REPLACE TRIGGER message_opt_out_no_mutation');
  });

  it('TEST-MIG-0132-02 the status list is read from the constraint and READ appended, never retyped; it refuses what it does not understand', () => {
    const body = code(migrationSql);
    expect(body).toContain('pg_get_constraintdef');
    expect(body).toContain("v_values || 'READ'::text");
    expect(body).toContain('migration 0132 refused: expected exactly one CHECK on app.message.status');
    // No literal status list is rebuilt here: the only full list of statuses is the one the database already holds.
    expect(body).not.toMatch(/CHECK \(status IN \('BLOCKED'/);
  });

  it('TEST-MIG-0132-03 an outbound message still needs a template, and only an inbound one holds a redacted reply of at most 1000 characters', () => {
    expect(migrationSql).toContain('ALTER TABLE message ALTER COLUMN template_version_id DROP NOT NULL');
    expect(migrationSql).toContain("CHECK (direction <> 'OUTBOUND' OR template_version_id IS NOT NULL)");
    expect(migrationSql).toContain(
      "CHECK (body_redacted IS NULL OR (direction = 'INBOUND' AND char_length(body_redacted) <= 1000))",
    );
  });

  it('TEST-MIG-0132-04 the opt-out table is unique per tenant, channel and recipient hash, has row-level security through the guarded call, and dsa_app gets SELECT and INSERT only', () => {
    expect(migrationSql).toContain('UNIQUE (tenant_id, channel, recipient_hash)');
    expect(migrationSql).toContain("channel IN ('EMAIL', 'SMS', 'WHATSAPP')");
    expect(migrationSql).toContain('char_length(recipient_hash) = 64');
    // enable_tenant_rls does a bare CREATE POLICY; calling it twice aborts the whole transaction, so it is guarded.
    expect(code(migrationSql)).not.toMatch(/^CALL enable_tenant_rls/m);
    expect(migrationSql).toContain("policyname = 'tenant_isolation'");
    expect(migrationSql).toContain('GRANT SELECT, INSERT ON message_opt_out TO dsa_app;');
    expect(code(migrationSql)).not.toMatch(/GRANT[^;]*(UPDATE|DELETE)[^;]*message_opt_out/);
  });

  it('TEST-MIG-0132-05 nothing is dropped except the constraint that is rebuilt with READ, and no data is deleted or rewritten', () => {
    const body = code(migrationSql);
    expect(body).not.toMatch(/DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM|UPDATE app\.|UPDATE message/i);
    const drops = body.match(/DROP CONSTRAINT[^;]*/g) ?? [];
    expect(drops).toHaveLength(1);
    expect(drops[0]).toContain('%I');
  });

  it('TEST-MIG-0132-06 the verify script uses to_regclass and the catalogue, never a regclass cast or the role-filtered grants view', () => {
    const v = code(verifySql);
    expect(v).not.toMatch(/::regclass/);
    expect(v).not.toMatch(/role_table_grants/);
    expect(v).toMatch(/aclexplode/);
    expect(verifySql).toContain('information_schema.columns');
  });

  it('TEST-MIG-0132-07 verify reads the new columns only as quoted names in information_schema, never as a bare column name', () => {
    const NEW_COLUMNS = [
      'provider_status',
      'provider_status_reason',
      'provider_status_at',
      'body_redacted',
      'template_version_id',
    ];
    const offenders = verifySql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .map((line) => line.replace(/'[^']*'/g, "''"))
      .filter((line) => NEW_COLUMNS.some((c) => line.includes(c)));
    expect(offenders).toEqual([]);
  });

  it('TEST-MIG-0132-08 the rollback reverses every object, in an order that cannot fail, and refuses rows the earlier shape cannot hold', () => {
    expect(rollbackSql).toContain('DROP TABLE IF EXISTS app.message_opt_out;');
    for (const column of ['body_redacted']) {
      expect(rollbackSql).toContain(`ALTER TABLE app.message DROP COLUMN IF EXISTS ${column};`);
    }
    for (const column of ['provider_status_at', 'provider_status_reason', 'provider_status']) {
      expect(rollbackSql).toContain(`ALTER TABLE app.message_template DROP COLUMN IF EXISTS ${column};`);
    }
    // A constraint goes before the column it guards.
    expect(rollbackSql.indexOf('DROP CONSTRAINT IF EXISTS message_body_redacted_check')).toBeLessThan(
      rollbackSql.indexOf('DROP COLUMN IF EXISTS body_redacted'),
    );
    expect(
      rollbackSql.indexOf('DROP CONSTRAINT IF EXISTS message_template_provider_status_check'),
    ).toBeLessThan(rollbackSql.indexOf('DROP COLUMN IF EXISTS provider_status;'));
    expect(rollbackSql).toContain('rollback refused: a message with status READ exists');
    expect(rollbackSql).toContain('rollback refused: an INBOUND message without a template exists');
    expect(rollbackSql).toContain('ALTER TABLE app.message ALTER COLUMN template_version_id SET NOT NULL');
    expect(rollbackSql).toMatch(/^BEGIN;$/m);
    expect(rollbackSql).toMatch(/^COMMIT;$/m);
    // The refusal comes before anything is changed.
    expect(rollbackSql.indexOf('rollback refused')).toBeLessThan(rollbackSql.indexOf('DROP TABLE IF EXISTS'));
  });

  it('TEST-MIG-0132-09 the rollback warns that it discards opt-outs, and the apply order is stated', () => {
    expect(rollbackSql).toContain('DATA LOSS');
    expect(rollbackSql).toContain('every STOP');
    expect(migrationSql).toContain('Apply it BEFORE the application code of P3-03 is deployed');
  });
});

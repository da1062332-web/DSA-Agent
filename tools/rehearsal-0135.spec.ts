import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0135 (P4-08 stage messages: DLT ids and email subject on templates, drip campaigns, the tenant switch). Static, like
 * rehearsal-0132.spec.ts, so it runs in `npm test` without Docker; the live apply on a throwaway Postgres is
 * apps/api/test/migration-0135-stage-messages.int.spec.ts.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step, and that the migration stays additive.
 */
describe('Rehearsal for migration 0135: stage messages, DLT ids, email subject, drip campaigns', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000135_stage_messages_and_drip.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0135/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0135/rollback.sql'), 'utf8');
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0135-01 every column and table is created only when missing, so a second run changes nothing', () => {
    for (const column of ['dlt_entity_id', 'dlt_template_id', 'subject']) {
      expect(migrationSql).toContain(`ALTER TABLE message_template ADD COLUMN IF NOT EXISTS ${column} text;`);
    }
    for (const table of ['drip_campaign', 'drip_step', 'drip_enrolment']) {
      expect(migrationSql).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
    }
    expect(migrationSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS drip_enrolment_one_active');
    expect(migrationSql).toContain('ON CONFLICT (key, scope) DO NOTHING');
  });

  it('TEST-MIG-0135-02 the DLT ids and the subject are checked, and a subject is one line (no header can be smuggled in)', () => {
    expect(migrationSql).toContain("dlt_entity_id ~ '^[A-Za-z0-9]{8,40}$'");
    expect(migrationSql).toContain("dlt_template_id ~ '^[A-Za-z0-9]{8,40}$'");
    expect(migrationSql).toContain("char_length(subject) BETWEEN 1 AND 200 AND subject !~ '[\\r\\n]'");
  });

  it('TEST-MIG-0135-03 the template guard is replaced so an approved template keeps its subject, and still guards what it guarded', () => {
    expect(migrationSql).toContain('CREATE OR REPLACE FUNCTION message_template_guard()');
    for (const part of [
      'NEW.body IS DISTINCT FROM OLD.body',
      'NEW.variables IS DISTINCT FROM OLD.variables',
      'NEW.code IS DISTINCT FROM OLD.code',
      'NEW.subject IS DISTINCT FROM OLD.subject',
    ]) {
      expect(migrationSql).toContain(part);
    }
    // The DLT ids are NOT guarded: a registration can be entered after the text is approved.
    expect(code(migrationSql)).not.toMatch(/NEW\.dlt_/);
  });

  it('TEST-MIG-0135-04 a campaign has 1 to 7 steps of at most 7 days each, a known channel, and one position once', () => {
    expect(migrationSql).toContain('position       smallint NOT NULL CHECK (position BETWEEN 1 AND 7)');
    expect(migrationSql).toContain(
      'delay_minutes  integer NOT NULL CHECK (delay_minutes BETWEEN 0 AND 10080)',
    );
    expect(migrationSql).toContain(
      "channel        text NOT NULL CHECK (channel IN ('EMAIL', 'SMS', 'WHATSAPP'))",
    );
    expect(migrationSql).toContain('UNIQUE (tenant_id, campaign_id, position)');
    expect(migrationSql).toContain(
      "entry_event_type      text NOT NULL CHECK (entry_event_type IN ('lead.created'))",
    );
  });

  it('TEST-MIG-0135-05 an enrolment is one per subject at a time and one per entry event, and its columns say whether it is running', () => {
    expect(migrationSql).toContain('UNIQUE (tenant_id, campaign_id, entry_event_id)');
    expect(migrationSql).toContain(
      "(tenant_id, campaign_id, subject_type, subject_id) WHERE status = 'ACTIVE'",
    );
    expect(migrationSql).toContain("CHECK ((status = 'STOPPED') = (stop_reason IS NOT NULL))");
    expect(migrationSql).toContain("CHECK ((status = 'ACTIVE') = (finished_at IS NULL))");
    expect(migrationSql).toContain(
      "status <> 'ACTIVE' OR (next_step_position IS NOT NULL AND next_run_at IS NOT NULL)",
    );
  });

  it('TEST-MIG-0135-06 row-level security goes through the guarded call, campaigns and enrolments are never deleted, only steps may be', () => {
    expect(code(migrationSql)).not.toMatch(/^CALL enable_tenant_rls/m);
    expect(migrationSql).toContain("policyname = 'tenant_isolation'");
    expect(migrationSql).toContain(
      'GRANT SELECT, INSERT, UPDATE ON drip_campaign, drip_enrolment TO dsa_app;',
    );
    expect(migrationSql).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON drip_step TO dsa_app;');
    expect(code(migrationSql)).not.toMatch(/GRANT[^;]*DELETE[^;]*(drip_campaign|drip_enrolment)/);
    expect(migrationSql).toContain('drip_campaign_no_delete');
    expect(migrationSql).toContain('drip_enrolment_no_delete');
  });

  it('TEST-MIG-0135-07 nothing is dropped or deleted, and the one flag is off by default at TENANT scope', () => {
    const body = code(migrationSql);
    expect(body).not.toMatch(/DROP TABLE|DROP COLUMN|DROP CONSTRAINT|TRUNCATE|DELETE FROM/i);
    expect(migrationSql).toContain("VALUES ('messaging.stage_events', 'TENANT', false,");
  });

  it('TEST-MIG-0135-08 the verify script uses to_regclass and the catalogue, never a regclass cast, the grants view or a bare new column', () => {
    const v = code(verifySql);
    expect(v).not.toMatch(/::regclass/);
    expect(v).not.toMatch(/role_table_grants/);
    expect(v).toMatch(/aclexplode/);
    const offenders = verifySql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .map((line) => line.replace(/'[^']*'/g, "''"))
      .filter((line) => ['dlt_entity_id', 'dlt_template_id'].some((c) => line.includes(c)));
    expect(offenders).toEqual([]);
  });

  it('TEST-MIG-0135-09 the rollback refuses before it changes anything, drops children first, and says what it discards', () => {
    expect(rollbackSql).toContain('rollback refused: an APPROVED email template holds a subject');
    expect(rollbackSql.indexOf('rollback refused')).toBeLessThan(rollbackSql.indexOf('DROP TABLE IF EXISTS'));
    expect(rollbackSql.indexOf('DROP TABLE IF EXISTS app.drip_enrolment')).toBeLessThan(
      rollbackSql.indexOf('DROP TABLE IF EXISTS app.drip_step'),
    );
    expect(rollbackSql.indexOf('DROP TABLE IF EXISTS app.drip_step')).toBeLessThan(
      rollbackSql.indexOf('DROP TABLE IF EXISTS app.drip_campaign'),
    );
    // A constraint goes before the column it guards; the guard function goes back before its column is dropped.
    expect(rollbackSql.indexOf('DROP CONSTRAINT IF EXISTS message_template_subject_check')).toBeLessThan(
      rollbackSql.indexOf('DROP COLUMN IF EXISTS subject'),
    );
    expect(rollbackSql.indexOf('CREATE OR REPLACE FUNCTION app.message_template_guard()')).toBeLessThan(
      rollbackSql.indexOf('DROP COLUMN IF EXISTS subject'),
    );
    expect(rollbackSql).toContain('DATA LOSS');
    expect(rollbackSql).toMatch(/^BEGIN;$/m);
    expect(rollbackSql).toMatch(/^COMMIT;$/m);
    expect(migrationSql).toContain('Apply it BEFORE the application code of P4-08 is deployed');
  });
});

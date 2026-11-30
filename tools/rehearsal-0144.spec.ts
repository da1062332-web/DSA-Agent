import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0144 (P4-10 post-sanction tracking). Static, like rehearsal-0141.spec.ts, so it runs in
 * `npm test` without Docker; the live apply on a throwaway Postgres is migration-0144.int.spec.ts.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step; that nothing here
 * touches sanction.conditions, which existing sanctions still read from; and the three verify rules that cost a
 * failed dry run and a false failure on the hosted apply of 0140 and 0141.
 */
describe('Rehearsal for migration 0144: post-sanction conditions, OTC/PDD items and final offer', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000144_post_sanction_tracking.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0144/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0144/rollback.sql'), 'utf8');

  const NEW_TABLES = ['sanction_condition', 'otc_pdd_item', 'sanction_offer'] as const;
  const NEW_COLUMNS = [
    'mandate_status',
    'mandate_reference',
    'esign_status',
    'esign_completed_at',
  ] as const;

  /** Statement text only: a rule about SQL should not be satisfied or broken by a comment. */
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0144-01 creates all three tables idempotently, under RLS, and names each in verify', () => {
    for (const table of NEW_TABLES) {
      expect(migrationSql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
      // RLS goes on through the guarded loop, so the table has to be named in it.
      expect(migrationSql).toContain(`'${table}'`);
      expect(verifySql).toContain(table);
    }
  });

  it('TEST-MIG-0144-02 every new table carries lock_version, a tenant key and a touch trigger', () => {
    const bodies = NEW_TABLES.map((t) => {
      const start = migrationSql.indexOf(`CREATE TABLE IF NOT EXISTS ${t}`);
      return migrationSql.slice(start, migrationSql.indexOf(');', start));
    });
    for (const body of bodies) {
      // Matched loosely: column alignment differs between the three tables, and alignment is not the rule here.
      expect(body).toMatch(/lock_version\s+integer NOT NULL DEFAULT 0/);
      expect(body).toContain('UNIQUE (tenant_id, id)');
      expect(body).toContain('FOREIGN KEY (tenant_id, sanction_id) REFERENCES sanction (tenant_id, id)');
    }
    expect(code(migrationSql)).toContain('touch_row()');
  });

  it('TEST-MIG-0144-03 the four sanction columns are added additively and constrained', () => {
    for (const column of NEW_COLUMNS) {
      expect(migrationSql).toContain(`ADD COLUMN IF NOT EXISTS ${column}`);
    }
    expect(migrationSql).toContain('sanction_mandate_status_check');
    expect(migrationSql).toContain('sanction_esign_status_check');
    // NOT_REQUIRED is a real answer, not a gap: a top-up against an existing mandate needs no new one.
    expect(migrationSql).toContain('NOT_REQUIRED');
  });

  it('TEST-MIG-0144-04 sanction.conditions is left exactly as it is', () => {
    // Old sanctions still render from this column, and the screen lists it beside the structured rows. Converting
    // it here would create tracked rows with no owner and no due date, which the overdue job would turn into noise
    // on every sanction that already exists.
    const statements = code(migrationSql);
    expect(statements).not.toMatch(/ALTER\s+TABLE\s+sanction\s+DROP\s+COLUMN\s+(IF\s+EXISTS\s+)?conditions/i);
    expect(statements).not.toMatch(/UPDATE\s+sanction\b/i);
    expect(statements).not.toMatch(/INSERT\s+INTO\s+sanction_condition/i);
  });

  it('TEST-MIG-0144-05 changes no existing row: the migration only creates and adds', () => {
    const statements = code(migrationSql);
    expect(statements).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(statements).not.toMatch(/\bTRUNCATE\b/i);
    expect(statements).not.toMatch(/\bDROP\s+TABLE\b/i);
  });

  it('TEST-MIG-0144-06 grants read and write but never delete', () => {
    for (const table of NEW_TABLES) {
      expect(migrationSql).toContain(`GRANT SELECT, INSERT, UPDATE ON ${table} TO dsa_app`);
    }
    expect(code(migrationSql)).not.toMatch(/GRANT[^;]*DELETE/i);
    expect(verifySql).toContain('DELETE');
  });

  it('TEST-MIG-0144-07 overdue is derived, never stored', () => {
    // A stored OVERDUE would be a second source of truth, wrong for as long as the sweep failed to run.
    expect(code(migrationSql)).not.toContain('OVERDUE');
  });

  it('TEST-MIG-0144-08 due dates are calendar days, not instants', () => {
    // A due day compared against a timestamp is overdue at midnight in one zone and not in another. The same
    // reasoning as the date-only helpers in @dsa/contracts.
    expect(migrationSql).toMatch(/due_date\s+date\b/);
    expect(migrationSql).not.toMatch(/due_date\s+timestamptz/);
    expect(migrationSql).toMatch(/accepted_on\s+date\b/);
  });

  it('TEST-MIG-0144-09 is re-runnable after an interrupted hosted apply', () => {
    // enable_tenant_rls runs a bare CREATE POLICY, so a second call fails and rolls the whole migration back.
    expect(migrationSql).toContain('FROM pg_policies');
    expect(migrationSql).toContain('CREATE INDEX IF NOT EXISTS');
    expect(migrationSql).toContain('FROM pg_trigger');
    expect(migrationSql).toContain('FROM pg_constraint');
  });

  it('TEST-MIG-0144-10 the rollback undoes everything this migration adds', () => {
    for (const table of NEW_TABLES) {
      expect(rollbackSql).toContain(`DROP TABLE IF EXISTS ${table}`);
    }
    for (const column of NEW_COLUMNS) {
      expect(rollbackSql).toContain(`DROP COLUMN IF EXISTS ${column}`);
    }
    for (const constraint of [
      'sanction_mandate_status_check',
      'sanction_esign_status_check',
      'sanction_esign_completed_check',
    ]) {
      expect(rollbackSql).toContain(`DROP CONSTRAINT IF EXISTS ${constraint}`);
    }
  });

  it('TEST-MIG-0144-11 the rollback refuses to destroy work somebody has done', () => {
    expect(rollbackSql).toContain('RAISE EXCEPTION');
    expect(rollbackSql).toMatch(/Refusing to roll back 0144/);
    // It must not drop sanction.conditions in the name of undoing a migration that never touched it.
    expect(rollbackSql).not.toMatch(/DROP\s+COLUMN\s+(IF\s+EXISTS\s+)?conditions/i);
  });

  it('TEST-MIG-0144-12 verify uses to_regclass, never a regclass cast, so it can run BEFORE the apply', () => {
    // 'app.x'::regclass RAISES 42P01 when the relation does not exist, which is exactly the state verify has to
    // report on before an apply. to_regclass returns NULL instead. This cost a failed dry run on 0141.
    expect(code(verifySql)).not.toMatch(/::regclass/);
    expect(verifySql).toContain('to_regclass');
  });

  it('TEST-MIG-0144-13 verify reads new columns only through the catalogue or to_jsonb, never by name', () => {
    // Postgres parses a statement before running it, so a column the migration has not created yet fails with
    // 42703 and takes the whole script down — on the one run that matters, the one before the apply. Quoted text
    // is stripped first: a name inside a label or an information_schema comparison is a string, not a reference.
    const offenders = verifySql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .map((line) => line.replace(/'[^']*'/g, "''"))
      .filter((line) => NEW_COLUMNS.some((c) => line.includes(c)));
    expect(offenders).toEqual([]);
  });

  it('TEST-MIG-0144-14 verify reads grants from the catalogue ACL, not the role-filtered view', () => {
    // information_schema.role_table_grants is filtered to the querying role, so a correct grant reports FAIL under
    // the read-only account the hosted verify runs as. That cost a false failure on the apply of 0141.
    expect(code(verifySql)).not.toMatch(/role_table_grants/);
    expect(code(verifySql)).toMatch(/aclexplode/);
  });
});

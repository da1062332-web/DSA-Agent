import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0142 (P3-04 geo check-in). Static, like rehearsal-0144.spec.ts, so it runs in `npm test`
 * without Docker.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step; that consent is a
 * database rule and not a convention the application could forget; that nothing here alters a column or a row that
 * existed before, so every attendance record written since 0052 stays valid; and the three verify rules that cost a
 * failed dry run and a false failure on the hosted applies of 0140 and 0141.
 */
describe('Rehearsal for migration 0142: attendance geo check-in', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000142_attendance_geo_checkin.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0142/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0142/rollback.sql'), 'utf8');

  const NEW_COLUMNS = ['latitude', 'longitude', 'accuracy_m', 'location_consent_at'] as const;
  const NEW_CONSTRAINTS = [
    'attendance_location_pair_check',
    'attendance_location_consent_check',
    'attendance_location_range_check',
    'attendance_accuracy_check',
  ] as const;

  /** Statement text only: a rule about SQL should not be satisfied or broken by a comment. */
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0142-01 adds all four columns idempotently and names each one in verify', () => {
    for (const column of NEW_COLUMNS) {
      expect(migrationSql).toContain(`ADD COLUMN IF NOT EXISTS ${column}`);
      expect(verifySql).toContain(column);
    }
  });

  it('TEST-MIG-0142-02 stores coordinates as exact numeric, never as a float', () => {
    expect(migrationSql).toMatch(/latitude\s+numeric\(9,6\)/);
    expect(migrationSql).toMatch(/longitude\s+numeric\(9,6\)/);
    expect(migrationSql).toMatch(/accuracy_m\s+numeric\(7,2\)/);
    // double precision would make a coordinate read back differ from the one stored.
    expect(code(migrationSql)).not.toMatch(/double precision|\bfloat\b|\breal\b/i);
  });

  it('TEST-MIG-0142-03 leaves every column and row that existed before untouched', () => {
    const sql = code(migrationSql);
    // ALTER ... ADD COLUMN only. No ALTER COLUMN, no DROP, no backfill: rows written since 0052 stay exactly as they are.
    expect(sql).not.toMatch(/ALTER COLUMN/i);
    expect(sql).not.toMatch(/DROP COLUMN|DROP TABLE|DROP CONSTRAINT/i);
    expect(sql).not.toMatch(/\bUPDATE\s+attendance_record\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
  });

  it('TEST-MIG-0142-04 makes consent a database rule, not a convention', () => {
    // The one rule the task turns on: a coordinate may not exist without the moment its owner agreed to give it.
    expect(migrationSql).toContain('attendance_location_consent_check');
    expect(migrationSql).toMatch(/CHECK \(latitude IS NULL OR location_consent_at IS NOT NULL\)/);
    // And verify checks it by its definition, so renaming the constraint cannot quietly satisfy the check.
    expect(verifySql).toContain("LIKE '%location_consent_at IS NOT NULL%'");
  });

  it('TEST-MIG-0142-05 refuses half a coordinate, which is a wrong place rather than a weak one', () => {
    expect(migrationSql).toMatch(/CHECK \(\(latitude IS NULL\) = \(longitude IS NULL\)\)/);
  });

  it('TEST-MIG-0142-06 range-checks coordinates and keeps accuracy positive and attached', () => {
    expect(migrationSql).toMatch(/latitude\s+BETWEEN -90\s+AND 90/);
    expect(migrationSql).toMatch(/longitude BETWEEN -180 AND 180/);
    expect(migrationSql).toMatch(/accuracy_m > 0 AND latitude IS NOT NULL/);
  });

  it('TEST-MIG-0142-07 every new column is nullable, so no existing row is invalidated', () => {
    for (const column of NEW_COLUMNS) {
      const decl = new RegExp(
        `ADD COLUMN IF NOT EXISTS ${column}\\s+[a-z]+\\([0-9,]+\\)?;|ADD COLUMN IF NOT EXISTS ${column}[^;]*;`,
      );
      const match = migrationSql.match(decl);
      expect(match).not.toBeNull();
      expect(match![0]).not.toMatch(/NOT NULL/);
      expect(match![0]).not.toMatch(/DEFAULT/);
    }
    expect(verifySql).toContain("is_nullable = 'YES'");
  });

  it('TEST-MIG-0142-08 stores no consent boolean beside the timestamp', () => {
    // Two sources of truth for consent is one too many: the timestamp is it.
    expect(code(migrationSql)).not.toMatch(/location_consent\s+boolean|has_location_consent/);
    expect(verifySql).toContain('no duplicate consent flag was added');
  });

  it('TEST-MIG-0142-09 indexes only the check-ins that have a location', () => {
    expect(migrationSql).toContain('CREATE INDEX IF NOT EXISTS attendance_located_idx');
    expect(migrationSql).toMatch(/WHERE latitude IS NOT NULL/);
  });

  it('TEST-MIG-0142-10 grants nothing and creates no policy, because 0052 already did', () => {
    const sql = code(migrationSql);
    expect(sql).not.toMatch(/\bGRANT\b/i);
    expect(sql).not.toMatch(/CREATE POLICY|ENABLE ROW LEVEL SECURITY|enable_tenant_rls/i);
    // But verify still confirms the table's isolation and grants, since the new columns are only as safe as the table.
    expect(verifySql).toContain('relforcerowsecurity');
    expect(verifySql).toContain('attendance_tenant_isolation');
  });

  it('TEST-MIG-0142-11 rollback refuses while any location or consent is stored', () => {
    expect(rollbackSql).toContain('Refusing to roll back 0142');
    expect(rollbackSql).toMatch(/RAISE EXCEPTION/);
    // It drops the columns only after the guard, and it drops every one it added.
    for (const column of NEW_COLUMNS) {
      expect(rollbackSql).toContain(`DROP COLUMN IF EXISTS ${column}`);
    }
    for (const constraint of NEW_CONSTRAINTS) {
      expect(rollbackSql).toContain(`DROP CONSTRAINT IF EXISTS ${constraint}`);
    }
    expect(rollbackSql).toContain('DROP INDEX IF EXISTS attendance_located_idx');
  });

  it('TEST-MIG-0142-12 verify names a relation with to_regclass, never a ::regclass cast', () => {
    // 'app.x'::regclass RAISES when the relation is absent, which took out the pre-apply dry run of 0140.
    expect(verifySql).toContain("to_regclass('app.attendance_record')");
    expect(code(verifySql)).not.toMatch(/::regclass/);
    expect(code(rollbackSql)).not.toMatch(/::regclass/);
  });

  it('TEST-MIG-0142-13 verify reads new columns through the catalogue, never by name', () => {
    // The whole statement is parsed before it runs, so an unknown column name fails even in a branch not taken.
    expect(verifySql).toContain('information_schema.columns');
    expect(code(verifySql)).not.toMatch(/FROM\s+attendance_record/i);
    // The rollback has to parse on a database where 0142 was never applied, so it reads through to_jsonb.
    expect(rollbackSql).toContain("to_jsonb(a) ->> 'latitude'");
    expect(rollbackSql).toContain("to_jsonb(a) ->> 'location_consent_at'");
  });

  it('TEST-MIG-0142-14 verify reads grants through aclexplode, never role_table_grants', () => {
    // role_table_grants is filtered to the querying role and reported nothing to the read-only account on 0141.
    expect(verifySql).toContain('aclexplode');
    expect(code(verifySql)).not.toMatch(/role_table_grants/);
  });

  it('TEST-MIG-0142-15 the migration is re-runnable, so an interrupted apply can be run again', () => {
    const sql = code(migrationSql);
    const adds = sql.match(/ADD COLUMN/g) ?? [];
    const guardedAdds = sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? [];
    expect(guardedAdds.length).toBe(adds.length);
    // Constraints cannot take IF NOT EXISTS, so each goes on behind a pg_constraint guard.
    for (const constraint of NEW_CONSTRAINTS) {
      expect(sql).toContain(`WHERE conname = '${constraint}'`);
    }
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS');
  });
});

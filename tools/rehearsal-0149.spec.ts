import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0149 (F-02 import of a DSA's existing data). Static, so it runs in `npm test` without Docker;
 * apps/api/test/data-migration-import.int.spec.ts runs the migration, verify and the undo function against a real database.
 */
describe('Rehearsal for migration 0149: import of existing data', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000149_import_existing_data.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0149/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0149/rollback.sql'), 'utf8');
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0149-01 widens the target CHECK to a strict superset and is re-runnable', () => {
    const body = code(migrationSql);
    expect(body).toMatch(
      /CHECK \(target_entity IN \('LEAD', 'CUSTOMER', 'LENDER_CASE_STATUS', 'CONNECTOR', 'APPLICATION', 'LENDER_CASE', 'OPENING_PAYABLE'\)\)/,
    );
    // Found by what it constrains, and skipped when already widened.
    expect(body).toContain("LIKE '%target_entity%'");
    expect(body).toContain("LIKE '%OPENING_PAYABLE%'");
  });

  it('TEST-MIG-0149-02 import_record_link is tenant-scoped, unique per DSA key, and never updated or deleted by dsa_app', () => {
    const body = code(migrationSql);
    expect(body).toContain('CREATE TABLE IF NOT EXISTS app.import_record_link');
    expect(body).toContain('UNIQUE (tenant_id, entity, source_key)');
    expect(body).toContain("CALL app.enable_tenant_rls('app.import_record_link')");
    expect(body).toContain('GRANT SELECT, INSERT ON app.import_record_link TO dsa_app;');
    expect(body).not.toMatch(/GRANT[^;]*(UPDATE|DELETE)[^;]*TO dsa_app/);
  });

  it('TEST-MIG-0149-03 undo is a SECURITY DEFINER function with a pinned search_path, not executable by PUBLIC', () => {
    const body = code(migrationSql);
    expect(body).toMatch(
      /FUNCTION app\.undo_import_record[\s\S]*SECURITY DEFINER SET search_path = app, pg_temp/,
    );
    expect(body).toContain('REVOKE ALL ON FUNCTION app.undo_import_record(text, text, text) FROM PUBLIC;');
    expect(body).toContain('GRANT EXECUTE ON FUNCTION app.undo_import_record(text, text, text) TO dsa_app;');
  });

  it('TEST-MIG-0149-04 undo removes only an untouched, linked record of a batch committed in the last 24 hours', () => {
    const body = code(migrationSql);
    expect(body).toContain('v_lv <> v_link.record_lock_version');
    expect(body).toContain("v_result := 'CHANGED'");
    expect(body).toContain('EXCEPTION WHEN foreign_key_violation');
    expect(body).toContain("v_result := 'IN_USE'");
    // References without a foreign key count too: every app column named for the entity is asked.
    expect(body).toContain("c.column_name LIKE '%\\_' || v_col");
    expect(body).toContain("committed_at > now() - interval '24 hours'");
    expect(body).toContain("status = 'COMPLETED'");
    // Every delete in the function carries the caller's tenant.
    const deletes = body.split('\n').filter((l) => /DELETE FROM app\./.test(l));
    expect(deletes.length).toBeGreaterThanOrEqual(8);
    for (const line of deletes) expect(line).toMatch(/tenant_id = v_tenant/);
  });

  it('TEST-MIG-0149-05 the history guards still refuse every UPDATE, and a DELETE unless undo names the parent', () => {
    const body = code(migrationSql);
    expect(body).toMatch(
      /IF TG_OP = 'DELETE' AND undoing IS NOT NULL AND \(to_jsonb\(OLD\) ->> TG_ARGV\[0\]\) = undoing/,
    );
    expect(body).toContain("RAISE EXCEPTION 'table % is append-only (% rejected)'");
    for (const trigger of [
      'application_party_append_only_import',
      'application_status_history_append_only_import',
      'lender_case_status_history_append_only_import',
    ]) {
      expect(body).toContain(`CREATE TRIGGER ${trigger}`);
      expect(verifySql).toContain(trigger);
    }
  });

  it('TEST-MIG-0149-06 import.undo is granted to the DSA owner only', () => {
    const body = code(migrationSql);
    expect(body).toContain("('import.undo',");
    expect(body).toMatch(/WHERE r\.code = 'ROLE-ORG-OWNER'/);
    expect(body).not.toMatch(/ROLE-TENANT-ADMIN|ROLE-BRANCH-MGR/);
  });

  it('TEST-MIG-0149-07 verify is read-only and reads grants and objects through the catalogue', () => {
    const body = code(verifySql);
    expect(body).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT)\b/im);
    expect(body).not.toContain('::regclass');
    expect(body).not.toContain('role_table_grants');
    expect(body).toContain('aclexplode');
  });

  it('TEST-MIG-0149-08 rollback refuses while any new-target batch exists and restores the unconditional guards', () => {
    const body = code(rollbackSql);
    expect(body).toMatch(/RAISE EXCEPTION 'Refusing to roll back 0149/);
    expect(body).toContain('DROP TABLE IF EXISTS import_record_link;');
    expect(body).toContain('EXECUTE FUNCTION forbid_mutation();');
    expect(body).toContain("CHECK (target_entity IN ('LEAD', 'CUSTOMER', 'LENDER_CASE_STATUS'))");
  });
});

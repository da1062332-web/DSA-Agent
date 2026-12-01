import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0137 (P4-11 lender API connection: the table, its status-map rule, the webhook entry). Static, like rehearsal-0135.spec.ts,
 * so it runs in `npm test` without Docker; the live apply on a throwaway Postgres is
 * apps/api/test/migration-0137-lender-api-connection.int.spec.ts.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step, and that the migration stays additive.
 */
describe('Rehearsal for migration 0137: the lender API connection', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000137_lender_api_connection.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0137/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0137/rollback.sql'), 'utf8');
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0137-01 the table, its index and its function are created only when missing, so a second run changes nothing', () => {
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS lender_api_connection (');
    expect(migrationSql).toContain('CREATE INDEX IF NOT EXISTS lender_api_connection_active_idx');
    expect(migrationSql).toContain('CREATE OR REPLACE FUNCTION lender_api_status_map_ok(');
    expect(migrationSql).toContain('CREATE OR REPLACE FUNCTION resolve_lender_api_entry(');
    expect(migrationSql).toContain("tgname = 'lender_api_connection_touch'");
    expect(migrationSql).toContain("policyname = 'tenant_isolation'");
  });

  it('TEST-MIG-0137-02 a connection holds a vault reference and non-secret config only, and a secret-looking key is refused', () => {
    expect(migrationSql).toContain("credentials_ref  text NOT NULL CHECK (credentials_ref ~ '^vault://");
    expect(migrationSql).toContain('(password|secret|apikey|token|bearer|privatekey)');
    // The reference is this tenant's own, in this connection's own environment: a database rule, not only an API check.
    expect(migrationSql).toContain('lender_api_connection_credentials_own_tenant');
    expect(migrationSql).toContain(
      "starts_with(credentials_ref, 'vault://tenants/' || tenant_id || '/' || lower(environment) || '/')",
    );
    expect(migrationSql).toContain("jsonb_typeof(config) = 'object'");
  });

  it('TEST-MIG-0137-03 the status map accepts only statuses a lender may report, never DRAFT or PACKAGE_READY, and only plain words as keys', () => {
    const fn = migrationSql.slice(
      migrationSql.indexOf('CREATE OR REPLACE FUNCTION lender_api_status_map_ok'),
      migrationSql.indexOf('CREATE TABLE IF NOT EXISTS lender_api_connection'),
    );
    expect(fn).not.toContain("'DRAFT'");
    expect(fn).not.toContain("'PACKAGE_READY'");
    for (const s of ['UNDER_PROCESSING', 'QUERY_RAISED', 'SANCTIONED', 'REJECTED', 'DISBURSED', 'CLOSED']) {
      expect(fn).toContain(`'${s}'`);
    }
    expect(fn).toContain("e.key !~ '^[A-Za-z0-9 _.-]+$'");
    expect(migrationSql).toContain('CONSTRAINT lender_api_connection_active_has_map CHECK (NOT active OR');
  });

  it('TEST-MIG-0137-04 one connection per lender and environment, the lender must exist in the same tenant, and a webhook path is unique and random-shaped', () => {
    expect(migrationSql).toContain('UNIQUE (tenant_id, lender_id, environment)');
    expect(migrationSql).toContain('UNIQUE (webhook_path_id)');
    expect(migrationSql).toContain('FOREIGN KEY (tenant_id, lender_id) REFERENCES lender (tenant_id, id)');
    expect(migrationSql).toContain("webhook_path_id ~ '^lw_[A-Za-z0-9_-]{24,64}$'");
  });

  it('TEST-MIG-0137-05 a connection is never deleted by the application, and the webhook entry answers only an active connection and only dsa_app may call it', () => {
    expect(migrationSql).toContain('GRANT SELECT, INSERT, UPDATE ON lender_api_connection TO dsa_app;');
    expect(code(migrationSql)).not.toMatch(/GRANT[^;]*DELETE[^;]*lender_api_connection/);
    expect(migrationSql).toContain('lender_api_connection_no_delete');
    expect(migrationSql).toContain('SECURITY DEFINER');
    expect(migrationSql).toContain('AND c.active');
    expect(migrationSql).toContain('REVOKE ALL ON FUNCTION resolve_lender_api_entry(text) FROM PUBLIC;');
    expect(migrationSql).toContain('GRANT EXECUTE ON FUNCTION resolve_lender_api_entry(text) TO dsa_app;');
  });

  it('TEST-MIG-0137-06 nothing is dropped or deleted, and no credential or secret column exists', () => {
    const body = code(migrationSql);
    expect(body).not.toMatch(/DROP TABLE|DROP COLUMN|DROP CONSTRAINT|TRUNCATE|DELETE FROM/i);
    const columns = migrationSql
      .slice(
        migrationSql.indexOf('CREATE TABLE IF NOT EXISTS lender_api_connection'),
        migrationSql.indexOf('CREATE INDEX IF NOT EXISTS'),
      )
      .split('\n')
      .map((l) => l.trim().split(/\s+/)[0]!)
      .filter((w) => /^[a-z_]+$/.test(w));
    for (const c of columns) expect(c, c).not.toMatch(/secret|password|token|api_?key|private/);
  });

  it('TEST-MIG-0137-07 the verify script uses to_regclass and the catalogue, never a regclass cast or the grants view', () => {
    const v = code(verifySql);
    expect(v).not.toMatch(/::regclass/);
    expect(v).not.toMatch(/role_table_grants/);
    expect(v).toMatch(/aclexplode/);
    expect(v).toMatch(/to_regclass\('app\.lender_api_connection'\)/);
  });

  it('TEST-MIG-0137-08 the rollback refuses while a connection is active before it changes anything, drops the function before the table it reads, and says what it discards', () => {
    expect(rollbackSql).toContain('rollback refused: a lender API connection is still active');
    expect(rollbackSql.indexOf('rollback refused')).toBeLessThan(
      rollbackSql.indexOf('DROP FUNCTION IF EXISTS app.resolve_lender_api_entry'),
    );
    expect(rollbackSql.indexOf('DROP FUNCTION IF EXISTS app.resolve_lender_api_entry')).toBeLessThan(
      rollbackSql.indexOf('DROP TABLE IF EXISTS app.lender_api_connection'),
    );
    // The map rule is a constraint of the table: the table goes before the function it calls.
    expect(rollbackSql.indexOf('DROP TABLE IF EXISTS app.lender_api_connection')).toBeLessThan(
      rollbackSql.indexOf('DROP FUNCTION IF EXISTS app.lender_api_status_map_ok'),
    );
    expect(rollbackSql).toContain('DATA LOSS');
    expect(rollbackSql).toMatch(/^BEGIN;$/m);
    expect(rollbackSql).toMatch(/^COMMIT;$/m);
    expect(migrationSql).toContain('Apply it BEFORE the application code of P4-11 is deployed');
  });
});

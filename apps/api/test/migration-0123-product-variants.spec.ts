// P4-04 migration 0123 static checks (owner: Dipanshu). No database: runs in `npm test`. The rehearsal on a throwaway Postgres is
// migration-0123-product-variants.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M123 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000123_'))!;
const read = (p: string) => readFileSync(p, 'utf8');
const stripComments = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');

describe('P4-04 migration 0123 (static)', () => {
  const sql = read(path.join(MIGRATIONS, M123));

  it('TEST-M123-S1 the migration is additive: it deletes, truncates, drops and updates nothing', () => {
    const statements = stripComments(sql).replace(/'[^']*'/g, "''");
    expect(statements).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP)\b/i);
    expect(statements).not.toMatch(/\bUPDATE\s+(app\.)?[a-z_]+\s+SET\b/i);
  });

  it('TEST-M123-S2 it adds no permission: variants use application.create, application.update and application.read', () => {
    expect(stripComments(sql)).not.toMatch(/INSERT INTO (app\.)?(permission|role_permission)\b/i);
  });

  it('TEST-M123-S3 old applications stay valid: the variant defaults to FRESH, and no loan account number column exists', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS product_variant text NOT NULL DEFAULT 'FRESH'/);
    expect(stripComments(sql)).not.toMatch(/account|loan_no|\blan\b/i);
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE ON application_insurance_line TO dsa_app;/);
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*application_insurance_line/i);
  });

  it('TEST-M123-S4 the rollback drops the tables and columns in one transaction', () => {
    const rb = stripComments(read(path.join(ROOT, 'tools/sql/batch/123.rollback.sql')));
    expect(rb).toMatch(/^BEGIN;/m);
    expect(rb).toMatch(/^COMMIT;/m);
    expect(rb).toContain('DROP TABLE IF EXISTS app.application_insurance_line;');
    expect(rb).toContain('DROP TABLE IF EXISTS app.application_transfer_detail;');
    expect(rb).toContain('DROP COLUMN IF EXISTS product_variant;');
  });
});

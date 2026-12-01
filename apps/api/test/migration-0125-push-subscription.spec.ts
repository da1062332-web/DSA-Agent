// P3-02 migration 0125 static checks (owner: Dipanshu). No database: runs in `npm test`. The rehearsal on a throwaway Postgres is
// migration-0125-push-subscription.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M125 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000125_'))!;
const read = (p: string) => readFileSync(p, 'utf8');
const stripComments = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');

describe('P3-02 migration 0125 (static)', () => {
  const sql = read(path.join(MIGRATIONS, M125));

  it('TEST-M125-S1 the migration is additive: it deletes, truncates, drops and updates nothing', () => {
    const statements = stripComments(sql).replace(/'[^']*'/g, "''");
    expect(statements).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP)\b/i);
    expect(statements).not.toMatch(/\bUPDATE\s+(app\.)?[a-z_]+\s+SET\b/i);
  });

  it('TEST-M125-S2 it adds no permission: push belongs to every signed-in staff user', () => {
    expect(stripComments(sql)).not.toMatch(/INSERT INTO (app\.)?(permission|role_permission)\b/i);
  });

  it('TEST-M125-S3 the API role may delete a subscription but never a delivery row', () => {
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON push_subscription TO dsa_app;/);
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE ON push_delivery TO dsa_app;/);
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*push_delivery/i);
  });

  it('TEST-M125-S4 the rollback drops both tables in one transaction', () => {
    const rb = stripComments(read(path.join(ROOT, 'tools/sql/batch/125.rollback.sql')));
    expect(rb).toMatch(/^BEGIN;/m);
    expect(rb).toMatch(/^COMMIT;/m);
    expect(rb).toContain('DROP TABLE IF EXISTS app.push_delivery;');
    expect(rb).toContain('DROP TABLE IF EXISTS app.push_subscription;');
  });
});

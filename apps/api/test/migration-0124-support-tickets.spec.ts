// P4-12 migration 0124 static checks (owner: Dipanshu). No database: runs in `npm test`. The rehearsal on a throwaway Postgres,
// rollback included, is in migration-0124-support-tickets.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M124, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M124 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000124_'))!;
const read = (p: string) => readFileSync(p, 'utf8');
const stripComments = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');

/** The (role, permission) pairs of the migration's VALUES list. */
const migrationPairs = (sql: string) => {
  const out = new Set<string>();
  for (const m of sql.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(support_ticket\.[a-z]+)'\s*\)/g))
    out.add(`${m[1]} ${m[2]}`);
  return out;
};
const seedPairs = new Set(
  Object.entries(ROLE_GRANTS_M124).flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`)),
);

describe('P4-12 migration 0124 (static)', () => {
  const sql = read(path.join(MIGRATIONS, M124));

  it('TEST-M124-S1 the migration is additive: it deletes, truncates, drops and updates nothing', () => {
    const statements = stripComments(sql).replace(/'[^']*'/g, "''");
    expect(statements).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP)\b/i);
    expect(statements).not.toMatch(/\bUPDATE\s+(app\.)?[a-z_]+\s+SET\b/i);
  });

  it('TEST-M124-S2 the grants equal the seed (ROLE_GRANTS_M124): every staff role reports, only admin and owner manage', () => {
    expect(migrationPairs(sql)).toEqual(seedPairs);
    const managers = [...seedPairs]
      .filter((p) => p.endsWith('support_ticket.manage'))
      .map((p) => p.split(' ')[0]);
    expect(managers.sort()).toEqual(['ROLE-ORG-OWNER', 'ROLE-TENANT-ADMIN']);
    // Every seeded role ends up able to report a problem.
    for (const r of ROLES) expect(r.permissions, r.code).toContain('support_ticket.create');
    expect(sql).toMatch(/JOIN app\.tenant t ON t\.id = r\.tenant_id AND t\.tenant_type <> 'PLATFORM'/);
  });

  it('TEST-M124-S3 tickets are never deleted, and a resolved or closed ticket must carry its root cause', () => {
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE ON support_ticket TO dsa_app;/);
    expect(stripComments(sql)).not.toMatch(/GRANT[^;]*DELETE[^;]*support_ticket/i);
    expect(sql).toContain('support_ticket_resolution_check');
    expect(sql).toMatch(/CALL enable_tenant_rls\('app\.support_ticket'\)/);
    expect(sql).toMatch(/CALL enable_tenant_rls\('app\.support_sla_setting'\)/);
  });

  it('TEST-M124-S4 the rollback removes the grants, the tables and the two permissions in one transaction', () => {
    const rb = stripComments(read(path.join(ROOT, 'tools/sql/batch/124.rollback.sql')));
    expect(rb).toMatch(/^BEGIN;/m);
    expect(rb).toMatch(/^COMMIT;/m);
    expect(rb).toContain('DROP TABLE IF EXISTS app.support_ticket;');
    expect(rb).toContain('DROP TABLE IF EXISTS app.support_sla_setting;');
    expect(rb).toMatch(
      /DELETE FROM app\.role_permission WHERE permission_code IN \('support_ticket\.create', 'support_ticket\.manage'\)/,
    );
    expect(rb).toMatch(/introduced_in = 'M-124'/);
  });
});

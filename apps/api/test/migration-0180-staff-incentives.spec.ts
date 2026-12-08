// Migration 0180 static checks (task F-04; finance lane, owner Devyani, built by Bhushan). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M180, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M180 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000180_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M180), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0180/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0180/rollback.sql'), 'utf8');
const manifest = readFileSync(path.join(ROOT, 'supabase/MANIFEST.md'), 'utf8');

const TABLES = ['staff_incentive_plan', 'staff_incentive_run', 'staff_incentive_line'];
const CODES = ['incentive.read', 'incentive.manage', 'incentive.approve'];

describe('migration 0180 staff incentives (static)', () => {
  it('TEST-INC-MIG-01 the three tables are tenant-scoped with RLS and dsa_app may select, insert and update but never delete', () => {
    for (const t of TABLES) {
      expect(sql, t).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS ${t}`));
      expect(sql, t).toContain(`CALL enable_tenant_rls('app.${t}')`);
    }
    expect(sql).toMatch(
      /GRANT SELECT, INSERT, UPDATE ON staff_incentive_plan, staff_incentive_run, staff_incentive_line TO dsa_app/,
    );
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*staff_incentive/i);
  });

  it('TEST-INC-MIG-02 the database checks slabs, separation of duties, one live run per month and that a line adds up', () => {
    expect(sql).toMatch(/FUNCTION staff_incentive_slabs_ok/);
    expect(sql).toMatch(/staff_incentive_run_sod_check/);
    expect(sql).toMatch(/approved_by <> prepared_by/);
    expect(sql).toMatch(/staff_incentive_run_period_uq[\s\S]*WHERE status <> 'CANCELLED'/);
    expect(sql).toMatch(/staff_incentive_line_adds_up/);
    expect(sql).toMatch(/final_amount = calculated_amount \+ adjustment_amount/);
  });

  it('TEST-INC-MIG-03 no identity, bank or account column is stored', () => {
    expect(sql).not.toMatch(/\bpan\b|aadhaar|account_number|ifsc|\bdob\b|date_of_birth|mobile|email/i);
  });

  it("TEST-INC-MIG-04 the three permissions exist in the contracts and match the seed, verify and rollback; approve is the owner's only", () => {
    for (const c of CODES) {
      expect(PERMISSION_CODES as readonly string[], c).toContain(c);
      expect(sql, c).toContain(c);
      expect(verify, c).toContain(c);
      expect(rollback, c).toContain(c);
    }
    expect(ROLE_GRANTS_M180).toEqual({
      'ROLE-ORG-OWNER': CODES,
      'ROLE-FINANCE-EXEC': ['incentive.read', 'incentive.manage'],
      'ROLE-BRANCH-MGR': ['incentive.read'],
    });
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M180)) {
      for (const c of codes) expect(sql, `${role} ${c}`).toContain(`('${role}', '${c}')`);
      // The demo seed has no finance executive (M-049 makes that role in each tenant); the roles it has carry the grants.
      const seeded = ROLES.find((r) => r.code === role);
      if (seeded) for (const c of codes) expect(seeded.permissions, `${role} ${c}`).toContain(c);
    }
    for (const r of ROLES.filter((x) => x.code !== 'ROLE-ORG-OWNER')) {
      expect(r.permissions, r.code).not.toContain('incentive.approve');
    }
  });

  it('TEST-INC-MIG-05 the rollback refuses while runs exist, and the MANIFEST lists M-180', () => {
    expect(rollback).toMatch(/Refusing to roll back 0180/);
    expect(rollback).toMatch(/DROP TABLE IF EXISTS app\.staff_incentive_plan/);
    expect(manifest).toMatch(/\| M-180 \| `20261001000180_staff_incentives\.sql`/);
  });
});

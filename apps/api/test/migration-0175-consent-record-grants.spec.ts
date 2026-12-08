// Migration 0175 static checks (owner: Vaibhav; owner decision 2026-12-08, Step 6). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M175, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M175 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000175_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M175), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0175/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0175/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(consent\.record|customer\.read)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M175)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('migration 0175 consent.record grants (static)', () => {
  it('TEST-PERM-M175-01 the migration, the demo seed, the verify script and the rollback list the same 4 role/permission pairs', () => {
    expect(seedPairs).toEqual([
      'ROLE-BRANCH-MGR consent.record',
      'ROLE-LOAN-OPS consent.record',
      'ROLE-LOAN-OPS customer.read',
      'ROLE-ORG-OWNER consent.record',
    ]);
    expect(pairsIn(sql)).toEqual(seedPairs);
    expect(pairsIn(verify)).toEqual(seedPairs);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M175-02 the seeded roles hold the grants, so a newly provisioned tenant gets them too', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M175)) {
      const seeded = ROLES.find((r) => r.code === role);
      expect(seeded, role).toBeDefined();
      for (const c of codes) expect(seeded!.permissions, `${role} ${c}`).toContain(c);
    }
  });

  it('TEST-PERM-M175-03 the codes are in the contracts catalogue; the migration only adds grants', () => {
    expect(PERMISSION_CODES as readonly string[]).toEqual(
      expect.arrayContaining(['consent.record', 'customer.read']),
    );
    expect(sql).not.toMatch(/INSERT INTO app\.permission/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b|\bDROP\b|\bALTER TABLE\b|\bGRANT\b/i);
    expect(sql).toMatch(/tenant_type <> 'PLATFORM'/);
    expect(sql).toMatch(/ON CONFLICT DO NOTHING;/);
    expect(rollback).toContain('dsa_backup.role_permission_pre_m175');
  });
});

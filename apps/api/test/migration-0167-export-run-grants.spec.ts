// Migration 0167 static checks (owner: Bhushan; owner decision 2026-12-05). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M167, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M167 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000167_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M167), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0167/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0167/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(export\.run)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M167)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('migration 0167 export.run grants (static)', () => {
  it('TEST-PERM-M167-01 the migration, the demo seed, the verify script and the rollback list the same 3 role/permission pairs', () => {
    expect(seedPairs).toEqual([
      'ROLE-FINANCE-EXEC export.run',
      'ROLE-ORG-OWNER export.run',
      'ROLE-TENANT-ADMIN export.run',
    ]);
    expect(pairsIn(sql)).toEqual(seedPairs);
    expect(pairsIn(verify)).toEqual(seedPairs);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M167-02 the seeded roles hold export.run, so a newly provisioned tenant gets it too', () => {
    // The demo seed defines Owner (ROLE-ORG-OWNER; M-183 merged ROLE-TENANT-ADMIN into it); finance roles come from migrations.
    expect(ROLES.map((r) => r.code)).toContain('ROLE-ORG-OWNER');
    expect(ROLES.map((r) => r.code)).not.toContain('ROLE-TENANT-ADMIN');
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M167)) {
      const seeded = ROLES.find((r) => r.code === role);
      if (!seeded) continue;
      for (const c of codes) expect(seeded.permissions, `${role} ${c}`).toContain(c);
    }
  });

  it('TEST-PERM-M167-03 the code is in the contracts catalogue; the migration only adds grants', () => {
    expect(PERMISSION_CODES as readonly string[]).toContain('export.run');
    expect(sql).not.toMatch(/INSERT INTO app\.permission/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b|\bDROP\b|\bALTER TABLE\b|\bGRANT\b/i);
    expect(sql).toMatch(/tenant_type <> 'PLATFORM'/);
    expect(sql).toMatch(/ON CONFLICT DO NOTHING;/);
    expect(rollback).toContain('dsa_backup.role_permission_pre_m167');
  });
});

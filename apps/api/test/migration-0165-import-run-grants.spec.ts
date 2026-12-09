// Migration 0165 static checks (owner: Bhushan; F-02 follow-up, owner decision 2026-12-05). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M149, ROLE_GRANTS_M165, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M165 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000165_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M165), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0165/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0165/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(import\.run)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M165)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('migration 0165 import.run grants (static)', () => {
  it('TEST-PERM-M165-01 the migration, the demo seed, the verify script and the rollback list the same 2 role/permission pairs', () => {
    expect(seedPairs).toEqual(['ROLE-ORG-OWNER import.run', 'ROLE-TENANT-ADMIN import.run']);
    expect(pairsIn(sql)).toEqual(seedPairs);
    expect(pairsIn(verify)).toEqual(seedPairs);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M165-02 the seeded roles hold import.run, so a newly provisioned tenant gets it too; undo stays the owner’s', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M165)) {
      if (role === 'ROLE-TENANT-ADMIN') continue; // Merged into ROLE-ORG-OWNER ("Owner") by M-183.
      const seeded = ROLES.find((r) => r.code === role);
      expect(seeded, role).toBeDefined();
      for (const c of codes) expect(seeded!.permissions, `${role} ${c}`).toContain(c);
    }
    expect(Object.keys(ROLE_GRANTS_M149)).toEqual(['ROLE-ORG-OWNER']);
    expect(ROLES.filter((r) => r.permissions.includes('import.undo')).map((r) => r.code)).toEqual([
      'ROLE-ORG-OWNER',
    ]);
  });

  it('TEST-PERM-M165-03 the code is in the contracts catalogue; the migration only adds grants', () => {
    expect(PERMISSION_CODES as readonly string[]).toContain('import.run');
    expect(sql).not.toMatch(/INSERT INTO app\.permission/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b|\bDROP\b|\bALTER TABLE\b|\bGRANT\b/i);
    expect(sql).toMatch(/tenant_type <> 'PLATFORM'/);
    expect(sql).toMatch(/ON CONFLICT DO NOTHING;/);
    expect(rollback).toContain('dsa_backup.role_permission_pre_m165');
  });
});

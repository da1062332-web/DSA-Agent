// Migration 0170 static checks (owner: Bhushan; owner decisions 2026-12-08). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M170, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M170 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000170_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M170), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0170/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0170/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(connector\.[a-z_]+)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M170)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();
// verify.sql also names the roles that must NOT gain approval, in a NOT EXISTS check; only the wanted() list is a pair list.
const wantedIn = (text: string) => pairsIn(text.slice(0, text.indexOf('unchanged:')));

describe('migration 0170 connector role gaps (static)', () => {
  it('TEST-PERM-M170-01 the migration, the demo seed, the verify script and the rollback list the same 5 role/permission pairs', () => {
    expect(seedPairs).toEqual([
      'ROLE-COMPLIANCE connector.read',
      'ROLE-COMPLIANCE connector.read_all',
      'ROLE-FINANCE-EXEC connector.bank_change_approve',
      'ROLE-FINANCE-EXEC connector.read',
      'ROLE-RM connector.read',
    ]);
    expect(pairsIn(sql)).toEqual(seedPairs);
    expect(wantedIn(verify)).toEqual(seedPairs);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M170-02 the owner’s choices hold: the tenant administrator and branch manager gain no approval, nobody gains a write code', () => {
    const granted = Object.values(ROLE_GRANTS_M170).flat();
    expect(granted).not.toContain('connector.manage');
    expect(granted).not.toContain('connector.bank_account_manage');
    expect(granted).not.toContain('connector.agreement_manage');
    expect(granted).not.toContain('connector.portal_user_manage');
    expect(Object.keys(ROLE_GRANTS_M170)).not.toContain('ROLE-TENANT-ADMIN');
    expect(Object.keys(ROLE_GRANTS_M170)).not.toContain('ROLE-BRANCH-MGR');
    // Only finance approves bank accounts; the seed's owner role keeps it from earlier migrations.
    const approvers = Object.entries(ROLE_GRANTS_M170)
      .filter(([, codes]) => codes.includes('connector.bank_change_approve'))
      .map(([role]) => role);
    expect(approvers).toEqual(['ROLE-FINANCE-EXEC']);
    // Compliance gets the read-only widening and no bank access.
    expect(ROLE_GRANTS_M170['ROLE-COMPLIANCE']).not.toContain('connector.bank_change_approve');
  });

  it('TEST-PERM-M170-03 the seeded roles hold the codes, so a newly provisioned tenant gets them too', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M170)) {
      const seeded = ROLES.find((r) => r.code === role);
      if (!seeded) continue; // finance roles come from migrations; the demo seed may not define them
      for (const c of codes) expect(seeded.permissions, `${role} ${c}`).toContain(c);
    }
    expect(ROLES.map((r) => r.code)).toEqual(expect.arrayContaining(['ROLE-RM', 'ROLE-COMPLIANCE']));
  });

  it('TEST-PERM-M170-04 connector.read_all is in the contracts catalogue and the migration adds it to the catalogue; it only adds', () => {
    expect(PERMISSION_CODES as readonly string[]).toContain('connector.read_all');
    expect(sql).toMatch(/INSERT INTO app\.permission[\s\S]*'connector\.read_all'/);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b|\bDROP\b|\bALTER TABLE\b|\bGRANT\b/i);
    expect(sql).toMatch(/tenant_type <> 'PLATFORM'/);
    expect(sql.match(/ON CONFLICT DO NOTHING;/g)).toHaveLength(2);
    expect(rollback).toContain('dsa_backup.role_permission_pre_m170');
  });
});

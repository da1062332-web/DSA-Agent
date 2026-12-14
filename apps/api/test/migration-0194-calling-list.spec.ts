// Migration 0194 static checks (calling lists). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M194, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M194 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000194_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M194), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0194/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0194/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [
    ...new Set(
      [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(calling_list\.[a-z]+)'\s*\)/g)].map(
        (m) => `${m[1]} ${m[2]}`,
      ),
    ),
  ].sort();
const seedPairs = Object.entries(ROLE_GRANTS_M194)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('migration 0194 calling lists (static)', () => {
  it('TEST-PERM-M194-01 the migration, the demo seed, the verify script and the rollback list the same role/permission pairs', () => {
    expect(seedPairs).toEqual(['ROLE-ORG-OWNER calling_list.manage', 'ROLE-SALES-EXEC calling_list.work']);
    expect(pairsIn(sql)).toEqual(seedPairs);
    expect(pairsIn(verify)).toEqual(seedPairs);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M194-02 the Owner shares lists out and does not call them; the Telecaller calls and cannot upload', () => {
    const of = (code: string) => ROLES.find((r) => r.code === code)!.permissions;
    expect(of('ROLE-ORG-OWNER')).toContain('calling_list.manage');
    expect(of('ROLE-ORG-OWNER')).not.toContain('calling_list.work');
    expect(of('ROLE-SALES-EXEC')).toContain('calling_list.work');
    expect(of('ROLE-SALES-EXEC')).not.toContain('calling_list.manage');
    for (const code of ['calling_list.manage', 'calling_list.work'])
      expect(PERMISSION_CODES as readonly string[]).toContain(code);
  });

  it('TEST-CALL-M194-03 both tables get tenant row security, no delete grant, and one open entry per number', () => {
    for (const table of ['calling_list', 'calling_list_entry']) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table} `);
      expect(sql).toMatch(new RegExp(`enable_tenant_rls\\('app\\.${table}'`));
    }
    expect(sql).not.toMatch(/GRANT[^;]*\bDELETE\b[^;]*calling_list/i);
    expect(sql).toMatch(/CREATE UNIQUE INDEX[^;]*mobile_hash[^;]*WHERE status IN \('PENDING', 'CALLBACK'\)/);
  });
});

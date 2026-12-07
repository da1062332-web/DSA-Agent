// P4-15 migration 0106 static checks (owner: Vaibhav). No database: runs in `npm test`. The rehearsal on a throwaway Postgres is
// migration-0106-bank-analysis.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M106, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M106 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000106_'))!;
const read = (p: string) => readFileSync(p, 'utf8');
const stripComments = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');

const pairsIn = (sql: string, pattern: RegExp): Set<string> => {
  const rows = pattern.exec(sql)?.[1] ?? '';
  const out = new Set<string>();
  for (const m of rows.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'([a-z_.]+)'\s*\)/g)) out.add(`${m[1]} ${m[2]}`);
  return out;
};
const seedPairs = new Set(
  Object.entries(ROLE_GRANTS_M106).flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`)),
);

describe('P4-15 migration 0106 (static)', () => {
  const sql = read(path.join(MIGRATIONS, M106));
  const code = stripComments(sql);

  it('TEST-M106-S1 the migration, the verify script and the demo seed grant exactly the same role/permission pairs', () => {
    const fromSql = pairsIn(sql, /VALUES\s*(.*?)\)\s*AS g\(role_code, permission_code\)/is);
    const fromVerify = pairsIn(
      read(path.join(ROOT, 'tools/sql/batch/106.verify.sql')),
      /grants\(role_code, permission_code\) AS \(VALUES(.*?)\)\s*\n\s*SELECT/is,
    );
    expect([...fromSql].sort()).toEqual([
      'ROLE-LOAN-OPS bank_analysis.run',
      'ROLE-ORG-OWNER bank_analysis.run',
      'ROLE-RM bank_analysis.read',
    ]);
    expect([...fromSql].sort()).toEqual([...seedPairs].sort());
    expect([...fromVerify].sort()).toEqual([...seedPairs].sort());
  });

  it('TEST-M106-S2 the seeded roles hold the new codes, and the catalogue lists them', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M106)) {
      const seeded = ROLES.find((r) => r.code === role);
      expect(seeded, role).toBeDefined();
      for (const c of codes) expect(seeded!.permissions, `${role} ${c}`).toContain(c);
    }
    expect(PERMISSION_CODES).toEqual(expect.arrayContaining(['bank_analysis.run', 'bank_analysis.read']));
  });

  it('TEST-M106-S3 the migration is additive: it deletes, truncates and updates nothing, and drops only the consent check it re-creates', () => {
    const statements = code.replace(/'[^']*'/g, "''");
    expect(statements).not.toMatch(/\b(DELETE|TRUNCATE)\b/i);
    expect(statements).not.toMatch(/\bUPDATE\s+(app\.)?[a-z_]+\s+SET\b/i);
    expect(statements).not.toMatch(/\bDROP\s+(TABLE|COLUMN|INDEX)\b/i);
    expect(code).toMatch(/DROP CONSTRAINT %I/);
  });

  it('TEST-M106-S4 the consent purpose list keeps the five existing values and adds BANK_STATEMENT_ANALYSIS', () => {
    const list =
      /CONSTRAINT consent_record_purpose_check CHECK \(purpose IN \(([^)]*)\)/s.exec(code)?.[1] ?? '';
    const values = [...list.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(values).toEqual([
      'CONTACT',
      'LOAN_PROCESSING',
      'SHARE_WITH_LENDER',
      'VERIFICATION_CHECK',
      'MARKETING',
      'BANK_STATEMENT_ANALYSIS',
    ]);
  });

  it('TEST-M106-S5 no column can hold a full account number, and no retention or purge rule is set', () => {
    const table =
      /CREATE TABLE IF NOT EXISTS bank_statement_analysis \(([\s\S]*?)\n\);/.exec(code)?.[1] ?? '';
    const columns = [...table.matchAll(/^\s{2}([a-z_0-9]+)\s/gm)].map((m) => m[1]);
    expect(columns).toContain('account_last4');
    expect(columns.filter((c) => /account/.test(c!) && c !== 'account_last4')).toEqual([]);
    expect(table).toMatch(/account_last4 ~ '\^\[0-9\]\{4\}\$'/);
    expect(columns.filter((c) => /retention|purge|expires/.test(c!))).toEqual([]);
  });
});

// P4-15 migration 0133 static checks (owner: Vaibhav). No database: runs in `npm test`. The rehearsal is
// migration-0133-bank-analysis.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M133, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M133 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000133_'))!;
const read = (p: string) => readFileSync(p, 'utf8');
const code = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');
const pairsIn = (sql: string, pattern: RegExp) => {
  const rows = pattern.exec(sql)?.[1] ?? '';
  return [...rows.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'([a-z_.]+)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
};
const seedPairs = Object.entries(ROLE_GRANTS_M133)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('P4-15 migration 0133 (static)', () => {
  const sql = read(path.join(MIGRATIONS, M133));

  it('TEST-M133-S1 the migration, the verify script and the demo seed grant the same pairs: read for Loan operations and the DSA owner', () => {
    expect(pairsIn(sql, /VALUES\s*(.*?)\)\s*AS g\(role_code, permission_code\)/is)).toEqual([
      'ROLE-LOAN-OPS bank_analysis.read',
      'ROLE-ORG-OWNER bank_analysis.read',
    ]);
    expect(seedPairs).toEqual(['ROLE-LOAN-OPS bank_analysis.read', 'ROLE-ORG-OWNER bank_analysis.read']);
    expect(
      pairsIn(
        read(path.join(ROOT, 'tools/sql/batch/133.verify.sql')),
        /grants\(role_code, permission_code\) AS \(VALUES(.*?)\)\s*\n\s*SELECT/is,
      ),
    ).toEqual(seedPairs);
    for (const role of ['ROLE-LOAN-OPS', 'ROLE-ORG-OWNER', 'ROLE-RM']) {
      expect(ROLES.find((r) => r.code === role)!.permissions, role).toContain('bank_analysis.read');
    }
  });

  it('TEST-M133-S2 additive: deletes, truncates and updates nothing; drops only the two checks it re-creates', () => {
    const statements = code(sql).replace(/'[^']*'/g, "''");
    expect(statements).not.toMatch(/\b(DELETE|TRUNCATE)\b/i);
    expect(statements).not.toMatch(/\bUPDATE\s+(app\.)?[a-z_]+\s+SET\b/i);
    expect(statements).not.toMatch(/\bDROP\s+(TABLE|COLUMN|INDEX)\b/i);
    expect(code(sql).match(/DROP CONSTRAINT %I/g)).toHaveLength(2);
  });

  it('TEST-M133-S3 uploaded_via keeps the four earlier values and adds PROVIDER; the consent repair appends and never retypes', () => {
    expect(sql).toMatch(
      /uploaded_via IN \('STAFF', 'CUSTOMER_LINK', 'CONNECTOR', 'PARTNER_API', 'PROVIDER'\)/,
    );
    expect(code(sql)).toMatch(/unnest\(v_values \|\| v_add\)/);
    expect(code(sql)).toMatch(
      /to_regclass\('app\.credit_report'\) IS NOT NULL AND NOT \('BUREAU_PULL' = ANY \(v_values\)\)/,
    );
  });

  it('TEST-M133-S4 no retention, expiry or purge rule is set (retention follows the application, owner decision 2026-11-30)', () => {
    expect(code(sql)).not.toMatch(/retention|purge|expires_at|ttl/i);
  });
});

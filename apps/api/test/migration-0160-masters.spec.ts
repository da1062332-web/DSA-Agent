// P4-06 migration 0160 static checks (owner: Vaibhav). No database: runs in `npm test`. The rehearsal is in masters.int.spec.ts.
// The constitution and property-type master codes must stay equal to the codes the customer-profile and collateral APIs accept.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { COLLATERAL_PROPERTY_TYPES, CONSTITUTIONS } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M160 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000160_'))!;
const read = (p: string) => readFileSync(p, 'utf8');
const code = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');
const verifyPairs = () =>
  [
    ...read(path.join(ROOT, 'tools/sql/batch/160.verify.sql')).matchAll(
      /\('(constitutions|property_types)', '([A-Z_]+)'\)/g,
    ),
  ]
    .map((m) => `${m[1]}.${m[2]}`)
    .sort();

describe('P4-06 migration 0160 (static)', () => {
  it('TEST-M160-S1 the verify script checks exactly the codes the APIs accept', () => {
    const api = [
      ...CONSTITUTIONS.map((c) => `constitutions.${c}`),
      ...COLLATERAL_PROPERTY_TYPES.map((c) => `property_types.${c}`),
    ].sort();
    expect(verifyPairs()).toEqual(api);
  });

  it('TEST-M160-S2 retires, never deletes; changes only rows nobody edited', () => {
    const sql = code(read(path.join(MIGRATIONS, M160)));
    expect(sql).not.toMatch(/\b(DELETE|TRUNCATE|DROP)\b/i);
    for (const update of sql.match(/UPDATE[\s\S]*?;/g) ?? []) {
      expect(update).toMatch(/created_by = 'SYSTEM:migration' AND lock_version = 1/);
    }
  });
});

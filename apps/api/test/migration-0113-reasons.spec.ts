// P4-01 migration 0113 static checks (owner: Bhushan). No database: runs in `npm test`. The rehearsal is in
// migration-0113-reasons.int.spec.ts. The default reasons the migration seeds must stay equal to DEFAULT_REASON_MASTERS (the API
// seeds the same rows for a tenant created later), and the database lists must stay equal to the contract lists.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_REASON_MASTERS, ENQUIRY_OUTCOMES, REASON_TYPES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M113 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000113_'))!;
const code = readFileSync(path.join(MIGRATIONS, M113), 'utf8')
  .split('\n')
  .filter((l) => !l.trimStart().startsWith('--'))
  .join('\n');

describe('P4-01 migration 0113 (static)', () => {
  it('TEST-RSN-M113-S1 the seeded defaults are exactly DEFAULT_REASON_MASTERS', () => {
    const seeded = [...code.matchAll(/\('([A-Z_]+)',\s*'([A-Z0-9_]+)',\s*'([^']+)',\s*(\d+)\)/g)]
      .map((m) => `${m[1]}|${m[2]}|${m[3]}|${m[4]}`)
      .sort();
    const contract = DEFAULT_REASON_MASTERS.map(
      (d) => `${d.reasonType}|${d.code}|${d.label}|${d.sortOrder}`,
    ).sort();
    expect(seeded).toEqual(contract);
  });

  it('TEST-RSN-M113-S2 the reason types and enquiry outcomes in the CHECKs are the contract lists', () => {
    const typeCheck = /reason_type IN \(([^)]+)\)/.exec(code)![1]!;
    expect(
      typeCheck
        .split(',')
        .map((s) => s.trim().replace(/'/g, ''))
        .sort(),
    ).toEqual([...REASON_TYPES].sort());
    const outcomeCheck = /enquiry_outcome IN \(([^)]+)\)/.exec(code)![1]!;
    expect(
      outcomeCheck
        .split(',')
        .map((s) => s.trim().replace(/'/g, ''))
        .sort(),
    ).toEqual([...ENQUIRY_OUTCOMES].sort());
  });

  it('TEST-RSN-M113-S3 additive only: nothing deleted or dropped beyond its own re-run guards, no DELETE grant', () => {
    expect(code).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP TABLE|DROP COLUMN)\b/i);
    expect(code).not.toMatch(/GRANT[^;]*DELETE/i);
    expect(code).toMatch(/GRANT SELECT, INSERT ON lead_enquiry_history TO dsa_app/);
    expect(code).toMatch(/tenant_type <> 'PLATFORM'/);
  });
});

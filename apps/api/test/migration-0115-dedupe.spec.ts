// P4-03 migration 0115 static checks (owner: Bhushan). No database: runs in `npm test`. The rehearsal is in
// migration-0115-dedupe.int.spec.ts. The database lists must stay equal to the contract lists.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DEDUPE_MATCH_REASONS, LENDER_DEDUPE_OUTCOMES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M115 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000115_'))!;
const code = readFileSync(path.join(MIGRATIONS, M115), 'utf8')
  .split('\n')
  .filter((l) => !l.trimStart().startsWith('--'))
  .join('\n');

describe('P4-03 migration 0115 (static)', () => {
  it('TEST-DDP-M115-S1 the match reasons and lender outcomes in the CHECKs are the contract lists', () => {
    const reasons = /match_reasons <@ ARRAY\[([^\]]+)\]::text\[\]\),\n\s+matched_ids/.exec(code)![1]!;
    expect(
      reasons
        .split(',')
        .map((s) => s.trim().replace(/'/g, ''))
        .sort(),
    ).toEqual([...DEDUPE_MATCH_REASONS].sort());
    const outcomes = /outcome\s+text NOT NULL CHECK \(outcome IN \(([^)]+)\)\)/.exec(code)![1]!;
    expect(
      outcomes
        .split(',')
        .map((s) => s.trim().replace(/'/g, ''))
        .sort(),
    ).toEqual([...LENDER_DEDUPE_OUTCOMES].sort());
  });

  it('TEST-DDP-M115-S2 additive only: nothing deleted, no DELETE grant, results append-only', () => {
    expect(code).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP TABLE|DROP COLUMN|UPDATE \w+ SET)\b/i);
    expect(code).not.toMatch(/GRANT[^;]*DELETE/i);
    expect(code).toMatch(/GRANT SELECT, INSERT ON dedupe_result TO dsa_app/);
    expect(code).toMatch(/dedupe_result_append_only BEFORE UPDATE OR DELETE/);
  });

  it('TEST-DDP-M115-S3 a lender reference is only ever stored masked; customer pairs are never merged', () => {
    expect(code).toContain(String.raw`reference_masked ~ '^\*{4,}[A-Za-z0-9]{0,4}$'`);
    expect(code).not.toMatch(/\blender_reference\b/);
    expect(code).toMatch(/status IN \('OPEN','CONFIRMED','DISMISSED'\)/);
    expect(code).not.toMatch(/customer_duplicate_review[\s\S]*'MERGED'/);
  });
});

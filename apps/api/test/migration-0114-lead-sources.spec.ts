// P4-02 migration 0114 static checks (owner: Bhushan). No database: runs in `npm test`. The rehearsal is in
// migration-0114-lead-sources.int.spec.ts. The database lists must stay equal to the contract lists.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LEAD_SOURCE_PROVIDERS } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { LEAD_SOURCES } from '../src/modules/crm/leads/types';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M114 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000114_'))!;
const code = readFileSync(path.join(MIGRATIONS, M114), 'utf8')
  .split('\n')
  .filter((l) => !l.trimStart().startsWith('--'))
  .join('\n');
const list = (re: RegExp) =>
  re
    .exec(code)![1]!
    .split(',')
    .map((s) => s.trim().replace(/'/g, ''))
    .sort();

describe('P4-02 migration 0114 (static)', () => {
  it('TEST-LSC-M114-S1 the lead sources and providers in the CHECKs are the contract lists', () => {
    expect(list(/CHECK \(source IN \(([^)]+)\)\)/)).toEqual([...LEAD_SOURCES].sort());
    expect(list(/provider IN \(([^)]+)\)/)).toEqual([...LEAD_SOURCE_PROVIDERS].sort());
  });

  it('TEST-LSC-M114-S2 additive only: nothing deleted, no DELETE grant, events append-only', () => {
    expect(code).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP TABLE|DROP COLUMN)\b/i);
    expect(code).not.toMatch(/GRANT[^;]*DELETE/i);
    expect(code).toMatch(/GRANT SELECT, INSERT ON lead_source_event TO dsa_app/);
    expect(code).toMatch(/lead_source_event_append_only BEFORE UPDATE OR DELETE/);
  });

  it('TEST-LSC-M114-S3 a secret is only ever stored sealed, and the resolver returns an active connector only', () => {
    expect(code).toMatch(/secret_sealed\s+text NOT NULL CHECK/);
    expect(code).not.toMatch(/\bsecret\s+text\b/);
    expect(code).toMatch(/WHERE id = p_connector_id AND active/);
    expect(code).toMatch(/SECURITY DEFINER/);
  });
});

// P4-14 migration 0117 static checks (owner: Bhushan). No database: runs in `npm test`. The migration is rehearsed against a real database by
// telephony.int.spec.ts (every table, the consent purpose and the grants are used there). The database lists must stay equal to the contract
// lists and to the demo seed.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  CONSENT_PURPOSES,
  ID_PREFIXES,
  PERMISSION_CODES,
  STANDARD_CAPABILITY_DESCRIPTORS,
  TELEPHONY_CALL_STATUSES,
  TELEPHONY_CAPABILITY,
  TELEPHONY_PROVIDERS,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M117 } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M117 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000117_'))!;
const code = readFileSync(path.join(MIGRATIONS, M117), 'utf8')
  .split('\n')
  .filter((l) => !l.trimStart().startsWith('--'))
  .join('\n');
const verify = readFileSync(path.join(ROOT, 'tools/sql/batch/117.verify.sql'), 'utf8');
const list = (s: string) =>
  s
    .split(',')
    .map((v) => v.trim().replace(/'/g, ''))
    .sort();

describe('P4-14 migration 0117 (static)', () => {
  it('TEST-TEL-M117-S1 the role grants are the demo seed grants, and the permissions are contract codes', () => {
    const block = /\(VALUES\s*([\s\S]*?)\)\s*AS g\(role_code, permission_code\)/.exec(code)![1]!;
    const pairs = [...block.matchAll(/\('([A-Z-]+)',\s*'([a-z_.]+)'\)/g)]
      .map((m) => `${m[1]} ${m[2]}`)
      .sort();
    const seeded = Object.entries(ROLE_GRANTS_M117)
      .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
      .sort();
    expect(pairs).toEqual(seeded);
    expect(pairs).toHaveLength(6);
    for (const c of ['telephony.call', 'call_recording.read']) {
      expect(PERMISSION_CODES).toContain(c);
      expect(code).toContain(`('${c}', `);
      expect(verify).toContain(c);
    }
  });

  it('TEST-TEL-M117-S2 the call statuses are the contract list; ids, consent purpose and capability are in the contracts', () => {
    const statuses = /CHECK \(status IN \(([^)]+)\)\),/.exec(
      code.slice(code.indexOf('CREATE TABLE IF NOT EXISTS telephony_call ')),
    )![1]!;
    expect(list(statuses)).toEqual([...TELEPHONY_CALL_STATUSES].sort());
    for (const p of ['tcl', 'tan', 'tce']) expect(ID_PREFIXES).toContain(p);
    expect(CONSENT_PURPOSES).toContain('CALL_RECORDING');
    expect(code).toContain("'CALL_RECORDING'");
    expect(STANDARD_CAPABILITY_DESCRIPTORS.map((d) => d.capability)).toContain(TELEPHONY_CAPABILITY);
    expect(TELEPHONY_PROVIDERS).toEqual(['EXOTEL', 'MOCK_TELEPHONY']);
  });

  it('TEST-TEL-M117-S3 additive only; no full number can be stored; callback events are append-only and counted once', () => {
    expect(code).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP TABLE|DROP COLUMN|UPDATE \w+ SET)\b/i);
    expect(code).not.toMatch(/GRANT[^;]*DELETE/i);
    expect(code).toMatch(/!~ '\[0-9\]\{5,\}'/);
    expect(code).toMatch(/telephony_call_event_once UNIQUE \(tenant_id, connection_id, provider_event_id\)/);
    expect(code).toMatch(/forbid_mutation/);
    expect(code).toMatch(/SECURITY DEFINER\s+SET search_path = app, pg_temp/);
  });
});

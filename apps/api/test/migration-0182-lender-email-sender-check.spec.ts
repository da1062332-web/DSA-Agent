// Migration 0182 (task F-05 after review, 2026-12-09): DKIM check before an automatic status. Static checks, no database: runs in `npm test`.
// The behaviour is covered against Postgres by lender-email.int.spec.ts (TEST-LEM-110, TEST-LEM-111).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LENDER_EMAIL_OUTCOMES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const FILE = '20261001000182_lender_email_sender_check.sql';
const m182 = readFileSync(path.join(MIGRATIONS, FILE), 'utf8');
const sqlOnly = m182
  .split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n');

describe('migration 0182 lender email sender check (static)', () => {
  it('TEST-M182-01 it comes after 0178, whose table it changes', () => {
    const files = readdirSync(MIGRATIONS).sort();
    expect(files.indexOf(FILE)).toBeGreaterThan(files.indexOf('20261001000178_lender_email_status.sql'));
  });

  it('TEST-M182-02 the outcome CHECK lists exactly the contract outcomes', () => {
    const check = /CHECK \(outcome IN \(([^)]*)\)\)/.exec(sqlOnly)?.[1] ?? '';
    const listed = [...check.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
    expect(listed).toEqual([...LENDER_EMAIL_OUTCOMES].sort());
  });

  it('TEST-M182-03 sender_verified defaults to false, an earlier automatic PENDING email goes to review, and no grant or table changes', () => {
    expect(sqlOnly).toMatch(/ADD COLUMN IF NOT EXISTS sender_verified boolean NOT NULL DEFAULT false/);
    expect(sqlOnly).toMatch(
      /SET automatic = false, outcome = 'SENDER_NOT_VERIFIED'[\s\S]*WHERE state = 'PENDING' AND automatic/,
    );
    expect(sqlOnly).not.toMatch(/\b(GRANT|REVOKE|CREATE TABLE|DROP TABLE|DELETE)\b/i);
  });

  it('TEST-M182-REC it is in the manifest and the lock file, with verify and rollback scripts', () => {
    const manifest = readFileSync(path.join(ROOT, 'supabase/MANIFEST.md'), 'utf8');
    const lock = JSON.parse(readFileSync(path.join(ROOT, 'supabase/migrations.lock.json'), 'utf8')) as Record<
      string,
      string
    >;
    expect(manifest).toMatch(/\| M-182 \| `20261001000182_lender_email_sender_check\.sql`/);
    expect(lock[FILE]).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(path.join(ROOT, 'tools/sql/0182/verify.sql'), 'utf8')).toMatch(/PASS/);
    expect(readFileSync(path.join(ROOT, 'tools/sql/0182/rollback.sql'), 'utf8')).toMatch(
      /BEGIN;[\s\S]*COMMIT;/,
    );
  });
});

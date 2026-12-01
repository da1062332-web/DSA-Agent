// P4-13 9.5.2 TEST-WRAP: the hosted apply wrapper records the migration in Supabase's history (owner: Vaibhav). Runs the real script on
// a temporary migration outside the repository; no database.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = path.join(__dirname, 'sql/make-apply-run.mjs');
let dir = '';
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

function wrap(fileName: string, sql: string) {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wrap-'));
  const src = path.join(dir, fileName);
  writeFileSync(src, sql);
  const out = path.join(dir, 'out');
  const log = execFileSync(process.execPath, [SCRIPT, src, out], { encoding: 'utf8' });
  return { log, wrapper: readFileSync(path.join(out, 'apply-run.sql'), 'utf8') };
}

describe('P4-13 9.5.2 apply wrapper', () => {
  it('TEST-WRAP-01 records the version in supabase_migrations.schema_migrations inside the same transaction, after the migration', () => {
    const { log, wrapper } = wrap('20261001000999_demo_change.sql', 'SELECT 1;\n');
    expect(log).toMatch(/body equals the migration: YES/);
    expect(wrapper).toMatch(/^-- Apply wrapper[\s\S]*\nBEGIN;\n\nSELECT 1;\n[\s\S]*COMMIT;\n$/);
    const ledger = wrapper.slice(wrapper.indexOf('-- supabase migration history'));
    expect(ledger).toContain("WHERE version = '20261001000999'");
    expect(ledger).toContain("'20261001000999', 'demo_change'");
    expect(ledger).toMatch(/to_regclass\('supabase_migrations\.schema_migrations'\) IS NOT NULL/);
    expect(ledger).toMatch(/EXCEPTION WHEN others THEN\s+RAISE WARNING/);
    expect(wrapper.indexOf('SELECT 1;')).toBeLessThan(wrapper.indexOf('-- supabase migration history'));
  });

  it('TEST-WRAP-02 a file without a version prefix gets no history block, and the body check still passes', () => {
    const { log, wrapper } = wrap('manual_fix.sql', 'SELECT 2;');
    expect(log).toMatch(/body equals the migration: YES/);
    expect(wrapper).not.toContain('supabase migration history');
  });
});

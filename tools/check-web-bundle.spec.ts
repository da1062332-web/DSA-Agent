// P4-13 9.2.2 TEST-BUILD: the production bundle check (owner: Vaibhav). Synthetic files in a temporary folder.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script without type declarations
import { checkBundle } from './check-web-bundle.mjs';

let dir = '';
const build = (files: Record<string, string>) => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
  mkdirSync(path.join(dir, 'assets'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
};
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

describe('P4-13 production bundle check', () => {
  it('TEST-BUILD-01 a clean bundle passes; the test sign-in clean-up markers are allowed', () => {
    const d = build({
      'index.html': '<title>app</title>',
      'assets/index.js':
        'const a={VITE_SUPABASE_URL:"https://x.supabase.co"};localStorage.removeItem("dsa_bypass_active");',
    });
    expect(checkBundle(d)).toEqual([]);
  });

  it('TEST-BUILD-02 a VITE_TEST_ value, the test sign-in endpoint, the MFA switch and a secret key each fail', () => {
    const d = build({
      'assets/a.js': 'const e={VITE_TEST_BYPASS_OTP:"000000"};',
      'assets/b.js': 'fetch("/public/v1/auth/test-login")',
      'assets/c.js': 'if(env.VITE_DISABLE_MFA)x()',
      // built at run time, so the repository secret scan (TEST-SECRETS-01) never sees a key-shaped literal
      'assets/d.js': `k="${['sb', 'secret', 'abcdefgh123'].join('_')}"`,
    });
    const problems = checkBundle(d).join('\n');
    expect(problems).toMatch(/a\.js: a VITE_TEST_ variable/);
    expect(problems).toMatch(/b\.js: the test sign-in endpoint/);
    expect(problems).toMatch(/c\.js: the developer MFA switch/);
    expect(problems).toMatch(/d\.js: a Supabase secret key/);
  });
});

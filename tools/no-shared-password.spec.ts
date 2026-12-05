// DEF-12 (manual test plan, 2026-12-03): the shared sign-in password of the demo and pilot accounts was in the repository (the demo manual,
// the Playwright journeys, scripts that reset accounts on the hosted project). It was removed; this guard keeps any sign-in password out.
// The rule is a shape, so the guard does not have to repeat a password to find it: no password set to a quoted literal in code (a property
// or an assignment), and no bold "Password" label followed by a value in code quotes in a document. Allowed: the throwaway passwords of the local test databases the suites start themselves, and
// the fixtures of the redaction tests (a value that must be masked). A script that signs in to a real account reads the password from the
// environment; the Playwright journeys type DEMO_PASSWORD (e2e/helpers/mock-session.ts), a synthetic value, because their sign-in is mocked.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIRS = ['apps', 'packages', 'e2e', 'tests', 'tools', 'seeds', 'docs', 'supabase'];
const SKIP = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.turbo',
  'playwright-report',
  'test-results',
]);
const TEXT = /\.(ts|tsx|js|cjs|mjs|md|sql|json|ya?ml|toml|sh|ps1|env\.example)$/;

/** Throwaway passwords of the local test databases, and values the redaction tests must mask. None of them signs in anywhere real. */
const ALLOWED = new Set([
  'isolation',
  'rehearsal',
  'runbook',
  'local-test',
  'verifier',
  'rename-test',
  'test',
  'plainPassword123',
  'superSecretPassword123',
  '[REDACTED]',
  'synthetic-e2e-password',
]);

const CODE = /\bpassword\s*[:=]\s*(['"`])([^'"`$\s]{4,})\1/gi;
const DOC = /\*\*[^*\n]*\bpassword\b[^*\n]*\*\*\s*:?\s*`([^`]+)`/gi;

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* files(full);
    else if (TEXT.test(name)) yield full;
  }
}

describe('no sign-in password in the repository (DEF-12)', () => {
  it('TEST-SECRETS-DEF12-01 no password literal in code, scripts, journeys or documents, apart from local test databases', () => {
    const found: string[] = [];
    for (const dir of DIRS) {
      for (const file of files(path.join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8');
        for (const m of text.matchAll(CODE)) if (!ALLOWED.has(m[2]!)) found.push(path.relative(ROOT, file));
        for (const m of text.matchAll(DOC)) if (!ALLOWED.has(m[1]!)) found.push(path.relative(ROOT, file));
      }
    }
    // Only the file names are reported, never the value.
    expect([...new Set(found)]).toEqual([]);
  });

  it('TEST-SECRETS-DEF12-02 the Playwright sign-in types the synthetic DEMO_PASSWORD by default', () => {
    const helper = readFileSync(path.join(ROOT, 'e2e/helpers/mock-session.ts'), 'utf8');
    expect(helper).toMatch(
      /export const DEMO_PASSWORD = process\.env\.E2E_PERSONA_PASSWORD \?\? 'synthetic-e2e-password';/,
    );
    expect(helper).toMatch(/ {2}password = DEMO_PASSWORD,/);
    expect(readFileSync(path.join(ROOT, 'e2e/pages/AuthPage.ts'), 'utf8')).toMatch(
      /password = DEMO_PASSWORD\)/,
    );
  });
});

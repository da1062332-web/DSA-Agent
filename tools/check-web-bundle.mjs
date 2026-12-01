/* global process, console */
// P4-13 9.2.2 production build check (owner: Vaibhav). Reads the built web app (apps/web/dist) and fails when it carries anything
// that belongs only to test builds: a VITE_TEST_ variable or value, the test sign-in endpoint, the developer MFA switch, or a
// Supabase secret key. The bypass session marker names (dsa_bypass_active, bypass-refresh-token) are allowed: production uses them
// only to remove a test sign-in left in the browser (auth/supabase.ts clearTestSignIn, AuthProvider signOut).
// Run after `npm run build -w @dsa/web`; it only reads files.
//
//   node tools/check-web-bundle.mjs [dist-dir]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, '../apps/web/dist'));

/** Each rule names what it stops; the pattern must not appear in any built file. */
export const FORBIDDEN = [
  { what: 'a VITE_TEST_ variable', pattern: /VITE_TEST_[A-Z_]+/ },
  { what: 'the developer MFA switch', pattern: /VITE_DISABLE_MFA/ },
  { what: 'the test sign-in endpoint', pattern: /\/auth\/test-login|\/auth\/test-users/ },
  { what: 'a Supabase secret key', pattern: /sb_secret_[A-Za-z0-9_-]{8,}/ },
];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

export function checkBundle(dir) {
  const problems = [];
  for (const file of files(dir).filter((f) => /\.(js|mjs|html|css|json|map)$/.test(f))) {
    const text = readFileSync(file, 'utf8');
    for (const rule of FORBIDDEN) {
      const m = rule.pattern.exec(text);
      if (m) problems.push(`${path.relative(dir, file)}: ${rule.what} (${m[0]})`);
    }
  }
  return problems;
}

if (process.argv[1] && /check-web-bundle\.mjs$/.test(process.argv[1])) {
  if (!existsSync(dist)) {
    console.error(`No build at ${dist}. Run npm run build -w @dsa/web first.`);
    process.exit(2);
  }
  const problems = checkBundle(dist);
  if (problems.length) {
    console.error(
      `The production bundle carries test-only content:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    );
    process.exit(1);
  }
  console.log(`Production bundle check passed (${dist}).`);
}

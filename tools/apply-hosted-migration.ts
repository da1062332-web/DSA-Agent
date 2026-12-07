// tools/apply-hosted-migration.ts — owner: Devyani (lender cases, finance lane).
// Applies one migration to the hosted database and verifies it, as a single all-or-nothing script.
//
// Replaces the per-migration apply-migration-00NN.ts scripts, which differ only in two path constants, and closes
// the hole in them: they COMMIT and then verify, so a migration whose checks fail is already committed and has to
// be undone by hand. Here the checks run before the commit point, and any FAIL aborts the whole thing.
//
// Two transports, chosen by what is configured:
//   SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF  the Management API query endpoint. A personal access token
//                                                 scoped to one project, which a developer can mint themselves —
//                                                 no superuser password has to be shared around.
//   VERIFY_DATABASE_URL                           a direct connection, for whoever holds that password.
//
//   npm run apply:hosted -w @dsa/tools -- 0141            dry run: verify only, nothing written
//   npm run apply:hosted -w @dsa/tools -- 0141 --confirm  apply
//
// Writing a verify script for this tool. A verify script is run twice, under two different roles: once BEFORE the
// migration, to decide whether there is anything to do, and once after, to confirm there was. Three rules follow
// from that, each learned from a bug in 0140/0141 and each now guarded by a rehearsal test:
//
//   1. Reference a relation with to_regclass('app.x') IS NOT NULL, never 'app.x'::regclass. The cast RAISES 42P01
//      when the relation is absent, so the before-run dies instead of reporting FAIL.    (TEST-MIG-014x: regclass)
//   2. Read a new column through the catalogue, or as to_jsonb(t) ->> 'col', never as a bare column name. Postgres
//      parses the whole statement before running it, so a name that does not exist yet fails even in a CASE branch
//      that would not be taken.                                                           (TEST-MIG-014x: columns)
//   3. Read grants from pg_class.relacl via aclexplode, never from information_schema.role_table_grants. That view
//      is filtered to the querying role, and the after-run is read-only (a more restricted role), so a grant that
//      is really there reports FAIL.                                                        (TEST-MIG-014x: grants)
//
// In short: every check must be answerable, without error, by a low-privilege role on a database that does not
// have the migration. A check that cannot run before the apply cannot gate the apply.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

interface CheckRow {
  check_name: string;
  result: string;
}

const [numberArg, ...flags] = process.argv.slice(2);
const confirmed = flags.includes('--confirm');

if (!numberArg || !/^\d{4}$/.test(numberArg)) {
  console.error('Usage: apply-hosted-migration.ts <4-digit migration number> [--confirm]');
  process.exit(2);
}

const root = path.resolve(import.meta.dirname, '..');
const migrationsDir = path.join(root, 'supabase', 'migrations');
const matches = readdirSync(migrationsDir).filter((f) => f.includes(numberArg) && f.endsWith('.sql'));
if (matches.length !== 1) {
  console.error(`Expected exactly one migration matching ${numberArg}, found ${matches.length}:`, matches);
  process.exit(2);
}

const migrationFile = matches[0]!;
const migrationSql = readFileSync(path.join(migrationsDir, migrationFile), 'utf8');
const verifySql = readFileSync(path.join(root, 'tools', 'sql', numberArg, 'verify.sql'), 'utf8');

const token = process.env.SUPABASE_ACCESS_TOKEN;
const projectRef = process.env.SUPABASE_PROJECT_REF;
const directUrl = process.env.VERIFY_DATABASE_URL;

/**
 * The verify script as an assertion.
 *
 * Over HTTP each request is its own transaction, so sending the migration and then the checks as two calls would
 * lose the guarantee that a failed check leaves nothing behind. Wrapping the checks in a DO block that raises
 * turns them into part of the same statement batch: the raise aborts the implicit transaction and the migration
 * goes with it. The verify script itself is unchanged and stays readable on its own.
 */
function assertionWrapper(verify: string): string {
  const body = verify
    .replace(/^\s*SET\s+search_path[^;]*;/im, '')
    .trim()
    .replace(/;\s*$/, '');
  return `
DO $assert$
DECLARE
  failures text;
BEGIN
  SELECT string_agg(check_name, ', ') INTO failures
  FROM ( ${body} ) AS checks
  WHERE result <> 'PASS';

  IF failures IS NOT NULL THEN
    RAISE EXCEPTION 'Verification failed after applying the migration: %', failures;
  END IF;
END
$assert$;`;
}

async function runViaApi(sql: string, readOnly: boolean): Promise<unknown> {
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql, read_only: readOnly }),
  });
  const text = await res.text();
  if (!res.ok) {
    // The message carries the Postgres error, which is the whole point of reading it: a failed assertion arrives
    // here as the RAISE text, naming the checks that did not pass.
    throw new Error(`Supabase API ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : [];
}

async function runViaPg(sql: string): Promise<unknown> {
  const client = new pg.Client({ connectionString: directUrl });
  await client.connect();
  try {
    const result = await client.query(sql);
    return Array.isArray(result) ? (result[result.length - 1] as { rows: unknown }).rows : result.rows;
  } finally {
    await client.end();
  }
}

const useApi = Boolean(token && projectRef);
if (!useApi && !directUrl) {
  console.error(
    'No credential configured. Set SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF (a project-scoped personal\n' +
      'access token with Database read-write), or VERIFY_DATABASE_URL. Never a default: this tool writes to\n' +
      'whatever it is pointed at, and a built-in default is how the wrong database gets a migration.',
  );
  process.exit(2);
}

const run = (sql: string, readOnly = false) => (useApi ? runViaApi(sql, readOnly) : runViaPg(sql));

const target = useApi
  ? `Management API, project ${projectRef}`
  : directUrl!.replace(/(postgres(ql)?:\/\/)([^:]+):[^@]*@/, '$1$3:***@');

console.log(`Migration : ${migrationFile}`);
console.log(`Target    : ${target}`);
console.log(`Mode      : ${confirmed ? 'APPLY' : 'DRY RUN (verify only, nothing written)'}\n`);

try {
  console.log('--- Verify BEFORE ---');
  const before = (await run(verifySql, true)) as CheckRow[];
  console.table(before);

  if (before.length > 0 && before.every((r) => r.result === 'PASS')) {
    // Both of this lane's migrations are written re-runnable, so this is a safe state rather than an error: say
    // so and stop, instead of re-applying and muddying the record of when it landed.
    console.log('\nEvery check already passes: this migration appears to be applied. Nothing to do.');
    process.exit(0);
  }

  if (!confirmed) {
    console.log('\nDry run complete. Re-run with --confirm to apply.');
    process.exit(0);
  }

  console.log('\n--- Applying (migration + checks, one batch) ---');
  await run(`${migrationSql}\n${assertionWrapper(verifySql)}`);

  console.log('\n--- Verify AFTER ---');
  const after = (await run(verifySql, true)) as CheckRow[];
  console.table(after);

  const failed = after.filter((r) => r.result !== 'PASS');
  if (failed.length > 0) {
    // Should be unreachable: the assertion above aborts first. If it ever prints, the assertion wrapper is wrong
    // and the migration IS committed, so say that plainly rather than implying nothing happened.
    console.error(
      `\n${failed.length} check(s) FAILED after a commit that the assertion should have stopped.`,
    );
    console.error(
      `Treat the migration as applied and inspect it: tools/sql/${numberArg}/rollback.sql undoes it.`,
    );
    process.exit(1);
  }

  console.log(`\nAll ${after.length} checks PASSED and the migration is committed.`);
  console.log(
    `\nRecord in supabase/MANIFEST.md: **Applied to hosted ${new Date().toISOString().slice(0, 10)}**`,
  );
} catch (err) {
  console.error('\nFailed. The migration and its checks ran as one batch, so nothing was committed.\n');
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

/* global process, console */
// Builds the wrapper that is applied to the hosted database for ONE migration (owner: Dev 1; migration runbooks, see tools/sql/0050 and 0054).
// The wrapper is BEGIN; + the migration file, byte for byte, + COMMIT;, so the whole migration succeeds or none of it does.
// It is generated from the migration at the moment you run this, never kept as a hand-maintained copy that could drift, and it is written
// OUTSIDE the repository. This tool only writes a file: it never connects to any database.
//
//   node tools/sql/make-apply-run.mjs <migration.sql> <output-dir>
//
// It prints the SHA-256 of the migration and of the wrapper and proves the wrapper's body equals the migration. Refuses to overwrite.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [migrationArg, outArg] = process.argv.slice(2);
if (!migrationArg || !outArg) {
  console.error('usage: node tools/sql/make-apply-run.mjs <migration.sql> <output-dir>');
  process.exit(2);
}

const repoRoot = path.resolve(import.meta.dirname, '../..');
const migrationPath = path.resolve(migrationArg);
const outDir = path.resolve(outArg.replace(/^~(?=$|[\\/])/, os.homedir()));
if (outDir.startsWith(repoRoot + path.sep) || outDir === repoRoot) {
  console.error(
    'Refusing: the output directory is inside the repository. Wrappers and backups stay outside it (for example ~/dsa-backups/<n>/).',
  );
  process.exit(2);
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const migration = readFileSync(migrationPath);
const name = path.basename(migrationPath);

// P4-13 9.5.2 (owner decision 2026-12-01: keep this wrapper, keep Supabase's history true). After the migration, in the same
// transaction, its version is added to supabase_migrations.schema_migrations, so the Supabase history lists what is applied although
// `supabase db push` is never run against hosted. Defensive: no table, no insert; a recorded version is not inserted again; any error
// there becomes a warning, so recording the history can never undo the migration it records.
const LEDGER_MARKER = '-- supabase migration history (P4-13 9.5.2)';
function ledgerBlock(fileName) {
  const m = /^(\d{14})_(.+)\.sql$/.exec(fileName);
  if (!m) return '';
  const [, version, label] = m;
  const q = (v) => `'${v.replace(/'/g, "''")}'`;
  return `${LEDGER_MARKER}
DO $ledger$
BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = ${q(version)}) THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'supabase_migrations' AND table_name = 'schema_migrations' AND column_name = 'name') THEN
      EXECUTE format('INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES (%L, %L)', ${q(version)}, ${q(label)});
    ELSE
      EXECUTE format('INSERT INTO supabase_migrations.schema_migrations (version) VALUES (%L)', ${q(version)});
    END IF;
  END IF;
EXCEPTION WHEN others THEN
  RAISE WARNING 'migration history not recorded for ${version}: %', SQLERRM;
END $ledger$;
`;
}

const wrapper = Buffer.concat([
  Buffer.from(
    `-- Apply wrapper for ${name}\n-- Generated ${new Date().toISOString()} from the migration file below, unchanged. One transaction: all of it or none of it.\nBEGIN;\n\n`,
  ),
  migration,
  Buffer.from(migration.at(-1) === 0x0a ? '\n' : '\n\n'),
  Buffer.from(ledgerBlock(name)),
  Buffer.from('\nCOMMIT;\n'),
]);

mkdirSync(outDir, { recursive: true });
const target = path.join(outDir, 'apply-run.sql');
if (existsSync(target)) {
  console.error(`Refusing to overwrite ${target}. Move or delete it yourself first.`);
  process.exit(2);
}
writeFileSync(target, wrapper);

// Prove it: the migration must be found, byte for byte, between BEGIN; and COMMIT;
const written = readFileSync(target);
const start = written.indexOf(Buffer.from('BEGIN;\n\n')) + 'BEGIN;\n\n'.length;
// The migration ends where the history block starts (or at COMMIT when the file name carries no version).
const marker = written.lastIndexOf(Buffer.from(LEDGER_MARKER));
const end = marker >= 0 ? marker : written.lastIndexOf(Buffer.from('COMMIT;'));
const body = written.subarray(start, end).toString('utf8').replace(/\s+$/, '');
const same = body === migration.toString('utf8').replace(/\s+$/, '');
console.log(`migration : ${name}`);
console.log(`source    : ${sha256(migration)}`);
console.log(`wrapper   : ${sha256(written)}  (${target})`);
console.log(`body equals the migration: ${same ? 'YES' : 'NO - do not use this file'}`);
process.exit(same ? 0 : 1);

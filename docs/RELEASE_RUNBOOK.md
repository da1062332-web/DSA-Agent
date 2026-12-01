# Release runbook: deploy, migrate with verify, roll back (P4-13, checklist 9.6.1)

Owner: Vaibhav. Written 2026-12-01 from the process used for M-105 to M-160 and the IFSC and pincode loads. It is the one procedure
for a release; `docs/HOSTED_MIGRATION_RUNBOOK.md` and `tools/sql/batch/README.md` are earlier, batch-specific versions of step 3.

Every step that writes to hosted, Render or Vercel needs the project owner's explicit approval for that release. Approval of one
release does not cover the next.

## Systems

| What                                                    | Where                                             | Deploys from                                                         |
| ------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------- |
| API (`dsa-api`), background worker, provisioning worker | Render (`render.yaml`)                            | `beta` (to be confirmed per release)                                 |
| Web app                                                 | Vercel                                            | Production branch (checklist 1.3.2: set to `beta`)                   |
| Database                                                | Supabase project DSA-Agent `mlpkwwhnagxzinaohdxg` | migrations in `supabase/migrations`, applied by the wrapper (step 3) |

## 1. Before the release (no writes)

1. `beta` is green in CI: lint, format, typecheck, unit tests, integration tests, isolation sweep, migrations lock, OpenAPI drift, web
   build and the production bundle check (`node tools/check-web-bundle.mjs`), gitleaks. A red gate stops the release.
2. List what the release contains: commits since the last release tag, and every migration not yet on hosted (MANIFEST rows without
   "Applied to hosted").
3. For each migration: the verify and rollback scripts exist in `tools/sql/batch/NNN.*.sql`, the rehearsal test passes, and the
   lock-file hash matches the file.
4. Decide the order. **Migrations first, code second**, unless MANIFEST says a migration needs the new code (then code first, with
   the feature off).
5. Note the current Render deploy ID and the current Vercel deployment. They are the rollback targets.

## 2. Backups

1. Supabase daily backup exists for today (dashboard). Point-in-time recovery once it is on (checklist 9.5.1).
2. For each migration, a snapshot of the rows it changes in `dsa_backup` (for example `dsa_backup.master_data_item_pre_m160`), and the
   precheck output, saved in `~/dsa-backups/<NNN>/` outside the repository.

## 3. Migrate with verify (one migration at a time)

For migration `NNN`, from the repository root:

```bash
mkdir -p ~/dsa-backups/NNN
# 1. precheck (read-only): the prerequisites exist and the target state is not there yet
npx supabase db query --linked -f ~/dsa-backups/NNN/precheck.sql
# 2. snapshot (writes only to dsa_backup)
npx supabase db query --linked -f ~/dsa-backups/NNN/snapshot.sql
# 3. verify before: the expected rows FAIL
npx supabase db query --linked -f tools/sql/batch/NNN.verify.sql > ~/dsa-backups/NNN/verify-before.txt
# 4. build the one-transaction wrapper; compare its source SHA-256 with supabase/migrations.lock.json
node tools/sql/make-apply-run.mjs supabase/migrations/<file>.sql ~/dsa-backups/NNN/
# 5. apply
npx supabase db query --linked -f ~/dsa-backups/NNN/apply-run.sql > ~/dsa-backups/NNN/apply-output.txt
# 6. verify after: every row PASS
npx supabase db query --linked -f tools/sql/batch/NNN.verify.sql > ~/dsa-backups/NNN/verify-after.txt
```

Stop at the first FAIL after the apply and go to section 5. When every row passes, add "Applied to hosted <date>" to the MANIFEST
row (source and wrapper SHA-256, counts before and after, snapshot name) and commit it.

`supabase db query --linked` refuses a request over about 1 MB (HTTP 413). A large data load (master data) is split at its statements
into parts of about 1 MB, each its own transaction and idempotent (`docs/MASTER_DATA_SOURCES.md`).

## 4. Deploy

1. **API and workers (Render).** Deploy the release commit. Wait for `GET /health` 200, then `GET /health/ready` 200 (database
   reachable). The worker has no HTTP check: confirm its log shows the job queue started.
2. **Web (Vercel).** Deploy the same commit. The build must pass `node tools/check-web-bundle.mjs`.
3. **Smoke test** (about 10 minutes, one tenant): sign in with password and authenticator code; open the dashboard; open an
   application; search a master list (`411` in a pincode field); one action the release changed. Check the Render log for 5xx.
4. Tag the release (`git tag -a vX.Y.Z`) and push the tag only when the owner says so.

## 5. Roll back

Choose the smallest step that fixes the problem.

| Problem                                | Rollback                                                                                                                                                 |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code broken, schema fine               | Render: redeploy the previous deploy ID. Vercel: promote the previous deployment. No database step.                                                      |
| A migration's verify fails after apply | Run `tools/sql/batch/NNN.rollback.sql` (each refuses when it would lose data), then `NNN.verify.sql` to confirm the before state. Record it in MANIFEST. |
| A data load is wrong                   | Restore the affected rows from the `dsa_backup` snapshot taken in step 2 (an `INSERT ... ON CONFLICT DO UPDATE` from the snapshot), then compare counts. |
| Data damaged beyond a snapshot         | Supabase point-in-time recovery or the daily backup, owner decision, into a scratch project first (checklist 9.9.3 rehearses this).                      |

Code and schema roll back separately: a migration is rolled back only when its verify fails or the owner asks. Code that needs a
new column is rolled back before the migration that adds it.

## 6. Migration ledger (checklist 9.5.2): recommendation

**Situation.** Since M-105, hosted migrations are applied by the wrapper in section 3, not by `supabase db push`. The wrapper does not
write to Supabase's own history, `supabase_migrations.schema_migrations`, so that table no longer lists everything that is applied. A
`supabase db push` against hosted would therefore try to run migrations that are already there.

**Options.**

|         | A. Reconcile the ledger                                                                                     | B. Keep the wrapper, record in MANIFEST (recommended)                                                                                 |
| ------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| What    | Insert the missing version rows into `schema_migrations` once, then return to `supabase db push`            | Keep section 3 for every migration; MANIFEST and the lock file are the record; never run `db push` against hosted                     |
| For     | Standard Supabase tooling; `db push` works again                                                            | Each migration has a precheck, snapshot, verify before and after, one transaction and a recorded hash; already proven on 0105 to 0160 |
| Against | `db push` applies a batch with no verify or snapshot between migrations; a one-time write to a system table | Manual steps; `db push` must stay forbidden against hosted                                                                            |

**Decision (project owner, 2026-12-01): B.** Section 3 stays the only way to change hosted; `supabase db push` is never run against
hosted. Safeguard, in `tools/sql/make-apply-run.mjs`: after the migration, in the same transaction, the wrapper adds the migration's
version to `supabase_migrations.schema_migrations` when the table exists and the version is not there yet; an error in that step is a
warning and never undoes the migration (TEST-WRAP-01/02). Migrations applied before this change (0105 to 0160) are not back-filled:
MANIFEST and the lock file remain their record. A one-time back-fill, if wanted later, is a separate approved hosted write.

# Bank-statement analysis: sandbox configuration (P4-15, checklist 7.6.2)

Owner: Vaibhav. Migration 0106 is **applied to hosted** (2026-11-30); migration 0133 is not yet. No real vendor is integrated (checklist 7.8).

Owner decisions of 2026-11-30:

- **Retention:** an analysis, and its stored provider report, is kept as long as its loan application. There is no separate retention
  class, expiry or purge rule, and `dsa_app` cannot delete analyses.
- **Read access:** Loan operations and the DSA owner read the result they start (`bank_analysis.read`, migration 0133); the RM keeps read.

## What exists

| Piece                                                                                                                              | Where                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Table `bank_statement_analysis`, consent purpose `BANK_STATEMENT_ANALYSIS`, permissions `bank_analysis.run` / `bank_analysis.read` | `supabase/migrations/20261001000106_bank_statement_analysis.sql` (verify `tools/sql/batch/106.verify.sql`, rollback `106.rollback.sql`) |
| Simulated provider `MOCK_BANKING`, capability `BANKING.ANALYSE`                                                                    | `apps/api/src/modules/integrations/providers/mock-banking-adapter.ts`                                                                   |
| Provider port (connection lookup, submit, poll, webhook mapping)                                                                   | `apps/api/src/modules/integrations/bank-analysis-port.ts`                                                                               |
| API, webhook subscriber, poll job `BANK_ANALYSIS_POLL`                                                                             | `apps/api/src/modules/origination/applications/bank-analyses.ts`                                                                        |
| Banking card (application and lender case pages)                                                                                   | `apps/web/src/features/applications/BankingCard.tsx`                                                                                    |
| `uploaded_via` PROVIDER, consent order repair, read grant for the run holders                                                      | `supabase/migrations/20261001000133_bank_analysis_report_and_read.sql` (verify `133.verify.sql`, rollback `133.rollback.sql`)           |

## Set up a tenant in a local or sandbox database

The simulated provider is refused under `NODE_ENV=production` and for any `PRODUCTION` connection, by the registry and by the
adapter itself. Use `SANDBOX` only.

1. **Connection.** One active `BANKING.ANALYSE` connection per tenant (the newest active one is used):

   ```sql
   insert into app.integration_connection (id, tenant_id, provider, capability, environment, credential_ref, config, status,
                                           created_by, updated_by)
   values ('itc_<ulid>', '<tenant_id>', 'MOCK_BANKING', 'BANKING.ANALYSE', 'SANDBOX',
           'vault://tenants/<tenant_id>/sandbox/mock_banking/credentials', '{}'::jsonb, 'ACTIVE', '<user_id>', '<user_id>');
   ```

   `config` may hold test switches for the mock only: `simulateError` (`TIMEOUT`, `RATE_LIMIT`, `AUTH_FAILURE`, `BAD_REQUEST`) and
   `pollResult` (`PENDING`, `COMPLETED`, `FAILED`, `GARBLED`). Never put a secret in `config`; the API refuses secret-like keys.

2. **Webhook entry (optional; polling works without it).** No API creates this row today; an operator inserts it. The signing
   secret belongs in the vault for a real vendor; for the sandbox it is a synthetic value kept out of the repository and chat.

   ```sql
   insert into app.public_entry_index (connection_path_id, tenant_id, provider, connection_id, signing_secret)
   values ('cpi_<random>', '<tenant_id>', 'mock_banking', 'itc_<ulid>', '<synthetic secret>');
   ```

   The provider posts to `POST /public/v1/webhooks/mock_banking/cpi_<random>` with `X-Webhook-Id`, `X-Webhook-Timestamp` (Unix
   seconds, within 5 minutes) and `X-Webhook-Signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + raw body)>`. A repeated
   `X-Webhook-Id` answers `duplicate: true`. `buildMockWebhook` in the adapter makes a valid one for local runs.

3. **Roles.** Loan operations and the DSA owner hold `bank_analysis.run` and, after 0133, `bank_analysis.read`; the RM holds
   `bank_analysis.read` (`ROLE_GRANTS_M106` and `ROLE_GRANTS_M133` in the demo seed).

4. **Consent.** Record a `BANK_STATEMENT_ANALYSIS` consent on the application's primary customer before running.

5. **Worker.** The poll job runs in the background worker (`BANK_ANALYSIS_POLL`, first poll after one minute, then every five
   minutes, at most 30 rounds, then `PROVIDER_TIMEOUT`). The webhook result is applied by the outbox relay.

## Behaviour to expect

- A submit that the provider refuses or times out stores nothing; the same Idempotency-Key can be retried.
- A retryable poll error is retried by the job and never completes an analysis. A permanent one fails it with `PROVIDER_ERROR`.
- An unrecognised webhook result changes nothing and is audited as `bank_analysis.webhook_rejected`.
- A finished analysis never changes again. Only the last four account digits are stored or returned.
- **Provider report (7.6.1):** when a completed result carries a PDF, it is kept as a `BANK_ANALYSIS_REPORT` document on the
  application (`uploaded_via` PROVIDER) only if the malware scanner is ready and calls it clean, like any upload. Otherwise the analysis
  still completes and `bank_analysis.report_not_stored` is audited with the reason (SIZE, SCANNER_UNAVAILABLE, NOT_CLEAN). It is not yet in
  the lender pack: the pack (P2-04) is built from the frozen submission package, which lists checklist items, and the report has no
  checklist item. Including it needs a change to the package builder (lender cases lane) or a checklist item for this type; until then it
  is downloadable from the application's documents. The mock sends a tiny synthetic PDF on poll only.

## Vendor (7.8.2): Perfios, confirmed by the owner on 2026-11-30

**Perfios** is the first vendor; FinBox stays the fallback.

- Perfios is the bank-statement analysis vendor most Indian banks and NBFCs already accept in credit files, so its report is the one
  lenders are least likely to question in the lender pack.
- FinBox is a reasonable second choice if Perfios pricing or onboarding time does not fit.
- The choice is confirmed; the technical fit is not yet verified: none of these vendors' API documents or sandboxes have been seen in this
  project. Before signing, confirm with the vendor: an asynchronous submit with a signed callback (or polling), a PDF report, data stored
  in India, per-analysis pricing, and a sandbox with synthetic statements.

## Before a real vendor goes live

- Get the vendor's sandbox and documents (7.8.1). Replace the wire-format section of the adapter with the documented contract (a new
  adapter file per vendor) and add its mapping to `WEBHOOK_MAPPERS` in the port. Keep the PDF check and the scanner on the report.
- Put the vendor key and webhook secret in a production vault (OD-INT-001); the development vault is refused in production.
- Apply 0133 to hosted with owner approval: snapshot, `133.verify.sql` before and after.
- Hosted acceptance (7.7.2) needs the real vendor: production refuses the simulated provider by design.

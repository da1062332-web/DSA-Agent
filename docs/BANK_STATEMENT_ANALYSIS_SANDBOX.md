# Bank-statement analysis: sandbox configuration (P4-15, checklist 7.6.2)

Owner: Vaibhav. Status: local only. Migration 0106 is **not applied to hosted**, and no real vendor is chosen (checklist 7.8.2).
Retention of analysis rows is **pending owner approval**; nothing expires or purges them.

## What exists

| Piece | Where |
|---|---|
| Table `bank_statement_analysis`, consent purpose `BANK_STATEMENT_ANALYSIS`, permissions `bank_analysis.run` / `bank_analysis.read` | `supabase/migrations/20261001000106_bank_statement_analysis.sql` (verify `tools/sql/batch/106.verify.sql`, rollback `106.rollback.sql`) |
| Simulated provider `MOCK_BANKING`, capability `BANKING.ANALYSE` | `apps/api/src/modules/integrations/providers/mock-banking-adapter.ts` |
| Provider port (connection lookup, submit, poll, webhook mapping) | `apps/api/src/modules/integrations/bank-analysis-port.ts` |
| API, webhook subscriber, poll job `BANK_ANALYSIS_POLL` | `apps/api/src/modules/origination/applications/bank-analyses.ts` |
| Banking card (application and lender case pages) | `apps/web/src/features/applications/BankingCard.tsx` |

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

3. **Roles.** Loan operations and the DSA owner hold `bank_analysis.run`; the RM holds `bank_analysis.read` (migration 0106 and
   `ROLE_GRANTS_M106` in the demo seed). Whether the run holders should also read is an open owner decision.

4. **Consent.** Record a `BANK_STATEMENT_ANALYSIS` consent on the application's primary customer before running.

5. **Worker.** The poll job runs in the background worker (`BANK_ANALYSIS_POLL`, first poll after one minute, then every five
   minutes, at most 30 rounds, then `PROVIDER_TIMEOUT`). The webhook result is applied by the outbox relay.

## Behaviour to expect

- A submit that the provider refuses or times out stores nothing; the same Idempotency-Key can be retried.
- A retryable poll error is retried by the job and never completes an analysis. A permanent one fails it with `PROVIDER_ERROR`.
- An unrecognised webhook result changes nothing and is audited as `bank_analysis.webhook_rejected`.
- A finished analysis never changes again. Only the last four account digits are stored or returned.

## Before a real vendor

- Choose the vendor (7.8.2) and replace the wire-format section of the adapter with its documented contract; add its mapping
  to `WEBHOOK_MAPPERS` in the port.
- Put the vendor key and webhook secret in a production vault (OD-INT-001); the development vault is refused in production.
- Decide retention, and the read grant for the run holders.
- 7.6.1 (vendor report PDF as a document for the lender pack) needs a migration: `document_version.uploaded_via` has no value for
  a provider-delivered file, and the 0105–0109 range is used up, so a number must be allocated first. The API view and the card
  already carry `reportDocumentId`.
- Apply 0106 to hosted only with owner approval, with a snapshot and `106.verify.sql` before and after (checklist 7.7.1).

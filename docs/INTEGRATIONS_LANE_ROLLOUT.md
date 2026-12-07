# Integrations lane: hosted rollout runbook

Owner: Prathamesh (integrations, messaging, documents and compliance lane). Written 2026-12-02 when the nine tasks of the lane were finished locally.

**Status on 2026-12-04: every migration of this lane is applied to hosted** (0130, 0132, 0134, 0135, 0136, 0137, 0138, 0139, and 0161 and 0162
after it; see `supabase/MANIFEST.md`). The steps below stay as the record of how, and for a fresh project. Every command that writes to hosted needs the
project owner's approval first.

## 1. The rule that decides the order

**Apply a migration before the code that needs it is deployed.** All eight migrations are independent of each other (each applies alone on the hosted
schema), and all the code of the lane is on one branch, so the safe order is: **apply all eight, one at a time, verifying each, and then deploy the code once.**
Code deployed before its migration fails on a missing table or column. The bank-account check refuses to send the Rs 1 when the database lacks the new check type, so a
missed order cannot lose money there, but it does break the screen.

0131 and 0133 are not part of this lane (0131 is unused; 0133 is Vaibhav's bank-analysis migration, already applied on 2026-11-30). 0139 is the last free number of the lane.

## 2. Before anything is written (read-only; still a hosted connection, so only when approved)

1. Confirm the target: `npx supabase projects list` shows the linked project. Write down its reference and name. Do not choose the target from `apps/api/.env`.
2. Take a backup that can be restored, and note its time. There is no point-in-time recovery on this project: the per-migration rollbacks and the backup are all there is.
3. Run the preflight: `npx supabase db query --linked -f tools/sql/batch/preflight.sql` (every prerequisite row PASS).
4. Check the prerequisites of this lane read-only: `select to_regclass('app.customer_address'), to_regclass('app.customer_identity'), to_regclass('app.customer_profile'),
to_regclass('app.verification'), to_regclass('app.message_template'), to_regclass('app.lender'), to_regclass('app.integration_connection'), to_regclass('app.inbound_webhook');`
   Every value must be non-null. (0110 customer profile is recorded as applied on 2026-11-27.) And for 0136 check that each tenant has the roles it grants to:
   `select code, count(*) from app.role where code in ('ROLE-LOAN-OPS','ROLE-COMPLIANCE','ROLE-ORG-OWNER') group by code;` A tenant without `ROLE-COMPLIANCE` gets no
   Compliance grant from 0136 (the grant is skipped, not an error).
5. Check the application's secrets are set on Render: `ENCRYPTION_KEY`, `HMAC_SECRET`, `MOBILE_HMAC_SECRET` (the negative list and the duplicate checks key on them),
   and that `ENABLE_MOCK_PROVIDERS` is **not** set (the API refuses to start in production with it).

## 3. The migrations, in order

Status on 2026-12-03: 0132, 0135 and 0139 are applied to hosted (see supabase/MANIFEST.md). Rows 9 and 10 were added after the manual test re-test 7
of that day; apply them with `apply:hosted` like the others.

| #   | Migration                                | Task                           | What it adds                                                                                                                                      | How to apply                 | Verify                           | Rollback, and when it is refused                                                                                                   | Code that must wait for it                                                                                            |
| --- | ---------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | `0130` `credit_report`                   | P1-05                          | `credit_report` (summary only, append-only), the consent purpose `BUREAU_PULL`, permissions `credit_report.pull` and `credit_report.read`         | **Batch method** (section 4) | `tools/sql/batch/130.verify.sql` | `tools/sql/batch/130.rollback.sql`. Refused while any credit report or any `BUREAU_PULL` consent exists                            | The bureau pull endpoints and the consent form (they accept `BUREAU_PULL` as soon as the code is out)                 |
| 2   | `0132` `whatsapp_messaging`              | P3-03                          | Provider approval status, read receipts, replies, `message_opt_out`                                                                               | `apply:hosted` (section 5)   | `tools/sql/0132/verify.sql`      | `tools/sql/0132/rollback.sql`. **Data loss:** every customer's STOP. Refused while a message is READ or an inbound message exists  | WhatsApp send, receipts and replies                                                                                   |
| 3   | `0134` `document_intelligence`           | P4-07                          | Extracted fields on a document version, the scan status `INFECTED`, the version content guard                                                     | `apply:hosted`               | `tools/sql/0134/verify.sql`      | `tools/sql/0134/rollback.sql`. Refused while any version is INFECTED                                                               | Re-scan, extraction, Aadhaar covering, DigiLocker pull                                                                |
| 4   | `0135` `stage_messages_and_drip`         | P4-08                          | DLT ids and an e-mail subject on templates, drip campaigns (`drip_campaign`, `drip_step`, `drip_enrolment`), the stage-message switch             | `apply:hosted`               | `tools/sql/0135/verify.sql`      | `tools/sql/0135/rollback.sql`. **Data loss:** campaigns and DLT entries. Refused while an APPROVED e-mail template holds a subject | Stage messages, SMS, e-mail, drip                                                                                     |
| 5   | `0136` `fraud_check`                     | P4-16                          | `negative_list`, `fraud_check`, permissions `fraud.read` and `fraud.override`, two look-back indexes on `loan_application` and `customer_address` | `apply:hosted`               | `tools/sql/0136/verify.sql`      | `tools/sql/0136/rollback.sql`. Refused while either table holds a row                                                              | The fraud check, the Risk card, the negative list                                                                     |
| 6   | `0137` `lender_api_connection`           | P4-11                          | `lender_api_connection`, its status-map rule, `resolve_lender_api_entry` for the public webhook                                                   | `apply:hosted`               | `tools/sql/0137/verify.sql`      | `tools/sql/0137/rollback.sql`. Refused while any connection is active (switch each off first)                                      | The lender push, the lender webhook, the sweep                                                                        |
| 7   | `0138` `verification_bank_account_check` | P1-06                          | The check type `BANK_ACCOUNT` on a verification                                                                                                   | **Batch method**             | `tools/sql/batch/138.verify.sql` | `tools/sql/batch/138.rollback.sql`. Refused while any `BANK_ACCOUNT` verification exists (a verification is immutable)             | The bank-account (penny drop) check: it also refuses to send the Rs 1 if the value is missing                         |
| 8   | `0139` `manual_test_grant_repairs`       | Manual test 2026-12-02         | `UPDATE (timezone)` on `tenant` for `dsa_app`; complaint and lead-reopen grants the tested tenant was missing (DEF-01, ADM-02)                    | `apply:hosted`               | `tools/sql/0139/verify.sql`      | `tools/sql/0139/rollback.sql`. CAUTION: also removes a grant that existed before 0139; take the snapshot first                     | The configuration page save (a changed time zone); the complaints screen and Reopen work as soon as it is applied     |
| 9   | `0161` `message_send_grants`             | Manual test re-test 7 (DEF-22) | `message.send` for the seven sending roles M-045 named, in every tenant (MSG-03, MSG-04: no Dispatch Message button)                              | `apply:hosted`               | `tools/sql/0161/verify.sql`      | `tools/sql/0161/rollback.sql`. CAUTION: also removes a grant that existed before 0161; take the snapshot first                     | None: the Dispatch button appears as soon as it is applied                                                            |
| 10  | `0162` `auth_session_check`              | Manual test re-test 7 (DEF-23) | `app.auth_session_active`, so the API refuses the token of a signed-out session (AUTH-03, sign out other devices)                                 | `apply:hosted`               | `tools/sql/0162/verify.sql`      | `tools/sql/0162/rollback.sql` (drops the function; the API then skips the check with a warning)                                    | The API code of the same change (apps/api/src/http/session-check.ts). Apply 0162 first; the API tolerates its absence |

Rollbacks are for the first hours after an apply. After real data exists most of them refuse on purpose; then the objects stay and the code simply stops using them.

## 4. Applying 0130 and 0138: the batch method

`npm run apply:hosted` cannot apply these two: it looks for `tools/sql/<n>/verify.sql` and expects rows named `check_name`, and treats any row that is not `PASS`
(including an `INFO` row) as a failure, while the verify scripts of 0130 and 0138 live in `tools/sql/batch/` and have `INFO` rows. Use the batch procedure
(`tools/sql/batch/README.md`), one migration at a time, replacing `NN` by 130 and then 138:

```
node tools/sql/make-apply-run.mjs supabase/migrations/20261001000130_credit_report.sql ~/dsa-backups/130/      # writes the wrapper outside the repo; prints SHA-256
npx supabase db query --linked -f ~/dsa-backups/130/apply-run.sql                                                # WRITES TO HOSTED: one transaction
npx supabase db query --linked -f tools/sql/batch/130.verify.sql                                                 # read-only: no FAIL row
npx supabase db query --linked -f tools/sql/batch/130.rollback.sql                                               # only to back out (WRITES TO HOSTED)
```

Check that the source SHA-256 it prints equals the entry of the migration in `supabase/migrations.lock.json` (the lock hashes with Windows line endings turned into Unix ones, so build the wrapper from a checkout with Unix line endings) before running the apply.

## 5. Applying 0132, 0134, 0135, 0136, 0137, 0139, 0161 and 0162: `apply:hosted`

The tool needs either `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` (a project-scoped token) or `VERIFY_DATABASE_URL`. For each number in turn:

```
npm run apply:hosted -w @dsa/tools -- 0132              # dry run: runs the verify script, writes nothing; says so if the migration is already applied
npm run apply:hosted -w @dsa/tools -- 0132 --confirm    # applies the migration and its checks as one batch: any FAIL aborts the whole thing
```

Then record `Applied to hosted <date>` in the migration's row of `supabase/MANIFEST.md` (the tool prints the line).

## 6. After the migrations: deploy, then the first checks

1. Deploy the API and **the worker** (the stage-message, drip, document extraction, lender push and sweep, and fraud check jobs run in the worker; both processes register the same handlers).
2. Sign in as a platform operator and as a tenant administrator; open Integrations, an application (the Risk card), a lender page and a case.
3. Run the fraud check on one test application; open Negative list.
4. Nothing needs a vendor to start: the internal fraud checks, the stage messages (off until a tenant switches them on) and the screens work without one.

## 7. Before production: every vendor, secret, host and account

There is **no production vault** (OD-INT-001). Until one exists, the registry refuses the development vault and every simulated provider in production, so
**no real vendor can be called from production**, whatever else is set up. That is the first item, and the one that gates all the others.

| Need                              | What exactly                                                                                                                                                                                                            | Where it is described                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Production vault** (OD-INT-001) | A real secret store behind `IVaultPort`; its error messages must carry no tenant id and no reference text                                                                                                               | `apps/api/src/modules/integrations/vault-port.ts`, this file |
| Secrets of the application        | `ENCRYPTION_KEY`, `HMAC_SECRET`, `MOBILE_HMAC_SECRET` (and the `_PREVIOUS` ones when rotating: negative-list entries must be added again after a rotation)                                                              | `docs/FRAUD_CHECK_SETUP.md`                                  |
| Credit bureau (CRIF placeholder)  | An agreement and a sandbox (through a lender's membership or a bureau-approved reseller); vault entry `apiKey`; a `BUREAU.SOFT_PULL` connection with `apiEndpoint`. The wire format in the adapter is an **assumption** | Header of `providers/bureau-adapter.ts`                      |
| KYC vendor (Karza first)          | Sandbox credentials and documents; vault entry `apiKey`; connections for `VERIFICATION.PAN`, `.GST` and `.BANK` with `apiEndpoint`; consent `VERIFICATION_CHECK` on the customer. Wire format is an **assumption**      | Header of `providers/karza-adapter.ts`                       |
| SMS and DLT (Twilio, India)       | Twilio account (SID and token in the vault); DLT principal entity id, a registered sender header, and a DLT template id per SMS text; connection `MESSAGING.SMS` with `senderId` and `dltEntityId`                      | `docs/STAGE_MESSAGES_SETUP.md`                               |
| E-mail domain (Resend first)      | A verified sending domain (SPF, DKIM, DMARC), vault entry `apiKey`, connection `MESSAGING.EMAIL` with `fromAddress`; the e-mail vendor is still an open decision                                                        | `docs/STAGE_MESSAGES_SETUP.md`                               |
| WhatsApp                          | A WhatsApp Business sender through Twilio, the four templates approved by Meta (1 to 3 days each), the status callback URL set to the text the connection shows                                                         | `docs/WHATSAPP_SETUP.md`                                     |
| Document storage                  | An S3-compatible bucket and its keys (`DOCUMENT_STORE=s3`, `DOCUMENT_S3_*`); find where the 19 hosted documents live before running `npm run copy:documents-to-s3`                                                      | `docs/DOCUMENT_INTELLIGENCE_SETUP.md`                        |
| ClamAV host                       | A clamd host Render can reach (`CLAMAV_ADDRESS`); the API refuses to start in production without it and checks `PING` at boot                                                                                           | `docs/DOCUMENT_INTELLIGENCE_SETUP.md`                        |
| Text reading (OCR)                | A Google Cloud Vision key in the vault; connection `STORAGE.DOC_OCR`                                                                                                                                                    | `docs/DOCUMENT_INTELLIGENCE_SETUP.md`                        |
| DigiLocker                        | A partner account and the customer redirect and callback (not built); connection `VERIFICATION.DIGILOCKER`; consent target `DIGILOCKER`                                                                                 | `docs/DOCUMENT_INTELLIGENCE_SETUP.md`                        |
| Lender APIs                       | Per lender: its API document, test credentials, a fixed outbound IP if it whitelists, the webhook secret (`apiSecret` in the vault), `apiKey`; the connection and status words on the lender page                       | `docs/LENDER_API_SETUP.md`                                   |
| Fraud vendor                      | Choose one; its sandbox and document; vault entry `apiKey`; connection `FRAUD.CHECK`; consent `VERIFICATION_CHECK` with target `FRAUD_CHECK` recorded for customers (a target Vaibhav and Bhushan must confirm)         | `docs/FRAUD_CHECK_SETUP.md`                                  |
| Outbound IP                       | A static outbound IP or proxy on Render, for every vendor that whitelists                                                                                                                                               | `docs/LENDER_API_SETUP.md`                                   |

## 8. After this

- Merge `beta` into `pk` (resolve conflicts: `supabase/MANIFEST.md` and `supabase/migrations.lock.json` keep both sides), then run `npm run gen:openapi` and commit it.
- Push `pk` and `beta` yourself when you are ready; nothing in this lane has been pushed.
- The open items that need another person: Vaibhav (the raw bank-analysis payload, the fraud consent target), Bhushan (the telephony adapters of P4-02 and P4-14, the consent target, P4-03 dedupe
  results), Dipanshu and Devyani (whether a hold should stop a lender submission), Dev 1 (the production vault).

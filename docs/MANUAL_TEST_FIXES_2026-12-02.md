# Fixes for the manual test report of 2 December 2026

Source: `DSA-Agent_Manual_Test_Results_2026-12-02.xlsx` (52 cases, local web and API against the hosted database). Fixed on branch `pk` by Prathamesh.
Several fixes are in other owners' files; each owner should review the commit named in their row before it is pushed.

## Why so many failures came from the hosted database

The test ran the newest API against the hosted database, where several migrations are not applied yet. The API then asks for columns or
rights the database does not have, and answers 500. **Apply the pending migrations before testing new code against hosted**
(`docs/INTEGRATIONS_LANE_ROLLOUT.md`: 0130, 0132, 0134 to 0139).

## Defects

| Defect | Case | Cause | Fix | Owner to review |
| --- | --- | --- | --- | --- |
| DEF-01 | LEAD-09 | The Reopen button needed `lead.reopen`; the API also accepts `lead.update` | The button follows the API rule (`lead-actions.ts`) | Dev 5 (leads) |
| DEF-01 | LEAD-09, CMP-01 to 04 | `lead.reopen` and the `complaint.*` codes were granted by M-034 and M-085 only to tenants that existed then; the seed never had them | Migration **0139** re-grants them to every tenant; the seed has them too (`ROLE_GRANTS_M139`). **Who gets what is an assumption: confirm** | Dev 1 (roles), Vaibhav |
| DEF-02 | AUTH-04 | `/v1/me` sometimes 500 on hosted; not reproducible locally. Likely a pooled connection the hosted pooler already closed | TxRunner retries once on a new connection, only when the connection is lost **before** any work ran (`kernel-min/tx-runner.ts`) | Dev 1 |
| DEF-03 | TASK-03 | "Open" filter 500 on hosted; works on a fresh database (tested) | Same retry as DEF-02. If it still happens after the migrations are applied, send the API log line for the correlation id | Dev 6 (tasks), Dev 1 |
| DEF-04 | MSG-01, MSG-03, MSG-04 | Template save 500: migrations 0132 and 0135 (template columns) are not on hosted | **Apply 0132 and 0135.** Proven: the same request saves a DRAFT on a database with them | Prathamesh |
| DEF-04 | ADM-02, ADM-03 | Config save 500: the API wrote `tenant.timezone`, and `dsa_app` has no UPDATE on `tenant`. The routing, SLA and hours were never stored (fixed values) | Settings stored in the `setting` table (`ops.*` keys); the time zone is written only when it changes, with the new column grant in 0139; an end before the start is refused (422) | Dev 1 |
| DEF-05 | LEAD-09 | Disqualifying a lead left its "First contact" task open | Disqualify and archive cancel the lead owner's open tasks on the lead, with the reason and an audit event (`lead-service.ts`) | Dev 5, Dev 6 |
| DEF-06 | LND-01 | The lender page read empanelments and contacts from the lender record, which has neither | The page reads both lists; the lender list shows the ACTIVE empanelment count (`activeEmpanelments`, additive API field) | Dev 3 (lenders) |
| DEF-07 | TASK-02 | "Load more" asked for rows before the cursor while sorting oldest first, so page 1 came back; the cursor also lost microseconds | Next page is rows after the cursor, compared and sorted to the millisecond | Dev 6 |
| DEF-08 | TASK-03 | A completion note with a PAN was stored | Task title, completion note and follow-up title go through `freeTextNoS3` (422) | Dev 6 |
| DEF-09 | LND-02 | The Pause/Terminate dialog had no reason field; the API requires one | Reason field added (3 to 200 characters) | Dev 3 |
| DEF-10 | LND-04 | Add Product sent the terms on the product request, in the wrong shape; status change sent no version and no reason | The product is created first, then version 1 in the API's shape; deactivating asks for a reason and sends the version | Dev 3 (products) |
| DEF-11 | CONS-01 | A made-up lender `LENDER_HDFC_01` was pre-selected, so consent could be saved without choosing a lender | No target is pre-filled; changing the purpose clears it | Dev 5 |
| DEF-13 | DASH-02 | The title said "Organisation Owner" when the user also held that role; the header showed the first role | The title follows the chosen view; the header shows the chosen role. Permissions do not change with the view **by design**; the switcher now says so | Dev 1, dashboard owner |
| DEF-14 | RBAC-04 | Not a bug: Add Lender is allowed with `config.manage` (the API accepts it too); Activate and Complete are shown **greyed out with a reason** on records where they do not apply (P0-07 design) | No change | — |
| DEF-15 | TASK-01 | No SLA class field; the record was a typed ID | Lead and application pickers; an SLA class field (the due time may then be left to the SLA) | Dev 6 |
| DEF-16 | LEAD-07 | After Convert the page still showed QUALIFIED until a reload; the panel showed "Open customer" links | The page shows CONVERTED at once; the customer by name and the application by number | Dev 5 |
| DEF-17 | LEAD-04 | "a exact duplicate"; the same lead listed twice as possible matches | "an exact duplicate"; each other lead once, by name | Dev 5 |
| DEF-18 | LEAD-11 | "VERSION_CONFLICT: Resource has been modified (ETag mismatch)." | A plain sentence: someone else changed the record, reload and try again | Dev 1 (shared client), Dev 5 |
| DEF-19 | MSG-02 | An unknown `{{fooBar}}` was accepted silently | A warning names it; saving needs a tick to confirm it is meant | Prathamesh |
| — | CONS-02 | Withdraw happened on one click | Asks for confirmation first | Dev 5 |
| — | USR-01 | Invited users were in the total but in no card | An "Invited" card | Dev 1 |

## Not fixed here (a decision is needed)

- **Standard roles shown as "Custom Role" and deletable (USR-02).** Tenants provisioned by `tools/provision-tenant.ts` get their roles without
  `is_template`. Marking them as templates would also make them **uneditable** (the API refuses changes to a template role). The roles owner should decide.
- **USR-02, the create-role dialog staying open after success.** The code closes it on success; not reproduced. Needs a screenshot and the network log.
- **LEAD-07, monthly income not on the lead page.** The lead record has no monthly income field; showing it needs an API change by the leads owner.
- **The 5 "Not Run" cases** (RBAC-01 to 03 and 05, DASH-01) need the sales test account; **AUTH-02 and AUTH-05** need MFA switched on in that environment.

## Tests added

- Live (real Postgres): `apps/api/test/manual-report-2026-12-02.int.spec.ts`, 11 cases, one per server-side defect.
- Static: `apps/api/test/migration-0139-grant-repairs.spec.ts` (migration, seed, verify and rollback list the same 22 grants).
- Unit: `tx-runner.spec.ts`, `task-text-s3.spec.ts`, and web specs for product requests, duplicate wording, plain errors, unknown template
  variables, consent targets, lead reopen and the picked dashboard role.

## Re-test at 16:00 and the second round

`DSA-Agent_Manual_Test_Results_2026-12-02_retest.xlsx` re-ran the cases on the fixed code (still local web and API, hosted database): **32 pass,
2 fail, 8 blocked, 7 not run, 2 out of scope** (it was 23, 9, 10, 7, 2). MSG-01, MSG-03, MSG-04 and CMP-01 to CMP-04 are still blocked only
because migrations 0132, 0135 and 0139 are not on the hosted database yet. The second round fixes what the re-test found:

| Case | What the re-test found | Fix | Owner to review |
| --- | --- | --- | --- |
| LND-04 (DEF-21) | A version starting tomorrow was labelled HISTORICAL while the toast said "pinned as active"; blank rate and fee were saved as the made-up defaults the form pre-filled; a date clash read `effectiveFrom: not_after_latest` | Versions read In force, Scheduled, Superseded or Retired (the API's `isCurrent` decides); the saved message says when a version comes into force; no rate or fee is pre-filled; the date clash names the latest start date; today means from now | Dev 3 |
| LEAD-09 | After Confirm Reopen the dialog stayed open and the page said DISQUALIFIED until a reload | The page drew two Reopen dialogs on the same switch (an old merge leftover): one is removed. Every status change now shows the lead the API answered with at once | Dev 5 |
| LEAD-11 | The call dialog still showed "Resource has been modified (ETag mismatch)."; a stale step showed "Cannot execute T-LEAD-02 from state …" | Plain words in the call dialog; a stale step reads "This lead is now …, so that step no longer applies. Reload the page"; the Refresh button shows again for both | Dev 5, Dev 1 (shared client) |
| TASK-01 | A PAN in the title was refused with only "Request validation failed" | The dialog names each refused field and why | Dev 6 |
| CONS-01 | The consent table showed the lender id (`lnd_…`) | Lender shown by name, bureau by its label | Dev 5 |

Also merged: the 17 new `beta` commits. `shell/access.spec.ts` TEST-ACC-13 still expected Qualify on a NEW lead, which beta's TC-LEAD-WF2-017
removed (it failed on beta too); it is updated to the new rule.

## Re-test 2 on 3 December and the third round

`DSA-Agent_Manual_Test_Results_2026-12-03_retest2.xlsx` re-ran the cases at 09:10 on 3 December (local web and API, hosted database):
**33 pass, 1 fail, 8 blocked, 7 not run, 2 out of scope.** Nothing that passed before fails now. What is left, and what this round did:

| Case | Status in re-test 2 | What this round did | Owner to review |
| --- | --- | --- | --- |
| LEAD-09 | Pass, "two toasts for one action" | The lead page showed the shared toast ("Lead status updated.") and its own banner ("Lead lifecycle state updated successfully.") for one action. Every write on the page now gives one toast that names the new state ("Lead moved to New."); a refusal shows once, in the page's alert with Refresh | Dev 5 |
| LND-04 | Pass, "header shows 'Variable / Floating' and 'As applicable'" | The product header shows Not set, as the version table does | Dev 3 |
| AUTH-03 | Not Run (needs a second device) | Code review found a defect: "Sign out other devices" said it worked whatever happened (Supabase reports a failure in `error`, and the page turned a thrown error into the same success text), and it also removed this device's stored session, so this device was signed out at the next reload. It now says it worked only when Supabase confirms it, and this device stays signed in. Removing an authenticator had the same false success; fixed too | Dev 1 |
| RBAC-01, RBAC-02, RBAC-03, RBAC-05 | Not Run (no sales account on hosted) | Covered by automated tests with the real sales role: the seed's ROLE-SALES-EXEC grants at OWN scope, resolved from the database by the production resolver. `/v1/config` and `/v1/roles` answer 403; a lead in another branch is 404 (their own lead opens); adding a lender or product and calculating commission are 403 for sales and for a user with no permission, and allowed for `lender.manage`, `product.manage`, `commission.calculate` and the old `config.manage`. On the web, a sales user gets no administration menu item or Settings card, and the route guard refuses every administration address | Dev 1 (access), Dev 3 (catalogue), finance lane (commission) |
| DASH-01 | Not Run (no single-role sales account) | Already covered: `RoleDashboardRouter.spec.tsx` "renders SalesExecDashboard for ROLE-SALES-EXEC" | Dev 1 |
| AUTH-04 | Not Run (needs a one-hour wait) | Covered by a test: a 401 for an expired or revoked token signs the person out (the AuthProvider then opens /login); a step-up request, 403 or 404 does not. The "/v1/me 500" note in this row is the same text carried from the first run; it was not seen again after the TxRunner retry | Dev 1 |
| MSG-01 (Fail), MSG-03, MSG-04, CMP-01 to CMP-04 (Blocked) | Waiting for the hosted database | No code change needed. They fail only because migrations 0132, 0135 and 0139 are not on the hosted database. Locally, with every migration, the template save (TEST-MTR-MSG-01), the complaint grants (TEST-MTR-M139-01, `grievances.int.spec.ts`) and the dispatch refusals (`messaging.spec.ts`) pass | Whoever holds the hosted credentials |
| AUTH-02, AUTH-05 | Blocked (MFA is off on the hosted project) | No code change needed. The MFA-on paths are covered by `mfa-flow.spec.ts` and `auth-guard.spec.ts`; a manual run needs MFA switched on for that project | Vaibhav (environment) |
| USR-02 | Pass, open decision | Unchanged: provisioning creates the tenant admin role editable (`is_template = false`) on purpose; marking standard roles as templates would make them uneditable. Dev 1 decides | Dev 1 |

`pk` was first fast-forwarded to `origin/beta` (9 commits, including zod 4); no merge commit was needed.

New tests: `apps/api/test/manual-report-2026-12-03.int.spec.ts` (5 live cases, TEST-MTR2-RBAC-*), `apps/web/src/shell/sales-access-mtr.spec.ts`,
`apps/web/src/api/session-expiry.spec.ts`, `apps/web/src/auth/sign-out-others.spec.ts`, `apps/web/src/features/leads/lead-toast.spec.ts` and
TEST-UI-PRD-VER-06.

## Final re-test on 3 December (10:20 to 10:40)

`DSA-Agent_Manual_Test_Results_2026-12-03_final.xlsx` re-ran the cases after the zod 4 update: **38 pass, 1 fail, 8 blocked, 2 not run,
2 out of scope.** RBAC-01, 02, 03, 05 and DASH-01 now pass by hand too (run as a single-role RM account, `rm@qloax.com`, since the sales account
was not used; the API tests above cover the sales role itself). The fail and the 8 blocked rows are the hosted migrations and the MFA setting
above; AUTH-03 and AUTH-04 still need a second device and a one-hour wait. Two minor notes, fixed:

| Case | What the final re-test found | Fix | Owner to review |
| --- | --- | --- | --- |
| LEAD-09 | After Disqualify the cancelled first-contact task still showed as open in the lead's task panel until a reload | A state change reads the task panel and the timeline again | Dev 5 |
| LEAD-10 | The list showed `CONVERTED` while the filter and the lead page say "Converted" | The list's state badge uses the same words; its colour still comes from the state | Dev 5 |

The LND-01 note ("Lender API connection: migration not applied on hosted") is migration 0137, already in the hosted apply list.
Test: `apps/web/src/features/leads/lead-final-retest.spec.tsx`.

## Re-test 4 on 3 December (11:30, migration 0139 on hosted)

`DSA-Agent_Manual_Test_Results_2026-12-03_retest4.xlsx`: **42 pass, 1 fail, 4 blocked, 2 not run, 2 out of scope.** With 0139 on the hosted
database, CMP-01 to CMP-04 pass. LEAD-09, LEAD-10 and LND-04 confirm the third round. One minor note, fixed:

| Case | What re-test 4 found | Fix | Owner to review |
| --- | --- | --- | --- |
| CMP-01 | The complaint form's application picker showed raw ids ("App #app_01M8…") | The shared picker read an `applicantName` the list API never sends. It now looks the customer up by `customerId` and reads "Ravi Kumar · PL · APP-05AGSYZT"; without a known customer it still shows the loan-file number, never the raw id. Lists and pages (`ApplicationName`) use the same APP-XXXXXXXX number as the loan file | Dev 1 (shell) |

Still open, none of it code: MSG-01 (fail), MSG-03 and MSG-04 need migrations **0132 and 0135** on the hosted database; AUTH-02 and AUTH-05 need
two-step sign-in on that project; AUTH-03 and AUTH-04 need a second device and a one-hour wait. Test: `apps/web/src/shell/application-label.spec.ts`.

## Re-tests 5 to 7 on 3 December (12:00 to 12:25)

`..._retest5.xlsx`: 42 pass (MSG-01 still failed: 0132 and 0135 not yet on hosted). Migrations **0132 and 0135 were then applied to hosted**;
`..._retest6.xlsx`: 43 pass, MSG-01 passes. `..._retest7.xlsx`: **44 pass, 1 fail, 4 blocked** of 49 (ELG-01 and CPT-01 out of scope).
What was left, and what this round does:

| Case | What re-test 7 found | Fix | Owner to review |
| --- | --- | --- | --- |
| MSG-03, MSG-04 (DEF-22) | Blocked: the Dispatch tab has no Dispatch Message button. It needs `message.send`, which M-006 and M-045 gave only to the roles of the tenants that existed then; the seed never had it | Migration **0161** grants `message.send` to the seven roles M-045 named (DSA owner, Tenant admin, Branch manager, Team manager, RM, Telecaller, Loan operations) in every tenant; the seed has the same list (`ROLE_GRANTS_M161`). **Who gets it is to confirm** | Dev 1 (roles), Vaibhav |
| AUTH-03 (DEF-23) | Fail: after "Sign out other devices" the other browser kept working until its token expired (up to an hour); the API checked only the signature and expiry | Migration **0162** adds `app.auth_session_active`, and the API asks it whether the token's session still exists: a signed-out session gets 401 at once, and the web app signs that browser out. An open session is remembered for 5 seconds. Without 0162 the API logs a warning and skips the check | Dev 1 (auth) |
| AUTH-02, AUTH-05 | Blocked: `SUPABASE_MFA_ENABLED=false` in the local `apps/api/.env` | Set to `true` in that local file (not in the repository); the API must be restarted. Two-step sign-in (TOTP) must be on in the Supabase project (Authentication, Multi-Factor). Render is unchanged | Vaibhav (environment) |
| DEF-12 | The shared password of the demo and pilot accounts was in the repository (the demo manual, the Playwright journeys, scripts that reset hosted accounts) | Removed. The Playwright sign-in is mocked, so it types a synthetic `DEMO_PASSWORD`; scripts that sign in for real read the password from the environment. A guard test refuses any new one (`tools/no-shared-password.spec.ts`). **The password is still in the git history: change it on every account that used it** | Vaibhav, Dev 4 (e2e) |
| Housekeeping | `supabase/MANIFEST.md` still said 0132 and 0135 were not applied | Marked applied (2026-12-03); 0139's applied note fixed; rows for 0161 and 0162 | Dev 1 (manifest) |

Apply order on hosted: **0162 before the API code of this change** (the API tolerates its absence, but the check does nothing without it), and 0161 at
any time. Both with `npm run apply:hosted -w @dsa/tools -- <n> --confirm` (`docs/INTEGRATIONS_LANE_ROLLOUT.md`). Tests: `migration-0161-message-send-grants.spec.ts`,
`session-revocation.spec.ts`, `manual-report-2026-12-03-retest7.int.spec.ts` (real Postgres), `verify-token.spec.ts` (TEST-KRN-102-17),
`tools/no-shared-password.spec.ts`.

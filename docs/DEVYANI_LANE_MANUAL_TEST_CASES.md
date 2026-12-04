# DSA CRM — Manual Test Cases: Lender Cases, Finance & Workforce Lane

> **Companion to:** `docs/DSA_CRM_FULL_PROJECT_E2E_TEST_CASES_DEMO_MANUAL.md` (the 49-case master suite).
> **Lane:** lender cases, finance, workforce · **Tasks:** P0-06, P1-07, P2-01, P2-02, P3-04, P4-09, P4-10 · **Migrations:** 0140–0146
> **Owner:** Devyani · **Reviewer:** Prathamesh
> **Format:** identical to the master suite, so these can be merged into it or run alongside it.
> **Data Protection Rule:** Synthetic data only. Never input a real PAN, Aadhaar, bank account number or personal mobile number.

---

## 1. Why this document exists

The master suite's 49 cases cover Leads (11), Access (7), Sign-in (5), Messaging (4), Complaints (4),
Lenders (4), Tasks (3), Admin (3), Consent (2), Users (2), Notifications (2), UI/UX (2),
Origination (1) and Connectors (1).

It contains **zero cases** for lender cases, sanctions, commission, payouts, invoices, workforce,
imports or reconciliation — the half of the business the money moves through. This document fills
that gap. Automated coverage for the lane is strong (2,274 API tests, 1,373 web tests, 736 isolation
cases); what was missing was the browser journey a human can run before a release.

**Known stale case in the master suite:** `TC-FIN-02` tests `/ledger`. P0-06 deleted the ledger.
That case should be removed; `TC-ACEX-01` below replaces it.

---

## 2. Environment preconditions

Read this before running anything. Each line below cost real debugging time.

### 2.1 Starting the stack

| Component      | Address                                             | Command                     |
| -------------- | --------------------------------------------------- | --------------------------- |
| Web (Vite)     | `http://localhost:5173`                             | `npm run dev` (starts both) |
| API (Express)  | `http://localhost:3000`                             | —                           |
| Local Supabase | `http://127.0.0.1:54321` (auth), `54322` (Postgres) | `npm run db:start`          |

### 2.2 Credentials — local is NOT hosted

- The local demo password is the value of `DEMO_USER_PASSWORD` in `apps/api/.env`. It is **not** the
  hosted password. Using the hosted one returns `400 invalid_credentials` from GoTrue.
- `seeds/demo/platform.ts` seeds exactly these handles for tenant `demo-alpha`:
  `admin`, `owner`, `branchmgr`, `teammgr`, `rm1`, `rm2`, `sales1`, `loanops`, `compliance`,
  `ruleauthor`, `ruleapprover`, `rmpune` — as `<handle>@alpha.com`.
- **`finance@alpha.com` and `commission@alpha.com` do not exist locally.** `ROLE-FINANCE-EXEC` and
  `ROLE-COMMISSION-APPROVER` have no seeded local user. Any case below marked **[finance role]**
  cannot be run on a stock local stack until one is provisioned.

### 2.3 Required data

Most cases need the connected business flow, not just the platform seed:

```
npm run seed:local-flow -w @dsa/tools     # DATABASE_URL must be loopback
```

It refuses a database that already holds `ten_alpha`, so reset the local database first.

### 2.4 Migration state

If an endpoint returns `503 DEPENDENCY_UNAVAILABLE` with
_"a database migration it needs has not been applied"_, the local database is behind. Apply
migrations 0140–0146 locally before running the lane. Observed symptom: `GET /v1/lender-cases/:id/fees`
returns 503 while the card still renders, because migration 0143 is on hosted but not local.

### 2.5 Browser note

The app makes same-origin requests only when the Vite dev proxy is switched on. Set in `apps/web/.env`:

```
VITE_API_BASE_URL=http://localhost:5173
VITE_API_PROXY_TARGET=http://localhost:3000
VITE_SUPABASE_URL=http://localhost:5173/supabase-local
VITE_SUPABASE_PROXY_TARGET=http://127.0.0.1:54321
```

Without this the page calls `localhost:3000` and `127.0.0.1:54321` directly, which any
origin-sandboxing browser blocks as `ERR_BLOCKED_BY_CLIENT` with no CORS error to explain it.
Vite reloads `.env` on change but does not always reload `vite.config.ts`; touch the config twice
or restart `npm run dev` if `/supabase-local/auth/v1/health` returns the SPA instead of GoTrue JSON.

---

## 3. Personas used in this lane

| Persona                                        | Login                  | Lane permissions                                                                                                                                     |
| ---------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Organisation Owner                             | `owner@alpha.com`      | `commission.*`, `invoice.view`, `invoice.manage`, `export.run`, `sanction.*`, `disbursement.read`, `lender_case.read`, `attendance.read`, `import.*` |
| Loan Operations                                | `loanops@alpha.com`    | `lender_case.submit`, `lender_case.update_status`, `sanction.record`                                                                                 |
| Branch Manager                                 | `branchmgr@alpha.com`  | team attendance visibility                                                                                                                           |
| Relationship Manager                           | `rm1@alpha.com`        | own attendance only                                                                                                                                  |
| **Finance Exec** _(not seeded locally)_        | `finance@alpha.com`    | `finance.view`, `finance.reconcile`, `payout.request`                                                                                                |
| **Commission Approver** _(not seeded locally)_ | `commission@alpha.com` | `adjustment.approve`, `payout.approve`, `payout.record_payment`                                                                                      |

**Segregation of duties exercised by this lane**

- `SOD-02` — the person who edits a commission slab cannot approve it.
- `SOD-03` — the payout preparer cannot authorise the release.
- `SOD-07` — a clawback adjustment is proposed by the system and approved by a second person.

---

## 4. P0-06 — Accounting export (replaces the deleted ledger)

#### Module Profile

- **Screens:** `/invoices`
- **Endpoint:** `GET /v1/invoices/accounting-export?month=YYYY-MM`
- **Permissions:** `invoice.view` **and** `export.run`
- **Context:** The product used to carry a full double-entry general ledger. No DSA keeps its books in the CRM — they keep them in Tally or Zoho — so the ledger was a second set of books nobody reconciled. It was replaced by one export an accountant can actually use.

##### TC-ACEX-01: Monthly accounting export produces a usable CSV

- **Screen:** `/invoices` → **Accounting month** picker → **Accounting export**
- **Objective:** Verify the month's lender invoices and partner payouts export as one CSV.
- **Demo Script & Steps:**
  1. Log in as Omkar Owner. Open `/invoices`.
  2. Set **Accounting month** to a month that contains at least one invoice.
  3. Click **Accounting export**.
  4. Open the downloaded CSV. Verify one row per document with: invoice number, date, party, taxable value, GST, TDS, total, payment status.
  5. Verify both directions appear: lender invoices (outbound billing) and partner payouts (inbound).
- **Expected Result:** A single CSV an accountant can import without touching the CRM again.
- **Why You Do This:** This endpoint is the entire replacement for a deleted general ledger. If it under-reports a month, the DSA's books are wrong and nobody finds out until the statutory audit.

##### TC-ACEX-02: Export is audited on every download

- **Screen:** `/invoices` then `/audit`
- **Objective:** Verify each export download writes an audit event.
- **Demo Script & Steps:**
  1. Run `TC-ACEX-01` once, noting the time.
  2. Open `/audit`. Filter to the current day.
  3. Verify an export event exists naming the actor, the month requested and the resource.
  4. Run the export a second time; verify a **second** event, not an updated first one.
- **Expected Result:** Every download is individually attributable.
- **Why You Do This:** The export carries every party the DSA billed in a month. Who pulled it, and when, is the kind of question that only gets asked after something has leaked.

##### TC-ACEX-03: Export refused without `export.run`

- **Screen:** `/invoices`
- **Objective:** Verify the permission pair is enforced, not just `invoice.view`.
- **Demo Script & Steps:**
  1. Log in as a user holding `invoice.view` but not `export.run`.
  2. Open `/invoices`. Verify the **Accounting export** control is absent or disabled.
  3. Call `GET /v1/invoices/accounting-export?month=<YYYY-MM>` directly with that user's token.
  4. Verify `403`.
- **Expected Result:** Viewing invoices and bulk-extracting them are separately governed.
- **Why You Do This:** Reading one invoice on screen and downloading every counterparty for a month are different risks and must not share one permission.

##### TC-ACEX-04: No ledger surface remains

- **Screen:** `/ledger`, sidebar, command palette
- **Objective:** Confirm P0-06's removal is complete in the UI.
- **Demo Script & Steps:**
  1. Navigate directly to `/ledger`. Verify it does not resolve to a ledger screen.
  2. Search the sidebar for "ledger". Verify no entry.
  3. Open the command palette and search "ledger", "journal", "posting". Verify no navigable result.
  4. Verify `openapi/openapi.yaml` contains zero ledger paths.
- **Expected Result:** No route, menu entry or API path survives.
- **Why You Do This:** A half-removed feature is worse than one left alone: a dead screen invites staff to enter numbers nothing will ever reconcile.

---

## 5. P1-07 — Lender MIS import (migration 0140)

#### Module Profile

- **Screens:** `/admin/import-export`, `/lenders/<id>` (mapping editor), `/lender-cases`
- **Import target:** `LENDER_CASE_STATUS`, shown as **"Lender case status (daily bank sheet)"**
- **Context:** Roughly 90% of Indian banks give a DSA no API. They email a daily status sheet of up to a couple of thousand rows. Staff were expected to find and update those cases by hand.
- **Exception reasons:** `UNMATCHED_REFERENCE`, `UNKNOWN_STATUS_WORD`, `ILLEGAL_TRANSITION`, `MISSING_REFERENCE`, `INVALID_AMOUNT`, `INVALID_DATE`, `NO_ACTIVE_SANCTION`, `TRANCHE_REFUSED`

##### TC-MIS-01: Status sheet moves matched cases

- **Screen:** `/admin/import-export` → **Bulk Import Wizard**
- **Objective:** Verify a lender status file updates cases matched on `lender_reference`.
- **Demo Script & Steps:**
  1. Log in as Omkar Owner (or Loan Ops). Open `/admin/import-export`.
  2. Set **Target Entity** to **Lender case status (daily bank sheet)**.
  3. Upload a CSV whose rows carry a `lender_reference` matching at least two live cases, with the lender's own status wording.
  4. Complete the wizard and run the import.
  5. Open `/lender-cases`. Verify each matched case shows the new status.
  6. Open one case's **Status History**. Verify the entry records `statusSource: LENDER_FILE`.
- **Expected Result:** Matched rows move their cases, attributed to the file rather than to a person.
- **Why You Do This:** This is two hours of manual retyping per day per bank. It also has to be obvious later that a bank moved the case, not a colleague.

##### TC-MIS-02: One bad row does not fail the batch

- **Screen:** `/admin/import-export`
- **Objective:** Verify unmatched and illegal rows become exceptions, not errors.
- **Demo Script & Steps:**
  1. Build a file of 10 rows: 7 valid, 1 with an unknown `lender_reference`, 1 with a status word absent from the lender's status map, 1 attempting a transition the state machine forbids.
  2. Run the import.
  3. Verify the batch **completes**.
  4. Verify 7 cases moved.
  5. Verify the exceptions list holds exactly 3 rows, classified `UNMATCHED_REFERENCE`, `UNKNOWN_STATUS_WORD` and `ILLEGAL_TRANSITION`.
- **Expected Result:** Partial success, with the failures itemised and the row number preserved.
- **Why You Do This:** A 2,000-row bank file will always contain something odd. If one row can fail the batch, operations stops using the feature by the end of the first week.

##### TC-MIS-03: Illegal transitions obey the same state machine as a human

- **Screen:** `/admin/import-export` then `/lender-cases/<id>`
- **Objective:** Verify the import cannot make a move a person could not make.
- **Demo Script & Steps:**
  1. Note a case's current status and a transition the UI refuses from it.
  2. Build a one-row file asserting exactly that transition. Run the import.
  3. Verify the case did **not** move.
  4. Verify the exception reads `ILLEGAL_TRANSITION`.
  5. Attempt the same transition by hand in the UI. Verify it is refused for the same reason.
- **Expected Result:** The import routes through `LenderCaseService.updateStatus`, so it inherits the same rules.
- **Why You Do This:** An import that bypasses the state machine is a back door that silently corrupts case history.

##### TC-MIS-04: A DISBURSED row raises a tranche for finance to verify

- **Screen:** `/admin/import-export` then `/sanctions/<caseId>`
- **Objective:** Verify a disbursal row with an amount and date creates a `RECORDED` tranche.
- **Demo Script & Steps:**
  1. Import a row moving a sanctioned case to the lender's disbursed wording, carrying an amount and a date.
  2. Open the case's **Sanctions & Disbursements** screen.
  3. Verify a disbursement tranche exists with status `RECORDED`, carrying the file's amount and date.
  4. Verify the tranche is **not** `VERIFIED` and no commission has been calculated.
- **Expected Result:** The file proposes the disbursal; a person verifies it.
- **Why You Do This:** A verified tranche triggers commission. Letting a bank's spreadsheet do that directly would let a typo in a bank's file bill the bank.

##### TC-MIS-05: Mapping is stated once per lender, not guessed per file

- **Screen:** `/lenders/<id>` → **MIS mapping editor**
- **Objective:** Verify `lender_mis_mapping` stores the column map, status map and date format.
- **Demo Script & Steps:**
  1. Open a lender. Open the MIS mapping editor.
  2. Set the column map, at least three status-word translations, and the date format.
  3. Save. Reload the page and verify the mapping persisted.
  4. Import a file for that lender without re-specifying anything. Verify it parses using the saved mapping.
  5. Import the same file against a lender with **no** mapping. Verify it does not silently guess.
- **Expected Result:** Each bank's format is declared once.
- **Why You Do This:** A guessed column map is wrong silently. The number that comes out is what the business believes.

##### TC-MIS-06: An uploaded workbook is rejected, not parsed as text _(known gap)_

- **Screen:** `/admin/import-export`
- **Objective:** Verify an `.xlsx` upload is handled honestly.
- **Demo Script & Steps:**
  1. Upload a genuine `.xlsx` workbook as a lender status sheet.
  2. Observe the result.
- **Expected Result (intended):** The file is rejected with a message naming the supported formats, **or** parsed correctly.
- **Current Result (defect):** `IMPORT_FILE_FORMATS` accepts `'XLSX'`, but `imports/service.ts` calls `parseCsvBuffer()` with no format check (lines 207 and 696), so the workbook's zip bytes are read as CSV text. The UI control reads **"Choose CSV / Excel File"**, which invites exactly this.
- **Why You Do This:** The task's premise is that banks email `.xlsx`. Accepting the format and then misreading it is worse than refusing it. One library (`exceljs`) plus one parser closes this and the same gap in P2-02.

---

## 6. P2-01 — Commission slab engine (migration 0141)

#### Module Profile

- **Screens:** `/commission` → tabs **1. Commission Plans**, **2. Calculations & Connector Payables**, **3. Recalculation Proposals**, **4. Rate Slabs**
- **Tables:** `commission_plan_slab`, `commission_calculation.slab_id`
- **Context:** The revenue line was `input.customRate ?? 0.015` — a flat 1.5% for every lender, product and volume. Real agreements are slab-based on monthly volume.

##### TC-SLAB-01: Bands tile without overlap or gap

- **Screen:** `/commission` → **4. Rate Slabs**
- **Objective:** Verify band boundaries are half-open: lower bound included, upper excluded.
- **Demo Script & Steps:**
  1. Log in as Omkar Owner. Open `/commission` → **4. Rate Slabs**. Select a plan.
  2. Confirm a grid such as: `PL ₹0 – ₹5,00,000 @ 1.00%` and `PL ₹5,00,000 – ₹2,00,00,000 @ 1.25%`.
  3. In **What would this pay?**, enter month volume `499999`, tranche `1000000`. Click **Check**. Expect **1.00%**.
  4. Change month volume to exactly `500000`. Click **Check**. Expect **1.25%** — the upper band, because the lower bound is inclusive.
  5. Change month volume to `500001`. Click **Check**. Expect **1.25%**.
- **Expected Result:** The boundary value falls in the upper band. No volume is priced twice or not at all.
- **Why You Do This:** An off-by-one at a band edge is invisible in testing and expensive at month end, because the boundary is exactly where high-volume months land.

##### TC-SLAB-02: The dry-run calculator writes nothing

- **Screen:** `/commission` → **4. Rate Slabs** → **What would this pay?**
- **Objective:** Verify the checker is read-only.
- **Demo Script & Steps:**
  1. Note the **CALCULATIONS** counter at the top of the page.
  2. Run **Check** five times with different volumes.
  3. Reload the page. Verify the counter is unchanged.
  4. Verify no new rows on **2. Calculations & Connector Payables**.
  5. Verify `/audit` records no calculation events for those runs.
- **Expected Result:** The grid can be interrogated without creating financial records.
- **Why You Do This:** Finance needs to answer "what would this pay?" during a negotiation without leaving accrual records behind.

##### TC-SLAB-03: SOD-02 — the slab editor cannot approve the plan

- **Screen:** `/commission` → **1. Commission Plans**
- **Objective:** Verify maker-checker on commission plans.
- **Demo Script & Steps:**
  1. As user A, edit or add a slab on a `DRAFT` plan.
  2. As the same user A, click **Approve (SOD-02)**.
  3. Verify the approval is refused and the message names the rule.
  4. Log in as a different authorised user B. Approve the plan.
  5. Verify the plan becomes `ACTIVE` and the audit trail names A as editor and B as approver.
- **Expected Result:** The person who sets the rate is never the person who blesses it.
- **Why You Do This:** A slab is the DSA's revenue per rupee lent. One person able to set and activate it is an unreviewed change to every future invoice.

##### TC-SLAB-04: Every calculation records which slab produced it

- **Screen:** `/commission` → **2. Calculations & Connector Payables**
- **Objective:** Verify `commission_calculation.slab_id` is populated and surfaced.
- **Demo Script & Steps:**
  1. Verify a disbursement tranche so a calculation fires.
  2. Open the calculation. Verify it names the slab, the rate applied and the month-to-date volume at the event date.
  3. Retire that slab and add a replacement at a different rate.
  4. Re-open the original calculation. Verify it still reports the **original** slab and rate.
- **Expected Result:** A calculation can be explained months later, after the grid has moved on.
- **Why You Do This:** When a bank disputes an invoice from two quarters ago, "this is the band you were in that month" has to be answerable from the record, not reconstructed.

##### TC-SLAB-05: Calculation fires once per tranche, automatically

- **Screen:** `/sanctions/<caseId>` then `/commission`
- **Objective:** Verify the outbox consumer is idempotent on `trancheId`.
- **Demo Script & Steps:**
  1. Move a tranche to `VERIFIED`. Wait for the consumer.
  2. Open `/commission`. Verify exactly one calculation exists for that tranche.
  3. Re-emit the verification event, or re-run the consumer.
  4. Verify still exactly **one** calculation — not two.
  5. Verify the manual calculation route still works for a correction.
- **Expected Result:** Replay is safe.
- **Why You Do This:** Outbox consumers retry by design. A commission engine that double-counts on retry over-bills the bank and destroys the relationship.

##### TC-SLAB-06: Money is held as integer paise and rounded by the plan

- **Screen:** `/commission` → **4. Rate Slabs** → **What would this pay?**
- **Objective:** Verify rounding follows `rounding_mode`, with no floating-point drift.
- **Demo Script & Steps:**
  1. Choose a volume and tranche whose product lands on a half-paise, e.g. rate `1.25%` on `₹1,00,333`.
  2. Run **Check**. Note the result.
  3. Confirm against the plan's `rounding_mode` (e.g. `HALF_UP`).
  4. Generate the month's lender invoice. Verify the invoice total equals the sum of its calculations exactly, with no residual paise.
- **Expected Result:** Rounding is declared by the plan and applied once.
- **Why You Do This:** Invoices that disagree with their own line items by one paise get rejected by the bank's accounts payable system, and the DSA waits another month to be paid.

---

## 7. P2-02 — Statement reconciliation and clawbacks (migration 0146) **[finance role]**

#### Module Profile

- **Screens:** `/reconciliation`, `/lenders/<id>` (statement mapping)
- **Match types:** `EXACT`, `PARTIAL`, `VARIANCE`, `UNMATCHED`, `DUPLICATE`
- **Exception classifications:** `SHORT_REMITTANCE`, `OVER_REMITTANCE`, `MISSING_REMITTANCE`, `UNMATCHED_STATEMENT_LINE`, `DUPLICATE_REMITTANCE`, `TIMING_DIFFERENCE`
- **Exception statuses:** `OPEN`, `INVESTIGATING`, `RESOLVED`, `WRITTEN_OFF`
- **Matchable calculation statuses:** `EARNED`, `ACCRUED`, `PARTIALLY_RECEIVED`
- **Missing-remittance candidates:** `EARNED`, `ACCRUED`

##### TC-REC-01: Matching actually matches _(regression guard)_

- **Screen:** `/reconciliation`
- **Objective:** Verify the status filter uses legal `commission_calculation` statuses.
- **Demo Script & Steps:**
  1. Ensure at least three calculations exist with statuses `EARNED`, `ACCRUED` and `PARTIALLY_RECEIVED`.
  2. Upload a statement whose lines correspond to those calculations.
  3. Run matching.
  4. Verify each line matches — **not** `UNMATCHED_STATEMENT_LINE`.
  5. Verify a calculation in `PROJECTED` is **not** matched, and one in `RECEIVED` raises a duplicate finding rather than a match.
- **Expected Result:** A statement that reconciles perfectly reports as reconciled.
- **Why You Do This:** This is the bug that made the whole module a no-op. The query filtered `status = 'ACTIVE'`, which is a `commission_plan` status and has never been legal on `commission_calculation`, so it returned zero rows under any data. Every line fell through to unmatched, and a bank that had paid in full looked like a bank that had paid nothing recognisable.

##### TC-REC-02: Date format is stated, never sniffed

- **Screen:** `/lenders/<id>` → statement mapping
- **Objective:** Verify `dateFormat` is read from the mapping.
- **Demo Script & Steps:**
  1. Set a lender's statement `dateFormat` to `DD-MM-YYYY`.
  2. Upload a statement containing `05-06-2026`.
  3. Verify the parsed date is **5 June 2026**, not 6 May.
  4. Change the mapping to `YYYY-MM-DD` and re-upload the same file. Verify the rows are rejected or flagged, not reinterpreted into plausible-but-wrong dates.
  5. Confirm the supported set is exactly `DD-MM-YYYY`, `DD/MM/YYYY`, `YYYY-MM-DD`, `DD-MMM-YYYY`.
- **Expected Result:** The lender's format governs; nothing is inferred.
- **Why You Do This:** A day-first date read month-first is a valid but wrong date on twelve days of every month, and nothing downstream flags it.

##### TC-REC-03: A bracketed reversal is not read as a payment

- **Screen:** `/lenders/<id>` → statement mapping, then `/reconciliation`
- **Objective:** Verify `negativeNotation` governs reversal parsing.
- **Demo Script & Steps:**
  1. Set the lender's `negativeNotation` to `BRACKETS`.
  2. Upload a statement containing `(1,234.00)`. Verify it is read as **−1,234.00**.
  3. Change `negativeNotation` to `MINUS`. Re-upload the same file.
  4. Verify the bracketed amount is a **hard error**, not silently read as +1,234.00.
  5. With `MINUS` set, upload a file containing `-1,234.00`. Verify it parses as a reversal.
- **Expected Result:** A clawback stays a clawback.
- **Why You Do This:** Reading `(1,234.00)` as positive turns money the bank took back into money it paid. The error is invisible and doubles the size of the mistake.

##### TC-REC-04: Commission the lender never paid becomes an exception

- **Screen:** `/reconciliation`
- **Objective:** Verify the missing-remittance sweep walks the calculations, not the statement.
- **Demo Script & Steps:**
  1. Ensure five `EARNED`/`ACCRUED` calculations exist for one lender in one month.
  2. Upload that lender's statement for that month covering only three of them.
  3. Run matching.
  4. Verify the three match, and the two with no line become `MISSING_REMITTANCE` exceptions.
  5. Verify the sweep is scoped to the statement's own month — a calculation in an adjacent month is untouched.
  6. Re-run matching on the same statement. Verify **no duplicate** exceptions are raised.
- **Expected Result:** Silence is distinguishable from "not yet".
- **Why You Do This:** Matching walks the statement's lines, so it can find a short payment or an unexpected one — but it cannot find money that never arrived, because there is no line to walk.

##### TC-REC-05: A lender with no mapping keeps the old behaviour

- **Screen:** `/reconciliation`
- **Objective:** Verify the mapping is opt-in.
- **Demo Script & Steps:**
  1. Pick a lender with **no** `lender_statement_mapping` row.
  2. Upload a statement that reconciled correctly before this feature shipped.
  3. Verify it still parses and matches exactly as before.
- **Expected Result:** Nothing that worked before changed when this shipped.
- **Why You Do This:** Reconciliation touches cash. A change that silently alters how an existing lender's statement is read would be discovered as a discrepancy, not as a bug.

##### TC-REC-06: SOD-07 — a clawback is proposed, never approved

- **Screen:** `/sanctions/<caseId>` then `/commission` → **3. Recalculation Proposals**
- **Objective:** Verify an automatic clawback stops at proposal.
- **Demo Script & Steps:**
  1. Find a case with a calculation in `EARNED` or `RECEIVED`, inside the plan's clawback window.
  2. Cancel the sanction (`SANCTION_CANCELLED`).
  3. Open **3. Recalculation Proposals**. Verify a `CLAWBACK` adjustment exists per affected calculation, in a pending state.
  4. Verify no adjustment reached an approved state on its own.
  5. Approve one as an authorised second person. Verify it applies and the audit names both the proposing service identity and the approver.
- **Expected Result:** The service identity holds `adjustment.create` and deliberately not `adjustment.approve`.
- **Why You Do This:** Money going back out needs a second pair of eyes. There is a test asserting the exact grant list, so if someone adds `approve` later the build fails and tells them why.

##### TC-REC-07: A closed loan is not treated as a reversal

- **Screen:** `/sanctions/<caseId>` then `/commission` → **3. Recalculation Proposals**
- **Objective:** Verify only `SANCTION_CANCELLED` triggers a clawback.
- **Demo Script & Steps:**
  1. Take a case with an earned calculation inside the clawback window.
  2. Move it to `CLOSED` rather than cancelled.
  3. Verify **no** clawback proposal is raised.
  4. Repeat with `SANCTION_CANCELLED`. Verify a proposal **is** raised.
- **Expected Result:** Closure and cancellation are not the same event.
- **Why You Do This:** `CLOSED` is also how a loan that ran its full term ends. Clawing back commission on a loan that completed normally would take back money properly earned, from the DSA's own books.

---

## 8. P3-04a — Field attendance and geo check-in (migration 0142)

#### Module Profile

- **Screens:** `/workforce` → tabs **My attendance**, **Team**
- **Columns added:** `latitude`, `longitude`, `accuracy_m`, `location_consent_at`

##### TC-GEO-01: Check-in without location works

- **Screen:** `/workforce` → **My attendance**
- **Objective:** Verify location is genuinely optional.
- **Demo Script & Steps:**
  1. Log in as Riya RM (`rm1@alpha.com`). Open `/workforce`.
  2. Leave the location consent checkbox **unticked**.
  3. Click **Check In**.
  4. Verify the record is created with status checked-in and an empty **LOCATION** cell.
  5. Verify `latitude`, `longitude` and `location_consent_at` are all null for that row.
- **Expected Result:** Attendance works without surrendering location.
- **Why You Do This:** Attendance is a condition of employment. If it cannot be recorded without location, consent is not freely given and the consent record is worthless.

##### TC-GEO-02: Coordinates are stored only with consent, and the basis is stored beside them

- **Screen:** `/workforce` → **My attendance**
- **Objective:** Verify `location_consent_at` is written with the coordinates.
- **Demo Script & Steps:**
  1. Tick the consent checkbox. Click **Check In**. Grant the browser's location prompt.
  2. Verify the row shows a location.
  3. Verify `latitude`, `longitude`, `accuracy_m` **and** `location_consent_at` are all populated.
  4. Check in on another day without consent. Verify that row has coordinates null **and** `location_consent_at` null — the consent is per check-in, not a standing flag.
- **Expected Result:** Every stored coordinate carries a timestamped basis.
- **Why You Do This:** Under DPDP the question is not only whether you hold location but whether you can show the basis at the moment you took it.

##### TC-GEO-03: Consent is refusable at the browser after ticking

- **Screen:** `/workforce` → **My attendance**
- **Objective:** Verify a denied browser prompt still produces a check-in.
- **Demo Script & Steps:**
  1. Tick the consent checkbox. Click **Check In**.
  2. **Deny** the browser's location permission.
  3. Verify the check-in still completes, with no coordinates.
  4. Verify no partial or zeroed coordinate (`0,0`) is stored.
- **Expected Result:** A denied prompt degrades to a plain check-in.
- **Why You Do This:** `0,0` is a real place in the Gulf of Guinea. A coordinate default is worse than no coordinate.

##### TC-GEO-04: A manager sees their own team and nobody else's

- **Screen:** `/workforce` → **Team**
- **Objective:** Verify team attendance is scoped.
- **Demo Script & Steps:**
  1. Log in as Bhavna Branch Manager (`branchmgr@alpha.com`, scoped to `MUM01`). Open **Team**.
  2. Verify rows for `MUM01` staff appear.
  3. Verify `PUN01` staff (e.g. Pooja RM) do **not** appear.
  4. Log in as Riya RM. Verify the **Team** tab is absent or empty.
  5. Repeat as a second tenant's manager and verify no cross-tenant rows.
- **Expected Result:** Attendance visibility follows the branch and tenant scope.
- **Why You Do This:** Attendance with coordinates is a movement log of a named person. Over-broad visibility turns a timesheet into surveillance.

---

## 9. P3-04b — NEFT bulk payout file (migration 0142) **[finance role]**

#### Module Profile

- **Screens:** `/payouts`
- **Rejection issues:** `UNSUPPORTED_CURRENCY`, `NON_POSITIVE_AMOUNT`, `NO_ACTIVE_BANK_ACCOUNT`, `MISSING_HOLDER_NAME`, `INVALID_ACCOUNT_NUMBER`, `INVALID_IFSC`
- **Context:** The previous generator wrote `rec.accountNumber || 'NOT_CONFIGURED'` and `rec.ifscCode || 'HDFC0000001'`, and `createPayoutBatch` never populated either field — so every row of every file carried both.

##### TC-NEFT-01: A complete batch produces a valid file

- **Screen:** `/payouts`
- **Objective:** Verify the happy path.
- **Demo Script & Steps:**
  1. Prepare a payout batch where every payee has an active bank account with a valid account number and IFSC.
  2. Approve the batch and generate the NEFT file.
  3. Verify every row carries a real account number, a real IFSC and the payee's holder name.
  4. Verify the rows sum exactly to the approved batch total.
  5. Verify the file's SHA-256 and record count are recorded against the batch.
- **Expected Result:** A file a corporate banking portal can accept, tied to the batch it came from.
- **Why You Do This:** A file whose rows sum to something other than the approved total is the one mistake nobody notices until the bank has acted on it.

##### TC-NEFT-02: A missing account number refuses the whole batch

- **Screen:** `/payouts`
- **Objective:** Verify no default is ever substituted.
- **Demo Script & Steps:**
  1. Prepare a batch of three payees; remove the bank account from one.
  2. Attempt to generate the NEFT file.
  3. Verify generation is **refused for the entire batch** — the two valid rows are not written either.
  4. Verify the message names the payee and the issue (`NO_ACTIVE_BANK_ACCOUNT`).
  5. Search the output for `NOT_CONFIGURED` and `HDFC0000001`. Verify neither appears anywhere.
  6. Verify no file was written to storage.
- **Expected Result:** `Refusing to write a NEFT file for batch <id>: 1 payout(s) unresolved.`
- **Why You Do This:** `HDFC0000001` is a syntactically valid IFSC, so a corporate banking portal will accept a file containing it and attempt to pay an account literally named `NOT_CONFIGURED`. A payment run that fails loudly is worth far more than one that silently pays nobody.

##### TC-NEFT-03: Each validation issue is reported, not just the first

- **Screen:** `/payouts`
- **Objective:** Verify every rejection is enumerated per payout.
- **Demo Script & Steps:**
  1. Build a batch containing one payee per issue: a non-INR currency, a zero amount, a blank holder name, a malformed account number and a malformed IFSC.
  2. Attempt generation.
  3. Verify the rejection list names **all five**, each with its payout id, connector id and issue code.
  4. Fix one. Re-attempt. Verify four remain.
- **Expected Result:** One pass tells finance everything to fix.
- **Why You Do This:** Fixing payout data one error per attempt, against a bank's cut-off time, is how a payment run misses the day.

##### TC-NEFT-04: The account is decrypted only while the file is built, and the download is audited

- **Screen:** `/payouts` then `/audit`
- **Objective:** Verify handling of the connector's bank account.
- **Demo Script & Steps:**
  1. Generate a valid NEFT file.
  2. Open `/audit`. Verify a download event naming the actor, the batch and the time.
  3. Verify the decrypted account number does not appear in any audit payload, log line or error message.
  4. Download the file a second time. Verify a second audit event.
- **Expected Result:** The plaintext account exists only in the file, and every access is attributable.
- **Why You Do This:** This file is a list of bank accounts and the amounts going to them. It is the highest-value artefact the product produces.

---

## 10. P4-09 — Lender fee tracking (migration 0143)

#### Module Profile

- **Screens:** `/lender-cases/<id>` → **Lender fees** card
- **Endpoint:** `GET|POST|PATCH /v1/lender-cases/<id>/fees`
- **Statuses:** `EXPECTED`, `PAID`, `REFUNDED`, `WAIVED`
- **Context:** Lenders charge the borrower an IMD or login fee. Under the RBI Digital Lending Directions a DSA must never collect, hold or route borrower loan money — but operations still needs to know whether the fee was paid.

##### TC-LFEE-01: Record a fee and the lender's own receipt reference

- **Screen:** `/lender-cases/<id>` → **Lender fees**
- **Objective:** Verify the basic record.
- **Demo Script & Steps:**
  1. Open a lender case. Locate the **Lender fees** card. Confirm the caption reads that the lender collects the fee, never the DSA.
  2. Add a fee: type, amount `₹2,500`, mode, the **lender's** receipt reference, and date. Status `EXPECTED`.
  3. Save. Verify it appears on the card.
  4. Move it to `PAID`, carrying the receipt reference. Verify the transition and the audit entry.
- **Expected Result:** Operations can see the fee's state without the DSA touching the money.
- **Why You Do This:** If the fee is unpaid, the file sits untouched at the bank and nobody knows why the case has stopped moving.

##### TC-LFEE-02: No endpoint in the feature accepts a payment

- **Screen:** `/lender-cases/<id>` → **Lender fees**, and the API surface
- **Objective:** Verify the feature cannot be used to collect money.
- **Demo Script & Steps:**
  1. Inspect the **Lender fees** card. Verify there is no "collect", "pay now", "charge" or payment-method control.
  2. Review the feature's routes in `openapi/openapi.yaml`. Verify none accepts a payment instrument, card, UPI handle or payment intent.
  3. Verify the only state changes available are between `EXPECTED`, `PAID`, `REFUNDED` and `WAIVED` — all records of what the lender did.
- **Expected Result:** The feature observes a payment; it never takes one.
- **Why You Do This:** Under the RBI Digital Lending Directions, a DSA routing borrower loan money is a regulatory breach, not a product bug.

##### TC-LFEE-03: An account number cannot be stored in the receipt reference

- **Screen:** `/lender-cases/<id>` → **Lender fees**
- **Objective:** Verify both the service validator and the database refuse account-shaped text.
- **Demo Script & Steps:**
  1. Attempt to save a fee whose receipt reference is a plausible bank account number (a long digit string).
  2. Verify the S3 free-text validator refuses it with a clear message.
  3. Attempt the same write via an import or direct API call that bypasses the service layer.
  4. Verify the **database** refuses it independently.
- **Expected Result:** Two independent refusals.
- **Why You Do This:** A free-text field beside a money amount is where account numbers end up. Defence in the service alone is defeated by the first import that skips it.

##### TC-LFEE-04: A mistake is waived, never deleted

- **Screen:** `/lender-cases/<id>` → **Lender fees**
- **Objective:** Verify `dsa_app` holds no DELETE on `lender_fee_record`.
- **Demo Script & Steps:**
  1. Record a fee in error.
  2. Verify the card offers **Waive**, not **Delete**.
  3. Waive it with a reason. Verify status `WAIVED` and the row still visible.
  4. Attempt `DELETE` against the row as the application role. Verify it is refused at the database.
- **Expected Result:** The audit trail keeps its subject.
- **Why You Do This:** If a disputed fee can be deleted, the audit trail records that something was removed but not what it said.

##### TC-LFEE-05: A fee still EXPECTED after three days raises a task

- **Screen:** `/tasks`
- **Objective:** Verify the chase job.
- **Demo Script & Steps:**
  1. Create a fee dated more than three days ago, left `EXPECTED`.
  2. Run the job (or wait for its schedule).
  3. Open `/tasks`. Verify a task exists naming the case and the fee.
  4. Run the job again the same day. Verify **no** second task for the same fee.
  5. Move the fee to `PAID`. Run the job. Verify no new task.
- **Expected Result:** One task per stalled fee, not one per run.
- **Why You Do This:** A job that re-raises on every run trains staff to ignore the queue, which defeats the feature.

---

## 11. P4-10 — Post-sanction tracking (migration 0144)

#### Module Profile

- **Screens:** `/sanctions/<caseId>` → **Post-sanction** section
- **Tables:** `sanction_condition`, `otc_pdd_item`, `sanction_offer`, plus mandate and e-sign status
- **Context:** A sanction letter is not money. Between sanction and disbursal sit the eNACH mandate, the e-signed agreement, and post-disbursement documents such as original property papers or PDC cheques. Deals stall there because the sanction looks like a finish line.

##### TC-PSC-01: The post-sanction panel shows what is outstanding

- **Screen:** `/sanctions/<caseId>` → **Post-sanction**
- **Objective:** Verify conditions, documents and statuses render with due dates.
- **Demo Script & Steps:**
  1. Open a sanctioned case (e.g. `lcs_demo_psc`).
  2. Verify **eNACH mandate** and **Agreement e-sign** each show a status.
  3. Verify **Conditions** lists each `sanction_condition` with its due date and state.
  4. Verify **Documents due** lists each `otc_pdd_item` with its kind (`OTC` / `PDD`) and due date.
  5. Verify the overdue counter at the top of the panel matches the number of overdue rows.
- **Expected Result:** One panel answers "what is this deal waiting on?"
- **Why You Do This:** Deals die between sanction and disbursal, and nobody notices because the sanction looks like the finish line.

##### TC-PSC-02: Overdue items are visibly overdue

- **Screen:** `/sanctions/<caseId>` → **Post-sanction**
- **Objective:** Verify date-based highlighting.
- **Demo Script & Steps:**
  1. Add a condition due yesterday and one due next month.
  2. Verify the past-due one is highlighted and labelled overdue; the future one is not.
  3. Verify the overdue count increments by exactly one.
  4. Mark the overdue one **Met**. Verify the highlight and the count clear.
- **Expected Result:** Overdue is visible without reading dates.
- **Why You Do This:** Operations scan this panel across dozens of files a day. Anything needing arithmetic gets skipped.

##### TC-PSC-03: Old free-text conditions still render

- **Screen:** `/sanctions/<caseId>`
- **Objective:** Verify backward compatibility with sanctions predating 0144.
- **Demo Script & Steps:**
  1. Open a sanction whose `conditions` free-text field is populated (e.g. "PDC cheques within 15 days", "eNACH mandate before first disbursal").
  2. Verify those render as **Conditions Precedent** chips.
  3. Verify they appear **alongside** the structured Conditions list, not instead of it.
  4. Verify no attempt was made to parse the free text into structured rows.
- **Expected Result:** Sanctions recorded before this shipped are unchanged.
- **Why You Do This:** Auto-parsing legacy free text into tracked items with invented due dates would create obligations nobody agreed to.

##### TC-PSC-04: A condition is met or waived, with the reason kept

- **Screen:** `/sanctions/<caseId>` → **Post-sanction**
- **Objective:** Verify both resolution paths.
- **Demo Script & Steps:**
  1. On an `OPEN` condition, click **Met**. Verify state change, actor and timestamp.
  2. On another, click **Waive**. Verify a reason is required.
  3. Verify both remain visible in their resolved state.
  4. Verify `/audit` carries an entry for each, naming the actor.
- **Expected Result:** Resolution is recorded, never erased.
- **Why You Do This:** "Who waived the requirement for the original property papers, and why" is a question asked after a loan goes bad.

##### TC-PSC-05: The overdue job raises one task per item per day

- **Screen:** `/tasks`
- **Objective:** Verify the job does not re-raise on every run.
- **Demo Script & Steps:**
  1. Leave a condition and a PDD item overdue.
  2. Run the overdue job. Verify exactly one task per item.
  3. Run it again the same day. Verify **no** additional tasks.
  4. Advance to the next day and run again. Verify one new task per still-overdue item.
  5. Resolve one item. Verify it stops generating tasks.
- **Expected Result:** Exactly one task per item per day.
- **Why You Do This:** A job scheduled every fifteen minutes that raises a task each run produces a hundred duplicates a day and the queue becomes unusable.

##### TC-PSC-06: Post-sanction data is tenant-isolated

- **Screen:** `/sanctions/<caseId>`
- **Objective:** Verify no cross-tenant leakage.
- **Demo Script & Steps:**
  1. Note a `sanction_condition` id belonging to tenant `demo-alpha`.
  2. Log in as a user of `demo-beta`.
  3. Request that condition by id through the API.
  4. Verify `404` or `403` — never the row.
  5. Repeat for an `otc_pdd_item` and a `sanction_offer`.
- **Expected Result:** Not found, not forbidden-with-detail.
- **Why You Do This:** The two demo tenants carry identical natural keys on purpose, so an isolation bug shows up as plausible-looking data rather than an obvious error.

---

## 12. Traceability

| Task                             | Migration | Cases         | Runnable on a stock local stack?   |
| -------------------------------- | --------- | ------------- | ---------------------------------- |
| P0-06 accounting export          | —         | TC-ACEX-01…04 | Yes                                |
| P1-07 lender MIS import          | 0140      | TC-MIS-01…06  | Yes                                |
| P2-01 commission slabs           | 0141      | TC-SLAB-01…06 | Yes                                |
| P2-02 reconciliation & clawbacks | 0146      | TC-REC-01…07  | **No** — needs a finance-role user |
| P3-04a geo check-in              | 0142      | TC-GEO-01…04  | Yes                                |
| P3-04b NEFT payout file          | 0142      | TC-NEFT-01…04 | **No** — needs a finance-role user |
| P4-09 lender fee tracking        | 0143      | TC-LFEE-01…05 | **No** — 0143 not applied locally  |
| P4-10 post-sanction tracking     | 0144      | TC-PSC-01…06  | Yes                                |

**Total: 42 cases.** The master suite's 49 cases plus these 42 give the project 91.

### Open actions this document depends on

1. Provision a `ROLE-FINANCE-EXEC` and a `ROLE-COMMISSION-APPROVER` user in `seeds/demo/platform.ts`, so 11 of these cases become runnable locally.
2. Apply migration 0143 to the local stack.
3. Remove `TC-FIN-02` from the master suite; it tests the deleted ledger.
4. Add `lender_case.read` to `PERSONAS.loanOps` in `e2e/helpers/mock-session.ts`, so local Playwright runs against lender-case pages stop failing for a reason that is not the test's fault.

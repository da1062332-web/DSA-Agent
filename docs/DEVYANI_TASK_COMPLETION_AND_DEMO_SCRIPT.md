# Devyani — task completion record and demo script

**Lane:** lender cases, finance, workforce · **Migrations:** 0140–0149 · **Reviewer:** Prathamesh
**Branch:** `devyani` → `beta` · **Status as of 2026-12-04:** all assigned tasks shipped and pushed

This document exists so the work can be explained, not just shipped. Section 1 is the record
(what was built and why). Section 2 is what is still open. Section 3 is a spoken script.

---

## 0. One-paragraph summary

A DSA (Direct Selling Agent) sources loans for banks and is paid commission when those loans
disburse. This lane owns **the half of that business the money moves through**: getting the
bank's status back into the CRM, working out what the bank owes, billing it, chasing it,
reconciling what actually arrived, and paying partners. Before this lane existed the system
could originate a loan but could not reliably tell you whether anyone had been paid for it.

---

## 1. The record, task by task

### P0-06 · Remove the ledger, add an accounting export

**The problem.** The product carried a full double-entry general ledger — `ledger_account`,
`ledger_journal`, `ledger_journal_line`, `ledger_period`, eight API files, a web feature, and a
`SettlementJournalPort` that finance posted settlements through. No DSA keeps its books here;
they keep them in Tally or Zoho. The ledger was a second set of books nobody reconciled.

**What was built.** The application code was removed — module, feature, registration, journal
port — and replaced with one endpoint that does what an accountant actually needs:
`GET /v1/invoices/accounting-export?month=YYYY-MM`, returning a CSV of lender invoices and
partner payouts (invoice number, date, party, taxable value, GST, TDS, total, payment status),
behind `invoice.view` + `export.run`, with each download audited. An **Accounting export**
button with a month picker sits on the Invoices page.

**The judgement call.** The four tables and their one journal row were **kept** on the hosted
database. Deleting application code is reversible; dropping a table with a row in it is not,
and it needed the owner's agreement. M-146's neighbour `0147` is reserved for that drop if and
when it is approved. This is recorded against M-056 in `supabase/MANIFEST.md`.

**Proof it is done:** no `modules/ledger`, no `features/ledger`, no `SettlementJournalPort`,
zero ledger paths in the generated `openapi/openapi.yaml`, zero entries in the isolation sweep
map, and `apps/api/test/invoices-accounting-export.spec.ts`.

---

### P1-07 · Lender MIS import — migration 0140

**The problem.** Roughly 90% of Indian banks give a DSA no API. They email a daily Excel status
sheet — two thousand rows of "this application is now at this stage". Operations staff were
expected to find and update those cases by hand.

**What was built.** A new import target, `LENDER_CASE_STATUS`. Rows are matched on
`lender_case.lender_reference`; each row's status word is translated through that lender's saved
status map and applied through the existing `LenderCaseService.updateStatus` with
`statusSource: 'LENDER_FILE'` — deliberately **through the existing transition service**, so the
audit event and the outbox message are written in the same transaction as the status change, and
an illegal transition is refused by the same state machine a human would hit. Unmatched rows and
illegal moves become exceptions rather than errors, so one bad row cannot fail a 2,000-row file.
A DISBURSED row carrying an amount and date creates a `disbursement_tranche` (status RECORDED)
for finance to verify — which is what later triggers commission.

`lender_mis_mapping` stores each lender's column map, status map and date format, so the mapping
is stated once per bank rather than re-guessed per file. A nightly job flags cases idle 7 days.

**Where:** `apps/api/src/modules/platform/imports/` (`mis-row.ts`, `mis-mapping-repository.ts`),
`apps/web/src/features/import-export/MisMappingEditor.tsx`,
`origination/lender-cases/staleness-job.ts`.

---

### P2-01 · Commission engine — migration 0141

**The problem.** This is the DSA's revenue line, and it was a hardcoded number. The code read
`input.customRate ?? 0.015` — a flat 1.5% for every lender, every product, every volume. Real
lender agreements are slab-based: 1.00% on the first ₹50 lakh of monthly volume, 1.25% from
₹50L to ₹2 crore, 1.50% above. The system could not bill what it was actually owed.

**What was built.** `commission_plan_slab` (product category, monthly volume band, rate in basis
points or a flat amount, effective dates) plus `commission_calculation.slab_id`, so every
calculation records **which slab produced it** and can be explained months later. The hardcoded
rate was replaced by a slab lookup against the lender's month-to-date volume at the event date.
Calculation now fires automatically from an outbox consumer when a tranche becomes VERIFIED,
idempotent on `trancheId`, with the manual route kept for corrections. The monthly lender
invoice is generated from the month's calculations with GST and TDS 194H from tenant
configuration, rounded by the plan's `rounding_mode`, money held as integer paise.

**The rule that matters:** SOD-02. The person who edits a slab cannot approve it. Finance
prepares, the owner approves.

**Where:** `modules/finance/finance-service.ts`, `commission-subscriber.ts`,
`apps/web/src/features/commission/CommissionSlabEditor.tsx`,
`POST /v1/invoices/lender-commission`.

---

### P3-04 · Geo check-in and payout bank file — migration 0142

**Two capabilities, one task.**

_Field attendance._ `attendance_record` gained `latitude`, `longitude`, `accuracy_m` and
`location_consent_at`. Coordinates are stored **only** when the staff member has consented, and
the consent timestamp is stored beside them so the basis is auditable. Managers see their own
team's rows and nobody else's. The Workforce page was split into **My attendance** and **Team**.

_NEFT bulk payout file._ This one found a live defect. The existing `generateBankFileCsv` wrote
`rec.accountNumber || 'NOT_CONFIGURED'` and `rec.ifscCode || 'HDFC0000001'` — and because
`createPayoutBatch` never populated either field, **every row of every file carried both**.
`HDFC0000001` is a syntactically valid IFSC, so a corporate banking portal can accept that file
and attempt to pay an account literally named `NOT_CONFIGURED`. The replacement refuses the whole
batch and names the payee when an account number or IFSC is missing. It never substitutes a
default. The connector's account is decrypted only while the file is built, and the download is
audited.

---

### P4-09 · Lender fee tracking — migration 0143

**The problem.** Lenders charge borrowers an IMD or login fee — say ₹2,500. Under the RBI
Digital Lending Directions a DSA must **never** collect, hold or route borrower loan money. But
operations still need to know whether the fee was paid, or the file sits untouched at the bank.

**What was built.** `lender_fee_record` tracks the fee's type, amount, mode, the **lender's own**
receipt reference, date and status (EXPECTED / PAID / REFUNDED / WAIVED). Three endpoints, a card
on the lender case, and a job that raises a task for fees still EXPECTED after three days.
**No endpoint anywhere accepts a payment.** The receipt reference goes through the S3 free-text
validator, and the database refuses account-shaped text independently, so a bank account number
cannot be stored in it even by an import that bypasses the service. `dsa_app` holds no DELETE on
the table: a mistake is WAIVED, so the audit trail keeps its subject.

---

### P4-10 · Post-sanction tracking — migration 0144

**The problem.** A sanction letter is not money. Between sanction and disbursal sit the eNACH
auto-debit mandate, the e-signed agreement, and post-disbursement documents such as original
property papers or PDC cheques. Deals stall there and nobody notices, because the sanction looks
like a finish line.

**What was built.** `sanction_condition`, `otc_pdd_item` and `sanction_offer`, plus mandate and
e-sign status, surfaced as a **Post-sanction** tab with due dates and overdue highlighting. An
overdue job raises exactly one task per item per day — not one per run. The sanction's existing
free-text `conditions` still render, so old sanctions are unchanged.

---

### P2-02 · Payout statement reconciliation and clawbacks — migration 0146

_(This task was swapped in from Prathamesh in exchange for P4-11; the Notion page is stale.)_

**Three problems, one task.**

_1. A bug that meant matching had never matched._ `findCalculationsForMatching` filtered
`c.status = 'ACTIVE'`. ACTIVE is a `commission_plan` status; it has never been legal on
`commission_calculation`, whose CHECK allows PROJECTED, ACCRUED, EARNED, RECEIVED,
PARTIALLY_RECEIVED, REVERSED, SUPERSEDED, CLOSED and DISPUTED. **The query returned zero rows
under any data.** Every statement line fell through to UNMATCHED, so a statement that reconciled
perfectly looked like a lender that had paid nothing recognisable. Replaced with three named sets
in contracts, and a test that reads migration 0040's CHECK and asserts every named status is
legal — the test that would have caught it.

_2. Statements were read by guessing._ The parser decided a file was a statement if its header
row happened to contain "loan", "account", "customer", "commission" or "disburs", then inferred
the columns. A bank wording its header differently was parsed wrongly **in silence**, and the
number that came out was what the DSA believed it had been paid. `lender_statement_mapping`
stores the column map, date format, reversal notation, header row and sheet per lender. Date
format is stated, never sniffed: a day-first date read month-first is a valid but wrong date on
twelve days of every month and nothing downstream would flag it. Reversal notation exists because
a clawback arrives as a negative line, written either `-1,234.00` or `(1,234.00)` — reading a
bracketed reversal as a payment turns money taken back into money received. A bracketed amount
from a lender that says it writes MINUS is a hard error, not a guess. **Opt-in:** a lender with no
mapping keeps the old behaviour, so nothing that reconciles today changed when this shipped.

_3. Commission the lender never paid was invisible._ Matching walks the statement's lines, so it
can find a payment that is short and one nobody expected — but not money that never arrived,
because there is no line to walk. Silence was indistinguishable from "not yet". A sweep now walks
the other way, over the calculations: after matching, every calculation for that lender and month
with no active match becomes a MISSING_REMITTANCE exception. Scoped to the statement's own month
so the lender defines the scope; one exception per calculation ever, so re-matching raises
nothing twice.

_Plus automatic clawbacks._ A cancelled sanction inside the lender's clawback window now proposes
a CLAWBACK adjustment per affected calculation. **It proposes; it never approves.** The service
identity is minted with `adjustment.create` and deliberately without `adjustment.approve`,
because SOD-07 exists so money going back out needs a second pair of eyes. Only
SANCTION_CANCELLED triggers it, never CLOSED — closed is also how a loan that ran its full term
ends, and treating that as a reversal would take back commission properly earned.

---

## 2. What is still open

### The one functional gap: no Excel reader

There is no `exceljs`, no `xlsx`, no spreadsheet library anywhere in the repo, and it affects two
tasks:

- **P1-07.** The task's premise is that banks email `.xlsx` status sheets. `IMPORT_FILE_FORMATS`
  accepts `'CSV' | 'XLSX'`, but `imports/service.ts` calls `parseCsvBuffer(buffer)` at lines 207
  and 696 **with no format check**. An uploaded workbook's zip bytes are parsed as CSV text.
- **P2-02.** `sheet_name` ("which sheet of the workbook holds the statement") is stored,
  displayed on the lender page, and never read, because the parser only handles CSV.

One library decision plus one parser closes both. Recommended: `exceljs` (SheetJS left the public
npm registry). Needs sign-off from Vaibhav as a dependency change.

### Test coverage of this lane

The team's 49-case manual test plan covers Leads (11), Access (7), Sign-in (5), Messaging (4),
Complaints (4), Lenders (4), Tasks (3), Admin (3), Consent (2), Users (2), Notifications (2),
UI/UX (2), Origination (1), Connectors (1). It contains **zero cases** for lender cases,
sanctions, commission, payouts, invoices, workforce, imports or reconciliation.

Automated coverage is much better — 2,274 API tests, 1,373 web tests, 736 isolation cases — but
the browser journeys for this lane are thin, and `docs/DSA_CRM_FULL_PROJECT_E2E_TEST_CASES_DEMO_MANUAL.md`
still documents TC-FIN-02 against `/ledger`, which P0-06 deleted.

### Two Notion corrections (documentation, not code)

- The lane page still lists **P4-11** (lender API connector, 0145) as this lane's. It moved to
  Prathamesh and shipped as migration 0137.
- **P2-02** is not on the lane page at all, although it is this lane's and is complete.
- The page is dated 26 Nov and marks all seven tasks "Not started".

### For the team

- `modules/reconciliation` matching had never matched anything (the ACTIVE filter). Prathamesh
  owns that module and should hear it directly.
- `PERSONAS.loanOps` in `e2e/helpers/mock-session.ts` lacks `lender_case.read`, so local
  Playwright runs against lender-case pages fail for a reason that is not the test's fault.
- Migration 0146 reached the hosted database without anyone in this lane applying it. Worth
  knowing how, if migrations are arriving on hosted without the owner running the command.
- The finance e2e fixtures have drifted: TC-FIN-01, TC-FIN-03 and TC-FIN-04 render their screens
  correctly but receive no mocked data, so they fail on empty lists.

---

## 3. Demo script

Roughly ten minutes. Say the problem first, then what you built. The problem is what makes the
work legible to someone who does not know the codebase.

**Opening.** "My lane is the revenue loop. Origination gets a loan to the bank; everything after
that — getting the bank's answer back, working out what we're owed, billing it, checking what
actually arrived, and paying partners — is mine. Seven tasks, six migrations."

**1 — Start with the bug, not the feature.** "The clearest thing I can show you is something that
was already broken. Commission matching filtered on status ACTIVE. That's a status that belongs to
commission _plans_, not to calculations — it was never legal on that column. So the query returned
nothing, always. Every lender statement line came back unmatched. Matching had never once matched.
I replaced it with three named status sets and wrote a test that reads the migration's own CHECK
constraint and asserts each one is legal, so it can't drift again."

Why this first: it shows you read code rather than only adding to it, and it is easy to follow.

**2 — The commission engine (P2-01).** "The revenue line was `input.customRate ?? 0.015` — a flat
1.5% for every lender and every deal. Real agreements are slab-based on monthly volume. I built
the slab table, made calculation fire automatically when a disbursement tranche is verified, and
every calculation now records which slab produced it, so it can be explained months later.
Finance prepares, the owner approves — the editor can't approve their own slab."

**3 — Money we must not touch (P4-09).** "Lenders charge the borrower an IMD or login fee. RBI
digital-lending rules say a DSA must never collect or hold that money. But ops still needs to know
whether it was paid. So I track the fee and the bank's receipt reference, and no endpoint in the
feature accepts a payment. The database also refuses account-shaped text in the receipt field, so
an import can't sneak an account number in. And `dsa_app` has no DELETE — a mistake is WAIVED, so
the audit trail keeps its subject."

**4 — The defect in the payout file (P3-04).** Strongest story in the set. "The NEFT file
generator defaulted a missing account number to the string `NOT_CONFIGURED` and a missing IFSC to
`HDFC0000001`. That IFSC is syntactically valid, so a corporate banking portal will accept the
file. And the batch builder never populated either field, so every row of every file had both. I
made it refuse the whole batch and name the payee instead. A payment run that fails loudly is
worth far more than one that silently pays nobody."

**5 — Reading a bank's statement (P2-02).** "Statements were read by guessing the column headings.
If a bank worded its header differently, the file was parsed wrongly in silence, and the wrong
number became what we believed we'd been paid. Now the format is stated once per lender. Two
details matter: the date format is stated rather than sniffed, because a day-first date read
month-first is a valid but wrong date on twelve days of every month; and we record whether a
reversal is written with a minus or in brackets, because reading `(1,234.00)` as a positive turns
money taken back into money received."

**6 — The thing that can't be seen (P2-02).** "Matching reads the statement's lines, so it can
spot a short payment or an unexpected one. What it can't spot is commission the bank never paid,
because nothing arrives for it — silence looks the same as 'not yet'. So after matching I walk the
other way, over our own calculations, and anything for that lender and month with no match becomes
a missing-remittance exception."

**7 — Where automation stops (P2-02 clawbacks).** "A cancelled sanction inside the clawback window
proposes a reversal automatically. It proposes — it never approves. The service identity is given
permission to create an adjustment and deliberately not to approve one, because the rule exists so
money going back out needs a second person. There's a test that asserts the exact grant list, so
if someone adds approve later, the build fails and tells them why."

**8 — Honest close.** "One gap: there's no Excel reader in the codebase. Banks send .xlsx, and we
only parse CSV — and worse, XLSX is an accepted upload format, so a workbook gets parsed as text
rather than rejected. It's one library and one parser, and it closes the same gap in two tasks.
I'd want Vaibhav's sign-off on the dependency."

**If asked "how do you know it works?"** — 2,274 API tests, 1,373 web tests, 736 tenant-isolation
cases, migration rehearsals for every migration, and all six migrations applied to hosted with
their verify scripts passing. Then be straight: the browser-journey coverage for this lane is
thin, and the team's manual plan has no cases for it at all. That is the next thing worth fixing.

# DSA Client Presentation — Master Guide

**Read this the night before the meeting.** It condenses the 12 documents in this folder into what you need to explain, demonstrate and defend the platform without calling a developer.

Product: **Qfinx by QLOAX** (the "Qloax DSA Platform" in the code). Facts are from the code on `beta` (11 Dec 2026), the live permission matrix (10 Dec 2026) and the browser end-to-end run (11 Dec 2026).

---

## 1. The 60-second pitch

> "A DSA earns money by bringing the right customer to the right lender and getting the loan disbursed. Today that business runs on phones, WhatsApp and Excel, so leads get lost, documents get scattered, files get stuck with lenders, and commission goes uncollected. Our platform runs the whole business in one place: every lead comes in with consent and an owner, the best leads are called first, interested customers move to an RM, files are checked and matched to the lenders most likely to approve, nothing incomplete reaches a lender, every disbursement is verified by a second person, commission is calculated automatically, partners are paid correctly, and every action is on record."

---

## 2. Five things to remember about how it works

1. **The DSA is the organisation; its people have roles; its sub-agents are "Connectors" with their own portal.**
2. **A lead becomes a customer and a loan file in one click** (conversion), after it is qualified.
3. **A file moves through seven stages:** Draft → Documents → Credit review → Ready → With lender → Sanctioned → Disbursed. The last three update themselves from the lender case.
4. **Gates stop mistakes:** consent before contact, verification, bureau and lender sharing; complete documents and a fee disclosure before submission.
5. **Two people for anything that matters:** document acceptance, disbursement verification, commission plans, payouts, adjustments, incentive runs and business rules.

---

## 3. The journey in one table

| # | Stage | Who | Screen | Status change |
| --- | --- | --- | --- | --- |
| 1 | Lead captured with consent | Telecaller / RM / managers / Connector / ads / apply link | Leads → Create Lead | Lead **New** |
| 2 | Duplicate check, score, routing, first-contact task | Platform | — | Owner assigned |
| 3 | Calls and call-backs | Telecaller | Call queue | **Contact attempted / In progress** |
| 4 | Hand over to RM | Telecaller | Lead → Hand over to RM | New owner; RM task next day 10:00 |
| 5 | Qualify | RM | Lead → Qualify Lead | **Qualified** |
| 6 | Convert | RM | Convert to Loan Application | Lead **Converted**; customer **Active**; application **Draft** |
| 7 | Consents | RM | Customer → Consents | Recorded per purpose |
| 8 | Product and checklist | RM | Application | **Documents pending** |
| 9 | Upload | RM | Documents | Item **Submitted** |
| 10 | Review (not own upload) | Loan Ops | Documents → Review | Item **Accepted/Rejected**; file **Under review** when complete |
| 11 | Verification, bureau, fraud check | Loan Ops | Verification; customer bureau card | Verification **Verified** |
| 12 | Lender match, eligibility, auto review | Loan Ops / system | Credit review | **Ready for submission** |
| 13 | Fee disclosure | Loan Ops | Record disclosure | Recorded |
| 14 | Package and submit | Loan Ops | Lender cases | Case **Submitted**; application **With lender** |
| 15 | Query, decision | Loan Ops | Lender cases | Case **Sanctioned/Rejected**; application rolls up |
| 16 | Sanction, KFS, tranche | Loan Ops | Sanction and disbursement | Tranche **Recorded** |
| 17 | Verify tranche | Branch Manager (different person) | Sanction and disbursement | Tranche **Verified**; file **Partly disbursed/Disbursed** |
| 18 | Commission | Platform (needs an approved plan) | Commission | Calculation **Earned**; payable **Eligible** |
| 19 | Payout | Finance requests; Owner approves; bank file; UTR | Payouts | **Submitted → Approved → Payment recorded** |
| 20 | Invoice and reconcile | Finance | Invoices; Reconciliation | Lines **Matched** |
| 21 | Close | Authorised user | Application | **Closed** |

---

## 4. Roles in one table

| Role | Job | Key screens | Cannot |
| --- | --- | --- | --- |
| **Owner** (= DSA owner, Org owner; Tenant Admin merged in) | Run, configure, approve money | Everything + Settings + Approvals | Approve own requests; breach register actions; create leads or files |
| **Branch Manager** | Run a branch; verify tranches | Leads, applications, sanctions, users, targets, reports | Finance screens, audit, configuration |
| **Team Manager** | Lead a calling/sales team | Leads, call queue, customers, applications (read) | Documents, lenders, finance |
| **Relationship Manager** | Qualify, convert, own the file | Leads, customers, applications, documents, document sharing | Accept documents, submit to lenders, finance |
| **Telecaller** | First contact, handover | Leads, call queue, messaging | Qualify, convert, files |
| **Loan Operations** (incl. former Document Verifier) | Review, verify, submit, sanction | Applications, documents, verification, lender cases, sanctions | Leads, finance, settings |
| **Finance Executive** | Commission, payout requests, invoices, reconciliation | Finance & Settlement | Approve plans or payouts |
| **Compliance Officer** | Audit, privacy, complaints | Audit, Privacy (via menu search), grievances | Change business records |
| **Lender Policy Manager** (former Rule Author/Approver) | Business rules, lender policies | Rule sets, Decisions, Lenders | Customer data, money |
| **Connector** | Refer customers | Connector Portal only | Anything else |
| **Auditor** | — | Role code exists; not set up in the demo tenant; no dashboard. Compliance covers it today | — |

---

## 5. Dashboard numbers — say it right

- **Role tiles are the working queue**, counted from the latest 50–100 records. The **date toggle does not change them** today.
- **"Disbursed Volume", "Sanctioned Volume", "Sanction Volume"** add the **requested** amount of sanctioned/disbursed files — say "value of sanctioned and disbursed files".
- **Month figures** come from the **DSA cards** (Owner and Branch Manager): **Funnel by lender** (leads → logins → sanctioned → disbursed vs last month), **Commission earned vs received** (earned, received, short; 6 months), **Turnaround time** (working days per stage per lender), **Drill down** (organisation → branch → RM).
- **Compliance tile** shows the latest audit activity (max 50), not incidents.

---

## 6. Status cheat sheet

- **Lead:** New → Contact attempted → In progress → Qualified → **Converted**. Side exits: Disqualified (reopen to New), Archived (restore), **Merged**. "Not contactable" exists but nothing sets it.
- **Application:** Draft → Documents pending → Under review → Ready for submission → Submitted → Sanctioned → Partly disbursed → Disbursed → **Closed**. Also Rejected, Withdrawn, Cancelled (the last two can be reopened). Closed is final.
- **Document item:** Pending → Submitted → Accepted / Rejected / Waived / Not applicable / Expired.
- **Lender case:** Draft → Package ready → Submitted → (Query raised ↔ responded) → Under processing → Sanctioned → Disbursed → Closed; or Rejected / Withdrawn / Sanction expired / cancelled.
- **Tranche:** Recorded → Verified / Returned; Voided.
- **Complaint:** Open → In progress → Resolved (reopen → Open).
- **Commission plan:** Draft → Pending approval → Active → Retired.
- **Payout:** Submitted → Approved → Payment recorded → Reconciled; or Rejected, Cancelled, Payment failed.

---

## 7. What is live vs. not — the honesty table

| Say "works today" | Say "built, being enabled / fixed" | Say "not part of the platform today" |
| --- | --- | --- |
| Lead capture, dedupe, score, routing, call queue, handover | Customer self-upload links (switched off in this tenant) | Automatic bank payments (bank file + UTR instead) |
| Qualify, convert, customer profile, consents | Two-factor sign-in and step-up (off in production) | App-store mobile app (installable web app instead) |
| Checklist, upload with scan, Aadhaar masking, maker-checker review | Commission → invoice → payout in this tenant (plan awaiting approval) | Dedicated Auditor dashboard |
| Verification with consent gate | Evidence pack download (O-14) and Verify Chain (O-13) | Bell notifications for lender decisions |
| Lender match, eligibility, auto credit review, fee disclosure | Disbursed status only after verification (O-18) | Date-filtered dashboard tiles |
| Lender cases, package, submission, queries, roll-up | RM access to own customers' credit reports (O-01) | Negative list in the menu (open by address) |
| Sanction, KFS, tranches with maker-checker | Lenders/Products visible to all staff (F-01, grants) | |
| Commission engine, payouts with TDS/GST, invoices, reconciliation (automated tests) | | |
| Connectors, Connector Portal, partner sign-up | | |
| Reports, MIS extracts, targets, leaderboard, feedback | | |
| Audit search, diff, seal; privacy registers; breach register | | |
| Rules with approval; automation; import/export; field mode | | |

---

## 8. Demo plan

**Prepare:** logins for Owner, Telecaller, Branch Manager, RM, two Loan Ops users, Compliance (and a Connector); one file at "Sanctioned" and one "With lender"; synthetic data only; an approved commission plan if you will show commission.

**5 minutes:** Owner Home → Funnel by lender → Commission earned vs received → Drill down → open a sanctioned file (stepper and history) → Audit search.

**15 minutes:** Telecaller creates a lead with consent → duplicate flag → call queue outcome and call-back → Hand over to RM → RM qualifies and converts → consents → product and checklist → upload → Loan Ops reviews (maker-checker) → lender match → fee disclosure → package and submit → query and sanction → verified tranche → Owner dashboard and audit.

**30 minutes:** add role-based menus and the Forbidden page; lead score and reassignment; verification consent gate and bureau (as Loan Ops); sanction, KFS and tranche maker-checker; commission plan approval, payables, payout with TDS/GST, invoices, reconciliation; Connectors and Connector Portal; Privacy (data-sharing manifest, DSR, breaches), audit diff and seal; MIS extracts, targets, leaderboard.

**Do not click in a live demo:** Verify Chain; evidence pack download; customer upload link; Update Status → Disbursed on a lender case; credit report as RM; checking status right after recording (before verifying) a tranche.

---

## 9. Ten questions you will almost certainly get

| Question | Short answer |
| --- | --- |
| Can one DSA see another's data? | No — separated at the database level and tested automatically; inside your company, scope by branch/own records |
| Can we control what each employee sees? | Yes — menu, page and server checks; custom roles |
| How are leads assigned? | Automatic routing rule (branch, language queue); managers reassign with a reason |
| How do we track pending documents? | Checklist per file with statuses and a "still to be accepted" counter |
| How are commissions calculated? | Per-lender plan (trigger, basis, slabs), approved by a second person; automatic on each verified disbursement |
| How do we track payouts? | Request → Owner approval → bank file → UTR; TDS/GST per line; partners see it in their portal |
| Does it pay partners automatically? | No — bank file and UTR recording |
| Is there an audit trail? | Yes — who, when, what changed; sealed hash chain |
| Is it DPDP-ready? | Consent by purpose, sharing inventory, DSR with 30-day deadlines, retention, breach register |
| Is two-factor available? | Built; switched on during your setup |

Full list of 40 answers: `10-Client-FAQ.md`.

---

## 10. Words to use and avoid

| Use | Avoid |
| --- | --- |
| "lead", "loan file", "lender submission (login)", "partner / Connector" | "tenant", "ULID", "endpoint", "RLS", "outbox" |
| "a second person must approve" | "SOD-03" (unless the client is technical) |
| "the working queue on your dashboard" | "the total" (for role tiles) |
| "built and being enabled" | "coming soon" without a reason |
| "the server checks every action" | "100% secure", "certified" |

---

## 11. Where everything is

| Need | Document |
| --- | --- |
| Overview and live-vs-not table | `00-DSA-Platform-Overview.md` |
| A module in nine points | `01-Complete-Module-Wise-Explanation.md` |
| The full journey, stage by stage | `02-Complete-End-To-End-Business-Flow.md` |
| A role in detail | `03-Role-Wise-Responsibilities.md` |
| Team scenarios | `04-Role-Collaboration-Workflow.md` |
| Every dashboard number | `05-Dashboard-And-Analytics-Explanation.md` |
| Every status | `06-Status-And-Application-Lifecycle.md` |
| Security talking points | `07-RBAC-And-Security-Explanation.md` |
| Reports and value | `08-Reports-And-Business-Benefits.md` |
| Click-by-click demo | `09-Client-Live-Demo-Script.md` |
| 40 Q&As | `10-Client-FAQ.md` |
| Terms | `11-DSA-Platform-Glossary.md` |

## 12. Verifying a claim before the meeting

Each document ends with "Where to verify" listing the source files. The most useful single sources:

- `apps/web/src/shell/access.ts` — who sees which screen.
- `docs/QA/DSA-Manual-Testing/02-Role-Wise-RBAC-Permission-Matrix.md` — live role matrix.
- `docs/QA/DSA-Manual-Testing/E2E-RUN-REPORT-2026-12-11.md` — what passed in the browser.
- `docs/QA/DSA-Manual-Testing/12-Final-QA-Sign-Off.md` — open defects and business-rule status.
- `apps/api/src/modules/origination/applications/transitions.ts` and `packages/contracts/src/lender-case.ts` — file and lender status rules.
- `apps/api/src/modules/finance/finance-service.ts` — commission and payout rules.

> Re-check the open defects (O-01, O-13, O-14, O-18, F-01, F-07, F-08) on the morning of the meeting; some may have been fixed after 11 Dec 2026.

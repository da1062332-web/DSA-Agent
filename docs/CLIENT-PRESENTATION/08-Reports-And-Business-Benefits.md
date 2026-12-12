# 08 — Reports and Business Benefits

Part A lists every report and metric that exists and the management question it answers. Part B is the business-value story, with implemented benefits kept separate from future ones.

---

# Part A — What management can see

| Management question | Where it is answered | What it shows | Business benefit | Status |
| --- | --- | --- | --- | --- |
| **Lead performance** | Leads list (filters, score); Telecaller dashboard; DSA funnel "Leads"; Raw-data MIS | New, in follow-up, qualified, converted; source; score and reasons | Spend calling time on the leads most likely to convert; see which sources work | Available |
| **DSA / branch / RM performance** | DSA cards drill-down (organisation → branch → RM); Performance dashboard; Leaderboard | Leads, logins, sanctions, disbursals per branch and person; achievement vs target; rank | Find top performers and those who need coaching | Available |
| **Customer acquisition** | Lender funnel (leads → logins → sanctioned → disbursed, vs last month) | Month-on-month conversion through the funnel | See whether growth is real or just more leads | Available |
| **Application progress** | Work-in-progress tracker (MIS); Applications list; Loan Ops and RM dashboards; status history | Where each file is, how long it has been there | Unstick files; set customer expectations | Available |
| **Team productivity** | Tasks (Mine / Queues / All); Manager dashboard team backlog; Field visits planned vs done; Workforce | Open and overdue tasks; visits done; attendance | Balance workload; prove field activity | Available |
| **Follow-up performance** | Call queue outcomes; Activity log; call-back tasks; Telecaller dashboard | Attempts, outcomes, call-backs due and overdue | Faster first contact, fewer dropped leads | Available (no dedicated call-analytics report) |
| **Lender / product performance** | Funnel by lender; Turnaround time by lender; Go / No-Go; Reject-reason analysis; Sanctioned-but-undisbursed | Sanction rate, working days per stage, reject reasons per lender | Route files to lenders that approve faster; renegotiate with slow ones | Available |
| **Commission** | Commission earned vs received (by lender, 6 months); Commission screen; Invoices | Earned, received, shortfall | Collect every rupee lenders owe | Available (needs approved plans) |
| **Incentives** | Staff incentives runs; My incentives | Per-person achievement and incentive | Transparent variable pay | Available |
| **Payouts** | Payouts screen; Finance dashboard; TDS register; Connector statements | Pending, approved, paid; tax deducted | Pay partners correctly and on time | Partly available (MFA for approval) |
| **Complaints** | Grievances queue with filters; Customer feedback low scores | Open / in progress / resolved; category; owner; due | Regulatory readiness; service quality | Available (no complaint-ageing report) |
| **Compliance** | Privacy and consent tabs (consents, data-sharing inventory, DSR, retention, breaches); Negative list | Consent coverage, what was shared with whom, request deadlines, breach timeline | DPDP readiness; lender trust | Available |
| **Audit activities** | Audit search, diff, seal, evidence export | Who did what and when | Proof for inspections and disputes | Partly available (O-13, O-14) |

## The five standard MIS extracts

Run from **Reports & Catalogue → Standard MIS extracts**, downloaded as CSV, filtered by period, branch and (most) lender, limited to the reader's scope, with mobile and email masked.

| Extract | What it contains (from the code) | Typical use |
| --- | --- | --- |
| **Raw-data MIS** | One row per application **stage**: the stage, when it started and ended, who moved the file into it, and days spent there | Find where time is lost; lender MIS requests |
| **Work-in-progress tracker** | Every open application (not disbursed, closed, rejected, withdrawn or cancelled) with current stage, age in stage, owners and latest lender case | Monday review of stuck files |
| **Sanctioned but undisbursed** | Active sanctions with an amount still to disburse: sanctioned, disbursed and pending amounts, days since sanction, days to expiry | Stop sanctions expiring; chase disbursal |
| **Go / No-Go** | One row per lead with the qualification decision (GO, NO_GO or PENDING), the reason picked and whether it converted | Lead quality by source, branch and reason |
| **Reject-reason analysis** | Lender rejections by lender and reason (policy, income, credit history, documentation, location, customer declined, other), each reason's share and the amount requested | Better lender matching; coaching |

Other report-area features: **exports** (CSV, Excel, JSON), **schedules** (daily, weekly, monthly), a **metric registry** (how each metric is defined), **daily control totals**, and a report catalogue runner.

---

# Part B — Why a company should use this platform

## Implemented benefits (you can demo these)

| Benefit | What makes it real |
| --- | --- |
| **Centralised operations** | Leads, customers, files, lenders, money and compliance in one system with one login |
| **Better lead visibility** | Every source lands in one list; score, owner, status and history on every lead |
| **Improved customer tracking** | One customer profile across loans; consents and status history; customer status link |
| **Reduced manual follow-ups** | Automatic first-contact task, call-back reminders, RM handover task, missed-visit tasks, automation rules |
| **Clear responsibility between teams** | Every lead, task and file has an owner; hand-offs are recorded; roles separate making from checking |
| **Better application tracking** | Seven-stage journey, automatic roll-up from lender decisions, status history, WIP tracker |
| **Document organisation** | Checklist from the product; versioning; review with reasons; malware scan; Aadhaar masking; frozen lender packages |
| **Role-based access** | Menu, page and server checks; branch and own scopes; separate partner portal |
| **Better reporting** | Role dashboards, lender funnel, commission gap, turnaround, MIS extracts, schedules |
| **Operational transparency** | Activity log, audit trail, data-sharing inventory |
| **Compliance oversight** | Consent gates, fee disclosure before submission, DPDP registers, complaint register, fraud negative list |
| **Improved accountability** | Named actor on every change; maker-checker on documents, disbursements, plans, payouts, rules |
| **Revenue protection** | Automatic commission on verified disbursement; reconciliation against lender statements; clawback proposals |

## Benefits that depend on a setting or a fix (say "being enabled")

| Benefit | What is needed |
| --- | --- |
| Customer self-upload of documents | Switch on Document sharing for the tenant; move upload storage to cloud storage |
| Two-factor sign-in and step-up on money approvals | Switch MFA on in production and enrol the sensitive roles |
| End-to-end commission → invoice → payout in the live tenant | Approve the commission plans (by a second person) |
| Full evidence pack download and a green chain check | Fixes O-14 and O-13 (awaiting approval) |
| Disbursed status only after verification | Fix O-18 (business decision pending) |
| Click-to-call, lender email reading, ad lead sources, bureau pulls, messaging | Connect the respective provider in Integrations |

## Potential future benefits (not in the platform today — do not demo)

- Automatic bank payouts through a payment gateway (today: bank file + recorded UTR).
- A dedicated Auditor role dashboard.
- Notifications for lender decisions and document rejections.
- Dashboard tiles that respect the date toggle and count full totals.
- Dispute evidence attachments for Connectors.

---

## The value story in three sentences (for the client)

> "Today your leads, files and commissions live in phones, WhatsApp and Excel. This platform puts them in one place, with an owner and a status for every item, and rules that stop mistakes before they reach a lender. You'll know every morning which leads to call, which files are stuck, which lender is slow, and how much commission is still owed to you."

---

## Where to verify (presenter only)

- MIS extracts: `packages/contracts/src/mis-reports.ts`, `apps/api/src/modules/reporting/mis/definitions.ts`.
- DSA cards: `apps/api/src/modules/reporting/dsa-dashboards.ts` (definitions of leads, logins, earned, received, turnaround in the header).
- Reports screen tabs: `apps/web/src/features/reporting/`.
- Staff incentives: `apps/api/src/modules/finance/staff-incentives.ts`.
- Feedback: `apps/api/src/modules/crm/feedback/service.ts`.

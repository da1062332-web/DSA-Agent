# 05 — Dashboard and Analytics Explanation

Every number below was checked against the code that calculates it. Where a label sounds bigger than what is actually counted, the **"Presenter caution"** line tells you how to word it.

---

## How the dashboards work (read this first)

1. **One Home screen per role.** The platform looks at your roles and opens the matching dashboard. If you hold more than one role, a **role switcher** appears at the top (the choice is remembered).
2. **Two kinds of figures:**
   - **Role tiles** (top cards, funnel, priority lists). These are counted in the browser from the **most recent records loaded**: 50 leads, 50 or 100 applications, 50 verifications, 50 payouts, 10–20 tasks, 20–50 audit events, depending on the dashboard. They are a **live working view**, not a monthly report.
   - **DSA cards** (Owner and Branch Manager only): *Funnel by lender*, *Commission earned vs received*, *Turnaround time*, *Drill down*. These are **calculated by the server** for the month you pick, within your scope. Use these when the client asks "how did we do this month?".
3. **The date toggle** (Today / Week / Month / Quarter / All) on the role dashboards **does not change the tile numbers today**. The **Month** picker on the DSA cards **does**.
4. Every tile is clickable and opens the related list.

**Presenter caution (general):** say *"These tiles show the current working queue"*, and use the DSA cards and Reports for totals.

---

## 1. Owner dashboard (Admin dashboard)

**What the user sees first:** a header with the role chip ("Owner") and "Tenant Active", four KPI tiles, the DSA cards, the organisation origination pipeline, recent audit events, and module quick-link cards.

| Tile | What it counts | Easy example | Presenter caution |
| --- | --- | --- | --- |
| **Operating Branches** | Number of branches in the organisation | 3 → Mumbai, Pune, Nashik | — |
| **Active Staff Users** | Staff user accounts returned (up to 100) | 24 people | Counts listed accounts, including invited or suspended ones; say "staff accounts" |
| **Total Originations** | Loan applications loaded (most recent 100) | 63 files in progress | Capped at 100; say "files in the current pipeline view" |
| **Disbursed Volume** | Sum of the **requested** loan amount of files that are Sanctioned, Partly disbursed or Disbursed | ₹1.8 crore | It is requested amount of sanctioned + disbursed files, not actual disbursed money; say "value of sanctioned and disbursed files" |

**Organisation Origination Pipeline (funnel chart):** Inbound Leads (leads loaded) → New Files (Draft + Submitted) → Under Review → Sanctioned → Disbursed (Disbursed + Partly disbursed).

**Recent audit events:** the latest audit entries — who did what, when.

**Quick-link cards:** Leads & CRM, Tasks, Loan Applications, Decision Rules, User Management, Access Control, Document Sharing, Verification Workbench, Connector Management, Commissions, Payouts & Invoices, Sanctions & Disbursals, Reporting & Analytics, Performance & Targets, Audit & Governance, Organisation & Branches — only those the Owner may open.

**How it helps decide:** a one-screen health check; then the DSA cards answer "which lender, which branch, which RM".

---

## 2. The DSA cards (Owner and Branch Manager) — server-calculated

A **Month** picker and breadcrumbs (**Organisation → Branch → Person**) sit on top. Click a row to drill down.

### Funnel by lender

| Stage | Meaning | Example |
| --- | --- | --- |
| **Leads** | Leads in the month | 120 |
| **Logins** | Files submitted to lenders ("login" in DSA language) | 34 |
| **Sanctioned** | Lender sanctions | 18 |
| **Disbursed** | Disbursements | 12 |

Each figure is shown against **last month**, and split **per lender**. *Business use:* "Lender A sanctions 70% of logins, Lender B only 30% — send more files to A."

### Commission earned vs received

| Figure | Meaning |
| --- | --- |
| **Earned** | Commission the DSA has earned on verified disbursements |
| **Received** | What lenders have actually paid against it |
| **Received over earned** | Percentage collected |
| **Short** | Earned minus received — money still owed |

Shown per lender and as a six-month trend. *Business use:* "Lender C owes us ₹2.4 lakh from September — follow up."

### Turnaround time

Average **working days** per stage (lead → login → sanction → disbursal), per lender, with file counts. Working days follow the default bank calendar (Sundays, 2nd and 4th Saturdays and national holidays are not counted), or the tenant's own calendar if one is set. *Business use:* "Lender B takes 9 working days to sanction, Lender A takes 4."

### Drill down

The next level down — branches, then RMs — with an **Unassigned** row at the end when some figures belong to nobody listed, so the rows always add up.

**Scope:** an Owner sees the whole organisation; a Branch Manager sees only their branches.

---

## 3. Manager dashboard (Branch Manager, Team Manager)

| Tile | What it counts | Example | Caution |
| --- | --- | --- | --- |
| **Unassigned Inbound Leads** | Leads in status **New** (up to 50) | 12 | Counts New leads in view; routing may already have given them an owner — say "new leads awaiting first action" |
| **Team Queue Backlog** | Tasks in the team's work queues (up to 20) | 20 | Capped at 20 |
| **Branch Originations** | Applications loaded (up to 100) | 41 | Capped |
| **Sanctioned Volume** | Requested amount of Sanctioned, Partly disbursed and Disbursed files | ₹96 lakh | Requested amount, not disbursed amount |

**Branch Origination Pipeline:** Unassigned leads → New applications → Under review → Sanctioned → Disbursed. **Team Queue Backlog list:** the queue's tasks with priority and due date. Plus the **DSA cards**.

**How it helps decide:** who to give leads to, which queue is overloaded, which files are stuck.

---

## 4. Telecaller dashboard

| Tile | What it counts | Example |
| --- | --- | --- |
| **New Inbound Leads** — "Awaiting first contact" | Leads in **New** | 18 |
| **In Follow-up** — "Engaged borrowers" | Leads in **Contact attempted** or **In progress** | 32 |
| **Qualified Leads** — "Ready for origination" | Leads in **Qualified** | 6 |
| **Conversion Rate** — "Qualified / Total Leads" | Qualified ÷ all leads loaded × 100 | 6 of 50 = 12% |

**Lead Pipeline Funnel:** New → In follow-up → Qualified. **Urgent Follow-ups & Tasks:** the person's own tasks (up to 10), overdue ones marked, each linked to its lead.

**Caution:** all counted from the latest 50 leads in the person's view. Conversion Rate is "qualified share of the current list", not a monthly conversion KPI. (The header chip still says "Field Sales".)

---

## 5. RM dashboard

| Tile | What it counts | Example |
| --- | --- | --- |
| **Qualified Leads** — "Ready to convert" | Leads in **Qualified** (up to 50) | 4 |
| **Active Origination Files** — "In underwriting pipeline" | Applications loaded (up to 50), any status | 22 |
| **Total Pipeline Value** — "Requested borrow volume" | Sum of requested amounts of those applications | ₹68 lakh |
| **Avg Loan Size** — "Per borrower application" | Total pipeline value ÷ number of files | ₹3.1 lakh |

**Origination Stage Progression:** Draft files → Under review (incl. Ready for submission) → Submitted to lenders → Sanctioned / Approved (incl. Disbursed). **Actionable Loan Files:** the first 8 files, each linked.

**Caution:** "Active" files include every status loaded, including closed or cancelled ones in the latest 50.

---

## 6. Loan Operations dashboard

| Tile | What it counts | Example |
| --- | --- | --- |
| **Applications In Review** | Under review + Ready for submission + Submitted | 14 |
| **Applications On Hold** — "Blocked on queries or customer docs" | Files with the **on hold** flag | 3 |
| **Sanctioned / Approved** — "Ready for tranche disbursal" | Sanctioned + Disbursed | 9 |
| **Sanction Volume** | Requested amount of Sanctioned + Disbursed files | ₹31 lakh |

**Stage progression:** Under review → Ready for lender → Submitted to lenders → Sanctioned / Disbursed. **Operational Action Queue:** files on hold, ready, or submitted (first 8).

**Caution:** from the latest 50 applications. "Sanction Volume" is requested amount, not sanctioned amount.

---

## 7. Finance dashboard (Finance Executive)

Header chip shows **"Finance Maker"** (or **"Checker Mode"** for an approver).

| Tile | What it counts | Example |
| --- | --- | --- |
| **Awaiting Approval** — "Dual-control pending runs" | Payout requests in **Draft** or **Submitted** | 5 |
| **Pending Payout Value** | Total of those requests | ₹1.42 lakh |
| **Approved Batches** — "Ready for bank dispatch" | Payout requests in **Approved** | 2 |
| **Active Commission Plans** | Commission plans in **Active** | 6 |

**Payout Batch Lifecycle:** Draft → Submitted → Approved (bank ready). **Settlement Action Items / 4-Eye Payout Approval Queue:** the requests to act on.

**Caution:** from the latest 50 payout requests and 50 plans.

---

## 8. Compliance dashboard

| Tile | What it counts | Caution |
| --- | --- | --- |
| **Audit Events Logged** — "Recent immutable log entries" | Number of latest audit events loaded (up to 50), with the list below | It can never show more than 50; say "latest audit activity" and open **Audit** for full search |

Header labels "Compliance & DPDP" and "Audit Cryptochain Active". **Presenter caution:** do not claim the dashboard shows open incidents or a resolution rate; it does not.

---

## 9. Rule engine dashboard (Lender Policy Manager)

| Tile | Approver view | Author view |
| --- | --- | --- |
| Tile 1 | **Active Production Rules** | **Draft Versions** |
| Tile 2 | **Total Rule Sets** | **Total Rule Sets** |
| Tile 3 | **Decision Definitions** | **Decision Definitions** |
| Tile 4 | **Archived Rule Sets** | **Evaluation Logs** (decisions logged) |

**Rule Lifecycle Pipeline:** Draft versions → Active rule sets → Archived → Evaluated records. **Governed Rules Queue / Authoring Backlog:** rule sets to act on.

---

## 10. Verifier dashboard (legacy)

Exists in the code for the retired Document Verifier role: Pending Verification, Verified & Completed, Rejected / Discrepancy, Attestation Pass Rate (Verified ÷ (Verified + Rejected); shows 100% when nothing is completed yet). In the live tenant this work belongs to Loan Operations, who see the Loan Ops dashboard.

---

## 11. Platform Super Admin dashboard (Qloax only)

Tenants, health, jobs and releases for Qloax's operators. Not shown to clients.

---

## Analytics beyond Home

| Screen | What it answers | Who |
| --- | --- | --- |
| **Performance Dashboard** | Achievement against targets by month or quarter, drill down to branch and person | Owner, Branch Manager |
| **Targets** | Who must do what this period (lead count, sanction count, disbursement amount), with approval and history | Owner, Branch Manager |
| **Leaderboard** | Ranking of staff; a ranking can be held for approval when guardrails flag it | Owner, Branch Manager |
| **Reports & Catalogue** | Standard MIS extracts, exports, schedules, metric definitions, daily control totals | Owner, Branch Manager, Compliance |
| **Customer feedback** | Satisfaction after disbursement by branch, RM and lender; low scores to review | Owner, Branch Manager, Compliance |
| **Connector workspace** | Per-connector referrals, earnings, verification | Connector managers |

---

## Suggested wording for the client

> "Each person's Home screen is their working queue for today — what's new, what's stuck, what needs them. For month-end figures, the Owner and Branch Managers use the lender funnel, commission gap and turnaround cards, which are calculated for the month you choose and drill down to each branch and each RM."

---

## Where to verify (presenter only)

| Dashboard | File (calculation lines) |
| --- | --- |
| Router and role switcher | `apps/web/src/features/dashboard/RoleDashboardRouter.tsx`, `role-routing.ts` |
| Owner | `AdminDashboard.tsx` (~l.30–105, tiles ~l.280–315) |
| DSA cards | `dsa/DsaDashboardCards.tsx`, `dsa/api.ts`; server: `apps/api/src/modules/reporting/dsa-dashboards.ts` |
| Manager | `ManagerDashboard.tsx` (~l.40–90) |
| Telecaller | `SalesExecDashboard.tsx` (~l.40–70) |
| RM | `RMDashboard.tsx` (~l.40–80) |
| Loan Ops | `LoanOpsDashboard.tsx` (~l.34–90) |
| Finance | `FinanceDashboard.tsx` (~l.44–95) |
| Compliance | `ComplianceDashboard.tsx` (~l.28–110) |
| Rule engine | `RuleEngineDashboard.tsx` |
| Date toggle | `components/DashboardDateFilter.tsx` (values are used only in query keys, not sent to the server) |

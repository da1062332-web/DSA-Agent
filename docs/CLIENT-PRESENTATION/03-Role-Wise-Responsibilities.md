# 03 — Role-Wise Responsibilities

This document explains how each role uses the platform. It is based on the **live permission matrix of the Qloax tenant (10 Dec 2026)** and the menu rules in the code, including the menu clean-ups made up to 11 Dec 2026.

---

## First: the role names clients use vs. the roles in the platform

| Name you were asked about | Role in the platform | Status |
| --- | --- | --- |
| **Direct Selling Agent (DSA)** | The DSA is the **organisation** using the platform. Its people use staff roles (Telecaller, RM, …). Its sub-agents use the **Connector Portal** | Available |
| **DSA Owner** | **Owner** (code `ROLE-ORG-OWNER`) | Available |
| **Org Owner** | Same: **Owner** | Available |
| **Tenant Admin** | **Merged into Owner** on 2026 migration M-183. The old code still exists in templates but is not assigned in the live tenant | Merged |
| **Relationship Manager (RM)** | **Relationship Manager** (`ROLE-RM`) | Available |
| **Telecaller** | **Telecaller** (code `ROLE-SALES-EXEC`, renamed from "Sales Executive") | Available |
| **Compliance** | **Compliance Officer** (`ROLE-COMPLIANCE`) | Available |
| **Auditor** | A standard role code (`ROLE-AUDITOR`) exists and receives audit and evidence-export rights where it is created, but it is **not set up in the live tenant** and has **no dedicated dashboard**. Today the Compliance Officer does this job | Partly available |
| Document Verifier | **Merged into Loan Operations** (M-105) | Retired |
| Commission Approver | **Retired**; approvals stay with the Owner (M-105) | Retired |
| Rule Author / Rule Approver | **Merged into Lender Policy Manager** (M-105) | Retired |

**The live roles are:** Owner, Branch Manager, Team Manager, Relationship Manager, Telecaller, Loan Operations, Finance Executive, Compliance Officer, Lender Policy Manager — plus Connector portal logins and Qloax's own platform roles.

**Small DSA starter:** when Qloax sets up a small DSA (one location, a few people), it can create just five roles: **Owner, Relationship Manager, Telecaller, Loan Operations, Finance Executive**. In that setup the RM also assigns and merges leads, and Loan Operations also handles complaints and payout recording, because there is no branch or team manager.

**Scope:** every role assignment has a scope — **Branch** (only the branches assigned) or **Tenant** (the whole organisation). Some permissions are limited to the person's **own** records (for example an RM's own complaints).

---

## 1. Owner (DSA Owner / Org Owner / Tenant Admin)

**1. Responsibilities.** Runs the business: sets up the organisation, people and rules; approves money (commission plans, payouts) and support access; watches performance, compliance and the audit trail.

**2. Dashboard.** *Admin dashboard*: Operating Branches, Active Staff Users, Total Originations, Disbursed Volume; the organisation origination pipeline (Inbound leads → New files → Under review → Sanctioned → Disbursed); recent audit events; the DSA cards (funnel by lender, commission earned vs received, turnaround time, drill-down); quick-link cards to every module.

**3. Accessible modules.** Workspace: Home, Tasks, Approvals, Activity, Notifications, Support desk. Sales: Leads, Customers, Messaging, Grievances. Origination: Applications, Documents, Verification, Verification workbench, Lender cases, Lender emails, Sanction and disbursement, Lenders, Products. Finance: Commission, Payouts, Invoices, Staff incentives, Reconciliation. Partners: Connectors, Workforce. Analytics: Performance, Targets, Leaderboard, Customer feedback, Reports. Rules: Automation rules. Settings: Users, Access control, Organisation, Branches, Teams, Work queues, Configuration, Audit, Privacy and consent, Negative list, Integrations, Lead sources, Telephony, Partner portal, Import and export, Security.

**4. Daily activities.** Morning: Home dashboard and DSA cards. Approvals inbox. Review payouts and plans. Weekly: targets, leaderboard, MIS extracts, reconciliation gaps. As needed: add users, branches, products, lenders; approve partner sign-ups.

**5. Actions they can perform.** Approve commission plans (not their own), approve payouts (not ones they created), record payments, approve connector bank-account changes, manage connectors and agreements, resolve attribution disputes, record and verify disbursements, manage lenders and products, configure the organisation, manage roles, users and integrations, import data and undo an import, seal the audit chain and export evidence, override fraud holds, manage automations, switch the partner portal on and off.

**6. Information they can view.** Everything in the organisation (tenant scope), including audit history.

**7. What they cannot access.** The Data-Breach Register actions (Compliance only), Rule sets and Decisions (Lender Policy Manager), Document sharing, Call queue, Field visits, My incentives (the Owner is not paid incentives), the Platform Console. By design the Owner **does not create or qualify leads, convert, upload or review documents, or submit to lenders** — those are operational jobs.

**8. Interaction with other roles.** Approves what Finance prepares; sets targets that drive staff incentives; receives support tickets from staff; approves Qloax support access; reviews Compliance's findings.

**9. Contribution to the workflow.** Sets the rules of the game and is the final approver for money.

*Example:* On the 1st of the month, Finance submits ₹3.2 lakh of connector payouts. The Owner reviews each, approves (with a two-factor code once MFA is on), and the bank file is generated.

---

## 2. Branch Manager

**1. Responsibilities.** Runs a branch: allocates leads, keeps files moving, verifies disbursements, manages branch staff and targets.

**2. Dashboard.** *Manager dashboard*: Unassigned Inbound Leads, Team Queue Backlog, Branch Originations, Sanctioned Volume; branch origination pipeline; team queue list; plus the DSA cards.

**3. Accessible modules.** Home, Tasks, Activity, Field visits, Notifications, My incentives, My support tickets; Leads, Call queue, Customers, Messaging, Grievances; Applications, Documents, Verification, Lender cases, Sanction and disbursement, Lenders, Products; Staff incentives; Connectors, Workforce; Performance, Targets, Leaderboard, Customer feedback, Reports; Users, Teams, Work queues, Privacy and consent (read), Security.

**4. Daily activities.** Assign or reassign new leads; review duplicates; check the team's queues and attendance; push stuck files; verify disbursement tranches; review targets.

**5. Actions.** Create, update, qualify, assign, merge, archive and reopen leads; review applications (move stages); record sanctions; record and verify disbursements; manage connectors and agreements; manage users of the branch; manage teams and queues; set targets; manage complaints; manage attendance.

**6. Information they can view.** Branch-scope leads, customers, applications, lender cases, sanctions, connectors, staff and reports.

**7. Cannot access.** Approvals, Commission, Payouts, Invoices, Reconciliation, Audit, Configuration, Access control, Organisation and Branches settings, Rule sets, Integrations. Cannot review (accept) documents or submit to lenders.

**8. Interaction.** Gives leads to Telecallers and RMs; acts as **checker** for tranches recorded by Loan Operations; escalates to the Owner.

**9. Contribution.** Keeps the branch pipeline flowing and provides the second pair of eyes on disbursements.

*Example:* The Branch Manager sees 15 unassigned leads, assigns 10 to the Marathi team and 5 to the Hindi team, then verifies a ₹1.4 lakh tranche Loan Ops recorded.

---

## 3. Team Manager

**1. Responsibilities.** Leads a sales team; keeps the team's leads worked and balanced.

**2. Dashboard.** *Manager dashboard* (same layout as Branch Manager), focused on unassigned leads and the team queue.

**3. Accessible modules.** Home, Tasks, Activity, Field visits, Notifications, My incentives, My support tickets; Leads, Call queue, Customers, Messaging, Grievances; Applications (read); Workforce.

**4. Daily activities.** Reassign leads when someone is overloaded or absent; check call-backs and follow-ups; coach on call outcomes.

**5. Actions.** Create, update, qualify, assign and reopen leads; send messages; manage complaints; record consents.

**6. Information they can view.** The team's leads, customers and applications (read).

**7. Cannot access.** Documents, Lender cases, Sanctions, finance screens, reports and analytics, users and settings.

**8. Interaction.** Between the Branch Manager and the Telecallers/RMs.

**9. Contribution.** Productivity of the calling and sales team.

---

## 4. Relationship Manager (RM)

**1. Responsibilities.** Owns the customer: qualifies leads, converts them to loan files, collects documents and consents, and stays with the customer until disbursal.

**2. Dashboard.** *RM dashboard*: Qualified Leads (ready to convert), Active Origination Files, Total Pipeline Value, Avg Loan Size; origination stage progression (Draft → Under review → Submitted → Sanctioned); actionable loan files.

**3. Accessible modules.** Home, Tasks, Activity, Field visits, Notifications, My incentives, My support tickets; Leads, Customers, Messaging, Grievances; Applications, Documents, Document sharing.

**4. Daily activities.** Act on handover tasks from Telecallers; call and meet customers; qualify and convert; record consents; upload documents and fix rejected ones; plan field visits; share the status link with customers.

**5. Actions.** Create, update, qualify and reopen leads; **convert a qualified lead** (creates customer + application); create and update customers; record consents; upload documents; create document share links; cancel an application with a reason; raise complaints; send messages; create tasks.

**6. Information they can view.** Their own (or branch-scope, depending on assignment) leads, customers and applications; lender results on the file.

**7. Cannot access.** Call queue and Connectors (hidden from the RM menu by design), Lenders directory (RMs see lender results on the file instead), document review/acceptance, lender submission, sanctions, finance, reports, settings. **Credit reports of their own customers are currently refused (defect O-01).**

**8. Interaction.** Receives leads from Telecallers; hands files to Loan Operations; gets rejections back from Loan Operations to fix; can raise grievances for customers.

**9. Contribution.** Turns interest into complete, lender-ready files.

*Example:* Riya gets a handover task at 10 am, calls the customer, qualifies him as Salaried with ₹75,000 income and a ₹3 lakh need, converts, records consents and uploads five documents before lunch.

---

## 5. Telecaller

**1. Responsibilities.** First contact: call leads quickly, record outcomes, schedule call-backs and hand interested customers to the RM.

**2. Dashboard.** *Telecaller dashboard*: New Inbound Leads (awaiting first contact), In Follow-up, Qualified Leads, Conversion Rate; lead pipeline funnel; urgent follow-ups and tasks.

**3. Accessible modules.** Home, Tasks, Activity, Notifications, My incentives, My support tickets; Leads, Call queue, Messaging, Grievances.

**4. Daily activities.** Work the call queue from the best score down; log every call; set call-backs; hand over interested customers; create leads from walk-ins or inbound calls.

**5. Actions.** Create and update leads; mark contact attempted / in progress; log call outcomes; reveal a number to call (only with contact consent; audited); hand over to RM; reopen a lead with a reason; record consents; send approved messages; raise complaints.

**6. Information they can view.** Their own leads and their queues' leads, masked contact details, activity history.

**7. Cannot access.** Customers, Applications, Documents, Lender cases, finance, reports, settings, Field visits. In the live tenant the Telecaller **cannot qualify or convert** — that is the RM's job. Cannot archive or merge duplicates.

**8. Interaction.** Gets leads from routing or the Team Manager; hands interested customers to RMs.

**9. Contribution.** Speed to first contact — the biggest driver of conversion.

*Example:* Sameer logs 80 calls; 5 customers ask for a call-back on Saturday (reminders created), 3 are interested and handed over to RMs with one click.

---

## 6. Loan Operations

**1. Responsibilities.** The back office: reviews documents, runs checks and credit review, prepares and submits to lenders, follows queries, records sanctions and disbursements. (This role now includes the former Document Verifier.)

**2. Dashboard.** *Loan Ops dashboard*: Applications In Review, Applications On Hold, Sanctioned / Approved, Sanction Volume; lender operations stage progression (Under review → Ready for lender → Submitted → Sanctioned/Disbursed); operational action queue (holds, ready files, submitted files).

**3. Accessible modules.** Home, Tasks, Notifications, My incentives, My support tickets; Messaging; Customers, Applications, Documents, Document sharing, Verification, Verification workbench, Lender cases, Lender emails, Sanction and disbursement, Lenders; Negative list.

**4. Daily activities.** Review newly uploaded documents; run verifications and bureau pulls; run lender match and credit review; record fee disclosures; build and submit packages; record lender queries and decisions; record sanctions, KFS and tranches; accept lender emails.

**5. Actions.** Review (accept/reject) and waive documents — **never their own uploads**; upload documents; perform and complete verifications; pull credit reports; move applications through review, hold and release; submit lender cases and update their status; record sanctions and tranches; verify **other people's** tranches; reveal sensitive customer fields when needed; read the negative list.

**6. Information they can view.** Applications, customers, documents and lender cases in scope; credit report summaries.

**7. Cannot access.** Leads, finance screens (commission, payouts), reports, settings, rules.

**8. Interaction.** Receives files from RMs; sends rejected documents back; works with lenders; hands verified tranches to Finance (via automatic commission).

**9. Contribution.** File quality and speed with lenders.

*Example:* Lata rejects one blurry salary slip, accepts the rest, runs lender match (2 of 3 lenders eligible), records the fee disclosure and submits to Lender A with reference QA-REF-0001.

---

## 7. Finance Executive

**1. Responsibilities.** Commission, partner payouts (request side), invoices, reconciliation, staff incentive runs.

**2. Dashboard.** *Finance dashboard* ("Finance Maker"): Awaiting Approval, Pending Payout Value, Approved Batches (ready for bank dispatch), Active Commission Plans; payout batch lifecycle; settlement action items.

**3. Accessible modules.** Home, Notifications, My incentives, My support tickets; Sanction and disbursement (to verify tranches); Commission, Payouts, Invoices, Staff incentives, Reconciliation; Connectors; Import and export.

**4. Daily activities.** Check automatic commission calculations; draft or edit commission plans; create payout requests for eligible connector lines; generate invoices to lenders; import lender statements and resolve variances; prepare monthly staff incentive runs.

**5. Actions.** Calculate commission, edit plans (cannot approve them), create adjustments and disputes, request payouts (cannot approve them), manage invoices, reconcile, close finance periods, run exports, approve connector bank-account changes, verify disbursement tranches.

**6. Information they can view.** Commission, payables, payouts, invoices, statements, TDS register, connectors.

**7. Cannot access.** Leads, customers, applications, documents, lender cases, reports, settings. Cannot approve commission plans or payouts (separation of duties).

**8. Interaction.** Prepares; the Owner approves. Works with Loan Operations on disbursement data.

**9. Contribution.** Revenue collection and correct partner payments.

---

## 8. Compliance Officer

**1. Responsibilities.** Oversight: audit trail, consent and privacy (DPDP), data-breach register, data-principal requests, complaints, fraud overrides, evidence for inspections.

**2. Dashboard.** *Compliance dashboard* ("Compliance & DPDP"): Audit Events Logged (recent immutable log entries) and the latest events.

**3. Accessible modules.** Home, Activity, Notifications, My support tickets; Leads, Customers, Grievances (read and manage); Applications, Documents, Verification (read); Connectors; Customer feedback, Reports; Audit, Privacy and consent (including Data Breaches), Negative list, Security. *Navigation note:* Compliance is not an administrator, so there is no Settings button; **Audit** and **Privacy and consent** are opened from the **menu search box** (or the Audit tile on the dashboard), and the Negative list at `/fraud/negative-list`.

**4. Daily activities.** Review audit events; check consent coverage and the data-sharing inventory; work data-principal requests within 30 days; manage complaints; record and track any breach; review fraud holds.

**5. Actions.** Search audit, **seal** the chain, **export evidence**; manage privacy (retention, DSR, breaches); manage complaints; override fraud holds with reason.

**6. Information they can view.** Read access across leads, customers, applications and documents for oversight; full audit and privacy registers.

**7. Cannot access.** Creating or changing business records (leads, files, lender cases), finance, users and settings, rules. Not paid staff incentives (no My incentives).

**8. Interaction.** Watches everyone; escalates to the Owner; supplies evidence to lenders and regulators.

**9. Contribution.** Keeps the business inspection-ready.

> Use this role to demo Audit and Privacy. Avoid "Verify Chain" (false alarm, O-13).

---

## 9. Lender Policy Manager

**1. Responsibilities.** Writes and approves the business rules and lender policies (routing, checklist, eligibility, lender match).

**2. Dashboard.** *Rule engine dashboard*: Active Production Rules / Draft Versions, Total Rule Sets, Decision Definitions, Archived Rule Sets / Evaluation Logs; rule lifecycle pipeline; governed rules queue.

**3. Accessible modules.** Home, Notifications, My support tickets; Lenders (policy card); Rule sets, Decisions; Security.

**4. Daily activities.** Draft new rule versions, test them, review others' drafts, publish approved versions, read decision logs.

**5. Actions.** Author, simulate, approve, publish and suspend rules — **but never approve their own draft** (SOD-01).

**6. Information they can view.** Rule sets, versions, decision records, lender policies.

**7. Cannot access.** Leads, customers, applications, finance, settings.

**8. Interaction.** Works with the Owner on policy changes; two Policy Managers (or Policy Manager + Owner) are needed for author/approver separation.

**9. Contribution.** Consistent, explainable decisions across the business.

---

## 10. Connector (sub-agent, partner portal login)

**1. Responsibilities.** Brings customers; follows their referrals; requests payouts.

**2. Dashboard.** The **Connector Portal** only.

**3. Accessible modules.** Referrals, referral link and QR, statements, rate card, payout requests, disputes.

**4. Daily activities.** Submit referrals (customer confirms with an OTP), share the referral link, check statements.

**5. Actions.** Submit referrals, request payouts of eligible lines (with step-up code), raise disputes.

**6. Information they can view.** Only their own referrals (masked name and coarse stage), own statements and own rate card.

**7. Cannot access.** The staff application, any customer details, other Connectors' data.

**8. Interaction.** With the DSA's connector managers and Finance.

**9. Contribution.** Lead volume from the partner network.

---

## 11. Platform roles (Qloax only)

**Platform Super Admin** and **Platform Support** use the **Platform Console** to create and manage client organisations, module switches, master data, jobs, health and releases. They hold **no access to customer data**; support access to a client's data must be requested and approved by the client's Owner in **Approvals**.

---

## Quick comparison: who can do what

| Action | Owner | Branch Mgr | Team Mgr | RM | Telecaller | Loan Ops | Finance | Compliance | Policy Mgr |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create lead | – | Yes | Yes | Yes | Yes | – | – | – | – |
| Assign / reassign lead | – | Yes | Yes | – | – | – | – | – | – |
| Qualify lead | – | Yes | Yes | Yes | – | – | – | – | – |
| Convert to application | – | – | – | Yes | – | – | – | – | – |
| Upload documents | – | – | – | Yes | – | Yes | – | – | – |
| Accept / reject documents | – | – | – | – | – | Yes | – | – | – |
| Submit to lender | – | – | – | – | – | Yes | – | – | – |
| Record sanction | Yes | Yes | – | – | – | Yes | – | – | – |
| Verify disbursement tranche | Yes | Yes | – | – | – | Yes | Yes | – | – |
| Edit commission plan | Yes | – | – | – | – | – | Yes | – | – |
| Approve commission plan | Yes | – | – | – | – | – | – | – | – |
| Request payout | Yes | – | – | – | – | – | Yes | – | – |
| Approve payout | Yes | – | – | – | – | – | – | – | – |
| Manage complaints | Yes | Yes | Yes | – | – | – | – | Yes | – |
| Seal audit / export evidence | Yes | – | – | – | – | – | – | Yes | – |
| Author / approve rules | approve | – | – | – | – | – | – | – | Yes |
| Manage users | Yes | Yes | – | – | – | – | – | – | – |
| Configure organisation | Yes | – | – | – | – | – | – | – | – |

"Yes" for the maker and the checker of the same item never means the **same person**: the platform refuses that.

---

## Where to verify (presenter only)

- Live matrix: `docs/QA/DSA-Manual-Testing/02-Role-Wise-RBAC-Permission-Matrix.md` (screen and action tables).
- Menu exclusions (`notForRoles`): `apps/web/src/shell/access.ts` (Call queue, Field visits, Lenders, Connectors, My support tickets).
- Role labels and dashboards per role: `apps/web/src/features/dashboard/role-routing.ts`, `RoleDashboardRouter.tsx`.
- Owner/Tenant Admin merge: `supabase/migrations/20261001000183_merge_owner_and_tenant_admin.sql`.
- Merged/retired roles: `20261001000105_merge_roles.sql`, `20261001000103_retire_verifier_role.sql`.
- Small DSA starter: `20261001000189_platform_small_dsa_role_preset.sql`, `20261001000190_small_dsa_role_preset_trim.sql`.
- My incentives rules: `20261001000187_incentive_own_permission.sql`, `20261001000191_incentive_own_not_for_compliance_policy.sql`.
- Standard role codes incl. ROLE-AUDITOR: `apps/api/src/modules/platform/router.ts` (~l.144).

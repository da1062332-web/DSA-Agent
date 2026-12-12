# 00 — DSA Platform Overview

**Product:** Qfinx by QLOAX (called "Qloax DSA Platform" inside the code)
**Prepared from:** the code on the `beta` branch as of 11 Dec 2026, the live permission matrix (10 Dec 2026) and the end-to-end browser run (11 Dec 2026).
**Audience:** you (the presenter), so you can explain the product to a business client in plain English.

---

## How to read this pack

Every document uses three labels so you never promise something that is not there:

| Label | Meaning | What you say to the client |
| --- | --- | --- |
| **Available** | Built, and tested in the browser or by automated tests | "This works today." |
| **Partly available** | Built, but with a known limit, a switched-off setting, or an open defect | "This is built; here is the current limit." |
| **Not available** | Not built, or only planned | "This is not part of the platform today." |

Each document ends with a short **"Where to verify"** section that lists the source files, for you only. Do not read file paths to the client.

---

## 1. What does "DSA" mean?

A **DSA (Direct Selling Agent)** is a business that finds loan customers for banks and NBFCs (lenders). The DSA does not lend money itself. It:

1. finds people who need a loan (personal loan, business loan, home loan, loan against property and so on),
2. collects their details and documents,
3. matches them with a suitable lender and product,
4. submits ("logs in") the file to the lender and follows it until the loan is sanctioned and disbursed,
5. earns a **commission** from the lender for every loan that is disbursed,
6. often shares part of that commission with **sub-agents** (in this platform they are called **Connectors**) who referred the customer.

In simple words: *a DSA is a loan distribution business, and this platform is the system that runs that business.*

---

## 2. What problem does the platform solve?

Most DSAs today run on phone calls, WhatsApp groups, Excel sheets and email. That creates the same problems everywhere:

| Everyday problem | What it costs the business |
| --- | --- |
| Leads sit in personal phones and sheets | Leads are lost when a staff member leaves; nobody knows who called whom |
| The same customer is entered twice | Two staff chase the same person; the customer is annoyed |
| Documents travel on WhatsApp and email | Missing pages, wrong versions, privacy risk with PAN and Aadhaar |
| Nobody knows where a file is with the lender | Customers call repeatedly; managers chase staff for updates |
| Commission is tracked in Excel | Money the lender owes is never collected; sub-agent payouts are disputed |
| No record of who did what | No accountability, and no evidence when a regulator or lender asks |

The platform replaces all of this with **one system**, where every lead, customer, document, lender submission, rupee of commission and payout has an owner, a status and a history.

---

## 3. Why a centralised DSA management system?

Think of it as the **"single source of truth"** for the business:

- **One place for every lead.** Leads arrive from staff, from sub-agents (Connectors), from a public "apply" link, from ad platforms (Facebook, Google Ads, JustDial) and from bulk import. All land in the same list.
- **One file per loan.** The loan application holds the customer, documents, eligibility, lender submissions, sanction and disbursement together.
- **One rulebook.** Who may see what, who may approve what, and which documents each product needs are set once and applied to everyone.
- **One history.** Every important action is written to an audit trail that cannot be quietly edited.

---

## 4. What the platform does for the business

| Business need | How the platform helps | Status |
| --- | --- | --- |
| **Reduce manual work** | Automatic lead routing, a first-contact task for every new lead, a document checklist created from the product, automatic credit-review checks, automatic commission calculation when a disbursement is verified | Available (automatic commission needs an approved commission plan) |
| **Better lead management** | Lead score (0–100) so the best leads are called first, duplicate detection, a telecaller call queue, call outcomes, callbacks and handover to the Relationship Manager | Available |
| **Manage customers and applications** | Customer profile with consents, one-click conversion of a qualified lead into a customer and a loan application, a step-by-step loan file | Available |
| **Department communication** | Tasks, work queues, assignments, notifications, a shared activity log and a status history on every file | Available (notifications cover assignments, tasks and support tickets only) |
| **Business visibility** | Role dashboards, a lender funnel, commission earned vs received, turnaround time, performance, targets, leaderboard, standard MIS extracts | Available, with limits explained in document 05 |
| **Control and accountability** | Role-based access, "maker-checker" (one person does, another approves), consent checks before data is shared, a sealed audit trail, evidence export | Available, with open items explained in document 07 |

---

## 5. The platform at a glance

The left-hand menu groups the work into **workspaces**. Each person sees only the items their role allows.

| Workspace | What lives there |
| --- | --- |
| **Workspace** | Home dashboard, Tasks, Approvals, Activity, Field visits, Notifications, My incentives, Support tickets |
| **Sales & CRM** | Leads, Call queue, Customers, Messaging, Grievances (complaints) |
| **Loan Origination** | Applications, Documents, Document sharing, Verification, Lender cases, Lender emails, Sanction and disbursement, Lenders, Products |
| **Finance & Settlement** | Commission, Payouts, Invoices, Staff incentives, Reconciliation |
| **Partners & Operations** | Connectors (sub-agents), Workforce (attendance), Connector portal |
| **Analytics & Performance** | Performance dashboard, Targets, Leaderboard, Customer feedback, Reports |
| **Rules** | Rule sets, Decisions, Automation rules |
| **Settings** (bottom of menu, admins only) | Organisation, Branches, Teams, Work queues, Users, Roles, Configuration, Integrations, Audit, Privacy and consent, Import and export |
| **Menu search box** (top of menu) | Finds every screen the person may open, including Lead sources, Telephony and Partner portal, and Audit/Privacy for the Compliance Officer |

---

## 6. The journey of a loan in one picture

```mermaid
flowchart TD
    A[Lead captured<br/>with consent] --> B[Duplicate check<br/>+ auto routing]
    B --> C[Telecaller calls<br/>call outcome]
    C --> D[Handover to RM<br/>qualify]
    D --> E[Convert:<br/>customer + application]
    E --> F[Product chosen<br/>document checklist]
    F --> G[Documents uploaded<br/>and reviewed]
    G --> H[Credit review<br/>lender match, eligibility]
    H --> I[Fee disclosure<br/>+ lender package]
    I --> J[Submitted to lender<br/>queries answered]
    J --> K[Sanctioned<br/>KFS recorded]
    K --> L[Disbursement recorded<br/>and verified]
    L --> M[Commission<br/>calculated]
    M --> N[Connector payout<br/>approved and paid]
    N --> O[Reconciled with<br/>lender statement]
```

Document 02 walks through every step: who does it, which screen, what changes.

---

## 7. Who uses the platform

| Person | Role in the platform | In one line |
| --- | --- | --- |
| Business owner | **Owner** | Sees everything, configures the business, approves money |
| Branch head | **Branch Manager** | Runs a branch: allocates leads, verifies disbursements, watches the pipeline |
| Team lead | **Team Manager** | Leads a sales team, reassigns leads, watches the team queue |
| Calling staff | **Telecaller** | Calls leads from a queue, records outcomes, hands interested customers to the RM |
| Field / relationship staff | **Relationship Manager (RM)** | Qualifies, converts and owns the customer and the loan file |
| Back office | **Loan Operations** | Reviews documents, runs checks, submits to lenders, records sanctions and tranches |
| Accounts | **Finance Executive** | Commission, payout requests, invoices, reconciliation |
| Compliance | **Compliance Officer** | Audit trail, evidence, consent and privacy, data-breach register |
| Credit policy | **Lender Policy Manager** | Writes and approves the business rules and lender policies |
| Sub-agent | **Connector** (portal login) | Submits referrals and sees their own earnings and payouts |

Document 03 explains every role in detail, including how the roles you may hear about (DSA, DSA Owner, Tenant Admin, Auditor) map to the platform.

---

## 8. What is live, and what is not yet

Be open about this with the client. It builds trust.

| Area | Status | Note |
| --- | --- | --- |
| Lead → application → lender → sanction → verified disbursement | **Available** | Passed end to end in the browser on 11 Dec 2026 |
| Commission, invoices, payouts | **Partly available** | Built and tested by automated tests. Needs an **approved** commission plan per lender; payout approval needs two-factor sign-in to be switched on |
| Payment to the bank | **Partly available** | The platform makes the bank file (CSV) and records the bank reference (UTR). It does **not** send money to the bank by itself |
| Customer self-upload links | **Partly available** | Built, but switched off in the current demo tenant |
| Two-factor sign-in (MFA) | **Partly available** | Built; switched off in the current production setting |
| Audit "Verify chain" button | **Partly available** | Sealing works; the verify button can show a false "broken chain" alarm (open defect O-13) |
| Evidence pack download | **Partly available** | Export runs; the download currently returns a receipt rather than the full pack (open defect O-14) |
| Application shows "Disbursed" before the tranche is verified | **Known defect** | O-18: business decision pending |
| Automatic bank payout, dialler integration, dedicated Auditor dashboard | **Not available** | See documents 03 and 10 |

---

## 9. How this pack is organised

| File | Use it for |
| --- | --- |
| `00-DSA-Platform-Overview.md` | This summary |
| `01-Complete-Module-Wise-Explanation.md` | Every module, in the same nine-point format |
| `02-Complete-End-To-End-Business-Flow.md` | The full lead-to-payout journey, step by step |
| `03-Role-Wise-Responsibilities.md` | What each role does, sees and cannot do |
| `04-Role-Collaboration-Workflow.md` | Real scenarios of teams working together |
| `05-Dashboard-And-Analytics-Explanation.md` | Every dashboard number and what it really counts |
| `06-Status-And-Application-Lifecycle.md` | Every status and how records move |
| `07-RBAC-And-Security-Explanation.md` | Access control and data protection, in plain English |
| `08-Reports-And-Business-Benefits.md` | Reports, metrics and the value they bring |
| `09-Client-Live-Demo-Script.md` | 5, 15 and 30-minute demo scripts |
| `10-Client-FAQ.md` | 30+ client questions with honest answers |
| `11-DSA-Platform-Glossary.md` | Every term, explained simply |
| `DSA-Client-Presentation-Master-Guide.md` | The one guide to read the night before the meeting |

---

## Where to verify (presenter only)

- Menu and screen rules: `apps/web/src/shell/access.ts` (`NAV_GROUPS`, `SETTINGS_CATEGORIES`)
- Live role-to-screen matrix: `docs/QA/DSA-Manual-Testing/02-Role-Wise-RBAC-Permission-Matrix.md`
- End-to-end evidence: `docs/QA/DSA-Manual-Testing/E2E-RUN-REPORT-2026-12-11.md`, `06-DSA-End-To-End-Workflow.md`
- Open defects O-01, O-13, O-14, O-18: `docs/QA/DSA-Manual-Testing/11-Bug-Report-Template.md`, `12-Final-QA-Sign-Off.md`
- Payment gateway refusal: `apps/api/src/modules/finance/payment-gateway.ts`
- MFA production setting: `docs/DSA_FINAL_RELEASE_READINESS.md` section 7

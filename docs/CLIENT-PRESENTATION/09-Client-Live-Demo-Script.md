# 09 — Client Live Demo Script

Three scripts: **5 minutes** (overview), **15 minutes** (standard), **30 minutes** (detailed). Each step tells you what to **say**, what to **click**, what to **show**, and **why it matters**.

The button names below are the ones on the screens today, and the flow follows the end-to-end browser run of 11 Dec 2026.

---

## Before the meeting (do this the day before)

### Logins you need (one browser profile each, or one at a time)

| Login | Used for |
| --- | --- |
| **Owner** | Home dashboard, DSA cards, approvals, settings, commission |
| **Telecaller** | Create lead, call queue, handover |
| **Branch Manager** | Reassign lead, verify tranche |
| **Relationship Manager** | Qualify, convert, consents, upload documents |
| **Loan Operations** (two different users) | Review documents (the uploader cannot accept), lender case, sanction, tranche |
| **Compliance** | Audit, Privacy and consent |
| **Connector** (optional) | Connector Portal |

### Demo data to prepare

- Use **synthetic** customer data only (for example "Demo Customer 01", a dummy mobile, sample PDFs marked "SAMPLE"). Never use a real PAN or Aadhaar.
- Have **one file already at "Sanctioned"** and **one at "With lender"**, so you can jump ahead if time is short.
- Have the **lender, product (active version) and the lender's commission plan approved** if you want to show commission. (In the current demo tenant the plan is a draft — leave commission as a "show the screen" step.)
- Check two-factor: if MFA is on, keep the authenticator app handy.

### Avoid in a live demo (known issues)

| Do not click | Why | Say instead |
| --- | --- | --- |
| **Audit → Verify Chain Integrity** | Shows a false "BROKEN_CHAIN" (O-13) | Show **Seal Chain** and the change diff |
| **Export Evidence Pack → download** | Returns a receipt, not the full pack (O-14) | "Evidence export is being finalised" |
| **Document sharing → customer upload link** | Switched off in this tenant | "Customer self-upload is built and being enabled" |
| **Lender case → Update Status → Disbursed** | Bypasses tranche verification (F-08) | Use **Sanction and disbursement** |
| Checking the application status **right after recording** a tranche | Shows Partly disbursed before verification (O-18) | Verify first, then show the status |
| **Credit report as RM** | RM gets "not found" (O-01) | Show it as **Loan Operations** |
| **Payout approval** | Needs MFA step-up; may be blocked | Show the request and approval screen |

---

## 5-minute overview demo

| # | What I should say | What I should click | What I should show | Why it matters |
| --- | --- | --- | --- | --- |
| 1 | "This is the Owner's morning view: the whole business on one screen." | Sign in as **Owner** → **Home** | Four tiles, the origination pipeline, the DSA cards | One place to see the business |
| 2 | "Here is this month by lender: how many leads became logins, sanctions and disbursals — compared with last month." | Scroll to **Funnel by lender**; change the **Month** | Leads → Logins → Sanctioned → Disbursed per lender | Know which lender converts best |
| 3 | "And here is the money: commission we've earned against what lenders have actually paid us." | **Commission earned vs received** card | Earned, Received, Short | Never leave commission uncollected |
| 4 | "Click a branch, then a person, to see who is driving the numbers." | Click a row in **Drill down** | Branch → RM breakdown | Accountability per person |
| 5 | "Every loan file follows the same seven stages, and you can see exactly where it is." | **Loan Origination → Applications** → open a sanctioned file | Journey stepper, status history | No more "where is my file?" calls |
| 6 | "And everything is recorded — who did what and when." | **Settings → Audit Trail** → **Search** by the file | Events with actor and time; field diff | Proof for lenders and regulators |

**Close:** "That's the view from the top. In a longer session I'll show how a lead becomes this file, step by step."

---

## 15-minute standard demo

### Part 1 — Lead capture and calling (4 minutes)

| # | Say | Click | Show | Why |
| --- | --- | --- | --- | --- |
| 1 | "Let me start where your business starts — a new enquiry. This is the Telecaller's screen." | Sign in as **Telecaller** → **Home** | New Inbound Leads, In Follow-up, urgent tasks | Each person starts with their own priorities |
| 2 | "A customer calls in. The telecaller creates the lead — and records consent, which the law requires." | **Sales & CRM → Leads → Create Lead**; fill name, mobile, pincode, product, amount; tick consent; **Create Lead** | Lead saved; mobile masked; owner assigned; first-contact task | Consent captured on day one; no lead without an owner |
| 3 | "If the same person was already in the system, the platform flags it instead of creating confusion." | Open a lead flagged as duplicate (prepared) | "Exact duplicate · May duplicate" flag; **Duplicate reviews** | No double-calling the same customer |
| 4 | "Telecallers work from a queue, best leads first, and record every call." | **Call queue** → **Log call** → choose **Call back later** with date and time | Outcome options; call-back task created | Follow-ups never depend on memory |
| 5 | "When the customer is interested, one click hands them to a Relationship Manager — with a task for tomorrow morning." | On the lead → **Hand over to RM** | New owner; history | Clean handover between teams |

### Part 2 — From qualified lead to loan file (5 minutes)

| # | Say | Click | Show | Why |
| --- | --- | --- | --- | --- |
| 6 | "The RM qualifies the customer — income, amount, purpose." | Sign in as **RM** → open the lead → **Qualify Lead** → **Submit Qualification** | Status Qualified; **Convert to Loan Application** appears | Only real prospects go forward |
| 7 | "One click creates the customer profile and the loan file together." | **Convert to Loan Application** | Customer + APP-reference created; lead locked | No retyping, no errors |
| 8 | "Consents are recorded for each purpose — including which lender we may share with." | Customer → **Manage Consents** → **+ Record New Consent** (Loan processing; Share with lender) | Consent register | DPDP compliance; protects the DSA |
| 9 | "Choosing the product creates the document checklist automatically." | Application → choose product → **Start documents** | Checklist with mandatory items | The right documents for each product |
| 10 | "Documents are uploaded, checked for viruses and file type, and Aadhaar is masked before it is stored." | Upload a sample PDF; try a wrong file type | Accepted vs refused; "waiting for review" | Safe, clean documents |

### Part 3 — Lender, sanction, disbursement (4 minutes)

| # | Say | Click | Show | Why |
| --- | --- | --- | --- | --- |
| 11 | "Back office reviews each document. The person who uploaded a file can't approve it — a second person must." | Sign in as **Loan Operations** → **Documents** → **Review** → Accept / Reject with reason | Reasons; maker-checker message on own upload | Quality and control |
| 12 | "Now we find the best lenders for this customer — amount, EMI and eligibility." | Application → credit review → **Run lender match** → **Verify & next** | Eligible lenders, EMI, FOIR, reasons for "not eligible" | Higher approval rate |
| 13 | "Before submission, the fee and interest disclosure to the customer is recorded — an RBI requirement." | **Record disclosure** | Rate, fee, EMI recorded | Regulatory protection |
| 14 | "The package is built, frozen and submitted. The platform refuses if a document or consent is missing." | **Lender cases → + New Lender Attempt** → **Build Package** → **Submit** | Package ready → Submitted; application "With lender" | Nothing incomplete reaches a lender |
| 15 | "Lender queries and decisions are recorded, and the file updates itself." | **Query** → **Respond to Query** → **Update Status** → Sanctioned | Application rolls up to Sanctioned | Live status without phone calls |

### Close (2 minutes)

| # | Say | Click | Show | Why |
| --- | --- | --- | --- | --- |
| 16 | "Disbursement is recorded by one person and verified by another. Verified disbursement drives commission automatically." | **Sanction and disbursement → Manage** on the sanctioned file (show prepared verified tranche) | Recorder, verifier, status Verified | Money controls |
| 17 | "And the Owner sees it all on the dashboard and in the audit trail." | Owner → **Home**; **Audit Trail** search | Counts updated; events | Visibility and accountability |

---

## 30-minute detailed demo

Run the 15-minute script, adding the steps below where they fit. Timings are a guide.

### A. Opening and roles (3 minutes, before step 1)

| Say | Click | Show | Why |
| --- | --- | --- | --- |
| "Each person sees only the screens their job needs. Here is the Owner's menu…" | Owner → open the sidebar; **Settings** at the bottom | Workspaces; Settings hub categories | Tailored, uncluttered |
| "…and here is the Telecaller's. Even if someone types a hidden page's address, the platform blocks it — and the server checks every action again." | Telecaller → type `/payouts` in the address bar | **Forbidden** page | Security is enforced, not just hidden |
| "Roles and permissions are visible and auditable." | Owner → **Settings → Roles & RBAC → View Permissions Catalog / Permissions Matrix** | Matrix | Client's own internal audit |

### B. Lead management depth (after step 5, 3 minutes)

| Say | Click | Show | Why |
| --- | --- | --- | --- |
| "Every lead gets a score with reasons, so we call the best first." | Leads → **Best score first**; open a lead | Score badge and reasons | Productivity |
| "Managers rebalance work with a reason, and it's recorded." | **Branch Manager** → lead → **Reassign** → reason **Workload rebalance** | Assignment history | Accountability |
| "Ad leads from Facebook, Google and JustDial can flow in automatically." | Owner → type **Lead sources** in the menu search box → open it | Source setup | No manual uploads |

### C. Verification and credit (after step 11, 4 minutes)

| Say | Click | Show | Why |
| --- | --- | --- | --- |
| "Checks need the customer's consent — the platform won't let us skip it." | **Verification → Perform First Check** without consent, then **Record consent** | Refusal, then success; result **Verified (Pass)** | Compliance by design |
| "With consent, we can pull a credit bureau summary. Only the score summary is stored — never the PAN or date of birth." | Customer → credit bureau card (as **Loan Operations**) | Score, EMIs, DPD | Better lender choice |
| "High-risk applications are put on hold automatically using the negative list." | As Owner or Loan Ops, type the address **/fraud/negative-list** (it has no menu entry yet) | List and filters | Fraud prevention |

### D. Sanction, KFS and post-sanction (after step 15, 3 minutes)

| Say | Click | Show | Why |
| --- | --- | --- | --- |
| "We record the sanction terms and proof that the customer received the Key Fact Statement." | **Sanction and disbursement → Manage → Save Sanction**; KFS **Record receipt** | Terms; KFS channel and reference | Regulatory evidence |
| "Disbursement in tranches — one person records, another verifies." | **Record tranche** as Loan Ops ("Creator cannot verify"); then **Branch Manager → VERIFY (Approve Disbursement) → Submit Decision** | Maker-checker | Prevents false disbursement entries |

### E. Finance (5 minutes)

| Say | Click | Show | Why |
| --- | --- | --- | --- |
| "Commission rules are set per lender — and need a second person's approval before they're live." | Owner/Finance → **Finance & Settlement → Commission** → Commission Plans tab | Plan, slabs, **Approve (SOD-02)** | Controlled revenue rules |
| "When a disbursement is verified, commission is calculated automatically; the partner's share becomes payable." | **Calculations & Connector Payables** tab | Calculations, payables | No manual commission sheets |
| "Partner payouts: Finance prepares, the Owner approves, tax is deducted automatically, and the bank file is generated." | **Payouts** → **Create Payout Request** → (Owner) **Review** | TDS, GST, net; approval; **Generate Bank Batch**, **Record UTR** | Correct, auditable payouts |
| "We bill lenders and match what they actually pay." | **Invoices**; **Reconciliation** → Lender Statements, Exceptions Workbench | Invoice register; variances | Collect every rupee |

> If the plan is still a draft: "In this demo environment the plan is waiting for approval, so I'll show you the screens rather than a live calculation."

### F. Partners (3 minutes)

| Say | Click | Show | Why |
| --- | --- | --- | --- |
| "Your sub-agents are managed here: KYC, agreement, bank account, portal access." | **Partners & Operations → Connectors** → open one | Status, agreements, earnings | A compliant partner network |
| "Each partner gets their own portal: submit referrals with the customer's OTP, share a QR code, see earnings — and nothing else." | Connector login → **Connector Portal** | Referrals, referral link and QR, statements | More leads, fewer calls to the office |

### G. Compliance and reporting (4 minutes)

| Say | Click | Show | Why |
| --- | --- | --- | --- |
| "Compliance can see exactly what data went to which lender, under which consent." | **Compliance** → type **Privacy** in the menu search box → **Data Sharing Inventory → Inspect Manifest** | Recipient, purpose, consent, fields | DPDP proof |
| "Customer data requests and breaches have their own registers with deadlines." | **Data-Principal Rights**, **Data Breaches** tabs (as Compliance) | Status and due dates | Legal readiness |
| "Every action is sealed into a tamper-evident chain." | Compliance → click the **Audit Events Logged** tile (or search **Audit**) → **Search** → open an event → **Field-by-Field Changes**; **Seal Chain** | Diff; sealed count | Inspection-ready |
| "Standard reports, ready every Monday." | **Reports & Catalogue → Standard MIS extracts** → Work-in-progress tracker → **Download**; **New Schedule** | CSV; schedule | No Excel effort |
| "Targets, performance and the leaderboard keep the team focused." | **Targets**, **Performance Dashboard → Drill Down**, **Leaderboard** | Achievement and rank | Motivation and coaching |

### Closing (2 minutes)

> "So in one system: leads come in with consent, the best are called first, interested customers move to an RM, files are checked and matched to the right lender, nothing incomplete is submitted, disbursements are verified by a second person, commission is calculated automatically, partners are paid correctly, and every step is on record. What would you like to see again in more detail?"

---

## If something goes wrong during the demo

| Situation | What to say |
| --- | --- |
| A page loads slowly (Home can take a few seconds the first time) | "It's loading live data from the server." |
| An action is refused | "That's the control working — this role isn't allowed to do that." Then switch to the right role. |
| A number looks odd on a tile | "Tiles show the current working queue; month figures are in the lender cards and reports." |

---

## Where to verify (presenter only)

- Click path evidence: `docs/QA/DSA-Manual-Testing/E2E-RUN-REPORT-2026-12-11.md` (step log).
- Button labels: `apps/web/src/features/leads/`, `applications/`, `documents/`, `lender-cases/`, `sanctions/`, `commission/`, `payouts/`, `audit/`, `privacy/`.
- Known issues list: `docs/QA/DSA-Manual-Testing/12-Final-QA-Sign-Off.md`.

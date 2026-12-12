# 02 — Complete End-to-End Business Flow: Lead to Final Completion

This is the most important document in the pack. It follows **one customer** from first enquiry to the Connector's payout, in the order the platform actually works.

**Evidence:** the core path (stages 1–19 and 24) was run click by click in the browser on 11 Dec 2026 with synthetic data and passed 37 of 44 steps. Commission, invoice and payout stages (20–22) are built and covered by automated tests but were blocked in the browser because the demo lender had only a draft commission plan.

---

## Before you start: who is "the DSA" here?

In everyday language, "the DSA logs in and creates a lead". In this platform:

- **The DSA is the organisation** (the client company) that uses the platform.
- Its **staff** work inside it: Telecallers, Relationship Managers (RMs), Loan Operations, Finance, managers and the Owner.
- Its **sub-agents** are called **Connectors**. A Connector logs into the **Connector Portal** and submits referrals; they never see the back office.

So "DSA creates a lead" means either a staff member creates it, or a Connector submits it from the portal. Both paths are described below.

---

## The whole journey at a glance

```mermaid
flowchart TD
    S1[1-2. Staff or Connector signs in<br/>sees role dashboard] --> S3[3-4. Lead captured with consent]
    S3 --> S5[5. Validation, masking,<br/>duplicate check, lead score]
    S5 --> S6[6. Auto routing + first-contact task]
    S6 --> TC[Telecaller calls<br/>call outcome / callback]
    TC -->|Interested| S7[7. Hand over to RM]
    TC -->|Not interested| DQ[Disqualified / archived]
    S7 --> Q[RM qualifies lead]
    Q --> S8[8-9. Convert: customer profile<br/>+ loan application DRAFT]
    S8 --> S10[10. Product chosen<br/>checklist generated]
    S10 --> S12[12-13. Documents uploaded,<br/>scanned, reviewed - maker-checker]
    S12 --> S14[14-16. Verification, credit bureau,<br/>fraud check, consents]
    S14 --> CR[Credit review: lender match,<br/>eligibility, auto review]
    CR --> RD[Ready for submission<br/>+ fee disclosure]
    RD --> S11[11 / 17. Lender case: package,<br/>submit, queries, decision]
    S11 -->|Sanctioned| SN[Sanction + KFS recorded]
    S11 -->|All lenders reject| RJ[Application Rejected]
    SN --> TR[Tranche recorded, then<br/>verified by another person]
    TR --> S20[20. Commission calculated<br/>automatically]
    S20 --> S22[21-22. Connector payout:<br/>request, approve, bank file, UTR]
    S22 --> REC[Reconciliation with<br/>lender statement]
    REC --> S24[24. Application closed]
    S18[18-19. Status tracking, follow-ups,<br/>activity log] -.-> S11
    S23[23. Dashboards and reports] -.-> S24
```

---

## Stage by stage

Each stage answers seven questions: **Who? Which module? What is entered? What happens after submission? Who is next? What status changes? What is the outcome?**

### Stage 1 — The user signs in

| Question | Answer |
| --- | --- |
| Who | Any staff member; or a Connector |
| Module | Login (and two-factor code if switched on) |
| Entered | Email, password, 6-digit code |
| After submission | The platform loads roles and permissions. Staff land on their Home dashboard; a Connector lands on the Connector Portal |
| Next role | — |
| Status change | None |
| Outcome | The right person is in, with the right menu |

### Stage 2 — The user sees their dashboard

| Question | Answer |
| --- | --- |
| Who | Telecaller (lead counts and urgent tasks), RM (qualified leads, active files), managers (unassigned leads, team backlog), Owner (whole business) |
| Module | Home |
| Entered | Nothing; optional role switch or month |
| After submission | Clicking a number or list item opens that record |
| Next role | — |
| Status change | None |
| Outcome | Each person knows today's priorities |

### Stage 3 — A lead is created or received

| Question | Answer |
| --- | --- |
| Who | **Telecaller, RM, Team Manager or Branch Manager** (Create Lead); or a **Connector** (portal referral); or the **customer** (public apply link, Connector's referral link/QR); or **ad platforms** (Facebook, Google Ads, JustDial); or **bulk import** (Owner) |
| Module | Leads → Create Lead; Connector Portal → Referrals; Settings → Lead sources; Import and export |
| Entered | Name, mobile, email, pincode, product, loan amount, preferred language, source; **consent** (purpose "Contact", channel, notice version) |
| After submission | See stage 5 |
| Next role | Whoever the routing picks (stage 6) |
| Status change | Lead → **New** |
| Outcome | The enquiry is in the system with proof of consent |

**Branch — Connector referral:** the customer must confirm a one-time code sent to their mobile before the referral is accepted. If the mobile already has an open enquiry, the referral is refused (no duplicate is created).

### Stage 4 — Lead information is entered

Covered in stage 3. The lead can be edited later (contact details, loan need). Free-text fields refuse PAN, Aadhaar and account numbers so sensitive data does not leak into notes.

### Stage 5 — The system validates the information

| Question | Answer |
| --- | --- |
| Who | The platform, automatically |
| Module | Leads (server side) |
| Entered | — |
| After submission | (a) Field checks; (b) mobile and email masked in lists; (c) **duplicate check** by mobile, email, and name + birth year + pincode — matches are flagged "Exact duplicate" / "May duplicate" and queued for a manager to merge or dismiss; (d) **lead score 0–100** with reasons |
| Next role | Manager for duplicates (Duplicate review) |
| Status change | None (lead stays New; duplicate pair is "Open" in the review queue) |
| Outcome | Clean data; the best leads rise to the top |

### Stage 6 — The lead is assigned

| Question | Answer |
| --- | --- |
| Who | The platform (routing rule); managers can **Reassign** |
| Module | Leads; Rules (routing rule) |
| Entered | For reassignment: new owner and reason (for example "Workload rebalance") |
| After submission | Lead goes to a telecaller queue that matches the preferred language, otherwise by branch routing. A **"First contact"** task is created for the new owner. A notification is sent on assignment and reassignment |
| Next role | **Telecaller** |
| Status change | Lead stays **New**; assignment history records "Auto routing" or "Manual" with the reason |
| Outcome | Every lead has an owner and a first task within seconds |

### Stage 6a — The Telecaller works the lead (follow-up)

| Question | Answer |
| --- | --- |
| Who | Telecaller |
| Module | Call queue (or the lead page) |
| Entered | Call outcome: Connected/Interested, Not interested (+ reason), No answer, Busy, Switched off, Wrong number, Call back later (+ date and time), Other; optional note and duration |
| After submission | The call is logged in Activity. Not-reached outcomes count an attempt. Reached outcomes move the lead on. A call-back creates a reminder task at the chosen time |
| Next role | Telecaller again (call-back), or RM (handover) |
| Status change | **New → Contact attempted** (not reached) or **New/Contact attempted → In progress** (reached) |
| Outcome | A disciplined, recorded calling process |

**Branch — not interested:** the lead can be **disqualified** with a reason (its open tasks are cancelled) or **archived**. A manager or authorised user can **reopen** or **restore** it later with a reason.

### Stage 7 — The RM gets involved

| Question | Answer |
| --- | --- |
| Who | Telecaller hands over; **RM** receives |
| Module | Leads → **Hand over to RM** |
| Entered | Optionally a named RM; otherwise the RM in the branch with the fewest open leads |
| After submission | Ownership moves to the RM; the Telecaller's open tasks on the lead are cancelled; the RM gets one **follow-up task due next day at 10:00 am** |
| Next role | **RM** |
| Status change | Lead remains In progress; new owner recorded |
| Outcome | Clean handover with no lost context (all calls are in the activity log) |

### Stage 8 — Customer information is collected (qualification)

| Question | Answer |
| --- | --- |
| Who | RM (also Team Manager, Branch Manager) |
| Module | Leads → **Qualify Lead** |
| Entered | Applicant type (Salaried, Self-employed business, Self-employed professional, Non-individual/Entity), monthly income, requested amount, tenure, purpose |
| After submission | The platform checks that contact was attempted and that applicant type and amount are present |
| Next role | RM (convert) |
| Status change | Lead → **Qualified** |
| Outcome | Only genuine, qualified prospects move to the loan stage |

### Stage 9 — Customer profile is created or updated (conversion)

| Question | Answer |
| --- | --- |
| Who | RM |
| Module | Leads → **Convert to Loan Application** |
| Entered | Optionally pick an existing customer (for a repeat borrower) |
| After submission | **In one step**: a customer profile is created (or the existing one is used, with income carried over), and a **loan application** is created in Draft. The contact consent is carried over. The lead becomes read-only |
| Next role | RM |
| Status change | Lead → **Converted**; Customer → **Active**; Application → **Draft** |
| Outcome | One customer, one file, no retyping |

**Branch — customer already exists:** an RM can also start a **New application** from an existing customer's profile.

**Consents at this stage (RM):** on the customer's Consents page the RM records **Loan processing**, and later **Share with lender** (naming each lender), **Verification check**, and, where used, **Bureau pull**, **Bank statement analysis**, **Account Aggregator** and **Call recording**.

### Stage 10 — Suitable lender and product are identified

| Question | Answer |
| --- | --- |
| Who | RM picks the **product**; Loan Operations runs **lender match** in credit review |
| Module | Applications (loan request and product); Credit review step (lender match, eligibility) |
| Entered | Product and version (and variant: balance transfer, top-up, insurance); for lender match: existing EMIs, age, pincode, bureau score |
| After submission | Choosing the product creates the **document checklist** from the rules. Lender match lists which lenders will accept the file, the amount, EMI and FOIR, and the reason a lender is not eligible (for example "Pincode not serviced") |
| Next role | RM (documents) |
| Status change | Application **Draft → Documents pending** |
| Outcome | The right product, and a shortlist of lenders most likely to approve |

### Stage 11 — The application is initiated with the lender

This happens after documents and credit review (stage 17). See **stage 17**.

### Stage 12 — Required documents are collected

| Question | Answer |
| --- | --- |
| Who | RM (or Loan Operations); the customer if upload links are on |
| Module | Applications → Documents step; Documents; Document sharing |
| Entered | Files (PDF, JPEG, PNG) for each checklist item |
| After submission | Real file type checked; **malware scan**; Aadhaar images **masked** before storage; item shows "Received, waiting for review" |
| Next role | **Loan Operations** (reviewer) |
| Status change | Checklist item **Pending → Submitted** |
| Outcome | Documents in one place, safely stored |

### Stage 13 — Documents are reviewed and shared

| Question | Answer |
| --- | --- |
| Who | Loan Operations (reviewer — must be a different person from the uploader) |
| Module | Documents → **Review** |
| Entered | Accept, or Reject with reason (illegible, expired, mismatch, incomplete, wrong document, other); or **Waive** / **Not applicable** with reason |
| After submission | Rejected items ask for a new version. When every mandatory item is Accepted, Waived or Not applicable, the file moves to credit review |
| Next role | RM (re-upload) or Loan Operations (credit review) |
| Status change | Item → **Accepted / Rejected / Waived / Not applicable**; Application **Documents pending → Under review** |
| Outcome | A complete, checked document set |

**Sharing outside the company** is controlled: data goes to a lender only through the lender package (stage 17) under a "Share with lender" consent, and every share is listed in the Data Sharing Inventory. Time-limited **case share packages** exist for lenders, co-lenders, partners and auditors.

### Stage 14 — Credit report is accessed (where authorised)

| Question | Answer |
| --- | --- |
| Who | Loan Operations |
| Module | Customer → credit bureau card |
| Entered | Starts a pull (needs an active **Bureau pull** consent naming the bureau) |
| After submission | Name, PAN and date of birth go to the bureau and are **not stored**; only the summary is kept (score, accounts, EMI, days past due, enquiries). Repeat within 24 hours reuses the result |
| Next role | Loan Operations (lender match uses the score) |
| Status change | None on the application |
| Outcome | Informed lender choice |

> Known limit: RMs currently cannot open credit reports of their own customers (defect O-01).

### Stage 15 — Application verification

| Question | Answer |
| --- | --- |
| Who | Loan Operations |
| Module | Verification; Verification workbench |
| Entered | Check type (employment, address, identity, bank account, PAN, GST, ITR, bank statement, manual review …), method, result and reason |
| After submission | Refused without a **Verification check** consent. Result is recorded with who and when |
| Next role | Loan Operations (credit review) |
| Status change | Verification **Initiated → In progress → Verified / Rejected / Waived** |
| Outcome | Documented checks that protect the DSA and the lender |

### Stage 16 — Compliance checks

These are not a single screen; they are **gates built into the flow**, so a file cannot move on without them:

| Check | Where it bites | What happens if missing |
| --- | --- | --- |
| Contact consent | Lead capture; revealing a phone number | Lead not created; number not revealed |
| Verification-check consent | Recording a verification | Refused |
| Bureau-pull consent | Credit report | Refused |
| Share-with-lender consent for **that** lender | Building the lender package | Refused: "Active SHARE_WITH_LENDER consent for this lender is required" |
| Document completeness | Ready for submission; building the package | Refused, listing what is outstanding |
| Fee and interest disclosure (RBI requirement for DSAs) | Submitting to a lender | Refused until recorded |
| Fraud and risk check (negative list, recent applications, KYC name) | Application | High risk puts the file **on hold** with the reason |
| Maker-checker | Document acceptance, tranche verification, plan and payout approval | The same person is refused |
| Free-text guard | Notes, comments, disclosure proof | PAN/Aadhaar/account numbers refused |

The **Compliance Officer** monitors all of this afterwards through Audit, Privacy and consent, and the Negative list.

### Credit review and "Ready for submission" (between stages 16 and 17)

| Question | Answer |
| --- | --- |
| Who | Loan Operations (or the system's automatic credit review, where switched on) |
| Module | Applications → Credit review step → **Verify & next** |
| Entered | Lender match inputs, eligibility run, any override with reason |
| After submission | Automatic review ticks each check; **only if all pass** does the system mark the file Ready. A failed check leaves it in credit review for a person. A reviewer can also **send back for rework** (back to Documents pending, with a reason) |
| Next role | Loan Operations |
| Status change | Application **Under review → Ready for submission** |
| Outcome | Only complete, credit-checked files reach lenders |

Then **Record disclosure**: the fees and interest disclosed to the customer for the chosen lender (rate, fee, EMI, how it was given, proof reference).

### Stage 17 — The application moves through the lender's approval or rejection

| Question | Answer |
| --- | --- |
| Who | Loan Operations |
| Module | Lender cases |
| Entered | **+ New Lender Attempt** (lender, DSA code, product version) → **Build package** → **Submit** (channel: Portal, Email, API, Physical; lender reference) → **Query / Respond to Query** → **Update Status** (Under processing, Sanctioned, Rejected with reason, Withdrawn) |
| After submission | Package is frozen; submission written to the Data Sharing Inventory; the application rolls up automatically |
| Next role | Loan Operations (sanction record) |
| Status change | Case **Draft → Package ready → Submitted → (Query raised ↔ Query responded) → Under processing → Sanctioned** or **Rejected / Withdrawn**. Application **Ready for submission → Submitted ("With lender") → Sanctioned**. If **every** case is rejected/withdrawn and none sanctioned, the application becomes **Rejected / Withdrawn** |
| Outcome | Full lender visibility; multi-lender submissions tracked separately |

**Branch — multiple lenders:** a file can have several lender cases. One sanction is enough for the application to show Sanctioned.

**Branch — lender email:** if an inbox is connected, lender emails can suggest the status change for one-click acceptance (Lender emails).

### Stage 17a — Sanction, KFS and disbursement

| Question | Answer |
| --- | --- |
| Who | Loan Operations records; **a different person** (Branch Manager, Owner, Finance Executive or another Loan Ops user) verifies tranches |
| Module | Sanction and disbursement |
| Entered | Sanction amount, tenure, rate type and benchmark, fees; **KFS receipt** (how the customer received it); post-sanction conditions (OTC/PDD, eNACH, e-agreement); **tranche** amount and evidence |
| After submission | Sanction **Active**. Tranche **Recorded**; the recorder sees "Creator cannot verify". The checker chooses **VERIFY** or **RETURN** |
| Next role | Checker; then Finance (commission) |
| Status change | Tranche **Recorded → Verified / Returned** (or Voided). Application **Sanctioned → Partly disbursed → Disbursed** |
| Outcome | Verified disbursement data that drives commission |

> Known defect O-18: today the application shows Partly disbursed/Disbursed when the tranche is **recorded**, before it is verified. Say: "This is being changed so the status moves only on verification."

### Stage 18 — Application status is tracked

| Who | Everyone involved, within their access |
| --- | --- |
| How | The journey stepper on the file; the **status history** (oldest first, who and when); dashboards; the **customer status link** (the customer sees reference, loan type, stage and progress without logging in) |
| Outcome | No more "where is my file?" calls |

### Stage 19 — Follow-ups and communication are recorded

| Who | Telecaller, RM, managers |
| --- | --- |
| How | Tasks (automatic and manual), call outcomes and call-backs, field visits (visited/missed), activity notes, approved message templates by SMS/WhatsApp/email with consent and quiet hours, notifications on assignments and tasks |
| Outcome | A complete, shared interaction history |

### Stage 20 — Commission is calculated

| Question | Answer |
| --- | --- |
| Who | The platform, automatically, when a tranche is **verified**; Finance can calculate manually for corrections |
| Module | Commission |
| Entered | Nothing for automatic; for manual: lender, tranche, basis amount, category |
| After submission | Priced from the lender's **active** commission plan (rate slabs, basis: disbursed / sanctioned / net loan). A **connector payable** is created for the referring Connector's share |
| Next role | Finance Executive |
| Status change | Calculation **Earned → Accrued → Received → Closed**; payable **Accrued → Eligible** |
| Outcome | Revenue recognised the moment a disbursement is confirmed |

**Branch — clawback:** if the sanction is cancelled within the plan's window (90 days by default), the platform proposes a reversal; another person must approve it.

> Prerequisite: the plan must be **approved by someone other than its creator**. In the demo tenant it is still a draft.

### Stage 21 — Incentives are tracked

| Question | Answer |
| --- | --- |
| Who | Finance Executive prepares; an approver (not the preparer) approves |
| Module | Staff incentives; each staff member sees **My incentives** |
| Entered | Plan slabs per role; month to prepare; adjustments with reason |
| After submission | Lines per person from approved targets and achievement; payroll CSV after approval |
| Status change | Run **Draft → Approved** (or Cancelled) |
| Outcome | Transparent staff variable pay |

### Stage 22 — Payout information is maintained

| Question | Answer |
| --- | --- |
| Who | Finance Executive requests; **Owner** approves; Owner records the payment |
| Module | Payouts (and the Connector Portal on the partner side) |
| Entered | Connector and eligible lines; approval (with step-up code when MFA is on); bank file; UTR |
| After submission | TDS (194H) and GST worked out per line; net total; bank CSV generated; payment recorded with bank reference |
| Status change | Payout **Submitted → Approved → Payment recorded → Reconciled** (or Rejected, Cancelled, Payment failed). Payable **In payout → Approved → Paid** |
| Outcome | Correct, approved, tax-compliant partner payouts |

> The platform does not send money itself; payment happens in the bank and the UTR is recorded.

### Stage 22a — Lender billing and reconciliation

Finance issues **GST invoices** to the lender for earned commission, imports the lender's **statement**, matches it to commission lines, and disputes or writes off variances.

### Stage 23 — Reports reflect business performance

Dashboards and reports update from the same records: lender funnel (leads → logins → sanctioned → disbursed), commission earned vs received, turnaround time per stage, performance against targets, leaderboard, five standard MIS extracts, customer feedback after disbursal.

### Stage 24 — The application reaches its final status

| Final status | How it is reached |
| --- | --- |
| **Closed** | From Disbursed, Rejected, Withdrawn or Cancelled, by a person with close rights (reason optional). Final — cannot be reopened |
| **Rejected** | Automatically when every lender case is rejected/withdrawn with no sanction |
| **Withdrawn** | Customer withdraws before a lender has the file (from Documents pending, Under review, or Ready), or all cases withdrawn |
| **Cancelled** | From Draft, Documents pending or Under review, with a reason (duplicate, created in error, ineligible, other) |

Withdrawn and Cancelled files can be **reopened** as a new Draft with a reason.

---

## Optional branches summary

| Situation | What the platform does |
| --- | --- |
| Duplicate lead | Flags it; manager merges or dismisses |
| Customer not reachable | Attempts counted; lead can be archived or reopened later |
| Customer not interested | Disqualify with reason (tasks cancelled) |
| Document rejected | New version requested; a different person accepts |
| Fraud check high | Application put on hold; authorised override with reason |
| Credit review check fails | File stays in credit review for a person; or sent back for rework |
| Lender raises a query | Query and response recorded on the case |
| Lender rejects | Next lender case; if all reject, application Rejected |
| Sanction cancelled after disbursal | Clawback proposed, needs approval |
| Customer complaint | Grievance recorded, referred to lender if needed, resolved with written resolution |
| Low feedback score | Review list; can be raised as a complaint |

---

## Where to verify (presenter only)

- Lead transitions: `apps/api/src/modules/crm/leads/state-machine.ts`; call outcomes and handover: `crm/leads/telecalling.ts`; routing and first-contact task: `crm/leads/lead-service.ts` (~l.148, ~l.647); conversion (~l.1389).
- Application transitions T-APP-01..10: `apps/api/src/modules/origination/applications/transitions.ts`; roll-ups ROLLUP-1..6: `origination/lender-cases/service.ts` (~l.884, ~l.1075–1110).
- Consent and fee gates: `origination/lender-cases/service.ts` (~l.155–190); completeness: `transitions.ts` T-APP-04.
- Auto credit review: `origination/applications/auto-review.ts`.
- Tranche maker-checker: `origination/sanctions/service.ts` (~l.619).
- Automatic commission: `apps/api/src/modules/finance/commission-subscriber.ts`; clawback: `clawback-subscriber.ts`; payouts: `finance-service.ts` (~l.1096 SOD-03); tax: `partner-tax.ts`.
- Browser evidence: `docs/QA/DSA-Manual-Testing/E2E-RUN-REPORT-2026-12-11.md` (step log 1–38).

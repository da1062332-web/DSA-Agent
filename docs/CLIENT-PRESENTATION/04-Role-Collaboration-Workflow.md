# 04 — How Different Departments Work Together

The platform is built so that **no department has to chase another by phone**. Work moves by assignment, tasks and status, and each hand-off is recorded. Below are real scenarios, written so you can tell them as stories.

---

## The hand-off chain

```mermaid
sequenceDiagram
    participant C as Connector / Ads / Walk-in
    participant P as Platform
    participant T as Telecaller
    participant BM as Branch / Team Manager
    participant RM as Relationship Manager
    participant LO as Loan Operations
    participant L as Lender
    participant F as Finance Executive
    participant O as Owner
    participant CO as Compliance

    C->>P: Lead with consent
    P->>P: Duplicate check, score, routing
    P->>T: Lead assigned + first-contact task
    BM-->>T: Reassign if needed (with reason)
    T->>P: Call outcome / call-back
    T->>RM: Hand over (RM task next day 10 am)
    RM->>P: Qualify, convert, consents, documents
    LO->>P: Review documents (not own uploads)
    LO->>P: Verification, bureau, lender match, disclosure
    LO->>L: Package and submit
    L-->>LO: Query / sanction / rejection
    LO->>P: Record sanction, KFS, tranche
    BM->>P: Verify tranche (checker)
    P->>F: Commission calculated automatically
    F->>O: Payout request
    O->>P: Approve payout
    F->>P: Bank file and payment recorded
    CO->>P: Audit, consent and sharing checks throughout
```

---

## Scenario 1 — The standard journey (a salaried personal loan)

| Step | Who | What they do | How the next person knows |
| --- | --- | --- | --- |
| 1 | **Connector** (Sharma Associates) | Submits a referral from the portal; the customer confirms an OTP | Lead appears in the list, attributed to the Connector |
| 2 | **Platform** | Checks duplicates, scores the lead 78/100, routes it to the Hindi telecaller queue | Telecaller gets a notification and a "First contact" task |
| 3 | **Telecaller** | Calls; customer interested; logs "Interested"; clicks **Hand over to RM** | RM gets the lead and a follow-up task for 10 am next day |
| 4 | **RM** | Calls, qualifies (Salaried, ₹75,000/month, needs ₹3 lakh), converts; records Loan processing and Share-with-lender consents; uploads 5 documents | Documents show "waiting for review" on the Loan Ops dashboard |
| 5 | **Loan Operations** | Accepts 4 documents, rejects 1 as illegible | RM sees the rejection and the reason on the checklist |
| 6 | **RM** | Uploads a clear copy | A second Loan Ops person accepts it (the uploader cannot) |
| 7 | **Loan Operations** | Verification check, bureau pull, lender match (2 of 3 eligible), fee disclosure, builds and submits the package to Lender A | Application shows "With lender"; RM sees it on the file |
| 8 | **Lender A** | Raises a query on employment | Loan Ops records the query and the response |
| 9 | **Loan Operations** | Records sanction ₹2.8 lakh, KFS receipt, first tranche ₹1.4 lakh | Tranche waits for a checker |
| 10 | **Branch Manager** | Verifies the tranche | Commission is calculated automatically |
| 11 | **Finance Executive** | Includes the Connector's eligible share in a payout request | Owner sees it in Approvals / Payouts |
| 12 | **Owner** | Approves the payout | Bank file generated; UTR recorded after payment |
| 13 | **Compliance** | Checks the audit trail and the data-sharing record for the submission | Evidence available for inspection |

**Where responsibilities differ:** the Telecaller never converts; the RM never accepts documents or submits to lenders; Loan Operations never approves money; Finance never approves its own payout.

---

## Scenario 2 — A duplicate customer arrives twice

1. A customer fills the website apply form on Monday and calls the branch on Tuesday. The Telecaller creates a lead with the same mobile.
2. The platform still creates the second lead (nothing is lost) but flags it **"Exact duplicate"** and puts the pair in **Duplicate review**.
3. The **Branch Manager** opens Duplicate review, merges the two leads, and the older lead stays; the history of both is kept.
4. Result: one customer, one owner, no double calls.

---

## Scenario 3 — A file is rejected by one lender and sanctioned by another

1. **Loan Operations** opens two lender cases from one application (Lender A and Lender B).
2. Lender B rejects ("Income / FOIR inadequate"). The case is closed with that reason; the application **stays "With lender"** because Lender A is still open.
3. Lender A sanctions. The application rolls up to **Sanctioned**.
4. The reject reason is counted in the **Reject-reason analysis** report, so the Policy Manager can tighten the lender-match rule for Lender B.

---

## Scenario 4 — Month-end commission and payout

| Day | Who | Action |
| --- | --- | --- |
| During the month | Platform | Each verified tranche creates commission and the Connector's payable |
| 1st | **Finance Executive** | Generates and issues the GST invoice to each lender for last month's commission |
| 2nd | **Finance Executive** | Creates payout requests for each Connector's eligible lines; TDS and GST worked out per line |
| 2nd | **Owner** | Reviews and approves (cannot approve a payout he created himself) |
| 3rd | **Finance / Owner** | Generates the bank batch CSV, uploads to net banking, records the UTR |
| 15th | **Finance Executive** | Imports lender statements; variances go to the exceptions workbench and disputes |
| Any time | **Connector** | Sees the statement and payout status in the portal; can raise a dispute on a line |

---

## Scenario 5 — A customer complaint

1. A customer calls the RM about a processing fee he did not expect.
2. The **RM** records a grievance against the application (category "Charges"); an acknowledgement reference is created.
3. **Compliance** assigns itself, sets a due date, clicks **Start work**, and **refers** the complaint to the lender with the lender's reference.
4. The lender confirms the fee matched the disclosure; Compliance shows the **fee disclosure** recorded before submission, and resolves the complaint with a written resolution.
5. If the customer is unhappy, the complaint is **reopened** with a reason.

---

## Scenario 6 — A staff member leaves

1. The **Branch Manager** suspends the user (login blocked immediately).
2. The manager **reassigns** the person's leads with the reason "Current owner inactive"; open tasks move with them.
3. The audit trail keeps the departed user's history; nothing is deleted.

---

## Scenario 7 — Policy change without a software release

1. The Owner decides: "Leads from pincode 4110xx should go to the Pune team."
2. The **Lender Policy Manager** drafts a new version of the routing rule and tests it.
3. A **second** authorised person approves it (the author cannot); it is published.
4. From that moment, new leads are routed accordingly; each routing decision is stored in **Decisions**.

---

## Who must be two different people (maker-checker)

| Task | Maker | Checker |
| --- | --- | --- |
| Document acceptance | Uploader | A different reviewer |
| Disbursement tranche | Recorder | A different verifier |
| Commission plan | Creator | A different approver (SOD-02) |
| Payout | Creator / submitter | A different approver (SOD-03) |
| Clawback / recalculation / adjustment | Proposer | A different approver (SOD-07) |
| Staff incentive run | Preparer | A different approver (SOD-04) |
| Business rule version | Author | A different approver (SOD-01) |

---

## Where to verify (presenter only)

- Handover and RM task: `apps/api/src/modules/crm/leads/telecalling.ts` (header).
- Duplicate review and merge: `crm/leads/lead-extras.ts` (~l.294–402), `lead-dedupe.ts`.
- Roll-up with multiple lenders: `origination/lender-cases/service.ts` (~l.1075–1110).
- SOD rules: `finance/finance-service.ts` (~l.359, ~l.673, ~l.769, ~l.1103), `origination/sanctions/service.ts` (~l.619), `origination/applications/documents.ts` (~l.670), `finance/staff-incentives.ts` (header), `supabase/migrations/20261001000105_merge_roles.sql` (SOD-01).

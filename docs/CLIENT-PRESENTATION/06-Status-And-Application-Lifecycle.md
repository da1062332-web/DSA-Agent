# 06 — Status and Application Lifecycle

Every status below exists in the code, and every arrow is a move the server allows. If a move is not drawn, the platform refuses it ("invalid transition").

**F** = final status (no further moves). **I** = intermediate status.

---

## 1. Lead statuses

```mermaid
stateDiagram-v2
    [*] --> NEW : Lead created (with consent)
    NEW --> CONTACT_ATTEMPTED : Call not reached / mark attempted
    CONTACT_ATTEMPTED --> CONTACT_ATTEMPTED : Another attempt
    NEW --> IN_PROGRESS : Customer reached
    CONTACT_ATTEMPTED --> IN_PROGRESS : Customer reached
    CONTACT_ATTEMPTED --> QUALIFIED : Qualify
    IN_PROGRESS --> QUALIFIED : Qualify
    CONTACT_ATTEMPTED --> DISQUALIFIED : Disqualify (reason)
    IN_PROGRESS --> DISQUALIFIED : Disqualify (reason)
    QUALIFIED --> DISQUALIFIED : Disqualify (reason)
    QUALIFIED --> CONVERTED : Convert (customer + application)
    DISQUALIFIED --> NEW : Reopen (reason)
    NEW --> MERGED : Duplicate merged
    NEW --> ARCHIVED : Archive
    IN_PROGRESS --> ARCHIVED : Archive
    ARCHIVED --> NEW : Restore (to previous status)
    CONVERTED --> [*]
    MERGED --> [*]
```

| Status | Meaning | Who can change it | What happens next | Type |
| --- | --- | --- | --- | --- |
| **New** | Just captured; no contact yet | Telecaller, RM, managers (lead update) | Call it | I |
| **Contact attempted** | Called but not reached (no answer, busy, switched off, wrong number) | Same | Retry, or reach the customer | I |
| **In progress** | Customer reached and engaged | Same | Qualify or disqualify | I |
| **Qualified** | Need, income and amount confirmed | RM, Team Manager, Branch Manager (lead qualify) | Convert | I |
| **Converted** | Became a customer and a loan application | RM (via conversion) | Lead becomes read-only | F |
| **Disqualified** | Not suitable / not interested, with a reason | Lead-qualify holders | Can be reopened to New | I (closed) |
| **Not contactable** | Reserved status; can be reopened to New | — | **No screen or rule sets it today** | — |
| **Merged** | Absorbed into another lead after duplicate review | Owner, Branch Manager (lead merge) | The other lead continues | F |
| **Archived** | Put away as inactive (any status except Converted, Merged, Archived) | Owner, Branch Manager (lead archive) | Can be restored to the status it had | I (closed) |

Rules worth saying aloud: a lead cannot be qualified or disqualified **before contact is attempted**; qualifying needs **applicant type and amount**; only **Qualified** leads can be converted; disqualifying or archiving **cancels the owner's open tasks** on the lead.

---

## 2. Customer statuses

| Status | Meaning | Who | Type |
| --- | --- | --- | --- |
| **Active** | Normal borrower record | Created by conversion or by an RM | I |
| **Merged** | Combined into another customer after duplicate review | Managers | F |

---

## 3. Application (loan file) statuses

The screen shows seven friendly stages: **Draft → Documents → Credit review → Ready → With lender → Sanctioned → Disbursed**.

```mermaid
stateDiagram-v2
    [*] --> DRAFT : Created by conversion or by RM
    DRAFT --> DOCUMENTS_PENDING : Product chosen, checklist made (T-APP-01)
    DOCUMENTS_PENDING --> UNDER_REVIEW : Documents complete (T-APP-02)
    UNDER_REVIEW --> DOCUMENTS_PENDING : Send back for rework, reason (T-APP-03)
    UNDER_REVIEW --> READY_FOR_SUBMISSION : All mandatory docs done, checks pass (T-APP-04)
    READY_FOR_SUBMISSION --> UNDER_REVIEW : Send back to review, reason (T-APP-05)
    READY_FOR_SUBMISSION --> SUBMITTED : First lender case submitted (automatic)
    SUBMITTED --> SANCTIONED : A lender sanctions (automatic)
    SANCTIONED --> PARTIALLY_DISBURSED : Tranche (automatic)
    SANCTIONED --> DISBURSED : Full disbursal (automatic)
    PARTIALLY_DISBURSED --> DISBURSED : Remaining tranches (automatic)
    SUBMITTED --> REJECTED : All lender cases rejected (automatic)
    SUBMITTED --> WITHDRAWN : All lender cases withdrawn (automatic)
    DRAFT --> CANCELLED : Cancel, reason (T-APP-10)
    DOCUMENTS_PENDING --> CANCELLED : Cancel, reason
    UNDER_REVIEW --> CANCELLED : Cancel, reason
    DOCUMENTS_PENDING --> WITHDRAWN : Withdraw, reason (T-APP-08)
    UNDER_REVIEW --> WITHDRAWN : Withdraw, reason
    READY_FOR_SUBMISSION --> WITHDRAWN : Withdraw, reason
    CANCELLED --> DRAFT : Reopen, reason (T-APP-09)
    WITHDRAWN --> DRAFT : Reopen, reason
    DISBURSED --> CLOSED : Close (T-APP-07)
    REJECTED --> CLOSED : Close
    WITHDRAWN --> CLOSED : Close
    CANCELLED --> CLOSED : Close
    CLOSED --> [*]
```

| Status | Meaning | Who can change it | Next | Type |
| --- | --- | --- | --- | --- |
| **Draft** | Loan request being prepared | RM / application update | Choose product | I |
| **Documents pending** | Checklist created; collecting documents | Reviewer (Loan Ops, Branch Manager) | Documents complete | I |
| **Under review** | Credit review: verification, bureau, lender match, eligibility | Reviewer; system auto-review | Ready, or back for rework | I |
| **Ready for submission** | Complete and checked; fee disclosure next | Reviewer; system auto-review | Lender submission | I |
| **Submitted** ("With lender") | At least one lender has the file | **System** (from lender case) | Lender decision | I |
| **Sanctioned** | A lender sanctioned | **System** | Disbursement | I |
| **Partly disbursed** | Some tranches disbursed | **System** | More tranches | I |
| **Disbursed** | Fully disbursed | **System** | Close | I |
| **Rejected** | Every lender case rejected/withdrawn, none sanctioned | **System** | Close | I |
| **Withdrawn** | Customer withdrew | Application withdraw permission; or system | Reopen or close | I |
| **Cancelled** | Stopped (duplicate, created in error, ineligible, other) | RM / application cancel | Reopen or close | I |
| **Closed** | File finished | Application close permission | — (cannot be reopened) | F |

**Also on an application:** an **On hold** flag with a reason (manual, or from the fraud check) and a **sub-status "query pending"** while a lender query is open.

**Known defect O-18:** Partly disbursed / Disbursed are set when a tranche is **recorded**, before it is verified. The intended rule is "on verification".

---

## 4. Document (checklist item) statuses

| Status | Meaning | Who | Next | Type |
| --- | --- | --- | --- | --- |
| **Pending** | Required, nothing uploaded | — | Upload | I |
| **Submitted** | Uploaded, waiting for review | Uploader (RM, Loan Ops, customer link) | Review | I |
| **Accepted** | Reviewer accepted (never the uploader) | Loan Ops (document review) | Done | F for the item |
| **Rejected** | Reviewer rejected with a reason | Loan Ops | New version | I |
| **Waived** | Not needed for this file, with reason | Document waive permission | Done | F |
| **Not applicable** | Does not apply, with reason | Same | Done | F |
| **Expired** | Validity lapsed | System | New version | I |

Each uploaded **file version** also has a review status (Pending, Accepted, Rejected, Superseded, Expired) and a **scan status** (Pending, Clean, Quarantined, Infected).

A file is **complete** when every mandatory item is **Accepted, Waived or Not applicable**.

---

## 5. Verification statuses

| Status | Meaning | Type |
| --- | --- | --- |
| **Initiated** | Check requested | I |
| **Assigned** | Given to a person | I |
| **In progress** | Being worked | I |
| **Verified** | Passed | F |
| **Rejected** | Failed, with defect reason | F |
| **Waived** | Not required, approved | F |
| **Cancelled** | Withdrawn | F |

Who: Loan Operations (verification perform/complete). Requires the **Verification check** consent.

---

## 6. Lender case statuses (approval / rejection by the lender)

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> PACKAGE_READY : Package built and frozen
    PACKAGE_READY --> DRAFT : Unfreeze
    PACKAGE_READY --> SUBMITTED : Submit
    SUBMITTED --> UNDER_PROCESSING
    SUBMITTED --> QUERY_RAISED
    UNDER_PROCESSING --> QUERY_RAISED
    QUERY_RAISED --> QUERY_RESPONDED
    QUERY_RESPONDED --> UNDER_PROCESSING
    QUERY_RESPONDED --> QUERY_RAISED
    SUBMITTED --> SANCTIONED
    UNDER_PROCESSING --> SANCTIONED
    QUERY_RESPONDED --> SANCTIONED
    SUBMITTED --> REJECTED
    UNDER_PROCESSING --> REJECTED
    QUERY_RAISED --> REJECTED
    QUERY_RESPONDED --> REJECTED
    SANCTIONED --> PARTIALLY_DISBURSED
    SANCTIONED --> DISBURSED
    SANCTIONED --> SANCTION_EXPIRED
    SANCTIONED --> SANCTION_CANCELLED
    PARTIALLY_DISBURSED --> DISBURSED
    PARTIALLY_DISBURSED --> CLOSED
    DISBURSED --> CLOSED
```

Any status up to Sanctioned can also go to **Withdrawn**. **Final:** Rejected, Withdrawn, Sanction expired, Sanction cancelled, Closed. Who: Loan Operations (lender case submit / update status). The lender's decision rolls up to the application automatically.

**Lender email suggestion states:** Pending, Applied, Rejected.

---

## 7. Sanction and tranche statuses

| Record | Statuses | Who |
| --- | --- | --- |
| **Sanction** | **Active**, Revised (new version), Expired, Cancelled | Loan Ops, Branch Manager, Owner (sanction record) |
| **Tranche** | **Recorded** → **Verified** or **Returned**; **Voided** | Recorder (maker); a **different** person verifies (checker) |
| **Lender fee** | Expected, Paid, Refunded, Waived | Loan Ops |

---

## 8. Complaint (grievance) statuses

```mermaid
stateDiagram-v2
    [*] --> OPEN : Recorded (acknowledgement ref)
    OPEN --> IN_PROGRESS : Start work / assign
    OPEN --> RESOLVED : Resolve (written resolution)
    IN_PROGRESS --> RESOLVED : Resolve
    RESOLVED --> OPEN : Reopen (reason)
```

| Status | Who | Type |
| --- | --- | --- |
| Open | Raised by Owner, managers, RM, Telecaller, Compliance | I |
| In progress | Complaint managers (Owner, Branch/Team Manager, Compliance) | I |
| Resolved | Complaint managers | Final unless reopened |

---

## 9. Commission statuses

**Commission plan:** **Draft → Pending approval → Active → Retired**. Approval by someone other than the creator (SOD-02). A new active plan retires the one it replaces.

**Commission calculation:**

| Status | Meaning |
| --- | --- |
| Projected | Expected (before the qualifying event) |
| Earned | Qualifying event happened (for example, verified disbursement) |
| Accrued | Booked as receivable |
| Partially received / Received | Lender paid part / all (from reconciliation) |
| Closed | Settled |
| Disputed | Under dispute with the lender |
| Reversed | Clawed back |
| Superseded | Replaced by a recalculation |

**Connector payable:** Accrued → **Eligible** → In payout → Approved → **Paid**; or On hold, Reversed.

**Adjustments, clawbacks, recalculation proposals:** Pending → Approved / Rejected (a different person approves, SOD-07).

---

## 10. Payout statuses

```mermaid
stateDiagram-v2
    [*] --> SUBMITTED : Payout request created
    SUBMITTED --> APPROVED : Approved by a different person (SOD-03)
    SUBMITTED --> REJECTED : Rejected
    SUBMITTED --> CANCELLED : Cancelled
    APPROVED --> PAYMENT_RECORDED : UTR recorded after bank payment
    APPROVED --> PAYMENT_FAILED : Bank payment failed
    PAYMENT_RECORDED --> RECONCILED : Matched with bank statement
```

(A **Draft** status also exists and can be cancelled; requests created on the Payouts screen start as Submitted.) On payment failure the lines become **eligible** again and the tax lines are voided. **Tax line:** Pending → Paid, or Void, Reversed. **Bank file:** Generated → Downloaded → Processed.

---

## 11. Other statuses you may be asked about

| Record | Statuses |
| --- | --- |
| Task | Open, In progress, Snoozed, Completed, Cancelled |
| Support ticket | Open → In progress → Resolved (root cause required) → Closed; Resolved can go back to In progress |
| Connector | Draft, Pending verification, Active, Suspended, Terminated |
| Connector bank account | Pending approval, Active, Rejected, Disabled |
| Connector agreement | Draft, Active, Expired, Terminated |
| Partner dispute | Open, Under review, Resolved, Dismissed |
| Partner sign-up | Pending, Approved, Rejected |
| Consent | Active, Withdrawn (missing = not recorded) |
| Customer upload link | Active, Completed, Locked, Expired, Revoked |
| Invoice | Draft, Issued, Paid, Void |
| Reconciliation line | Unmatched, Matched, Exception, Disputed |
| Lender statement | Imported, Matched, Partially matched, Reconciled, Failed |
| Staff incentive plan | Active, Retired (runs: draft → approved or cancelled) |
| Target | Pending approval, Approved, Superseded, Rejected |
| Lender | Active, Paused, Terminated; empanelment Active, Suspended, Expired |
| Lender policy | Draft, Active, Retired |
| Message template | Draft, Approved, Deprecated, Archived |
| Data breach | Detected → Contained → Closed |
| Data-principal request | Received → In progress → Completed or Rejected |
| Import batch | Uploaded, Parsed, Mapped, Validating, Ready, Committing, Completed, Failed, Rolled back |
| Evidence pack | Pending, Processing, Completed, Failed |
| Automation definition | Draft, Active, Inactive, Archived |
| Rule decision result | OK, No match, Unknown, Error, Timeout, No version |

---

## Where to verify (presenter only)

| Lifecycle | File |
| --- | --- |
| Lead | `apps/api/src/modules/crm/leads/types.ts` (LEAD_STATES), `state-machine.ts`, `lead-extras.ts` (merge, restore), `telecalling.ts` |
| Customer | `crm/customers/types.ts` |
| Application | `origination/applications/schemas.ts`, `transitions.ts` (TRANSITION_RULES), `lender-cases/service.ts` (ROLLUP-1..6) |
| Checklist and documents | `origination/applications/checklist-schemas.ts`, `packages/contracts/src/documents.ts` |
| Verification | `packages/contracts/src/verification.ts` |
| Lender case | `packages/contracts/src/lender-case.ts` (VALID_LENDER_CASE_TRANSITIONS), `lender-email.ts` |
| Sanction, tranche, fee | `packages/contracts/src/sanction.ts`, `lender-fee.ts` |
| Complaint | `crm/grievances/schemas.ts` |
| Commission, payables | `packages/contracts/src/commission.ts` |
| Payout, bank file | `packages/contracts/src/payouts.ts`, `finance/finance-service.ts`, `finance/partner-tax.ts` |
| Others | `packages/contracts/src/connector.ts`, `support-ticket.ts`, `invoice.ts`, `reconciliation.ts`, `data-breach.ts`, `import-export.ts`, `target.ts`, `automation.ts`, `rules.ts`; `crm/tasks/types.ts` |

# 06 — DSA End-to-End Workflow (Workflow A)

Lead capture with consent → duplicate check and BRE routing → first-contact task → qualification → conversion → documents → lender case → lender status roll-up → disbursement → audit. Use one synthetic applicant from start to end and record its IDs in the Test Data column.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E2E-01 | Telecaller: Capture a lead with consent | Previous step passed | Leads → New lead; synthetic name and mobile; tick consent | Synthetic applicant | Lead created; duplicate check runs; routed to an RM; first-contact task created |  | Not Run |  |  |
| E2E-02 | Telecaller: Duplicate lead | Previous step passed | Create a second lead with the same mobile | Synthetic applicant | Duplicate flagged; no second active lead |  | Not Run |  |  |
| E2E-03 | RM: Work the first-contact task | Previous step passed | Tasks → open the task; log the call; complete it | Synthetic applicant | Task closed; lead status advances |  | Not Run |  |  |
| E2E-04 | RM: Qualify the lead | Previous step passed | Lead → Qualify; fill income and loan need | Synthetic applicant | Lead qualified; BRE decision recorded |  | Not Run |  |  |
| E2E-05 | RM: Convert to customer and application | Previous step passed | Lead → Convert | Synthetic applicant | Customer and application created in one step; lead locked |  | Not Run |  |  |
| E2E-06 | RM: Capture consents | Previous step passed | Customer → Consents; record bureau and data consents | Synthetic applicant | Consents listed with time and purpose |  | Not Run |  |  |
| E2E-07 | RM: Upload documents | Previous step passed | Application → Documents; upload each checklist item (synthetic PDFs) | Synthetic applicant | Checklist shows "x of y required documents still to be accepted" |  | Not Run |  |  |
| E2E-08 | Loan operations: Verify documents | Previous step passed | Documents queue → accept or reject each with reason | Synthetic applicant | All required accepted; application complete |  | Not Run |  |  |
| E2E-09 | Loan operations: Submit lender case | Previous step passed | Application → Lender cases → Submit to a lender and product | Synthetic applicant | Case created; status Submitted; audit event |  | Not Run |  |  |
| E2E-10 | Loan operations: Record lender decisions | Previous step passed | Case → record status (query, sanction) | Synthetic applicant | Application status rolls up from the case |  | Not Run |  |  |
| E2E-11 | Loan operations: Record sanction and KFS | Previous step passed | Record sanction; send KFS | Synthetic applicant | Sanction stored; KFS receipt recorded |  | Not Run |  |  |
| E2E-12 | Finance executive: Record disbursement | Previous step passed | Record disbursement tranche; verify it | Synthetic applicant | Status Disbursed only after verification (see open issue O-18) |  | Not Run |  |  |
| E2E-13 | Finance executive: Payout | Previous step passed | Payout run for the connector | Synthetic applicant | Blocked while step-up MFA is off (by design) |  | Not Run |  |  |
| E2E-14 | Compliance officer: Audit trail | Previous step passed | Audit → filter by the application ID; Verify chain | Synthetic applicant | Every step above has an event; chain verified |  | Not Run |  |  |
| E2E-15 | Owner: Dashboards | Previous step passed | Home and reports | Synthetic applicant | Counts include the new application |  | Not Run |  |  |

## Negative paths

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E2E-N01 | Convert without consent | Lead without consent | 1) Try Convert | — | Refused with a clear reason |  | Not Run |  |  |
| E2E-N02 | Submit with missing documents | Checklist incomplete | 1) Try Submit to lender | — | Refused; missing items listed |  | Not Run |  |  |
| E2E-N03 | RM opens another RM's application | Second RM's application ID | 1) Type /applications/<id> | — | Not found (404) |  | Not Run |  |  |
| E2E-N04 | Two users edit the same record | Two browsers | 1) Both open; both Save | — | Second save refused as stale; no silent overwrite |  | Not Run |  |  |

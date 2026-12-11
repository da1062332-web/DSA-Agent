# End-to-End Test Run — 11 Dec 2026

**What was tested:** the full DSA journey, from a new lead to sanction, disbursement, commission and audit, run click by click in the browser.

**Where:** the local web app (localhost:5173) connected to the hosted Qloax tenant. All data was synthetic: customer "QA Test Customer 01", mobile 9800000101, generated "SAMPLE" PDFs.

**Who:** Claude drove the browser. The tester signed in for each role: Telecaller → Branch manager → RM → Loan Ops → Vaibhav Katkar (second Loan Ops user) → Loan Ops → Branch manager → Owner → Compliance.

**Time:** 11:44 – 12:20 IST.

## Result

| | Steps |
| --- | --- |
| Pass | 37 |
| Fail | 3 |
| Blocked | 4 |
| **Total** | 44 |

**The core journey works end to end:** lead → assignment → qualification → conversion → consents → documents → verification → lender match → fee disclosure → package → submission → query → sanction → KFS → tranche → independent verification → audit and data-sharing record.

Every control tested held:
- maker-checker on documents and on the tranche;
- the consent gates for verification and lender sharing;
- the document completeness gate;
- file-type and malware checks;
- Aadhaar masking;
- the free-text guard on the fee disclosure.

**Not working or not testable:**
- O-18: the application shows *disbursed* before the tranche is verified.
- F-06 (new): the document review comment accepts PAN-format numbers.
- O-13: Verify Chain reports a false broken chain.
- Commission, invoices and payouts could not run, because the only commission plan for the lender is a draft.
- Customer upload links are switched off in this tenant.

## Records created (synthetic)

| Record | ID |
| --- | --- |
| Lead | lead_01M9HVTEM5443T8Z23PR7JXEGB |
| Duplicate test lead | lead_01M9HVW90E9FQXCWZ6YVCSZ1DG (still open — archive it) |
| Customer | cust_01M9HW26N00MBY9CDJ7H8N6G10 |
| Application | APP-KS8TZFSV (app_01M9HW26X9EC23QJGRKS8TZFSV) |
| Verification | ver_01M9HWMMM2JPXTD82B5W4BJKQ3 |
| Lender case | lcs_01M9HWP79Q8FD6ARY0FDHXGA9M (P104 Test Lender A, ref QA-REF-0001) |
| Package | pkg_01M9HX3TP97J81688FS5XDYC6T |
| Sanction | snc_01M9HX7GNSPZK9TRRR9JHD7K0E (₹2,80,000, 36 m, 11.5%) |
| Tranche | trn_01M9HX9GK4KXYDV8ZJTXF3ZG81 (₹1,40,000, VERIFIED) |

## Defects

| ID | Severity | Defect | Evidence | Suggested fix |
| --- | --- | --- | --- | --- |
| F-06 (new) | High | The document review **comment** accepts PAN and Aadhaar patterns. The project rule says every free-text field must refuse them. | Step 10. In `packages/contracts/src/documents.ts`, `ReviewDocumentVersionSchema.comment` is `z.string().max(1000)` without `freeTextNoS3`. `apps/api/src/modules/origination/applications/documents.ts` stores it as is. The same guard works on the fee-disclosure proof (step 22a). | Apply `freeTextNoS3` to the comment, and add a TEST-SECRETS case. Then remove the synthetic comment "PAN seen ABCDE1234F matches" stored on the PAN card review of APP-KS8TZFSV. |
| O-18 (reproduced, cause found) | Medium–High | Recording a tranche immediately sets the lender case and the application to PARTIALLY_DISBURSED or DISBURSED, before anyone verifies it. | Step 29. `apps/api/src/modules/origination/sanctions/service.ts` ~lines 515–532: `recordTranche` updates the case status and runs `rollUpApplication`. | Move the status change and roll-up to tranche verification. Needs a business decision. |
| F-07 (new) | Medium | The tranche "Evidence Document ID" accepts any text. There is no check that the document exists or belongs to this application. The tenant also has no document slot for a bank advice. | Step 28. In `packages/contracts/src/sanction.ts`, `evidenceDocumentId: z.string()`. The service only checks that it is present before verification. | Validate that the document exists in the same tenant and application. Add a "bank advice / disbursal receipt" document type. |
| O-13 (reproduced) | High | Verify Chain says BROKEN_CHAIN although every event is sealed. | Step 37 | Awaiting approval (known) |
| F-08 (new) | Low | The **Update Status** list on a lender case offers DISBURSED and PARTIALLY_DISBURSED directly, a way around tranche recording and verification. | Step 25. Not tried. | Remove these targets from manual status updates, or refuse them on the server. |
| F-09 (new) | Low | A lender query and its response create no lender-case audit event. They show only as "Submitted → Submitted" in the application history. | Steps 24, 35 | Add events for query raised and answered, and show them clearly in the history. |
| F-10 (new) | Low (UX) | The same day is shown as "12/11/2026" on consents and data sharing, and as "11/12/2026" on the fee disclosure. | Steps 7, 22b, 38 | Use one format everywhere, for example "11 Dec 2026". |
| F-11 (new) | Low (UX) | The commission calculation form pre-fills a basis of ₹50,00,000 and needs the tranche ID typed by hand. Errors show internal IDs ("lnd_…", "con_001"). | Steps 31, 33 | Pick the tranche from a list, fill the amount from it, and show names. |

## Blocked, and what unblocks it

| Step | Blocked by | To unblock |
| --- | --- | --- |
| 14 Customer upload link and OTP | Feature switched off in this tenant | Switch it on for the tenant, or accept it as out of scope |
| 31–33 Commission → invoice → payout | The only commission plan for P104 Test Lender A is DRAFT | Someone other than its creator approves the plan (SOD-02). The payout approval itself also needs MFA. |
| Routing-rule setup (golden path step 2) | No Policy-manager-only login; needs two different users and MFA | Use Vaibhav Katkar (holds Lender policy manager) plus a second approver once MFA is on |

## Notes for the tester

- The Aadhaar item holds a file **adhar.jpg** uploaded during the run, not by the automation. I accepted it without opening it. Please confirm it is a sample image. If it shows a real person's card, delete that version.
- The duplicate test lead (lead_01M9HVW90E9FQXCWZ6YVCSZ1DG) is still open. A Branch manager can archive it.
- The bank-statement document ID was used as tranche evidence, because no bank-advice slot exists.
- Nothing was committed or pushed. No roles, permissions or plans were changed. No exception was approved.

## Step-by-step log

| Step | Role | Action | Result | Status | Evidence |
|---|---|---|---|---|---|
| 1 | Telecaller | Leads → Create Lead (name, mobile 9800000101, e-mail, pincode 400008, PL ₹3,00,000, consent Contact / In person / v1.0, ticked) | Lead lead_01M9HVTEM5443T8Z23PR7JXEGB created, status New, mobile and e-mail masked, assigned to the creating telecaller (reason Manual) | Pass | 11:44 |
| 2 | Telecaller | More → Mark contact attempted → Mark in progress | Status New → Contact attempted → In progress; first-contact task "First contact: QA Test Customer 01" due 12 Dec 11:44 | Pass | Status changes are not shown in the lead's Activity card ("No activity recorded yet") — observation |
| 3 | Telecaller | Create Lead again with same mobile | No warning on the form; lead lead_01M9HVW90E9FQXCWZ6YVCSZ1DG was created and flagged "Exact duplicate · May duplicate: QA Test Customer 01" | Pass (flag) | Second active lead still created; Telecaller cannot archive it (no lead.archive) — observation |
| 4 | Branch manager | Lead → Reassign → Qloax Relationship Manager, reason Workload rebalance, move open tasks | Assigned to RM, by Branch Manager, reason Rebalance; history shows "reassigned from Qloax Telecaller" | Pass | 11:46. Picker also lists "Vaibhav Katkar" with 9 roles incl. Lender policy manager — note for blocked Policy-manager tests |
| 5 | RM | Lead → Qualify Lead (Salaried, income ₹75,000, amount ₹3,00,000) → Submit Qualification | Status Qualified; Convert button appears | Pass | 11:48 |
| 6 | RM | Convert to Loan Application | "Lead Converted Successfully": customer cust_01M9HW26N00MBY9CDJ7H8N6G10 and application APP-KS8TZFSV (app_01M9HW26X9EC23QJGRKS8TZFSV) created; lead Converted, edit actions gone | Pass | Conversion allowed with only a CONTACT consent on the lead (no LOAN_PROCESSING) — question for product owner |
| 7 | RM | Customer → Consents | CONTACT consent inherited from lead; recorded LOAN_PROCESSING and SHARE_WITH_LENDER (QA Test Lender) | Pass | Captured date shows "12/11/2026" (US order) while the rest of the app shows "11 Dec 2026" — ambiguous date, UX |
| 8 | RM | Application → choose product P104 PL A v1 → Start documents | Status Draft → Documents pending; checklist made with 6 mandatory items (Aadhaar, bank statement, PAN, 3 salary slips) | Pass | Products offered only P104 PL A/B/C |
| 9a | RM | Upload a .exe | Refused: "Unsupported file format … Only PDF, JPEG, and PNG" | Pass | |
| 9b | RM | Upload an .exe renamed fake.pdf (bank statement) | Refused by the server scan: "The file did not pass the scan and was held" | Pass | Server-side content check works |
| 9c | RM | Upload Aadhaar as PDF / as an image with no number | Refused: Aadhaar only as JPEG/PNG so the first 8 digits can be masked; image without a readable number refused | Pass (control) | Aadhaar item left for Loan Ops to waive — no Aadhaar-format number was fabricated |
| 9d | RM | Upload 5 synthetic PDFs (bank statement, PAN, 3 salary slips) | All 5 "Received, waiting for review"; counter "6 of 6 still to be accepted" | Pass | |
| 10 | Loan Ops | Documents → Review → Accept PAN with comment "PAN seen ABCDE1234F matches" (synthetic PAN pattern) | Accepted, "Review recorded" — comment NOT refused. Code check: ReviewDocumentVersionSchema.comment is z.string().max(1000) with no freeTextNoS3, and documents.ts stores it as is | **Fail** | NEW F-06 (High, data protection): document review comment accepts PAN/Aadhaar patterns |
| 11 | Loan Ops | Accept bank statement, salary slips 1 and 2; reject salary slip 3 (reason Illegible) | Statuses Accepted / Rejected with reason shown | Pass | |
| 12 | Loan Ops | Upload new version of salary slip 3, then try to accept it | Accept is disabled: "You uploaded this document, so another person must accept it" | Pass (maker-checker) | Only Loan Ops holds document.review in Qloax, so a second Loan Ops user is needed |
| 13 | Loan Ops | Accept Aadhaar card | Item had a file "adhar.jpg" uploaded during the run (not by the automation); accepted without opening it | Pass (note) | Confirm adhar.jpg is synthetic — I did not open it |
| 14 | Loan Ops | Document Sharing → customer upload link | Page says "Customer upload links are switched off for now" | Blocked (feature off) | Golden-path steps 6–7 cannot run |
| 15a | Loan Ops | Verifications → Perform verification check without a VERIFICATION_CHECK consent | "No active consent for verification checks" — cannot proceed | Pass (consent gate) | |
| 15b | Loan Ops | Record VERIFICATION_CHECK consent (agency required), then Employment check, Manual review, result VERIFIED | ver_01M9HWMMM2JPXTD82B5W4BJKQ3 recorded, result VERIFIED | Pass | |
| 16 | Loan Ops | Lender cases → New Lender Attempt → P104 Test Lender A, DSA code P104-A, P104 PL A v1 | Attempt #1 created, DRAFT; Submit disabled until package built | Pass | |
| 17a | Loan Ops | Build Package with SHARE_WITH_LENDER consent only for another lender | Refused: "Active SHARE_WITH_LENDER consent for this lender is required" | Pass (consent gate) | |
| 17b | Loan Ops | Record SHARE_WITH_LENDER for P104 Test Lender A, Build Package again | Refused: "Mandatory documents are still outstanding. Still open: Salary slip" | Pass (completeness gate) | |
| 18 | Vaibhav Katkar (second Loan Ops user) | Accept salary slip 3 version 2 | Accepted; "Every required document is accepted, waived or not applicable" | Pass | 12:03 |
| 19 | Loan Ops | Documents step → Save & next | Application Documents pending → Under review (credit review step 3) | Pass | History credits this move to Vaibhav Katkar at 12:03 (it happened automatically when the last document was accepted) |
| 20 | Loan Ops | Credit review → Run lender match (EMIs 0, age 32, pincode 400008, bureau 750) | 2 of 3 lenders eligible: P104 A ₹3,00,000 EMI ₹9,964.30 FOIR 13.29%; P104 B eligible; P104 C not eligible "Pincode not serviced" | Pass | |
| 21 | Loan Ops | Verify & next | System marked the file Ready for submission (every check passed) | Pass | |
| 22a | Loan Ops | Record fee disclosure with proof "Signed fee sheet, PAN ABCDE1234F" | Refused: "no identity or account numbers" | Pass (free-text guard works here) | Shows F-06 is specific to the document review comment |
| 22b | Loan Ops | Record fee disclosure (In person, proof reference) | Recorded: P104 A 12.00%, fee ₹3,000, EMI ₹9,964.30 (RBI 101N disclosure) | Pass | Disclosure date shows "11/12/2026" while consents show "12/11/2026" for the same day — inconsistent date formats |
| 23 | Loan Ops | Build Package → Submit (Portal, ref QA-REF-0001) | Package built and frozen (PACKAGE_READY) → SUBMITTED | Pass | |
| 24 | Loan Ops | Query → Respond to Query | QUERY_RAISED → QUERY_RESPONDED; both recorded | Pass | Application history shows these as "Submitted → Submitted" twice — confusing labels |
| 25 | Loan Ops | Update Status → UNDER_PROCESSING → SANCTIONED | Case SANCTIONED; application rolls up to Sanctioned (step 6 of 7) | Pass | The Update Status list also offers DISBURSED and PARTIALLY_DISBURSED directly — a way around tranche verification (not tried) |
| 26 | Loan Ops | Sanctions → Record Sanction ₹2,80,000, 36 m, 11.5% floating, Repo + 5.0%, fee 1% + GST | Sanction v1 ACTIVE, remaining limit ₹2,80,000 | Pass | Sanction letter "Document ID" is a typed field, no picker |
| 27 | Loan Ops | KFS → Record receipt (e-mail, KFS-P104A-QA-01) | "KFS receipt recorded", shown on sanction | Pass | |
| 28 | Loan Ops | Record Tranche ₹1,40,000, evidence doc_01M9HW66SDH4GRJSGH1D9F0EBH | Tranche #1 RECORDED; Loan Ops sees "SOD Lock — Creator cannot verify" | Pass (maker-checker) | No document slot for a bank advice, so the bank-statement document ID was used as evidence. Code: evidenceDocumentId is z.string() with no existence or ownership check → NEW F-07 |
| 29 | Loan Ops | Check status right after recording the tranche | Application and lender case are already **PARTIALLY_DISBURSED** while the tranche is only RECORDED (not verified) | **Fail** | O-18 reproduced. Root cause: sanctions/service.ts ~515-532 sets the case status and rolls up the application inside recordTranche, not on verification |
| 30 | Branch manager | Sanctions → tranche #1 → Verify → VERIFY (Approve Disbursement) → Submit Decision | Tranche #1 VERIFIED; Verify then disabled; application stays PARTIALLY_DISBURSED (₹1,40,000 of ₹2,80,000) | Pass (SOD-04) | 12:13 |
| 31 | Owner | Commission → Calculate Commission (P104 Test Lender A, tranche trn_01M9HX9GK4KXYDV8ZJTXF3ZG81, basis ₹1,40,000, PL) | Refused: "No active commission plan found for lender lnd_01M8E8MTTZAWATFD186NJX866P" — the only plan for P104 A is DRAFT | **Blocked (setup)** | Approving the plan is a config change (SOD-02) and was not done. UX: the form pre-fills basis ₹50,00,000 and needs the tranche ID typed by hand; the error shows an internal lender ID instead of the name |
| 32 | Owner | Invoices → Accounting export | No invoices exist (none generated without commission) | Blocked (depends on 31) | Export not downloaded |
| 33 | Owner | Payouts → Create Payout Request | "No ELIGIBLE payables found for connector con_001" | Blocked (depends on 31) | Approval would also be blocked by MFA; dialog shows internal ID con_001 |
| 34 | Owner | Home dashboard | Dec 2026: Leads 17, Logins 4, Sanctioned 4, Disbursed 4; funnel row P104 Test Lender A; commission earned ₹0 | Pass | Home took ~8 s to render (blank white page first) |
| 35 | Compliance | Audit events for the run's records | Events present: lead.created ×2, lead.state_changed ×3, lead.reassigned, lead.converted, application.created, application.state_changed ×8, consent.granted ×4, document.upload_requested ×9, document.uploaded ×8, document.reviewed ×7, verification.performed, lender_match.run, application.fee_disclosed, lender_case.create/submit/update_status ×2, sanction.recorded, sanction.kfs_received, disbursement.recorded, disbursement.verified, fraud_check.completed ×2 (system) | Pass | Lender query and response have no lender_case event of their own — they only appear as two "Submitted → Submitted" application state changes. 20 of 31 events on the run's records carry an IP |
| 36 | Compliance | Audit → Seal Chain | "Cryptographic hash chain sealed 76 events" | Pass | |
| 37 | Compliance | Audit → Verify Chain Integrity | "Chain Status: BROKEN_CHAIN" — 973 events, all 973 sealed, sequence #1519–#2971 | **Fail (known O-13)** | Same false alarm as O-13 (verifier treats gaps in the shared seq as breaks); yesterday it showed 897/897 verified |
| 38 | Compliance | Privacy → Data Sharing Inventory → Inspect Manifest | APP-KS8TZFSV → P104 Test Lender A, Lender Submission, Portal, 12:07:23; consent cnst_01M9HWQGMABKDGK1Y2PB1PNFS9; fields: applicant name, amount, product; 6 checklist items; no PAN-like or 12-digit values | Pass | Manifest lists checklist IDs, not document names |


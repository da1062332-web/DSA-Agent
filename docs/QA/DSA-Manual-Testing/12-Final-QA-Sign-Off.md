# 12 — Final QA Sign-Off

Status as of 10 Dec 2026. Counts are generated from the Status column of every test row in documents 01–10. **Not Run** and **Blocked** never count as Pass.

## Dashboard

| Document | Cases | Pass | Fail | Blocked | N/A | Not Run | Pass % of all | Pass % of executed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01-Role-Wise-Login-Testing.md | 156 | 9 | 0 | 36 | 0 | 111 | 5.8% | 100% |
| 02-Role-Wise-RBAC-Permission-Matrix.md | 30 | 24 | 0 | 6 | 0 | 0 | 80.0% | 100% |
| 03-Module-Wise-Functional-Testing.md | 222 | 0 | 0 | 0 | 0 | 222 | 0.0% | — |
| 04-Complete-Button-And-Redirection-Testing.md | 301 | 0 | 0 | 0 | 0 | 301 | 0.0% | — |
| 05-CRUD-Operations-Testing.md | 446 | 0 | 0 | 0 | 0 | 446 | 0.0% | — |
| 06-DSA-End-To-End-Workflow.md | 19 | 12 | 2 | 1 | 0 | 4 | 63.2% | 86% |
| 07-API-And-Security-Testing.md | 628 | 3 | 1 | 0 | 0 | 624 | 0.5% | 75% |
| 08-Forms-Validation-And-Error-Testing.md | 147 | 1 | 0 | 0 | 0 | 146 | 0.7% | 100% |
| 09-Cross-Role-And-Data-Isolation-Testing.md | 47 | 1 | 2 | 0 | 0 | 44 | 2.1% | 33% |
| 10-Browser-Compatibility-And-UI-Testing.md | 44 | 0 | 0 | 0 | 0 | 44 | 0.0% | — |
| **Total** | 2040 | 50 | 5 | 43 | 0 | 1942 | 2.5% | 91% |

## Roles

| Role | Code | Login | Browser run |
| --- | --- | --- | --- |
| Tenant admin | ROLE-TENANT-ADMIN | not assigned in Qloax | Blocked — no user holds this role |
| Owner (DSA owner / Org owner) | ROLE-ORG-OWNER | Qloax Owner | Executed (read-only sweep) |
| Branch manager | ROLE-BRANCH-MGR | Qloax Branch Manager | Executed (read-only sweep) |
| Team manager | ROLE-TEAM-MGR | Qloax Team Manager | Executed (read-only sweep) |
| Relationship manager (RM) | ROLE-RM | rm@qloax.com | Executed (read-only sweep) |
| Telecaller (sales executive) | ROLE-SALES-EXEC | Qloax Telecaller | Executed (read-only sweep) |
| Loan operations | ROLE-LOAN-OPS | loanops@qloax.com | Executed (read-only sweep) |
| Compliance officer | ROLE-COMPLIANCE | compliance@qloax.com | Executed (read-only sweep) |
| Lender policy manager | ROLE-POLICY-MGR | Qloax Lender Policy Manager | Blocked — no login available to the tester |
| Finance executive | ROLE-FINANCE-EXEC | Qloax Finance Executive | Executed (read-only sweep) |
| Platform super admin | ROLE-PLATFORM-SUPERADMIN | superadmin@qloax.com | Executed (read-only sweep) |
| Platform support | ROLE-PLATFORM-SUPPORT | none provisioned | Blocked — no login provisioned |
| Connector (sub-agent DSA) portal login | CONNECTOR | QA Partner One | Not Run — needs the user to sign in |
| Auditor | ROLE-AUDITOR | none | N/A — role does not exist in Qloax |

## Business rules

| Rule | Description | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Owner must not access the Data-Breach Register | Pass | Owner: API 403 and the tab shows no data (10 Dec browser run). Tab and button still visible (F-04) |
| 2 | RM and Telecaller see only own complaints | Not Run | RM session: complaint.read is OWN scope and the RM list is empty, so nothing leaks, but filtering is not proven. Needs a complaint raised by the RM and one by another user (manual write step) |
| 3 | Lenders and Products readable by all staff | Fail | Live roles (GET /v1/roles): Products screen opens only for Owner and Branch manager; Lenders screen is refused to Compliance, Finance executive, Team manager and Telecaller. API returns 200 regardless (F-01). Not changed — needs approval |
| 4 | Compliance can export evidence | Pass | Live grant audit.export_evidence present; export worked in the 10 Dec run (contents: open issue O-14) |
| 5 | Auditor, Org Owner and Tenant Admin keep evidence export | Blocked | Owner: Pass (live grant audit.export_evidence). Tenant admin and Auditor cannot be tested: not assigned in Qloax |
| 6 | audit.seal checked separately for Compliance | Pass | Live grant audit.seal present; sealing worked 10 Dec (CO-1) |
| 7 | RM credit_report.read only for authorised customers | Fail | RM holds credit_report.read (OWN) but gets 404 for its own customer, while Loan operations (BRANCH scope) gets 200 for branch customers — the fault is only in the OWN-scope check (10 Dec browser run): open issue O-01 |

## New findings from this run

| ID | Severity | Finding | Impact | Next step |
| --- | --- | --- | --- | --- |
| F-01 | High | Rule 3 broken in the live tenant: product.read is held only by Owner and Branch manager; lender.read is missing from Compliance, Finance executive, Team manager, Telecaller, RM, Loan ops and Policy manager (the last three still open Lenders via lender_policy.read) | 7 of 9 roles cannot open Products; 4 cannot open Lenders. The API returns 200 for /v1/lenders and /v1/products, so UI and API disagree | Role owner to approve granting lender.read and product.read to all staff roles (migration, like 0185). Not changed |
| F-04 | Low | Owner sees the Data Breaches tab and an enabled "Record a breach" button although every breach API refuses them | No data leaks (403, empty table, access message), but the UI invites an action that will fail | Hide the tab and button without privacy.manage |
| F-05 | Info | Owner and Finance executive roles hold ledger.view (added by migrations 0098/0104) but the code catalogue has no such permission, so /v1/me drops it | No effect today | Remove it or add it to the catalogue |
| F-06 | High | Document review comment accepts PAN/Aadhaar patterns (ReviewDocumentVersionSchema.comment has no freeTextNoS3) | Sensitive identifiers can be stored in free text, against the project data-protection rule | Add freeTextNoS3 to the schema; remove the synthetic test comment on APP-KS8TZFSV |
| F-07 | Medium | Tranche evidence document ID accepts any text, with no check that the document exists or belongs to the application; no bank-advice document type | The evidence check before verification can be satisfied with a made-up value | Validate the document; add a bank-advice / disbursal-receipt type |
| F-08 | Low | Lender case Update Status offers DISBURSED / PARTIALLY_DISBURSED directly | A path around tranche recording and verification | Remove those manual targets or refuse them on the server |
| F-09 | Low | Lender query and response have no lender-case audit event; history shows "Submitted → Submitted" | Weaker audit trail for lender correspondence | Add query events and clear history labels |
| F-10 | Low | Dates shown as 12/11/2026 on some screens and 11/12/2026 on others for the same day | Misread dates | One format everywhere |
| F-02 | Low | 14 list endpoints answer 404 or 422 when called with no filters (e.g. /v1/eligibility, /v1/rate-card, /v1/statements 404; /v1/metrics, /v1/timeline 422) | Expected for endpoints that need parameters; listed so testers don't file them as bugs | None — confirm per endpoint in 07 |
| F-03 | Info | /v1/partner/leads returns 200 with 0 rows for a staff user | No data leak; partner endpoint could refuse staff instead | Optional hardening |

Open issues carried over (O-01, O-08, O-13, O-14, O-17, O-18) are listed in `11-Bug-Report-Template.md`.

## Release recommendation

**Not ready for sign-off.** Read-only role checks are done for 8 of 9 live roles plus Super admin, and they match the permission matrix. A full end-to-end run on 11 Dec (see E2E-RUN-REPORT-2026-12-11.md) passed 37 of 44 steps, from lead to sanction and verified tranche; it reproduced O-18 and O-13 and found F-06 (PAN accepted in document review comments). But only 3 of 7 business rules pass (rule 3 and rule 7 fail, rule 2 is untested, rule 5 is blocked), most functional, CRUD and workflow cases are still Not Run, and High issues O-13, O-14 and F-01 are open.

## Sign-off

| Role | Name | Decision | Date | Signature |
| --- | --- | --- | --- | --- |
| QA lead | | | | |
| Product owner | | | | |
| Tech lead | | | | |
| Compliance | | | | |

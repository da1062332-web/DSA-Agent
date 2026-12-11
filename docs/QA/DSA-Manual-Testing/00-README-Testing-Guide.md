# DSA CRM (Qfinx) — Manual QA Testing Guide

Prepared 10 Dec 2026 from the code on branch `pk` and the hosted Qloax tenant. Every role, screen, button and endpoint in this package was found in the code, not assumed.

## What was discovered

| Item | Count | Source |
| --- | --- | --- |
| Staff roles with a seeded permission set | 9 | `seeds/demo/platform.ts` (ROLES) |
| Other roles and logins | 5 | live tenant, platform realm, connector portal |
| Sidebar screens (routes with an access rule) | 57 | `apps/web/src/shell/access.ts` (NAV_GROUPS) |
| Extra guarded routes | 8 | `access.ts` (EXTRA_ROUTE_RULES) |
| Web routes defined | 89 | `apps/web/src/features/*/routes.tsx` |
| Page files with buttons or tabs | 126 | `apps/web/src/features/**` |
| Labelled buttons found | 316 | page source (`<Button>` labels) |
| Guarded UI actions | 74 | `access.ts` (ACTION_RULES) |
| API operations | 616 | `apps/api/src/modules/**` routers |
| API operations in the OpenAPI file | 637 | `openapi/openapi.yaml` |

## Roles

| Role code | Role | Test login | Permissions (live) | Sidebar screens (live) |
| --- | --- | --- | --- | --- |
| ROLE-TENANT-ADMIN | Tenant admin | not assigned in Qloax | 39 (seed) | 29 (seed) |
| ROLE-ORG-OWNER | Owner (DSA owner / Org owner) | Qloax Owner | 107 | 50 |
| ROLE-BRANCH-MGR | Branch manager | Qloax Branch Manager | 66 | 32 |
| ROLE-TEAM-MGR | Team manager | Qloax Team Manager | 27 | 15 |
| ROLE-RM | Relationship manager (RM) | rm@qloax.com | 34 | 18 |
| ROLE-SALES-EXEC | Telecaller (sales executive) | Qloax Telecaller | 15 | 12 |
| ROLE-LOAN-OPS | Loan operations | loanops@qloax.com | 39 | 18 |
| ROLE-COMPLIANCE | Compliance officer | compliance@qloax.com | 22 | 18 |
| ROLE-POLICY-MGR | Lender policy manager | Qloax Lender Policy Manager | 9 | 8 |
| ROLE-FINANCE-EXEC | Finance executive | Qloax Finance Executive | 22 | 14 |
| ROLE-PLATFORM-SUPERADMIN | Platform super admin | superadmin@qloax.com | — | — |
| ROLE-PLATFORM-SUPPORT | Platform support | none provisioned | — | — |
| CONNECTOR | Connector (sub-agent DSA) portal login | QA Partner One | — | — |
| ROLE-AUDITOR | Auditor | none | — | — |

**How the roles in the brief map to this application**

- *Direct Selling Agent (DSA)*: the DSA is the tenant (the firm, here Qloax). Individual sub-agents are **Connectors**, who use the connector portal.
- *DSA Owner* and *Org Owner*: both are the **Owner** role (`ROLE-ORG-OWNER`).
- *Telecaller*: `ROLE-SALES-EXEC`, shown as Telecaller.
- *Tenant Admin*: `ROLE-TENANT-ADMIN` exists as a template but is not assigned to anyone in Qloax. Its tests are **Blocked** until a user holds it.
- *Auditor*: no Auditor role exists in Qloax. Its tests are **N/A**.

## Documents in this package

| Document | What it covers |
| --- | --- |
| 00-README-Testing-Guide.md | This guide |
| 01-Role-Wise-Login-Testing.md | Login, session and logout per role |
| 02-Role-Wise-RBAC-Permission-Matrix.md | Screen and action access per role; business rules |
| 03-Module-Wise-Functional-Testing.md | Every screen: open, list, search, detail |
| 04-Complete-Button-And-Redirection-Testing.md | Every button found in the code, with expected action and redirect |
| 05-CRUD-Operations-Testing.md | Create, read, update, delete per resource |
| 06-DSA-End-To-End-Workflow.md | Lead to disbursal across roles |
| 07-API-And-Security-Testing.md | API permission, tenant and record checks |
| 08-Forms-Validation-And-Error-Testing.md | Form rules, file rules, errors |
| 09-Cross-Role-And-Data-Isolation-Testing.md | ID manipulation and other users' records |
| 10-Browser-Compatibility-And-UI-Testing.md | Browsers, sizes, UI states |
| 11-Bug-Report-Template.md | How to report a defect |
| 12-Final-QA-Sign-Off.md | Results dashboard and sign-off |
| BROWSER-AUTOMATION-REPORT.md | Which checks were actually executed in a browser |

## How to run the tests

1. Use only the test logins above. Passwords come from the team lead and are never written in these files, screenshots or Git.
2. Use synthetic data only (made-up names, mobiles and files). Never test destructive actions on real customer records.
3. Run documents 01 to 10 in order. Each test case has these fields: Test Case ID, Scenario, Preconditions, Test Steps, Test Data, Expected Result, Actual Result, Status, Evidence and Remarks. Module, Role and Page are given in the heading of each table.
4. Status values: **Not Run**, **Pass**, **Fail**, **Blocked**, **N/A**. Never mark a case Pass without doing it.
5. For every Fail, raise a defect with `11-Bug-Report-Template.md` and attach a screenshot.
6. Record totals in `12-Final-QA-Sign-Off.md`.

## Rules for testers

- A screen the role may not open must show *You do not have permission to access this page*; a record it may not see must show *Not found*.
- Mobile numbers and e-mails must be masked in lists.
- Remove users only through **Admin → Users**, never in the Supabase dashboard.
- Do not change roles or permissions to make a test pass.

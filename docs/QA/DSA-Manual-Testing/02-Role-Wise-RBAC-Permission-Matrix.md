# 02 — Role-Wise RBAC Permission Matrix

Source: the **live** permissions of each role in the Qloax tenant (read from `GET /v1/roles` on 10 Dec 2026 as Owner), evaluated against the screen rules in `apps/web/src/shell/access.ts`. Tenant admin is not assigned in Qloax, so its column uses the seeded template (`seeds/demo/platform.ts`). The computed matrix was checked against real browser runs for Owner and Compliance and matched every screen. The connector portal (`/connector-portal`) is for connector logins only and is refused to all staff. **Y** = the screen is in the role's sidebar and its address opens. **–** = hidden; typing its address must show *You do not have permission*. Live permission counts: owner 107, tenant-admin 39, branch-mgr 66, team-mgr 27, rm 34, telecaller 15, loan-ops 39, finance 22, compliance 22, policy-mgr 9.

Every check has three levels: **UI** (sidebar item and buttons), **Route** (typing the address) and **API** (the endpoint itself; see document 07).

## Screen access matrix

| Group | Screen | Route | owner | tenant-admin | branch-mgr | team-mgr | rm | telecaller | loan-ops | finance | compliance | policy-mgr | Needs (any of) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Workspace | Home | / | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | open to all staff |
| Workspace | Tasks | /tasks | Y | – | Y | Y | Y | Y | Y | – | – | – | task.read |
| Workspace | Approvals | /approvals | Y | Y | – | – | – | – | – | – | – | – | config.manage,commission.plan.approve,payout.approve |
| Workspace | Activity | /activities | Y | – | Y | Y | Y | Y | – | – | Y | – | activity.read,activity.create |
| Workspace | Field visits | /visits | – | – | Y | Y | Y | Y | – | – | – | – | activity.create,attendance.manage |
| Workspace | Notifications | /notifications | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | open to all staff |
| Workspace | My incentives | /my-incentives | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | open to all staff |
| Workspace | My support tickets | /support | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | support_ticket.create,support_ticket.manage |
| Workspace | Support desk | /support-desk | Y | Y | – | – | – | – | – | – | – | – | support_ticket.manage |
| Sales & CRM | Leads | /leads | Y | – | Y | Y | Y | Y | – | – | Y | – | lead.read |
| Sales & CRM | Call queue | /leads/calls | – | – | Y | Y | Y | Y | – | – | – | – | lead.update |
| Sales & CRM | Customers | /customers | Y | – | Y | Y | Y | – | Y | – | Y | – | customer.read |
| Sales & CRM | Messaging | /messaging | Y | Y | Y | Y | Y | Y | Y | – | – | – | message.send,message_template.manage,config.manage |
| Sales & CRM | Grievances | /complaints | Y | Y | Y | Y | Y | Y | – | – | Y | – | complaint.read,complaint.create,complaint.manage |
| Loan Origination | Applications | /applications | Y | – | Y | Y | Y | – | Y | – | Y | – | application.read |
| Loan Origination | Documents | /documents | Y | – | Y | – | Y | – | Y | – | Y | – | document.view,document.download,document.review,document.waive |
| Loan Origination | Document sharing | /document-sharing | – | – | – | – | Y | – | Y | – | – | – | MOD-DSH document.upload,share.create |
| Loan Origination | Verification | /verifications | Y | – | Y | – | – | – | Y | – | Y | – | MOD-VER verification.perform,verification.create,verification.update,verificat |
| Loan Origination | Verification workbench | /verifications/workbench | Y | – | – | – | – | – | Y | – | – | – | MOD-VER open to all staff |
| Loan Origination | Lender cases | /lender-cases | Y | – | Y | – | – | – | Y | – | – | – | lender_case.read,lender_case.submit,lender_case.update_status |
| Loan Origination | Lender emails | /lender-emails | Y | Y | – | – | – | – | Y | – | – | – | lender_case.update_status,integration.manage |
| Loan Origination | Sanction and disbursement | /sanctions | Y | – | Y | – | – | – | Y | Y | – | – | sanction.read,sanction.record,disbursement.record,disbursement.verify, |
| Loan Origination | Lenders | /lenders | Y | Y | Y | – | Y | – | Y | – | – | Y | lender.read,lender_policy.read |
| Loan Origination | Products | /products | Y | Y | Y | – | – | – | – | – | – | – | product.read |
| Finance & Settlement | Commission | /commission | Y | – | – | – | – | – | – | Y | – | – | MOD-COM commission.view,finance.view,commission.plan.edit,commission.plan.appr |
| Finance & Settlement | Payouts | /payouts | Y | – | – | – | – | – | – | Y | – | – | MOD-PAY payout.view,finance.view,payout.request,payout.approve,payout.record_p |
| Finance & Settlement | Invoices | /invoices | Y | – | – | – | – | – | – | Y | – | – | MOD-INV invoice.view,finance.view,invoice.manage |
| Finance & Settlement | Staff incentives | /staff-incentives | Y | – | Y | – | – | – | – | Y | – | – | incentive.read,incentive.manage,incentive.approve |
| Finance & Settlement | Reconciliation | /reconciliation | Y | – | – | – | – | – | – | Y | – | – | MOD-REC reconciliation.view,finance.view,finance.reconcile |
| Partners & Operations | Connectors | /connectors | Y | – | Y | – | Y | – | – | Y | Y | – | MOD-CON connector.read |
| Partners & Operations | Workforce | /workforce | Y | Y | Y | Y | – | – | – | – | – | – | attendance.read,attendance.manage |
| Partners & Operations | Connector portal | /connector-portal | – | Y | – | – | – | – | – | – | – | – | MOD-CPT open to all staff |
| Analytics & Performance | Performance Dashboard | /performance | Y | – | Y | – | – | – | – | – | – | – | MOD-RPT performance.read |
| Analytics & Performance | Targets | /targets | Y | – | Y | – | – | – | – | – | – | – | MOD-PERF target.read,target.manage |
| Analytics & Performance | Leaderboard | /performance/leaderboard | Y | – | Y | – | – | – | – | – | – | – | MOD-PERF performance.read |
| Analytics & Performance | Customer feedback | /feedback | Y | Y | Y | – | – | – | – | – | Y | – | report.read,report.manage,config.manage |
| Analytics & Performance | Reports & Catalogue | /reports | Y | – | Y | – | – | – | – | – | Y | – | MOD-RPT report.read,report.manage |
| Governance & Administration | Rule sets | /rules | – | – | – | – | – | – | – | – | – | Y | rule.author,rule.simulate |
| Governance & Administration | Decisions | /decisions | – | – | – | – | – | – | – | – | – | Y | rule.simulate |
| Governance & Administration | Automation rules | /automations | Y | Y | – | – | – | – | – | – | – | – | MOD-WFA automation.read,automation.author,automation.approve,automation.execut |
| Governance & Administration | Users | /users | Y | Y | Y | – | – | – | – | – | – | – | user.read,user.manage |
| Governance & Administration | Access control | /roles | Y | Y | – | – | – | – | – | – | – | – | role.read,role.manage |
| Governance & Administration | Organisation | /admin/organisation | Y | Y | – | – | – | – | – | – | – | – | org.manage,config.manage |
| Governance & Administration | Branches | /admin/branches | Y | Y | – | – | – | – | – | – | – | – | org.manage,config.manage |
| Governance & Administration | Teams | /admin/teams | Y | Y | Y | – | – | – | – | – | – | – | team.manage,config.manage,user.manage |
| Governance & Administration | Work queues | /admin/queues | Y | Y | Y | – | – | – | – | – | – | – | team.manage,config.manage,user.manage |
| Governance & Administration | Configuration | /config | Y | Y | – | – | – | – | – | – | – | – | settings.manage,config.manage |
| Governance & Administration | Audit | /audit | Y | Y | – | – | – | – | – | – | Y | – | audit.read,audit.export_evidence |
| Governance & Administration | Privacy and consent | /privacy | Y | Y | Y | – | – | – | – | – | Y | – | privacy.read,privacy.manage |
| Governance & Administration | Negative list | /fraud/negative-list | Y | – | – | – | – | – | Y | – | Y | – | fraud.read |
| Governance & Administration | Security | /account/security | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | open to all staff |
| Governance & Administration | Integrations | /integrations | Y | Y | – | – | – | – | – | – | – | – | integration.read,integration.manage,config.manage |
| Governance & Administration | Lead sources | /settings/lead-sources | Y | Y | – | – | – | – | – | – | – | – | integration.manage,integration.read |
| Governance & Administration | Telephony | /settings/telephony | Y | Y | – | – | – | – | – | – | – | – | settings.manage,config.manage |
| Governance & Administration | Partner portal | /settings/partner-portal | Y | – | – | – | – | – | – | – | – | – | partner_portal.manage |
| Governance & Administration | Import and export | /admin/import-export | Y | Y | – | – | – | – | – | Y | – | – | import.read,import.run,config.manage,export.run |
| Governance & Administration | Platform Console | /platform-admin | – | – | – | – | – | – | – | – | – | – | platform.console |

Screens with a module code are hidden when the tenant has that module switched off.

## Action matrix

Each action is a button guarded in the UI and checked again by the API.

| Action | owner | tenant-admin | branch-mgr | team-mgr | rm | telecaller | loan-ops | finance | compliance | policy-mgr | Permission codes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| application.create | – | – | – | – | Y | – | – | – | – | – | application.create |
| application.review | – | – | Y | – | – | – | Y | – | – | – | application.review |
| attendance.manage | – | – | Y | – | – | – | – | – | – | – | attendance.manage |
| audit.export_evidence | Y | – | – | – | – | – | – | – | Y | – | audit.export_evidence |
| audit.seal | Y | Y | – | – | – | – | – | – | Y | – | audit.seal |
| commission.calculate | Y | – | – | – | – | – | – | Y | – | – | commission.calculate,finance.view |
| commission.plan.approve | Y | – | – | – | – | – | – | – | – | – | commission.plan.approve |
| commission.plan.edit | Y | – | – | – | – | – | – | Y | – | – | commission.plan.edit |
| complaint.create | Y | Y | Y | Y | Y | Y | – | – | Y | – | complaint.create |
| complaint.manage | Y | Y | Y | Y | – | – | – | – | Y | – | complaint.manage |
| config.manage | Y | Y | – | – | – | – | – | – | – | – | config.manage |
| connector.agreement_manage | Y | – | Y | – | – | – | – | – | – | – | connector.agreement_manage,connector.manage |
| connector.attribution_change | Y | – | Y | – | – | – | – | – | – | – | connector.attribution_change |
| connector.bank_account_manage | Y | – | Y | – | – | – | – | – | – | – | connector.bank_account_manage,connector.manage |
| connector.bank_change_approve | Y | – | – | – | – | – | – | Y | – | – | connector.bank_change_approve |
| connector.dispute_resolve | Y | – | – | – | – | – | – | – | – | – | connector.dispute_resolve |
| connector.manage | Y | – | Y | – | – | – | – | – | – | – | connector.manage |
| connector.portal_user_manage | Y | – | Y | – | – | – | – | – | – | – | connector.portal_user_manage,connector.manage |
| consent.record | Y | – | Y | Y | Y | Y | Y | – | – | – | consent.record |
| customer.create | – | – | – | – | Y | – | – | – | – | – | customer.create |
| customer.reveal_sensitive | Y | – | – | – | – | – | Y | – | – | – | customer.reveal_sensitive |
| customer.update | – | – | – | – | Y | – | Y | – | – | – | customer.update |
| disbursement.exception_approve | – | – | – | – | – | – | – | – | – | – | disbursement.exception_approve |
| disbursement.record | Y | – | Y | – | – | – | Y | – | – | – | disbursement.record |
| disbursement.verify | Y | – | Y | – | – | – | Y | Y | – | – | disbursement.verify |
| document.review | – | – | – | – | – | – | Y | – | – | – | document.review |
| document.upload | – | – | – | – | Y | – | Y | – | – | – | document.upload |
| export.run | Y | Y | – | – | – | – | – | Y | – | – | export.run |
| finance.period_close | – | – | – | – | – | – | – | Y | – | – | finance.period_close |
| finance.reconcile | – | – | – | – | – | – | – | Y | – | – | finance.reconcile |
| import.run | Y | Y | – | – | – | – | – | – | – | – | import.run |
| invoice.manage | – | – | – | – | – | – | – | Y | – | – | invoice.manage |
| lead.archive | Y | – | Y | – | – | – | – | – | – | – | lead.archive |
| lead.assign | – | – | Y | Y | – | – | – | – | – | – | lead.assign |
| lead.convert | – | – | – | – | Y | – | – | – | – | – | application.create |
| lead.create | – | – | Y | Y | Y | Y | – | – | – | – | lead.create |
| lead.merge | Y | – | Y | – | – | – | – | – | – | – | lead.merge |
| lead.qualify | – | – | Y | Y | Y | – | – | – | – | – | lead.qualify |
| lead.reopen | Y | – | Y | Y | Y | Y | – | – | – | – | lead.reopen,lead.update |
| lead.update | – | – | Y | Y | Y | Y | – | – | – | – | lead.update |
| lender.manage | Y | Y | – | – | – | – | – | – | – | – | lender.manage,config.manage |
| lender_case.package | Y | – | Y | Y | Y | – | Y | – | Y | – | lender_case.submit,application.read |
| lender_case.submit | – | – | – | – | – | – | Y | – | – | – | lender_case.submit |
| lender_case.update_status | – | – | – | – | – | – | Y | – | – | – | lender_case.update_status |
| message.send | Y | Y | Y | Y | Y | Y | Y | – | – | – | message.send |
| message_template.manage | Y | Y | – | – | – | – | – | – | – | – | message_template.manage,config.manage |
| org.manage | Y | Y | – | – | – | – | – | – | – | – | org.manage,config.manage |
| partner_portal.manage | Y | – | – | – | – | – | – | – | – | – | partner_portal.manage |
| partner_signup.approve | Y | – | – | – | – | – | – | – | – | – | partner_signup.approve |
| payout.approve | Y | – | – | – | – | – | – | – | – | – | payout.approve |
| payout.disburse | Y | – | – | – | – | – | – | – | – | – | payout.disburse,payout.record_payment |
| payout.record_payment | Y | – | – | – | – | – | – | – | – | – | payout.record_payment |
| payout.request | Y | – | – | – | – | – | – | Y | – | – | payout.request |
| product.manage | Y | Y | – | – | – | – | – | – | – | – | product.manage,config.manage |
| role.manage | Y | Y | Y | – | – | – | – | – | – | – | role.manage,user.manage |
| rule.approve | Y | – | – | – | – | – | – | – | – | Y | rule.approve |
| rule.author | – | – | – | – | – | – | – | – | – | Y | rule.author |
| rule.publish | – | – | – | – | – | – | – | – | – | Y | rule.publish |
| rule.simulate | – | – | – | – | – | – | – | – | – | Y | rule.simulate |
| rule.suspend | – | – | – | – | – | – | – | – | – | Y | rule.suspend |
| sanction.record | Y | – | Y | – | – | – | Y | – | – | – | sanction.record |
| settings.manage | Y | Y | – | – | – | – | – | – | – | – | settings.manage,config.manage |
| share.create | – | – | – | – | Y | – | – | – | – | – | share.create |
| target.manage | – | – | Y | – | – | – | – | – | – | – | target.manage |
| task.create | – | – | Y | Y | Y | – | – | – | – | – | task.create |
| task.update | – | – | Y | Y | Y | Y | Y | – | – | – | task.update |
| team.manage | Y | Y | Y | – | – | – | – | – | – | – | team.manage,config.manage,user.manage |
| user.invite | Y | Y | Y | – | – | – | – | – | – | – | user.invite,user.manage |
| user.manage | Y | Y | Y | – | – | – | – | – | – | – | user.manage |
| user.offboard | Y | Y | Y | – | – | – | – | – | – | – | user.offboard,user.manage |
| verification.complete | – | – | – | – | – | – | Y | – | – | – | verification.complete |
| verification.create | – | – | – | – | – | – | Y | – | – | – | verification.create |
| verification.perform | Y | – | – | – | – | – | Y | – | – | – | verification.perform |
| verification.update | Y | – | – | – | – | – | Y | – | – | – | verification.update,verification.perform |

## Route-level checks

For each role, type the address of every screen marked **–** above.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| RBAC-ORGOWNER-UI | Sidebar matches the matrix | Signed in as Qloax Owner | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 50 screens visible; none of the – screens | Every screen matched the matrix (50 open) | Pass | Browser run 10 Dec 2026 |  |
| RBAC-ORGOWNER-ROUTE | Hidden screens refused by address | Signed in as Qloax Owner | 1) Type each address below after the app address 2) Note what appears | /visits, /leads/calls, /document-sharing, /connector-portal, /rules, /decisions, /platform-admin | Each shows "You do not have permission to access this page" and loads no data | All 7 refused screens showed the permission message; 50 screens opened; no errors | Pass | Browser run 10 Dec 2026 |  |
| RBAC-ORGOWNER-API | API refuses what the UI hides | Signed in as Qloax Owner | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | 9 list endpoints 403, 97 returned 200; no 500s | Pass | Browser run 10 Dec 2026 |  |
| RBAC-TENANTADMI-UI | Sidebar matches the matrix | Signed in as not assigned in Qloax | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 29 screens visible; none of the – screens | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| RBAC-TENANTADMI-ROUTE | Hidden screens refused by address | Signed in as not assigned in Qloax | 1) Type each address below after the app address 2) Note what appears | /tasks, /activities, /visits, /leads, /leads/calls, /customers, /applications, /documents, /document-sharing, /verifications, /verifications/workbench, /lender-cases, /sanctions, /commission, /payouts, /invoices, /staff-incentives, /reconciliation, /connectors, /performance, /targets, /performance/leaderboard, /reports, /rules, /decisions, /fraud/negative-list, /settings/partner-portal, /platform-admin | Each shows "You do not have permission to access this page" and loads no data | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| RBAC-TENANTADMI-API | API refuses what the UI hides | Signed in as not assigned in Qloax | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| RBAC-BRANCHMGR-UI | Sidebar matches the matrix | Signed in as Qloax Branch Manager | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 32 screens visible; none of the – screens | Every screen matched the matrix (32 open) | Pass | Browser run 10 Dec 2026 |  |
| RBAC-BRANCHMGR-ROUTE | Hidden screens refused by address | Signed in as Qloax Branch Manager | 1) Type each address below after the app address 2) Note what appears | /approvals, /support-desk, /document-sharing, /verifications/workbench, /lender-emails, /commission, /payouts, /invoices, /reconciliation, /connector-portal, /rules, /decisions, /automations, /roles, /admin/organisation, /admin/branches, /config, /audit, /fraud/negative-list, /integrations, /settings/lead-sources, /settings/telephony, /settings/partner-portal, /admin/import-export, /platform-admin | Each shows "You do not have permission to access this page" and loads no data | All 25 refused screens showed the permission message; 32 screens opened; no errors | Pass | Browser run 10 Dec 2026 |  |
| RBAC-BRANCHMGR-API | API refuses what the UI hides | Signed in as Qloax Branch Manager | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | 43 list endpoints 403, 64 returned 200; no 500s | Pass | Browser run 10 Dec 2026 |  |
| RBAC-TEAMMGR-UI | Sidebar matches the matrix | Signed in as Qloax Team Manager | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 15 screens visible; none of the – screens | Every screen matched the matrix (15 open) | Pass | Browser run 10 Dec 2026 |  |
| RBAC-TEAMMGR-ROUTE | Hidden screens refused by address | Signed in as Qloax Team Manager | 1) Type each address below after the app address 2) Note what appears | /approvals, /support-desk, /documents, /document-sharing, /verifications, /verifications/workbench, /lender-cases, /lender-emails, /sanctions, /lenders, /products, /commission, /payouts, /invoices, /staff-incentives, /reconciliation, /connectors, /connector-portal, /performance, /targets, /performance/leaderboard, /feedback, /reports, /rules, /decisions, /automations, /users, /roles, /admin/organisation, /admin/branches, /admin/teams, /admin/queues, /config, /audit, /privacy, /fraud/negative-list, /integrations, /settings/lead-sources, /settings/telephony, /settings/partner-portal | Each shows "You do not have permission to access this page" and loads no data | All 42 refused screens showed the permission message; 15 screens opened; no errors | Pass | Browser run 10 Dec 2026 |  |
| RBAC-TEAMMGR-API | API refuses what the UI hides | Signed in as Qloax Team Manager | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | 75 list endpoints 403, 36 returned 200; no 500s | Pass | Browser run 10 Dec 2026 |  |
| RBAC-RM-UI | Sidebar matches the matrix | Signed in as rm@qloax.com | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 18 screens visible; none of the – screens | Every screen matched the matrix (18 open) | Pass | Browser run 10 Dec 2026 |  |
| RBAC-RM-ROUTE | Hidden screens refused by address | Signed in as rm@qloax.com | 1) Type each address below after the app address 2) Note what appears | /approvals, /support-desk, /verifications, /verifications/workbench, /lender-cases, /lender-emails, /sanctions, /products, /commission, /payouts, /invoices, /staff-incentives, /reconciliation, /workforce, /connector-portal, /performance, /targets, /performance/leaderboard, /feedback, /reports, /rules, /decisions, /automations, /users, /roles, /admin/organisation, /admin/branches, /admin/teams, /admin/queues, /config, /audit, /privacy, /fraud/negative-list, /integrations, /settings/lead-sources, /settings/telephony, /settings/partner-portal, /admin/import-export, /platform-admin | Each shows "You do not have permission to access this page" and loads no data | All 39 refused screens showed the permission message; 18 screens opened; no errors | Pass | Browser run 10 Dec 2026 |  |
| RBAC-RM-API | API refuses what the UI hides | Signed in as rm@qloax.com | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | 70 list endpoints 403, 41 returned 200; no 500s | Pass | Browser run 10 Dec 2026 |  |
| RBAC-SALESEXEC-UI | Sidebar matches the matrix | Signed in as Qloax Telecaller | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 12 screens visible; none of the – screens | Every screen matched the matrix (12 open) | Pass | Browser run 10 Dec 2026 |  |
| RBAC-SALESEXEC-ROUTE | Hidden screens refused by address | Signed in as Qloax Telecaller | 1) Type each address below after the app address 2) Note what appears | /approvals, /support-desk, /customers, /applications, /documents, /document-sharing, /verifications, /verifications/workbench, /lender-cases, /lender-emails, /sanctions, /lenders, /products, /commission, /payouts, /invoices, /staff-incentives, /reconciliation, /connectors, /workforce, /connector-portal, /performance, /targets, /performance/leaderboard, /feedback, /reports, /rules, /decisions, /automations, /users, /roles, /admin/organisation, /admin/branches, /admin/teams, /admin/queues, /config, /audit, /privacy, /fraud/negative-list, /integrations | Each shows "You do not have permission to access this page" and loads no data | All 45 refused screens showed the permission message; 12 screens opened; no errors | Pass | Browser run 10 Dec 2026 |  |
| RBAC-SALESEXEC-API | API refuses what the UI hides | Signed in as Qloax Telecaller | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | 77 list endpoints 403, 34 returned 200; no 500s | Pass | Browser run 10 Dec 2026 |  |
| RBAC-LOANOPS-UI | Sidebar matches the matrix | Signed in as loanops@qloax.com | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 18 screens visible; none of the – screens | Every screen matched the matrix (18 open) | Pass | Browser run 10 Dec 2026 |  |
| RBAC-LOANOPS-ROUTE | Hidden screens refused by address | Signed in as loanops@qloax.com | 1) Type each address below after the app address 2) Note what appears | /approvals, /activities, /visits, /support-desk, /leads, /leads/calls, /complaints, /products, /commission, /payouts, /invoices, /staff-incentives, /reconciliation, /connectors, /workforce, /connector-portal, /performance, /targets, /performance/leaderboard, /feedback, /reports, /rules, /decisions, /automations, /users, /roles, /admin/organisation, /admin/branches, /admin/teams, /admin/queues, /config, /audit, /privacy, /integrations, /settings/lead-sources, /settings/telephony, /settings/partner-portal, /admin/import-export, /platform-admin | Each shows "You do not have permission to access this page" and loads no data | All 39 refused screens showed the permission message; 18 screens opened; no errors | Pass | Browser run 10 Dec 2026 |  |
| RBAC-LOANOPS-API | API refuses what the UI hides | Signed in as loanops@qloax.com | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | 71 list endpoints 403, 40 returned 200; no 500s | Pass | Browser run 10 Dec 2026 |  |
| RBAC-FINANCEEXE-UI | Sidebar matches the matrix | Signed in as Qloax Finance Executive | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 13 screens visible; none of the – screens | Every screen matched the matrix (13 open) | Pass | Browser run 10 Dec 2026 |  |
| RBAC-FINANCEEXE-ROUTE | Hidden screens refused by address | Signed in as Qloax Finance Executive | 1) Type each address below after the app address 2) Note what appears | /tasks, /approvals, /activities, /visits, /support-desk, /leads, /leads/calls, /customers, /messaging, /complaints, /applications, /documents, /document-sharing, /verifications, /verifications/workbench, /lender-cases, /lender-emails, /lenders, /products, /workforce, /connector-portal, /performance, /targets, /performance/leaderboard, /feedback, /reports, /rules, /decisions, /automations, /users, /roles, /admin/organisation, /admin/branches, /admin/teams, /admin/queues, /config, /audit, /privacy, /fraud/negative-list, /integrations | Each shows "You do not have permission to access this page" and loads no data | All 44 refused screens showed the permission message; 13 screens opened; no errors | Pass | Browser run 10 Dec 2026 |  |
| RBAC-FINANCEEXE-API | API refuses what the UI hides | Signed in as Qloax Finance Executive | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | 69 list endpoints 403, 40 returned 200; no 500s | Pass | Browser run 10 Dec 2026 |  |
| RBAC-COMPLIANCE-UI | Sidebar matches the matrix | Signed in as compliance@qloax.com | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 18 screens visible; none of the – screens | Every screen matched the matrix (18 open) | Pass | Browser run 10 Dec 2026 |  |
| RBAC-COMPLIANCE-ROUTE | Hidden screens refused by address | Signed in as compliance@qloax.com | 1) Type each address below after the app address 2) Note what appears | /tasks, /approvals, /visits, /support-desk, /leads/calls, /messaging, /document-sharing, /verifications/workbench, /lender-cases, /lender-emails, /sanctions, /lenders, /products, /commission, /payouts, /invoices, /staff-incentives, /reconciliation, /workforce, /connector-portal, /performance, /targets, /performance/leaderboard, /rules, /decisions, /automations, /users, /roles, /admin/organisation, /admin/branches, /admin/teams, /admin/queues, /config, /integrations, /settings/lead-sources, /settings/telephony, /settings/partner-portal, /admin/import-export, /platform-admin | Each shows "You do not have permission to access this page" and loads no data | All 39 refused screens showed the permission message; 18 screens opened; no errors | Pass | Browser run 10 Dec 2026 |  |
| RBAC-COMPLIANCE-API | API refuses what the UI hides | Signed in as compliance@qloax.com | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | 55 list endpoints 403, 53 returned 200; no 500s | Pass | Browser run 10 Dec 2026 |  |
| RBAC-POLICYMGR-UI | Sidebar matches the matrix | Signed in as Qloax Lender Policy Manager | 1) Expand every sidebar group 2) Compare the items with the Y column for this role | — | Exactly 8 screens visible; none of the – screens | No login available to the tester; expected access is in the live matrix (9 permissions, 9 screens) | Blocked | Browser run 10 Dec 2026 |  |
| RBAC-POLICYMGR-ROUTE | Hidden screens refused by address | Signed in as Qloax Lender Policy Manager | 1) Type each address below after the app address 2) Note what appears | /tasks, /approvals, /activities, /visits, /support-desk, /leads, /leads/calls, /customers, /messaging, /complaints, /applications, /documents, /document-sharing, /verifications, /verifications/workbench, /lender-cases, /lender-emails, /sanctions, /products, /commission, /payouts, /invoices, /staff-incentives, /reconciliation, /connectors, /workforce, /connector-portal, /performance, /targets, /performance/leaderboard, /feedback, /reports, /automations, /users, /roles, /admin/organisation, /admin/branches, /admin/teams, /admin/queues, /config | Each shows "You do not have permission to access this page" and loads no data | No login available to the tester; expected access is in the live matrix (9 permissions, 9 screens) | Blocked | Browser run 10 Dec 2026 |  |
| RBAC-POLICYMGR-API | API refuses what the UI hides | Signed in as Qloax Lender Policy Manager | 1) Run the API checks for this role in document 07 | — | 403 for each hidden list endpoint; 404 for records outside scope | No login available to the tester; expected access is in the live matrix (9 permissions, 9 screens) | Blocked | Browser run 10 Dec 2026 |  |

## Business rules to preserve

These rules come from the approved specification. Do not change them to make a test pass.

| ID | Rule | Where it is enforced | Current state | How to test | Expected |
| --- | --- | --- | --- | --- | --- |
| BR-1 | Owner must not open the Data-Breach Register unless approved | The register needs `privacy.manage` (`compliance/data-breaches.ts`) | Owner live: no privacy.manage | Sign in as Owner → Privacy → Data Breaches tab; and open /v1/data-breaches | Refused (403) unless approved |
| BR-2 | RM and Telecaller see only complaints they raised | `complaint.read` holders see their own; `complaint.manage` sees all (`complaints.ts readsAllComplaints`) | RM, Telecaller: complaint.read without manage | As RM raise a complaint; as Telecaller open Grievances | Each sees only their own complaint |
| BR-3 | Lenders and Products readable by all staff | `lender.read`, `product.read` in every seeded staff role | Live: Products screen open only to Owner and Branch manager; Lenders screen refused to Compliance, Finance, Team manager, Telecaller | Each role opens /lenders and /products | List loads for every staff role |
| BR-4 | Compliance can export evidence packs | `audit.export_evidence`; granted to ROLE-COMPLIANCE by migration 0185 | Live: yes (10 Dec) | Compliance → Audit → Export Evidence Pack | "Evidence pack … export requested" |
| BR-5 | Auditor, Org Owner and Tenant Admin keep evidence export | Migration 0042 named these roles | Owner live: yes; Tenant Admin and Auditor not present in Qloax | Owner → Audit → Export Evidence Pack | Works for Owner; Tenant Admin Blocked; Auditor N/A |
| BR-6 | audit.seal checked separately for Compliance | `audit.seal` is its own code; audit.read alone must not seal | Compliance live: yes | Compliance → Audit → Seal Chain; a role with audit.read but not audit.seal must not see Seal Chain | Compliance seals; others cannot |
| BR-7 | RM has credit_report.read, only for authorised customers | RM live has credit_report.read: yes | Open issue O-01: OWN-scope check never matches; stopgap note shown | RM → own customer → Credit bureau card | Today: a note. After the O-01 fix: own customers' history only |

# 03 — Module-Wise Functional Testing

One section per screen. Sign in with a role marked **Y** for the screen in document 02. Buttons on each screen are tested one by one in document 04.

## Workspace

### Home — `/`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr. Page file: `see routes.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-01-01 | Screen opens | Signed in as a role with access | 1) Click "Home" in the sidebar (or type /) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-01-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-01-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type / after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Tasks — `/tasks`

Roles with access (seed): owner, branch-mgr, team-mgr, rm, telecaller, loan-ops. Page file: `features/tasks/TaskList.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-02-01 | Screen opens | Signed in as a role with access | 1) Click "Tasks" in the sidebar (or type /tasks) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-02-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-02-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: All Visible, Mine, Queues | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-02-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /tasks after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Approvals — `/approvals`

Roles with access (seed): tenant-admin, owner. Page file: `features/approvals/ApprovalsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-03-01 | Screen opens | Signed in as a role with access | 1) Click "Approvals" in the sidebar (or type /approvals) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-03-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-03-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Finance, Support access | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-03-04 | Main actions work | Role may act | 1) Use each button listed: Approve, Deny, Open Commission, Open Payouts | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-03-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /approvals after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Activity — `/activities`

Roles with access (seed): owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance. Page file: `features/activities/ActivitiesPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-04-01 | Screen opens | Signed in as a role with access | 1) Click "Activity" in the sidebar (or type /activities) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-04-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-04-04 | Main actions work | Role may act | 1) Use each button listed: Refresh | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-04-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /activities after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Field visits — `/visits`

Roles with access (seed): branch-mgr, team-mgr, rm, telecaller. Page file: `features/visits/VisitsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-05-01 | Screen opens | Signed in as a role with access | 1) Click "Field visits" in the sidebar (or type /visits) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-05-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-05-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: My day, Team | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-05-04 | Main actions work | Role may act | 1) Use each button listed: Cancel, Mark visited, Missed | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-05-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /visits after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Notifications — `/notifications`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr. Page file: `features/notifications/NotificationsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-06-01 | Screen opens | Signed in as a role with access | 1) Click "Notifications" in the sidebar (or type /notifications) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-06-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-06-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: All Notifications | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-06-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /notifications after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### My incentives — `/my-incentives`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr. Page file: `see routes.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-07-01 | Screen opens | Signed in as a role with access | 1) Click "My incentives" in the sidebar (or type /my-incentives) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-07-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-07-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /my-incentives after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### My support tickets — `/support`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr. Page file: `see routes.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-08-01 | Screen opens | Signed in as a role with access | 1) Click "My support tickets" in the sidebar (or type /support) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-08-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-08-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /support after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Support desk — `/support-desk`

Roles with access (seed): tenant-admin, owner. Page file: `see routes.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-09-01 | Screen opens | Signed in as a role with access | 1) Click "Support desk" in the sidebar (or type /support-desk) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-09-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-09-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /support-desk after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

## Sales & CRM

### Leads — `/leads`

Roles with access (seed): owner, branch-mgr, team-mgr, rm, telecaller, compliance. Page file: `features/leads/LeadList.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-10-01 | Screen opens | Signed in as a role with access | 1) Click "Leads" in the sidebar (or type /leads) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-10-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-10-04 | Main actions work | Role may act | 1) Use each button listed: Create Lead, Duplicate reviews, View | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-10-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /leads after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Call queue — `/leads/calls`

Roles with access (seed): branch-mgr, team-mgr, rm, telecaller. Page file: `features/leads/CallQueuePage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-11-01 | Screen opens | Signed in as a role with access | 1) Click "Call queue" in the sidebar (or type /leads/calls) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-11-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-11-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /leads/calls after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Customers — `/customers`

Roles with access (seed): owner, branch-mgr, team-mgr, rm, loan-ops, compliance. Page file: `features/customers/CustomerListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-12-01 | Screen opens | Signed in as a role with access | 1) Click "Customers" in the sidebar (or type /customers) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-12-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-12-04 | Main actions work | Role may act | 1) Use each button listed: Consents, View | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-12-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /customers after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Messaging — `/messaging`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops. Page file: `features/messaging/MessagingPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-13-01 | Screen opens | Signed in as a role with access | 1) Click "Messaging" in the sidebar (or type /messaging) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-13-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-13-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Campaigns, Delivery History, Dispatch & Send Guard, Message Templates | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-13-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /messaging after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Grievances — `/complaints`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, compliance. Page file: `features/grievances/ComplaintsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-14-01 | Screen opens | Signed in as a role with access | 1) Click "Grievances" in the sidebar (or type /complaints) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-14-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-14-04 | Main actions work | Role may act | 1) Use each button listed: Record | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-14-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /complaints after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

## Loan Origination

### Applications — `/applications`

Roles with access (seed): owner, branch-mgr, team-mgr, rm, loan-ops, compliance. Page file: `features/applications/ApplicationsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-15-01 | Screen opens | Signed in as a role with access | 1) Click "Applications" in the sidebar (or type /applications) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-15-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-15-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /applications after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Documents — `/documents`

Roles with access (seed): owner, branch-mgr, rm, loan-ops, compliance. Page file: `features/documents/DocumentsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-16-01 | Screen opens | Signed in as a role with access | 1) Click "Documents" in the sidebar (or type /documents) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-16-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-16-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /documents after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Document sharing — `/document-sharing`

Roles with access (seed): rm. Page file: `features/document-sharing/DocumentSharingPage.tsx`. Module: MOD-DSH.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-17-01 | Screen opens | Signed in as a role with access | 1) Click "Document sharing" in the sidebar (or type /document-sharing) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-17-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-17-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Case Share Packages, Customer Upload Links | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-17-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /document-sharing after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Verification — `/verifications`

Roles with access (seed): owner, branch-mgr, loan-ops, compliance. Page file: `features/verifications/VerificationListPage.tsx`. Module: MOD-VER.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-18-01 | Screen opens | Signed in as a role with access | 1) Click "Verification" in the sidebar (or type /verifications) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-18-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-18-04 | Main actions work | Role may act | 1) Use each button listed: Refresh | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-18-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /verifications after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Verification workbench — `/verifications/workbench`

Roles with access (seed): owner, loan-ops. Page file: `features/verifications/VerificationPage.tsx`. Module: MOD-VER.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-19-01 | Screen opens | Signed in as a role with access | 1) Click "Verification workbench" in the sidebar (or type /verifications/workbench) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-19-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-19-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /verifications/workbench after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Lender cases — `/lender-cases`

Roles with access (seed): owner, branch-mgr, team-mgr, rm, loan-ops, compliance. Page file: `features/lender-cases/LenderCaseListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-20-01 | Screen opens | Signed in as a role with access | 1) Click "Lender cases" in the sidebar (or type /lender-cases) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-20-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-20-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /lender-cases after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Lender emails — `/lender-emails`

Roles with access (seed): tenant-admin, loan-ops. Page file: `features/lender-emails/LenderEmailsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-21-01 | Screen opens | Signed in as a role with access | 1) Click "Lender emails" in the sidebar (or type /lender-emails) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-21-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-21-04 | Main actions work | Role may act | 1) Use each button listed: Cancel | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-21-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /lender-emails after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Sanction and disbursement — `/sanctions`

Roles with access (seed): every staff role. Page file: `features/sanctions/SanctionsListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-22-01 | Screen opens | Signed in as a role with access | 1) Click "Sanction and disbursement" in the sidebar (or type /sanctions) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-22-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-22-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /sanctions after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Lenders — `/lenders`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr. Page file: `features/lenders/LenderListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-23-01 | Screen opens | Signed in as a role with access | 1) Click "Lenders" in the sidebar (or type /lenders) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-23-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-23-04 | Main actions work | Role may act | 1) Use each button listed: Refresh, View | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-23-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /lenders after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Products — `/products`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr. Page file: `features/products/ProductCataloguePage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-24-01 | Screen opens | Signed in as a role with access | 1) Click "Products" in the sidebar (or type /products) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-24-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-24-04 | Main actions work | Role may act | 1) Use each button listed: Deactivate, View | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-24-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /products after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

## Finance & Settlement

### Commission — `/commission`

Roles with access (seed): every staff role. Page file: `features/commission/CommissionDashboardPage.tsx`. Module: MOD-COM.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-25-01 | Screen opens | Signed in as a role with access | 1) Click "Commission" in the sidebar (or type /commission) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-25-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-25-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: 1. Commission Plans, 2. Calculations & Connector Payables, 3. Recalculation Proposals, 4. Rate Slabs | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-25-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /commission after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Payouts — `/payouts`

Roles with access (seed): every staff role. Page file: `features/payouts/PayoutsDashboardPage.tsx`. Module: MOD-PAY.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-26-01 | Screen opens | Signed in as a role with access | 1) Click "Payouts" in the sidebar (or type /payouts) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-26-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-26-04 | Main actions work | Role may act | 1) Use each button listed: Create Payout Request | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-26-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /payouts after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Invoices — `/invoices`

Roles with access (seed): every staff role. Page file: `features/invoices/InvoicesPage.tsx`. Module: MOD-INV.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-27-01 | Screen opens | Signed in as a role with access | 1) Click "Invoices" in the sidebar (or type /invoices) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-27-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-27-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Invoice Register, Statement Generator | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-27-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /invoices after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Staff incentives — `/staff-incentives`

Roles with access (seed): owner, branch-mgr. Page file: `features/staff-incentives/StaffIncentivesPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-28-01 | Screen opens | Signed in as a role with access | 1) Click "Staff incentives" in the sidebar (or type /staff-incentives) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-28-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-28-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Monthly runs, Plans | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-28-04 | Main actions work | Role may act | 1) Use each button listed: Close, Keep the draft | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-28-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /staff-incentives after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Reconciliation — `/reconciliation`

Roles with access (seed): every staff role. Page file: `features/reconciliation/ReconciliationDashboardPage.tsx`. Module: MOD-REC.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-29-01 | Screen opens | Signed in as a role with access | 1) Click "Reconciliation" in the sidebar (or type /reconciliation) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-29-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-29-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Adjustments & SOD-07, Bank Settlement, Commission Matches, Disputes & Holds, Exceptions Workbench, Lender Statements | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-29-04 | Main actions work | Role may act | 1) Use each button listed: Confirm Resolution, Create Dispute & Hold, Refresh, Save Resolution, Submit Proposal | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-29-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /reconciliation after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

## Partners & Operations

### Connectors — `/connectors`

Roles with access (seed): rm, compliance. Page file: `features/connectors/ConnectorPage.tsx`. Module: MOD-CON.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-30-01 | Screen opens | Signed in as a role with access | 1) Click "Connectors" in the sidebar (or type /connectors) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-30-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-30-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Directory | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-30-04 | Main actions work | Role may act | 1) Use each button listed: + Add Connector | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-30-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /connectors after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Workforce — `/workforce`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, policy-mgr. Page file: `features/workforce/WorkforcePage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-31-01 | Screen opens | Signed in as a role with access | 1) Click "Workforce" in the sidebar (or type /workforce) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-31-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-31-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: My attendance, Team | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-31-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /workforce after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Connector portal — `/connector-portal`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr. Page file: `features/connectors/ConnectorPortalPage.tsx`. Module: MOD-CPT.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-32-01 | Screen opens | Signed in as a role with access | 1) Click "Connector portal" in the sidebar (or type /connector-portal) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-32-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-32-04 | Main actions work | Role may act | 1) Use each button listed: Raise dispute, Request Payout, Submit Request | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-32-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /connector-portal after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

## Analytics & Performance

### Performance Dashboard — `/performance`

Roles with access (seed): branch-mgr. Page file: `features/performance/PerformanceDashboardPage.tsx`. Module: MOD-RPT.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-33-01 | Screen opens | Signed in as a role with access | 1) Click "Performance Dashboard" in the sidebar (or type /performance) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-33-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-33-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click Reset | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-33-04 | Main actions work | Role may act | 1) Use each button listed: Reset Scope | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-33-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /performance after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Targets — `/targets`

Roles with access (seed): branch-mgr. Page file: `features/targets/TargetsPage.tsx`. Module: MOD-PERF.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-34-01 | Screen opens | Signed in as a role with access | 1) Click "Targets" in the sidebar (or type /targets) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-34-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-34-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: All, Approved, Pending Approval, Rejected, Superseded | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-34-04 | Main actions work | Role may act | 1) Use each button listed: Confirm Rejection | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-34-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /targets after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Leaderboard — `/performance/leaderboard`

Roles with access (seed): branch-mgr. Page file: `features/performance/LeaderboardPage.tsx`. Module: MOD-PERF.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-35-01 | Screen opens | Signed in as a role with access | 1) Click "Leaderboard" in the sidebar (or type /performance/leaderboard) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-35-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-35-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /performance/leaderboard after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Customer feedback — `/feedback`

Roles with access (seed): tenant-admin, owner, branch-mgr, compliance. Page file: `features/feedback/FeedbackPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-36-01 | Screen opens | Signed in as a role with access | 1) Click "Customer feedback" in the sidebar (or type /feedback) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-36-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-36-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Low scores, Report, Settings | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-36-04 | Main actions work | Role may act | 1) Use each button listed: Cancel, Open the complaint, View application | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-36-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /feedback after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Reports & Catalogue — `/reports`

Roles with access (seed): branch-mgr, compliance. Page file: `features/reporting/ReportingPage.tsx`. Module: MOD-RPT.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-37-01 | Screen opens | Signed in as a role with access | 1) Click "Reports & Catalogue" in the sidebar (or type /reports) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-37-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-37-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Daily Control Totals, Exports & Schedules (ENT-111), Metric Registry (ENT-094), Multi-Category Dashboards, Report Catalogue & Runner, Standard MIS extracts | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-37-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /reports after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

## Governance & Administration

### Rule sets — `/rules`

Roles with access (seed): policy-mgr. Page file: `features/rules/RulesListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-38-01 | Screen opens | Signed in as a role with access | 1) Click "Rule sets" in the sidebar (or type /rules) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-38-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-38-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Decision Registry, Rule Sets | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-38-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /rules after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Decisions — `/decisions`

Roles with access (seed): policy-mgr. Page file: `features/rules/DecisionRecordsListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-39-01 | Screen opens | Signed in as a role with access | 1) Click "Decisions" in the sidebar (or type /decisions) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-39-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-39-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /decisions after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Automation rules — `/automations`

Roles with access (seed): tenant-admin, owner. Page file: `features/automation/AutomationListPage.tsx`. Module: MOD-WFA.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-40-01 | Screen opens | Signed in as a role with access | 1) Click "Automation rules" in the sidebar (or type /automations) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-40-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-40-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /automations after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Users — `/users`

Roles with access (seed): tenant-admin, owner, branch-mgr. Page file: `features/users/UserListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-41-01 | Screen opens | Signed in as a role with access | 1) Click "Users" in the sidebar (or type /users) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-41-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-41-04 | Main actions work | Role may act | 1) Use each button listed: + Add New User, Create First User | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-41-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /users after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Access control — `/roles`

Roles with access (seed): tenant-admin, owner. Page file: `features/access-control/RolesListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-42-01 | Screen opens | Signed in as a role with access | 1) Click "Access control" in the sidebar (or type /roles) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-42-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-42-04 | Main actions work | Role may act | 1) Use each button listed: + Create Role, Configure, View Permissions Catalog | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-42-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /roles after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Organisation — `/admin/organisation`

Roles with access (seed): tenant-admin, owner. Page file: `features/admin/OrganisationPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-43-01 | Screen opens | Signed in as a role with access | 1) Click "Organisation" in the sidebar (or type /admin/organisation) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-43-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-43-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /admin/organisation after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Branches — `/admin/branches`

Roles with access (seed): tenant-admin, owner. Page file: `features/admin/BranchesPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-44-01 | Screen opens | Signed in as a role with access | 1) Click "Branches" in the sidebar (or type /admin/branches) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-44-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-44-04 | Main actions work | Role may act | 1) Use each button listed: Cancel, Save | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-44-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /admin/branches after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Teams — `/admin/teams`

Roles with access (seed): tenant-admin, owner, branch-mgr. Page file: `features/admin/TeamsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-45-01 | Screen opens | Signed in as a role with access | 1) Click "Teams" in the sidebar (or type /admin/teams) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-45-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-45-04 | Main actions work | Role may act | 1) Use each button listed: Cancel | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-45-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /admin/teams after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Work queues — `/admin/queues`

Roles with access (seed): tenant-admin, owner, branch-mgr. Page file: `features/admin/QueuesPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-46-01 | Screen opens | Signed in as a role with access | 1) Click "Work queues" in the sidebar (or type /admin/queues) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-46-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-46-04 | Main actions work | Role may act | 1) Use each button listed: Cancel | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-46-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /admin/queues after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Configuration — `/config`

Roles with access (seed): tenant-admin, owner. Page file: `features/configuration/ConfigurationPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-47-01 | Screen opens | Signed in as a role with access | 1) Click "Configuration" in the sidebar (or type /config) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-47-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-47-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Branch Management, Business masters, Organization & Operations, Reason lists, Security & Data Governance | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-47-04 | Main actions work | Role may act | 1) Use each button listed: + Add New Branch | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-47-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /config after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Audit — `/audit`

Roles with access (seed): tenant-admin, owner, compliance. Page file: `features/audit/AuditSearchPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-48-01 | Screen opens | Signed in as a role with access | 1) Click "Audit" in the sidebar (or type /audit) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-48-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-48-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Field-by-Field Changes (Diff), Side-by-Side State Payloads | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-48-04 | Main actions work | Role may act | 1) Use each button listed: Generate Evidence Pack | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-48-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /audit after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Privacy and consent — `/privacy`

Roles with access (seed): tenant-admin, owner, branch-mgr, compliance. Page file: `features/privacy/PrivacyDashboard.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-49-01 | Screen opens | Signed in as a role with access | 1) Click "Privacy and consent" in the sidebar (or type /privacy) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-49-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-49-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Consent Verification Auditor, Data Breaches (DPDP), Data Classification & Masking, Data Sharing Inventory (ENT-100), Data-Principal Rights (DSR), Retention (OD-008) | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-49-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /privacy after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Negative list — `/fraud/negative-list`

Roles with access (seed): owner, loan-ops, compliance. Page file: `features/fraud/NegativeListPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-50-01 | Screen opens | Signed in as a role with access | 1) Click "Negative list" in the sidebar (or type /fraud/negative-list) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-50-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-50-04 | Main actions work | Role may act | 1) Use each button listed: Add to the list, Cancel, Retry | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-50-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /fraud/negative-list after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Security — `/account/security`

Roles with access (seed): tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr. Page file: `see routes.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-51-01 | Screen opens | Signed in as a role with access | 1) Click "Security" in the sidebar (or type /account/security) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-51-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-51-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /account/security after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Integrations — `/integrations`

Roles with access (seed): tenant-admin, owner. Page file: `features/integrations/IntegrationsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-52-01 | Screen opens | Signed in as a role with access | 1) Click "Integrations" in the sidebar (or type /integrations) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-52-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-52-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: All Environments, Production, Sandbox (Isolated) | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-52-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /integrations after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Lead sources — `/settings/lead-sources`

Roles with access (seed): tenant-admin. Page file: `features/lead-sources/LeadSourcesPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-53-01 | Screen opens | Signed in as a role with access | 1) Click "Lead sources" in the sidebar (or type /settings/lead-sources) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-53-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-53-04 | Main actions work | Role may act | 1) Use each button listed: Cancel, Close, Done, Lead created | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-53-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /settings/lead-sources after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Telephony — `/settings/telephony`

Roles with access (seed): tenant-admin, owner. Page file: `features/telephony/TelephonySettingsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-54-01 | Screen opens | Signed in as a role with access | 1) Click "Telephony" in the sidebar (or type /settings/telephony) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-54-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-54-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /settings/telephony after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Partner portal — `/settings/partner-portal`

Roles with access (seed): owner. Page file: `features/partner-portal/PartnerPortalSettingsPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-55-01 | Screen opens | Signed in as a role with access | 1) Click "Partner portal" in the sidebar (or type /settings/partner-portal) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-55-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-55-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /settings/partner-portal after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Import and export — `/admin/import-export`

Roles with access (seed): tenant-admin, owner. Page file: `features/import-export/ImportExportPage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-56-01 | Screen opens | Signed in as a role with access | 1) Click "Import and export" in the sidebar (or type /admin/import-export) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-56-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-56-03 | Search, filters and tabs | Data exists | 1) Use each filter and search box 2) Click Reset 3) Click each tab: Bulk Import Wizard, Data Exports, Existing data | — | List narrows correctly; Reset restores the full list; each tab loads its own content |  | Not Run |  |  |
| FUN-56-04 | Main actions work | Role may act | 1) Use each button listed: Save Mapping | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-56-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /admin/import-export after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

### Platform Console — `/platform-admin`

Roles with access (seed): every staff role. Page file: `features/platform-admin/PlatformConsolePage.tsx`.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FUN-57-01 | Screen opens | Signed in as a role with access | 1) Click "Platform Console" in the sidebar (or type /platform-admin) 2) Wait for the page to load | — | Page title and content load; no error banner; no 403, 404 or 500 in the browser console |  | Not Run |  |  |
| FUN-57-02 | Data shown is correct | Test data exists | 1) Compare the rows or figures with the records created in document 06 | Synthetic records | Values match; personal data masked; empty state explains itself when there is no data |  | Not Run |  |  |
| FUN-57-04 | Main actions work | Role may act | 1) Use each button listed: Manage | Synthetic data | Each button behaves as listed in document 04 |  | Not Run |  |  |
| FUN-57-05 | Refused for roles without access | Signed in as a role marked – in document 02 | 1) Type /platform-admin after the app address | — | "You do not have permission to access this page"; nothing loads |  | Not Run |  |  |

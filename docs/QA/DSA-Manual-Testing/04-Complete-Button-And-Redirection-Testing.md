# 04 — Complete Button and Redirection Testing

Every labelled button found in the page source, grouped by page file. Buttons whose label is built at runtime (icons, counts) are not listed by name: test them from the screen itself and add rows.

For every button check: visible to the right roles and hidden from the others; the click does what the row says; the destination exists and carries the right record ID; Back works; a loading state shows; errors are clear; success is confirmed; a double click creates nothing twice. A button that is only clickable is not a Pass.

## access-control — `PermissionsCatalogPage.tsx` (`/permissions`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/roles`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-001 | see 02 | access-control | PermissionsCatalogPage | ← Back to Roles | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-002 | see 02 | access-control | PermissionsCatalogPage | Refresh | Reloads the data shown | Same page |  | Not Run |  |

## access-control — `RoleDetailPage.tsx` (`/roles/:id`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/roles`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-003 | see 02 | access-control | RoleDetailPage | ← Back to Roles | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-004 | see 02 | access-control | RoleDetailPage | Delete Role | Asks for confirmation; on confirm removes or archives the record | The list without the record |  | Not Run |  |

## access-control — `RolesListPage.tsx` (`/roles`)

Roles: tenant-admin, owner.

Links on this page: `/permissions`, `/roles/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-005 | tenant-admin, owner | access-control | RolesListPage | + Create Role | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |
| BTN-006 | tenant-admin, owner | access-control | RolesListPage | Configure | Opens the configuration screen | The configuration screen |  | Not Run |  |
| BTN-007 | tenant-admin, owner | access-control | RolesListPage | View Permissions Catalog | Opens the record detail | The detail page of that record |  | Not Run |  |

## activities — `ActivitiesPage.tsx` (`/activities`)

Roles: owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-008 | owner, branch-mgr, team-mgr, rm | activities | ActivitiesPage | Refresh | Reloads the data shown | Same page |  | Not Run |  |

## activities — `LogActivityForm.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-009 | see 02 | activities | LogActivityForm | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## admin — `BranchesPage.tsx` (`/admin/branches`)

Roles: tenant-admin, owner.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-010 | tenant-admin, owner | admin | BranchesPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-011 | tenant-admin, owner | admin | BranchesPage | Save | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |

## admin — `LenderDetailPage.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-012 | see 02 | admin | LenderDetailPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-013 | see 02 | admin | LenderDetailPage | Edit contacts | Opens the record in edit mode with current values filled in | Edit form |  | Not Run |  |

## admin — `LendersPage.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/lenders/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-014 | see 02 | admin | LendersPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-015 | see 02 | admin | LendersPage | Create | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |

## admin — `ProductDetailPage.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/lenders/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-016 | see 02 | admin | ProductDetailPage | Add version | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |
| BTN-017 | see 02 | admin | ProductDetailPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## admin — `ProductsPage.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/products/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-018 | see 02 | admin | ProductsPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-019 | see 02 | admin | ProductsPage | Create | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |

## admin — `QueuesPage.tsx` (`/admin/queues`)

Roles: tenant-admin, owner, branch-mgr.

Links on this page: `/admin/queues/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-020 | tenant-admin, owner, branch-mgr | admin | QueuesPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## admin — `TeamsPage.tsx` (`/admin/teams`)

Roles: tenant-admin, owner, branch-mgr.

Links on this page: `/admin/teams/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-021 | tenant-admin, owner, branch-mgr | admin | TeamsPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## applications — `AaRequestPanel.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/customers/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-022 | see 02 | applications | AaRequestPanel | Record consent | Opens the record form, then saves the record | Same page |  | Not Run |  |
| BTN-023 | see 02 | applications | AaRequestPanel | Send request | Sends after confirmation; a success message appears | Same page |  | Not Run |  |

## applications — `BankingCard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/customers/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-024 | see 02 | applications | BankingCard | Record consent | Opens the record form, then saves the record | Same page |  | Not Run |  |

## applications — `EligibilityCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-025 | see 02 | applications | EligibilityCard | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## applications — `FeeDisclosureCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-026 | see 02 | applications | FeeDisclosureCard | Record disclosure | Opens the record form, then saves the record | Same page |  | Not Run |  |

## applications — `StatusLinkCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-027 | see 02 | applications | StatusLinkCard | Share status link | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## approvals — `ApprovalsPage.tsx` (`/approvals`)

Roles: tenant-admin, owner.

Links on this page: `/commission`, `/payouts`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-028 | tenant-admin, owner | approvals | ApprovalsPage | Approve | Approves after confirmation; status changes; audited | Same page |  | Not Run |  |
| BTN-029 | tenant-admin, owner | approvals | ApprovalsPage | Deny | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-030 | tenant-admin, owner | approvals | ApprovalsPage | Open Commission | Opens the named screen or record | The named screen |  | Not Run |  |
| BTN-031 | tenant-admin, owner | approvals | ApprovalsPage | Open Payouts | Opens the named screen or record | The named screen |  | Not Run |  |
| BTN-032 | tenant-admin, owner | approvals | ApprovalsPage | Tab: Finance | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-033 | tenant-admin, owner | approvals | ApprovalsPage | Tab: Support access | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## audit — `AuditSearchPage.tsx` (`/audit`)

Roles: tenant-admin, owner, compliance.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-034 | tenant-admin, owner, compliance | audit | AuditSearchPage | Generate Evidence Pack | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-035 | tenant-admin, owner, compliance | audit | AuditSearchPage | Tab: Field-by-Field Changes (Diff) | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-036 | tenant-admin, owner, compliance | audit | AuditSearchPage | Tab: Side-by-Side State Payloads | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## automation — `AutomationDetailPage.tsx` (`/automations/:id`)

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-037 | see 02 | automation | AutomationDetailPage | Create Draft | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |
| BTN-038 | see 02 | automation | AutomationDetailPage | Draft New Version | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-039 | see 02 | automation | AutomationDetailPage | Edit Details | Opens the record in edit mode with current values filled in | Edit form |  | Not Run |  |
| BTN-040 | see 02 | automation | AutomationDetailPage | Submit Review | Opens the record detail | The detail page of that record |  | Not Run |  |

## commission — `CommissionDashboardPage.tsx` (`/commission`)

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-041 | see 02 | commission | CommissionDashboardPage | Tab: 1. Commission Plans | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-042 | see 02 | commission | CommissionDashboardPage | Tab: 2. Calculations & Connector Payables | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-043 | see 02 | commission | CommissionDashboardPage | Tab: 3. Recalculation Proposals | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-044 | see 02 | commission | CommissionDashboardPage | Tab: 4. Rate Slabs | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## configuration — `ConfigurationPage.tsx` (`/config`)

Roles: tenant-admin, owner.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-045 | tenant-admin, owner | configuration | ConfigurationPage | + Add New Branch | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |
| BTN-046 | tenant-admin, owner | configuration | ConfigurationPage | Tab: Branch Management | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-047 | tenant-admin, owner | configuration | ConfigurationPage | Tab: Business masters | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-048 | tenant-admin, owner | configuration | ConfigurationPage | Tab: Organization & Operations | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-049 | tenant-admin, owner | configuration | ConfigurationPage | Tab: Reason lists | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-050 | tenant-admin, owner | configuration | ConfigurationPage | Tab: Security & Data Governance | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## configuration — `MastersPanel.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-051 | see 02 | configuration | MastersPanel | Add | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |

## configuration — `ReasonMastersPanel.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-052 | see 02 | configuration | ReasonMastersPanel | Add | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |
| BTN-053 | see 02 | configuration | ReasonMastersPanel | Save | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |

## connectors — `ConnectorPage.tsx` (`/connectors`)

Roles: rm, compliance.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-054 | rm, compliance | connectors | ConnectorPage | + Add Connector | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |
| BTN-055 | rm, compliance | connectors | ConnectorPage | Tab: Directory | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## connectors — `ConnectorPortalPage.tsx` (`/connector-portal`)

Roles: tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-056 | tenant-admin, owner, branch-mgr, team-mgr | connectors | ConnectorPortalPage | Raise dispute | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-057 | tenant-admin, owner, branch-mgr, team-mgr | connectors | ConnectorPortalPage | Request Payout | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-058 | tenant-admin, owner, branch-mgr, team-mgr | connectors | ConnectorPortalPage | Submit Request | Validates and submits; shows success; status changes | Same page or the next step |  | Not Run |  |

## connectors — `ConnectorPortalUsers.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-059 | see 02 | connectors | ConnectorPortalUsers | Invite Portal User | Opens the invite form; sends the invitation | Same page |  | Not Run |  |

## connectors — `ConnectorShareSection.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-060 | see 02 | connectors | ConnectorShareSection | Edit share | Opens the record in edit mode with current values filled in | Edit form |  | Not Run |  |

## connectors — `ConnectorVerificationTab.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-061 | see 02 | connectors | ConnectorVerificationTab | Activate on a verified check | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-062 | see 02 | connectors | ConnectorVerificationTab | Record KYC check | Opens the record form, then saves the record | Same page |  | Not Run |  |
| BTN-063 | see 02 | connectors | ConnectorVerificationTab | Record KYC consent | Opens the record form, then saves the record | Same page |  | Not Run |  |

## customers — `CustomerConsents.tsx` (`/customers/:id/consents`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/applications`, `/customers`, `/customers/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-064 | see 02 | customers | CustomerConsents | Applications | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-065 | see 02 | customers | CustomerConsents | ← Back to Customers | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-066 | see 02 | customers | CustomerConsents | ← Back to customer | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |

## customers — `CustomerDetailPage.tsx` (`/customers/:id`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/applications/`, `/complaints`, `/customers`, `/customers/`, `/document-sharing`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-067 | see 02 | customers | CustomerDetailPage | Edit Profile | Opens the record in edit mode with current values filled in | Edit form |  | Not Run |  |
| BTN-068 | see 02 | customers | CustomerDetailPage | Edit name and branch | Opens the record in edit mode with current values filled in | Edit form |  | Not Run |  |
| BTN-069 | see 02 | customers | CustomerDetailPage | Manage Consents | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-070 | see 02 | customers | CustomerDetailPage | View & Record Consents → | Opens the record detail | The detail page of that record |  | Not Run |  |
| BTN-071 | see 02 | customers | CustomerDetailPage | ← Back to Customers | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-072 | see 02 | customers | CustomerDetailPage | ← Back to Customers List | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |

## customers — `CustomerListPage.tsx` (`/customers`)

Roles: owner, branch-mgr, team-mgr, rm, loan-ops, compliance.

Links on this page: `/customers/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-073 | owner, branch-mgr, team-mgr, rm | customers | CustomerListPage | Consents | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-074 | owner, branch-mgr, team-mgr, rm | customers | CustomerListPage | View | Opens the record detail | The detail page of that record |  | Not Run |  |

## customers — `CustomerProfileTabs.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-075 | see 02 | customers | CustomerProfileTabs | Tab: Addresses | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-076 | see 02 | customers | CustomerProfileTabs | Tab: Identity | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-077 | see 02 | customers | CustomerProfileTabs | Tab: Profile | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## dashboard — `AdminDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/admin/branches`, `/applications`, `/audit`, `/roles`, `/sanctions`, `/users`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-078 | see 02 | dashboard | AdminDashboard | Access Control | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-079 | see 02 | dashboard | AdminDashboard | Audit Log | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-080 | see 02 | dashboard | AdminDashboard | Branches | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-081 | see 02 | dashboard | AdminDashboard | Manage Staff | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-082 | see 02 | dashboard | AdminDashboard | Open | Opens the named screen or record | The named screen |  | Not Run |  |
| BTN-083 | see 02 | dashboard | AdminDashboard | View Full Audit → | Opens the record detail | The detail page of that record |  | Not Run |  |

## dashboard — `ComplianceDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/audit`, `/privacy`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-084 | see 02 | dashboard | ComplianceDashboard | Audit Trail | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-085 | see 02 | dashboard | ComplianceDashboard | Privacy & Consent | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-086 | see 02 | dashboard | ComplianceDashboard | View All Audit Logs → | Opens the record detail | The detail page of that record |  | Not Run |  |

## dashboard — `FinanceDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/commission`, `/payouts`, `/reconciliation`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-087 | see 02 | dashboard | FinanceDashboard | Calculate Commissions | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-088 | see 02 | dashboard | FinanceDashboard | Open | Opens the named screen or record | The named screen |  | Not Run |  |
| BTN-089 | see 02 | dashboard | FinanceDashboard | Payout Batches | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-090 | see 02 | dashboard | FinanceDashboard | Reconciliation | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-091 | see 02 | dashboard | FinanceDashboard | View All Payouts → | Opens the record detail | The detail page of that record |  | Not Run |  |

## dashboard — `LoanOpsDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/applications`, `/applications/`, `/sanctions`, `/verifications`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-092 | see 02 | dashboard | LoanOpsDashboard | Open | Opens the named screen or record | The named screen |  | Not Run |  |
| BTN-093 | see 02 | dashboard | LoanOpsDashboard | Origination Queue | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-094 | see 02 | dashboard | LoanOpsDashboard | Sanctions & Disbursals | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-095 | see 02 | dashboard | LoanOpsDashboard | Verification Queue | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-096 | see 02 | dashboard | LoanOpsDashboard | View All Applications → | Opens the record detail | The detail page of that record |  | Not Run |  |

## dashboard — `ManagerDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/applications`, `/leads`, `/leads/`, `/performance`, `/sanctions`, `/tasks`, `/users`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-097 | see 02 | dashboard | ManagerDashboard | Assign | Opens the assignee picker and assigns | Same page |  | Not Run |  |
| BTN-098 | see 02 | dashboard | ManagerDashboard | Lead Allocation | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-099 | see 02 | dashboard | ManagerDashboard | Manage Queue → | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-100 | see 02 | dashboard | ManagerDashboard | Performance | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-101 | see 02 | dashboard | ManagerDashboard | Queue Tasks | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-102 | see 02 | dashboard | ManagerDashboard | Staff Roster | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## dashboard — `PlatformSuperAdminDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/platform-admin`, `/platform-admin/tenants/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-103 | see 02 | dashboard | PlatformSuperAdminDashboard | Inspect Queues | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-104 | see 02 | dashboard | PlatformSuperAdminDashboard | Manage Feature Flags | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-105 | see 02 | dashboard | PlatformSuperAdminDashboard | Open Tenants Directory | Opens the named screen or record | The named screen |  | Not Run |  |

## dashboard — `RMDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/applications`, `/connectors`, `/leads`, `/leads/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-106 | see 02 | dashboard | RMDashboard | + New Loan File | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-107 | see 02 | dashboard | RMDashboard | Connectors | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-108 | see 02 | dashboard | RMDashboard | Qualified Leads | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-109 | see 02 | dashboard | RMDashboard | Start File | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-110 | see 02 | dashboard | RMDashboard | View All → | Opens the record detail | The detail page of that record |  | Not Run |  |

## dashboard — `RuleEngineDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/audit`, `/decisions`, `/rules`, `/rules/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-111 | see 02 | dashboard | RuleEngineDashboard | Audit Trail | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-112 | see 02 | dashboard | RuleEngineDashboard | Decision Definitions | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-113 | see 02 | dashboard | RuleEngineDashboard | Open | Opens the named screen or record | The named screen |  | Not Run |  |
| BTN-114 | see 02 | dashboard | RuleEngineDashboard | Rules Studio | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-115 | see 02 | dashboard | RuleEngineDashboard | View All Rules → | Opens the record detail | The detail page of that record |  | Not Run |  |

## dashboard — `SalesExecDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/leads`, `/leads/`, `/leads/new`, `/tasks`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-116 | see 02 | dashboard | SalesExecDashboard | + Create Lead | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |
| BTN-117 | see 02 | dashboard | SalesExecDashboard | All Leads | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-118 | see 02 | dashboard | SalesExecDashboard | All Tasks | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-119 | see 02 | dashboard | SalesExecDashboard | Open | Opens the named screen or record | The named screen |  | Not Run |  |
| BTN-120 | see 02 | dashboard | SalesExecDashboard | View All Leads → | Opens the record detail | The detail page of that record |  | Not Run |  |

## dashboard — `VerifierDashboard.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/verifications`, `/verifications/workbench`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-121 | see 02 | dashboard | VerifierDashboard | Verification Queue | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-122 | see 02 | dashboard | VerifierDashboard | Verification Workbench | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-123 | see 02 | dashboard | VerifierDashboard | View All → | Opens the record detail | The detail page of that record |  | Not Run |  |
| BTN-124 | see 02 | dashboard | VerifierDashboard | Workbench | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## dashboard — `TaskWorkQueue.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-125 | see 02 | dashboard | TaskWorkQueue | View all → | Opens the record detail | The detail page of that record |  | Not Run |  |

## document-sharing — `DocumentSharingPage.tsx` (`/document-sharing`)

Roles: rm.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-126 | rm | document-sharing | DocumentSharingPage | Tab: Case Share Packages | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-127 | rm | document-sharing | DocumentSharingPage | Tab: Customer Upload Links | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## documents — `ChecklistItemActions.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-128 | see 02 | documents | ChecklistItemActions | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## documents — `DocumentVersionPanel.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-129 | see 02 | documents | DocumentVersionPanel | Close | Closes the dialog | Same page |  | Not Run |  |

## feedback — `FeedbackPage.tsx` (`/feedback`)

Roles: tenant-admin, owner, branch-mgr, compliance.

Links on this page: `/applications/`, `/complaints/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-130 | tenant-admin, owner, branch-mgr, compliance | feedback | FeedbackPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-131 | tenant-admin, owner, branch-mgr, compliance | feedback | FeedbackPage | Open the complaint | Opens the named screen or record | The named screen |  | Not Run |  |
| BTN-132 | tenant-admin, owner, branch-mgr, compliance | feedback | FeedbackPage | View application | Opens the record detail | The detail page of that record |  | Not Run |  |
| BTN-133 | tenant-admin, owner, branch-mgr, compliance | feedback | FeedbackPage | Tab: Low scores | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-134 | tenant-admin, owner, branch-mgr, compliance | feedback | FeedbackPage | Tab: Report | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-135 | tenant-admin, owner, branch-mgr, compliance | feedback | FeedbackPage | Tab: Settings | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## fraud — `NegativeListPage.tsx` (`/fraud/negative-list`)

Roles: owner, loan-ops, compliance.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-136 | owner, loan-ops, compliance | fraud | NegativeListPage | Add to the list | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |
| BTN-137 | owner, loan-ops, compliance | fraud | NegativeListPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-138 | owner, loan-ops, compliance | fraud | NegativeListPage | Retry | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## fraud — `RiskCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-139 | see 02 | fraud | RiskCard | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-140 | see 02 | fraud | RiskCard | Override… | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-141 | see 02 | fraud | RiskCard | Retry | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## grievances — `ComplaintDetailPage.tsx` (`/complaints/:id`)

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-142 | see 02 | grievances | ComplaintDetailPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## grievances — `ComplaintsPage.tsx` (`/complaints`)

Roles: tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, compliance.

Links on this page: `/complaints/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-143 | tenant-admin, owner, branch-mgr, team-mgr | grievances | ComplaintsPage | Record | Opens the record form, then saves the record | Same page |  | Not Run |  |

## import-export — `ExistingDataImport.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-144 | see 02 | import-export | ExistingDataImport | Preview | Opens the record detail | The detail page of that record |  | Not Run |  |
| BTN-145 | see 02 | import-export | ExistingDataImport | Start another | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-146 | see 02 | import-export | ExistingDataImport | Undo this import | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## import-export — `ImportExportPage.tsx` (`/admin/import-export`)

Roles: tenant-admin, owner.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-147 | tenant-admin, owner | import-export | ImportExportPage | Save Mapping | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |
| BTN-148 | tenant-admin, owner | import-export | ImportExportPage | Tab: Bulk Import Wizard | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-149 | tenant-admin, owner | import-export | ImportExportPage | Tab: Data Exports | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-150 | tenant-admin, owner | import-export | ImportExportPage | Tab: Existing data | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## integrations — `IntegrationsPage.tsx` (`/integrations`)

Roles: tenant-admin, owner.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-151 | tenant-admin, owner | integrations | IntegrationsPage | Tab: All Environments | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-152 | tenant-admin, owner | integrations | IntegrationsPage | Tab: Production | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-153 | tenant-admin, owner | integrations | IntegrationsPage | Tab: Sandbox (Isolated) | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## invoices — `InvoicesPage.tsx` (`/invoices`)

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-154 | see 02 | invoices | InvoicesPage | Tab: Invoice Register | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-155 | see 02 | invoices | InvoicesPage | Tab: Statement Generator | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## lead-sources — `LeadSourcesPage.tsx` (`/settings/lead-sources`)

Roles: tenant-admin.

Links on this page: `/leads/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-156 | tenant-admin | lead-sources | LeadSourcesPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-157 | tenant-admin | lead-sources | LeadSourcesPage | Close | Closes the dialog | Same page |  | Not Run |  |
| BTN-158 | tenant-admin | lead-sources | LeadSourcesPage | Done | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-159 | tenant-admin | lead-sources | LeadSourcesPage | Lead created | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |

## leads — `DuplicateReviewsPage.tsx` (`/leads/duplicates`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/customers/`, `/leads/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-160 | see 02 | leads | DuplicateReviewsPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-161 | see 02 | leads | DuplicateReviewsPage | Tab: Customers | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-162 | see 02 | leads | DuplicateReviewsPage | Tab: Leads | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## leads — `LeadCreate.tsx` (`/leads/new`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/leads`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-163 | see 02 | leads | LeadCreate | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-164 | see 02 | leads | LeadCreate | ← Back to Leads | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |

## leads — `LeadDetail.tsx` (`/leads/:id`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/applications/`, `/complaints`, `/customers/`, `/leads`, `/leads/`, `/leads/duplicates`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-165 | see 02 | leads | LeadDetail | Back to Leads | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |

## leads — `LeadEditDialog.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-166 | see 02 | leads | LeadEditDialog | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-167 | see 02 | leads | LeadEditDialog | Load latest | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-168 | see 02 | leads | LeadEditDialog | Save changes | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |

## leads — `LeadList.tsx` (`/leads`)

Roles: owner, branch-mgr, team-mgr, rm, telecaller, compliance.

Links on this page: `/leads/`, `/leads/duplicates`, `/leads/new`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-169 | owner, branch-mgr, team-mgr, rm | leads | LeadList | Create Lead | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |
| BTN-170 | owner, branch-mgr, team-mgr, rm | leads | LeadList | Duplicate reviews | Opens the record detail | The detail page of that record |  | Not Run |  |
| BTN-171 | owner, branch-mgr, team-mgr, rm | leads | LeadList | View | Opens the record detail | The detail page of that record |  | Not Run |  |

## leads — `TelecallerActions.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-172 | see 02 | leads | TelecallerActions | Call on phone | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-173 | see 02 | leads | TelecallerActions | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-174 | see 02 | leads | TelecallerActions | Close | Closes the dialog | Same page |  | Not Run |  |
| BTN-175 | see 02 | leads | TelecallerActions | Log outcome | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## lender-cases — `LenderApiBadge.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-176 | see 02 | lender-cases | LenderApiBadge | Retry | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## lender-emails — `LenderEmailsPage.tsx` (`/lender-emails`)

Roles: tenant-admin, loan-ops.

Links on this page: `/lender-cases/`, `/lenders/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-177 | tenant-admin, loan-ops | lender-emails | LenderEmailsPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## lenders — `LenderApiConnectionCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-178 | see 02 | lenders | LenderApiConnectionCard | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-179 | see 02 | lenders | LenderApiConnectionCard | Retry | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## lenders — `LenderDetailPage.tsx` (`/lenders/:id`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/lenders`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-180 | see 02 | lenders | LenderDetailPage | + Add Contact | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |
| BTN-181 | see 02 | lenders | LenderDetailPage | Back to Lenders | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-182 | see 02 | lenders | LenderDetailPage | Manage Contacts | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-183 | see 02 | lenders | LenderDetailPage | ← Back to Lender Directory | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |

## lenders — `LenderListPage.tsx` (`/lenders`)

Roles: tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr.

Links on this page: `/lenders/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-184 | tenant-admin, owner, branch-mgr, team-mgr | lenders | LenderListPage | Refresh | Reloads the data shown | Same page |  | Not Run |  |
| BTN-185 | tenant-admin, owner, branch-mgr, team-mgr | lenders | LenderListPage | View | Opens the record detail | The detail page of that record |  | Not Run |  |

## lenders — `LenderPackProfileCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-186 | see 02 | lenders | LenderPackProfileCard | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## lenders — `LenderPoliciesCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-187 | see 02 | lenders | LenderPoliciesCard | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-188 | see 02 | lenders | LenderPoliciesCard | Save draft | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |

## lenders — `LenderStatementMappingCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-189 | see 02 | lenders | LenderStatementMappingCard | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## messaging — `CampaignEditorDialog.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-190 | see 02 | messaging | CampaignEditorDialog | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## messaging — `CampaignsTab.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-191 | see 02 | messaging | CampaignsTab | Close | Closes the dialog | Same page |  | Not Run |  |

## messaging — `MessagingPage.tsx` (`/messaging`)

Roles: tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-192 | tenant-admin, owner, branch-mgr, team-mgr | messaging | MessagingPage | Tab: Campaigns | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-193 | tenant-admin, owner, branch-mgr, team-mgr | messaging | MessagingPage | Tab: Delivery History | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-194 | tenant-admin, owner, branch-mgr, team-mgr | messaging | MessagingPage | Tab: Dispatch & Send Guard | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-195 | tenant-admin, owner, branch-mgr, team-mgr | messaging | MessagingPage | Tab: Message Templates | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## messaging — `TemplateEditor.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-196 | see 02 | messaging | TemplateEditor | Add Variable | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |
| BTN-197 | see 02 | messaging | TemplateEditor | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## messaging — `WhatsAppThread.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-198 | see 02 | messaging | WhatsAppThread | Retry | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## notifications — `NotificationCenter.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-199 | see 02 | notifications | NotificationCenter | Tab: All | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## notifications — `NotificationPreferencesDialog.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-200 | see 02 | notifications | NotificationPreferencesDialog | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## notifications — `NotificationsPage.tsx` (`/notifications`)

Roles: tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-201 | tenant-admin, owner, branch-mgr, team-mgr | notifications | NotificationsPage | Tab: All Notifications | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## partner-portal — `InvitePartnerDialog.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/settings/partner-portal`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-202 | see 02 | partner-portal | InvitePartnerDialog | Send on WhatsApp | Sends after confirmation; a success message appears | Same page |  | Not Run |  |

## partner-portal — `PartnerSignupQueue.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-203 | see 02 | partner-portal | PartnerSignupQueue | Close | Closes the dialog | Same page |  | Not Run |  |

## partner-portal — `ReferralLinkCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-204 | see 02 | partner-portal | ReferralLinkCard | Download QR | Downloads the file; the download is audited | Same page |  | Not Run |  |
| BTN-205 | see 02 | partner-portal | ReferralLinkCard | Send on WhatsApp | Sends after confirmation; a success message appears | Same page |  | Not Run |  |

## payouts — `PayoutTaxPanels.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-206 | see 02 | payouts | PayoutTaxPanels | Download CSV | Downloads the file; the download is audited | Same page |  | Not Run |  |

## payouts — `PayoutsDashboardPage.tsx` (`/payouts`)

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-207 | see 02 | payouts | PayoutsDashboardPage | Create Payout Request | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |

## performance — `PerformanceDashboardPage.tsx` (`/performance`)

Roles: branch-mgr.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-208 | branch-mgr | performance | PerformanceDashboardPage | Reset Scope | Clears all filters; the full list returns | Same page |  | Not Run |  |

## platform-admin — `JobsTab.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-209 | see 02 | platform-admin | JobsTab | Retry | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## platform-admin — `PlatformConsolePage.tsx` (`/platform-admin`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/platform-admin/tenants/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-210 | see 02 | platform-admin | PlatformConsolePage | Manage | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## platform-admin — `TenantDetailPage.tsx` (`/platform-admin/tenants/:tenantId`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/platform-admin`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-211 | see 02 | platform-admin | TenantDetailPage | Tab: Feature Flags | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-212 | see 02 | platform-admin | TenantDetailPage | Tab: Overview | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-213 | see 02 | platform-admin | TenantDetailPage | Tab: Support view | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-214 | see 02 | platform-admin | TenantDetailPage | Tab: Users | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## platform-admin — `UsersTab.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-215 | see 02 | platform-admin | UsersTab | Retry | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## privacy — `PrivacyDashboard.tsx` (`/privacy`)

Roles: tenant-admin, owner, branch-mgr, compliance.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-216 | tenant-admin, owner, branch-mgr, compliance | privacy | PrivacyDashboard | Tab: Consent Verification Auditor | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-217 | tenant-admin, owner, branch-mgr, compliance | privacy | PrivacyDashboard | Tab: Data Breaches (DPDP) | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-218 | tenant-admin, owner, branch-mgr, compliance | privacy | PrivacyDashboard | Tab: Data Classification & Masking | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-219 | tenant-admin, owner, branch-mgr, compliance | privacy | PrivacyDashboard | Tab: Data Sharing Inventory (ENT-100) | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-220 | tenant-admin, owner, branch-mgr, compliance | privacy | PrivacyDashboard | Tab: Data-Principal Rights (DSR) | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-221 | tenant-admin, owner, branch-mgr, compliance | privacy | PrivacyDashboard | Tab: Retention (OD-008) | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## products — `ProductCataloguePage.tsx` (`/products`)

Roles: tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, compliance, policy-mgr.

Links on this page: `/products/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-222 | tenant-admin, owner, branch-mgr, team-mgr | products | ProductCataloguePage | Deactivate | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-223 | tenant-admin, owner, branch-mgr, team-mgr | products | ProductCataloguePage | View | Opens the record detail | The detail page of that record |  | Not Run |  |

## products — `ProductDetailPage.tsx` (`/products/:id`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/products`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-224 | see 02 | products | ProductDetailPage | Back to Catalogue | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-225 | see 02 | products | ProductDetailPage | ← Back to Product Catalogue | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |

## reconciliation — `ReconciliationDashboardPage.tsx` (`/reconciliation`)

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-226 | see 02 | reconciliation | ReconciliationDashboardPage | Confirm Resolution | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-227 | see 02 | reconciliation | ReconciliationDashboardPage | Create Dispute & Hold | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |
| BTN-228 | see 02 | reconciliation | ReconciliationDashboardPage | Refresh | Reloads the data shown | Same page |  | Not Run |  |
| BTN-229 | see 02 | reconciliation | ReconciliationDashboardPage | Save Resolution | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |
| BTN-230 | see 02 | reconciliation | ReconciliationDashboardPage | Submit Proposal | Validates and submits; shows success; status changes | Same page or the next step |  | Not Run |  |
| BTN-231 | see 02 | reconciliation | ReconciliationDashboardPage | Tab: Adjustments & SOD-07 | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-232 | see 02 | reconciliation | ReconciliationDashboardPage | Tab: Bank Settlement | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-233 | see 02 | reconciliation | ReconciliationDashboardPage | Tab: Commission Matches | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-234 | see 02 | reconciliation | ReconciliationDashboardPage | Tab: Disputes & Holds | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-235 | see 02 | reconciliation | ReconciliationDashboardPage | Tab: Exceptions Workbench | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-236 | see 02 | reconciliation | ReconciliationDashboardPage | Tab: Lender Statements | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## reporting — `MisExtractsPanel.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-237 | see 02 | reporting | MisExtractsPanel | Save schedule | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |

## reporting — `ReportingPage.tsx` (`/reports`)

Roles: branch-mgr, compliance.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-238 | branch-mgr, compliance | reporting | ReportingPage | Tab: Daily Control Totals | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-239 | branch-mgr, compliance | reporting | ReportingPage | Tab: Exports & Schedules (ENT-111) | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-240 | branch-mgr, compliance | reporting | ReportingPage | Tab: Metric Registry (ENT-094) | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-241 | branch-mgr, compliance | reporting | ReportingPage | Tab: Multi-Category Dashboards | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-242 | branch-mgr, compliance | reporting | ReportingPage | Tab: Report Catalogue & Runner | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-243 | branch-mgr, compliance | reporting | ReportingPage | Tab: Standard MIS extracts | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## rules — `RulesListPage.tsx` (`/rules`)

Roles: policy-mgr.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-244 | policy-mgr | rules | RulesListPage | Tab: Decision Registry | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-245 | policy-mgr | rules | RulesListPage | Tab: Rule Sets | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## sanctions — `SanctionsPanel.tsx`

Roles: roles with access to the parent screen (document 02).

Links on this page: `/lender-cases/`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-246 | see 02 | sanctions | SanctionsPanel | Approve Exception | Approves after confirmation; status changes; audited | Same page |  | Not Run |  |
| BTN-247 | see 02 | sanctions | SanctionsPanel | Confirm Cancellation | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-248 | see 02 | sanctions | SanctionsPanel | Save Sanction | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |
| BTN-249 | see 02 | sanctions | SanctionsPanel | Submit Decision | Validates and submits; shows success; status changes | Same page or the next step |  | Not Run |  |
| BTN-250 | see 02 | sanctions | SanctionsPanel | Void Tranche | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## staff-incentives — `StaffIncentivesPage.tsx` (`/staff-incentives`)

Roles: owner, branch-mgr.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-251 | owner, branch-mgr | staff-incentives | StaffIncentivesPage | Close | Closes the dialog | Same page |  | Not Run |  |
| BTN-252 | owner, branch-mgr | staff-incentives | StaffIncentivesPage | Keep the draft | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-253 | owner, branch-mgr | staff-incentives | StaffIncentivesPage | Tab: Monthly runs | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-254 | owner, branch-mgr | staff-incentives | StaffIncentivesPage | Tab: Plans | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## support — `ReportProblemButton.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-255 | see 02 | support | ReportProblemButton | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-256 | see 02 | support | ReportProblemButton | Send to support | Sends after confirmation; a success message appears | Same page |  | Not Run |  |

## support — `TicketTable.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-257 | see 02 | support | TicketTable | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-258 | see 02 | support | TicketTable | Resolve | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |

## targets — `TargetsPage.tsx` (`/targets`)

Roles: branch-mgr.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-259 | branch-mgr | targets | TargetsPage | Confirm Rejection | Rejects with a reason; status changes; audited | Same page |  | Not Run |  |
| BTN-260 | branch-mgr | targets | TargetsPage | Tab: All | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-261 | branch-mgr | targets | TargetsPage | Tab: Approved | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-262 | branch-mgr | targets | TargetsPage | Tab: Pending Approval | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-263 | branch-mgr | targets | TargetsPage | Tab: Rejected | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-264 | branch-mgr | targets | TargetsPage | Tab: Superseded | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## tasks — `TaskDialogs.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-265 | see 02 | tasks | TaskDialogs | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-266 | see 02 | tasks | TaskDialogs | Complete task | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-267 | see 02 | tasks | TaskDialogs | Create task | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |

## tasks — `TaskList.tsx` (`/tasks`)

Roles: owner, branch-mgr, team-mgr, rm, telecaller, loan-ops.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-268 | owner, branch-mgr, team-mgr, rm | tasks | TaskList | Tab: All Visible | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-269 | owner, branch-mgr, team-mgr, rm | tasks | TaskList | Tab: Mine | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-270 | owner, branch-mgr, team-mgr, rm | tasks | TaskList | Tab: Queues | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## users — `DeleteAccountDialog.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-271 | see 02 | users | DeleteAccountDialog | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## users — `UserCreatePage.tsx` (`/users/new`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/users`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-272 | see 02 | users | UserCreatePage | ← Back to Staff Directory | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-273 | see 02 | users | UserCreatePage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## users — `UserDetailPage.tsx` (`/users/:id`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/users`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-274 | see 02 | users | UserDetailPage | ← Back to Staff Directory | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-275 | see 02 | users | UserDetailPage | Back to Staff Directory | Returns to the previous list page without saving | The list page it came from |  | Not Run |  |
| BTN-276 | see 02 | users | UserDetailPage | Tab: Account Status | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-277 | see 02 | users | UserDetailPage | Tab: Audit & Details | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-278 | see 02 | users | UserDetailPage | Tab: Profile Settings | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## users — `UserListPage.tsx` (`/users`)

Roles: tenant-admin, owner, branch-mgr.

Links on this page: `/users/new`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-279 | tenant-admin, owner, branch-mgr | users | UserListPage | + Add New User | Opens the add form or adds the item; it appears in the list | Same page, updated |  | Not Run |  |
| BTN-280 | tenant-admin, owner, branch-mgr | users | UserListPage | Create First User | Opens the create form, or saves the new record and shows it in the list | Create form, then the new record |  | Not Run |  |

## verifications — `VerificationCreateDialog.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-281 | see 02 | verifications | VerificationCreateDialog | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |

## verifications — `VerificationDetailPage.tsx` (`/verifications/:id`)

Roles: roles with access to the parent screen (document 02).

Links on this page: `/applications/`, `/verifications`. Each must open an existing screen.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-282 | see 02 | verifications | VerificationDetailPage | Save Changes | Validates and saves; shows a success message; new values stay after refresh | Stays on the page or returns to the detail view |  | Not Run |  |
| BTN-283 | see 02 | verifications | VerificationDetailPage | Submit Attestation | Validates and submits; shows success; status changes | Same page or the next step |  | Not Run |  |
| BTN-284 | see 02 | verifications | VerificationDetailPage | Submit Final Verdict | Validates and submits; shows success; status changes | Same page or the next step |  | Not Run |  |

## verifications — `VerificationListPage.tsx` (`/verifications`)

Roles: owner, branch-mgr, loan-ops, compliance.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-285 | owner, branch-mgr, loan-ops, compliance | verifications | VerificationListPage | Refresh | Reloads the data shown | Same page |  | Not Run |  |

## verifications — `BureauCard.tsx`

Roles: roles with access to the parent screen (document 02).

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-286 | see 02 | verifications | BureauCard | Record consent | Opens the record form, then saves the record | Same page |  | Not Run |  |

## visits — `VisitsPage.tsx` (`/visits`)

Roles: branch-mgr, team-mgr, rm, telecaller.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-287 | branch-mgr, team-mgr, rm, telecaller | visits | VisitsPage | Cancel | Closes the form or dialog; nothing is saved | Stays on the same page |  | Not Run |  |
| BTN-288 | branch-mgr, team-mgr, rm, telecaller | visits | VisitsPage | Mark visited | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-289 | branch-mgr, team-mgr, rm, telecaller | visits | VisitsPage | Missed | Performs the action named on the button; shows success or a clear error | Same page unless the label names a screen |  | Not Run |  |
| BTN-290 | branch-mgr, team-mgr, rm, telecaller | visits | VisitsPage | Tab: My day | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-291 | branch-mgr, team-mgr, rm, telecaller | visits | VisitsPage | Tab: Team | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |

## workforce — `WorkforcePage.tsx` (`/workforce`)

Roles: tenant-admin, owner, branch-mgr, team-mgr, rm, telecaller, loan-ops, policy-mgr.

| ID | Role | Module | Page | Button | Expected Action | Expected Redirect | Actual Result | Status | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTN-292 | tenant-admin, owner, branch-mgr, team-mgr | workforce | WorkforcePage | Tab: My attendance | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |
| BTN-293 | tenant-admin, owner, branch-mgr, team-mgr | workforce | WorkforcePage | Tab: Team | Shows the tab's content; URL or state keeps the tab on refresh | Same page |  | Not Run |  |


Total button and tab rows: 293.

## Global controls (every role)

| ID | Control | Expected Action | Expected Redirect | Actual Result | Status |
| --- | --- | --- | --- | --- | --- |
| GLB-01 | Sidebar items | Open the named screen; active item highlighted | The screen's route |  | Not Run |
| GLB-02 | Sidebar search ("Search menu…") | Filters menu items as you type; Enter opens the first | The chosen screen |  | Not Run |
| GLB-03 | Notifications bell | Opens the notifications panel; unread count updates | /notifications from "View all" |  | Not Run |
| GLB-04 | Profile menu | Shows name, role, Security and Sign out | — |  | Not Run |
| GLB-05 | Sign out | Ends the session | /login |  | Not Run |
| GLB-06 | Breadcrumbs | Each crumb opens its level | The crumb's screen |  | Not Run |
| GLB-07 | Browser Back | Returns to the previous screen with its filters | Previous screen |  | Not Run |
| GLB-08 | Table pagination and sorting | Next/previous pages load; sort toggles order | Same page |  | Not Run |

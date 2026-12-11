# 05 — CRUD Operations Testing

One table per API resource that the screens create, read, update or delete. Endpoints and permissions are from the routers in `apps/api/src/modules`. Run with a role that holds the permission; repeat the Create with a role that does not and expect 403. Use synthetic data and delete only records you created.

## `activities` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-001-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/activities |  | Not Run |  |  |
| CRUD-001-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/activities/:id; GET /v1/activities |  | Not Run |  |  |
| CRUD-001-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/activities/:id  |  | Not Run |  |  |
| CRUD-001-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-001-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `adjustments` (module: reconciliation)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-002-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/adjustments; POST /v1/adjustments/:id/approval [adjustment.approve] |  | Not Run |  |  |
| CRUD-002-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/adjustments |  | Not Run |  |  |
| CRUD-002-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-002-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `applications` (module: integrations)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-003-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/applications/:id/fraud-checks [fraud.read]; POST /v1/applications/:id/fraud-checks/:checkId/override [fraud.override]; POST /v1/applications/:id/aa-consents [bank_analysis.run] |  | Not Run |  |  |
| CRUD-003-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/applications/:id/fraud-check [fraud.read]; GET /v1/applications/:id/fraud-checks [fraud.read]; GET /v1/applications/:id/aa-consents/latest [bank_analysis.read] |  | Not Run |  |  |
| CRUD-003-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/applications/:id [application.update]; PATCH /v1/applications/:id/collateral/:collateralId [application.update] PUT /v1/applications/:id/hold [application.hold]; PUT /v1/applications/:id/eligibility-inputs [app |  | Not Run |  |  |
| CRUD-003-D | Delete or archive | Record you created | 1) Delete; confirm 2) Refresh the list | — | Confirmation asked; record gone or marked archived; second delete returns 404. API: DELETE /v1/applications/:id/collateral/:collateralId [application.update]; DELETE /v1/applications/:id/insurance-lines/:lineId [application.update] |  | Not Run |  |  |
| CRUD-003-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `apply` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-004-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/apply/:token |  | Not Run |  |  |
| CRUD-004-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-004-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `apply-links` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-005-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/apply-links [lead.create] |  | Not Run |  |  |
| CRUD-005-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-005-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `attendance` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-006-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/attendance/check-in; POST /v1/attendance/check-out |  | Not Run |  |  |
| CRUD-006-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/attendance/me/today; GET /v1/attendance |  | Not Run |  |  |
| CRUD-006-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-006-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `attribution-change-requests` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-007-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/attribution-change-requests; POST /v1/attribution-change-requests/:id/approval [connector.attribution_change] |  | Not Run |  |  |
| CRUD-007-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/attribution-change-requests |  | Not Run |  |  |
| CRUD-007-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-007-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `attribution-disputes` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-008-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/attribution-disputes/:id/resolution [connector.dispute_resolve] |  | Not Run |  |  |
| CRUD-008-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/attribution-disputes |  | Not Run |  |  |
| CRUD-008-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-008-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `audit-chain` (module: audit)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-009-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/audit-chain/seal [audit.seal] |  | Not Run |  |  |
| CRUD-009-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/audit-chain/verification [audit.read] |  | Not Run |  |  |
| CRUD-009-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-009-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `automation-executions` (module: automation)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-010-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/automation-executions/:id/interventions [automation.operate,automation.operator] |  | Not Run |  |  |
| CRUD-010-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/automation-executions [automation.read] |  | Not Run |  |  |
| CRUD-010-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-010-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `automation-versions` (module: automation)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-011-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/automation-versions/:id/approval [automation.approve]; POST /v1/automation-versions/:id/enable [automation.author,automation.manage]; POST /v1/automation-versions/:id/dry-runs [automation.author,automation.execu |  | Not Run |  |  |
| CRUD-011-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-011-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `automations` (module: automation)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-012-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/automations [automation.author]; POST /v1/automations/executions/:executionId/cancel [automation.operator]; POST /v1/automations/executions/:executionId/resume [automation.operator] |  | Not Run |  |  |
| CRUD-012-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/automations [automation.read]; GET /v1/automations/executions [automation.read]; GET /v1/automations/executions/:executionId [automation.read] |  | Not Run |  |  |
| CRUD-012-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/automations/:id [automation.author]  |  | Not Run |  |  |
| CRUD-012-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-012-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `branches` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-013-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/branches [org.manage]; POST /v1/branches/:id/deactivation [org.manage] |  | Not Run |  |  |
| CRUD-013-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/branches; GET /v1/branches/:id |  | Not Run |  |  |
| CRUD-013-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/branches/:id [org.manage]  |  | Not Run |  |  |
| CRUD-013-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-013-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `calendars` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-014-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/calendars |  | Not Run |  |  |
| CRUD-014-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/calendars/:id |  | Not Run |  |  |
| CRUD-014-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-014-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `clawbacks` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-015-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/clawbacks; POST /v1/clawbacks/:id/approval [adjustment.approve]; POST /v1/clawbacks/:id/rejection [adjustment.approve] |  | Not Run |  |  |
| CRUD-015-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-015-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `commission` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-016-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/commission/calculate |  | Not Run |  |  |
| CRUD-016-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-016-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `commission-plans` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-017-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/commission-plans; POST /v1/commission-plans/:planId/slabs; POST /v1/commission-plans/:planId/slabs/preview |  | Not Run |  |  |
| CRUD-017-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/commission-plans; GET /v1/commission-plans/:id; GET /v1/commission-plans/:planId/slabs |  | Not Run |  |  |
| CRUD-017-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/commission-plans/:id; PATCH /v1/commission-plans/:planId/slabs/:slabId  |  | Not Run |  |  |
| CRUD-017-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-017-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `complaints` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-018-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/complaints [complaint.create]; POST /v1/complaints/:id/resolution [complaint.manage] |  | Not Run |  |  |
| CRUD-018-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/complaints; GET /v1/complaints/:id |  | Not Run |  |  |
| CRUD-018-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/complaints/:id [complaint.manage]  |  | Not Run |  |  |
| CRUD-018-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-018-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `conditions` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-019-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/conditions/:id  |  | Not Run |  |  |
| CRUD-019-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-019-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `config` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-020-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/config [settings.manage] |  | Not Run |  |  |
| CRUD-020-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/config [settings.manage]  |  | Not Run |  |  |
| CRUD-020-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-020-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `config-bundles` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-021-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/config-bundles/export; POST /v1/config-bundles/import |  | Not Run |  |  |
| CRUD-021-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-021-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `connectors` (module: invoices)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-022-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/connectors; POST /v1/connectors/:id/activation; POST /v1/connectors/:id/status |  | Not Run |  |  |
| CRUD-022-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/connectors/:id/invoice-statements; GET /v1/connectors; GET /v1/connectors/lookup |  | Not Run |  |  |
| CRUD-022-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/connectors/:id PUT /v1/connectors/:id/tax-profile |  | Not Run |  |  |
| CRUD-022-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-022-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `consents` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-023-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/consents/:id/withdrawal |  | Not Run |  |  |
| CRUD-023-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-023-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `customers` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-024-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/customers/:id/contact-points [customer.update]; POST /v1/customers/:id/merge [lead.merge]; POST /v1/customers/:id/reveal [customer.reveal_sensitive] |  | Not Run |  |  |
| CRUD-024-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/customers/:id/profile [customer.read]; GET /v1/customers/:id/identity [customer.read]; GET /v1/customers/:id/addresses [customer.read] |  | Not Run |  |  |
| CRUD-024-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/customers/:id/addresses/:addressId [customer.update]; PATCH /v1/customers/:id PUT /v1/customers/:id/profile [customer.update]; PUT /v1/customers/:id/identity [customer.update]; PUT /v1/customers/:id/preferences |  | Not Run |  |  |
| CRUD-024-D | Delete or archive | Record you created | 1) Delete; confirm 2) Refresh the list | — | Confirmation asked; record gone or marked archived; second delete returns 404. API: DELETE /v1/customers/:id/addresses/:addressId [customer.update] |  | Not Run |  |  |
| CRUD-024-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `data-breaches` (module: compliance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-025-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/data-breaches |  | Not Run |  |  |
| CRUD-025-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/data-breaches; GET /v1/data-breaches/:id |  | Not Run |  |  |
| CRUD-025-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/data-breaches/:id  |  | Not Run |  |  |
| CRUD-025-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-025-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `data-subject-requests` (module: compliance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-026-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/data-subject-requests [privacy.manage] |  | Not Run |  |  |
| CRUD-026-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/data-subject-requests [privacy.manage] |  | Not Run |  |  |
| CRUD-026-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/data-subject-requests/:id [privacy.manage]  |  | Not Run |  |  |
| CRUD-026-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-026-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `dead-letters` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-027-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/dead-letters/:id/replay [integration.dlq_manage]; POST /v1/dead-letters/:id/discard [integration.dlq_manage] |  | Not Run |  |  |
| CRUD-027-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/dead-letters [integration.dlq_manage] |  | Not Run |  |  |
| CRUD-027-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-027-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `decisions` (module: rules)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-028-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/decisions/:decisionKey/evaluations [rule.simulate] |  | Not Run |  |  |
| CRUD-028-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-028-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `disputes` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-029-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/disputes [finance.dispute]; POST /v1/disputes |  | Not Run |  |  |
| CRUD-029-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/disputes; GET /v1/disputes |  | Not Run |  |  |
| CRUD-029-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/disputes/:id [finance.reconcile]  |  | Not Run |  |  |
| CRUD-029-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-029-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `document-types` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-030-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/document-types [config.manage] |  | Not Run |  |  |
| CRUD-030-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/document-types |  | Not Run |  |  |
| CRUD-030-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-030-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `document-uploads` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-031-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/document-uploads/:token |  | Not Run |  |  |
| CRUD-031-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-031-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `document-versions` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-032-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/document-versions/:id/rescan [document.upload]; POST /v1/document-versions/:id/extraction [document.upload]; POST /v1/document-versions/:id/reviews [document.review] |  | Not Run |  |  |
| CRUD-032-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-032-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `documents` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-033-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/documents/upload-intents [document.upload] |  | Not Run |  |  |
| CRUD-033-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/documents/:id [document.view] |  | Not Run |  |  |
| CRUD-033-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-033-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `drip-campaigns` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-034-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/drip-campaigns; POST /v1/drip-campaigns/:id/activation; POST /v1/drip-campaigns/:id/pause |  | Not Run |  |  |
| CRUD-034-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/drip-campaigns; GET /v1/drip-campaigns/:id; GET /v1/drip-campaigns/:id/enrolments |  | Not Run |  |  |
| CRUD-034-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/drip-campaigns/:id  |  | Not Run |  |  |
| CRUD-034-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-034-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `duplicate-reviews` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-035-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/duplicate-reviews/:id/resolution [lead.merge] |  | Not Run |  |  |
| CRUD-035-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/duplicate-reviews [lead.merge] |  | Not Run |  |  |
| CRUD-035-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-035-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `eligibility-assessments` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-036-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/eligibility-assessments/:id/overrides [eligibility.override] |  | Not Run |  |  |
| CRUD-036-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-036-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `emi-calculations` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-037-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/emi-calculations [lender_policy.read] |  | Not Run |  |  |
| CRUD-037-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-037-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `empanelments` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-038-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/empanelments/expiring |  | Not Run |  |  |
| CRUD-038-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/empanelments/:id [config.manage,lender.manage]  |  | Not Run |  |  |
| CRUD-038-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-038-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `evidence-packs` (module: audit)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-039-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/evidence-packs [audit.export_evidence] |  | Not Run |  |  |
| CRUD-039-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/evidence-packs/:id [audit.export_evidence]; GET /v1/evidence-packs/:id/download [audit.export_evidence]; GET /v1/evidence-packs [audit.export_evidence] |  | Not Run |  |  |
| CRUD-039-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-039-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `exports` (module: reporting)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-040-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/exports |  | Not Run |  |  |
| CRUD-040-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/exports/:id; GET /v1/exports/:id/download; GET /v1/exports |  | Not Run |  |  |
| CRUD-040-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-040-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `feedback` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-041-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/feedback/:token |  | Not Run |  |  |
| CRUD-041-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/feedback/:token; GET /v1/feedback/settings [config.manage]; GET /v1/feedback/report |  | Not Run |  |  |
| CRUD-041-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/feedback/settings [config.manage] |  | Not Run |  |  |
| CRUD-041-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-041-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `feedback-reviews` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-042-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/feedback-reviews/:id |  | Not Run |  |  |
| CRUD-042-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/feedback-reviews |  | Not Run |  |  |
| CRUD-042-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-042-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `fraud` (module: integrations)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-043-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/fraud/negative-list [fraud.override]; POST /v1/fraud/negative-list/:id/deactivate [fraud.override] |  | Not Run |  |  |
| CRUD-043-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/fraud/negative-list [fraud.read] |  | Not Run |  |  |
| CRUD-043-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-043-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `imports` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-044-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/imports; POST /v1/imports/:id/mapping; POST /v1/imports/:id/commit |  | Not Run |  |  |
| CRUD-044-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/imports/:id; GET /v1/imports/:id/report; GET /v1/imports |  | Not Run |  |  |
| CRUD-044-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-044-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `integrations` (module: integrations)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-045-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/integrations/:provider/ping [config.manage,integration.manage] |  | Not Run |  |  |
| CRUD-045-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/integrations/capabilities; GET /v1/integrations [config.manage,integration.read]; GET /v1/integrations/:provider [config.manage,integration.read] |  | Not Run |  |  |
| CRUD-045-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/integrations/:provider [config.manage,integration.manage] |  | Not Run |  |  |
| CRUD-045-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-045-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `invoices` (module: invoices)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-046-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/invoices; POST /v1/invoices/lender-commission; POST /v1/invoices/:id/status |  | Not Run |  |  |
| CRUD-046-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/invoices; GET /v1/invoices/accounting-export; GET /v1/invoices/:id |  | Not Run |  |  |
| CRUD-046-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-046-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `labels` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-047-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/labels |  | Not Run |  |  |
| CRUD-047-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/labels |  | Not Run |  |  |
| CRUD-047-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-047-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lead-sources` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-048-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lead-sources [integration.manage]; POST /v1/lead-sources/:id/secret [integration.manage]; POST /v1/lead-sources/:connectorId/events |  | Not Run |  |  |
| CRUD-048-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/lead-sources; GET /v1/lead-sources/:id/events [lead.create]; GET /v1/lead-sources/:connectorId/events |  | Not Run |  |  |
| CRUD-048-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/lead-sources/:id [integration.manage]  |  | Not Run |  |  |
| CRUD-048-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-048-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `leads` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-049-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/leads/:id/reroute [lead.assign]; POST /v1/leads/bulk-assignments [lead.assign]; POST /v1/leads/:id/restore [lead.archive,lead.create] |  | Not Run |  |  |
| CRUD-049-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/leads/:id/enquiry-history; GET /v1/leads; GET /v1/leads/:id |  | Not Run |  |  |
| CRUD-049-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/leads/:id  |  | Not Run |  |  |
| CRUD-049-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-049-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lender-api` (module: integrations)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-050-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lender-api/webhooks/:pathId |  | Not Run |  |  |
| CRUD-050-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-050-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lender-cases` (module: integrations)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-051-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lender-cases/:id/api-push [lender_case.submit]; POST /v1/lender-cases/:id/dedupe-results [lender_case.update_status]; POST /v1/lender-cases/:id/fees |  | Not Run |  |  |
| CRUD-051-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/lender-cases/:id/api-status [lender_case.read]; GET /v1/lender-cases/:id/pack [lender_case.submit]; GET /v1/lender-cases/:id/dedupe-results [lender_case.read] |  | Not Run |  |  |
| CRUD-051-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/lender-cases/:id/fees/:feeId  |  | Not Run |  |  |
| CRUD-051-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-051-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lender-email` (module: integrations)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-052-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lender-email/inbound/:pathId; POST /v1/lender-email/inbox/secret [integration.manage] |  | Not Run |  |  |
| CRUD-052-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/lender-email/inbox |  | Not Run |  |  |
| CRUD-052-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/lender-email/inbox [integration.manage] |  | Not Run |  |  |
| CRUD-052-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-052-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lender-emails` (module: integrations)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-053-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lender-emails/:id/accept [lender_case.update_status]; POST /v1/lender-emails/:id/reject [lender_case.update_status] |  | Not Run |  |  |
| CRUD-053-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/lender-emails; GET /v1/lender-emails/:id |  | Not Run |  |  |
| CRUD-053-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-053-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lender-policies` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-054-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lender-policies [lender_policy.manage]; POST /v1/lender-policies/:id/transitions [lender_policy.manage,rule.approve] |  | Not Run |  |  |
| CRUD-054-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/lender-policies [lender_policy.read]; GET /v1/lender-policies/:id [lender_policy.read] |  | Not Run |  |  |
| CRUD-054-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/lender-policies/:id [lender_policy.manage]  |  | Not Run |  |  |
| CRUD-054-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-054-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lender-queries` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-055-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lender-queries/:id/responses |  | Not Run |  |  |
| CRUD-055-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-055-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lender-statements` (module: reconciliation)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-056-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lender-statements; POST /v1/lender-statements/:id/match |  | Not Run |  |  |
| CRUD-056-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/lender-statements; GET /v1/lender-statements/:id |  | Not Run |  |  |
| CRUD-056-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-056-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `lenders` (module: integrations)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-057-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/lenders/:id/api-connection/test [integration.manage]; POST /v1/lenders [config.manage,lender.manage]; POST /v1/lenders/:id/empanelments [config.manage,lender.manage] |  | Not Run |  |  |
| CRUD-057-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/lenders/:id/api-connection; GET /v1/lenders/:id/email-rule; GET /v1/lenders/:id/contacts |  | Not Run |  |  |
| CRUD-057-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/lenders/:id [config.manage,lender.manage] PUT /v1/lenders/:id/api-connection [integration.manage]; PUT /v1/lenders/:id/email-rule [integration.manage]; PUT /v1/lenders/:id/contacts [config.manage,lender.manage] |  | Not Run |  |  |
| CRUD-057-D | Delete or archive | Record you created | 1) Delete; confirm 2) Refresh the list | — | Confirmation asked; record gone or marked archived; second delete returns 404. API: DELETE /v1/lenders/:id/contacts/:contactId [config.manage,lender.manage] |  | Not Run |  |  |
| CRUD-057-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `masters` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-058-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/masters/:dataset; GET /v1/masters/:dataset/overrides; GET /v1/masters/:dataset/:code |  | Not Run |  |  |
| CRUD-058-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/masters/:dataset/overrides/:code |  | Not Run |  |  |
| CRUD-058-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-058-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `me` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-059-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/me/push-subscriptions |  | Not Run |  |  |
| CRUD-059-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/me/push-config; GET /v1/me/push-subscriptions; GET /v1/me |  | Not Run |  |  |
| CRUD-059-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/me  |  | Not Run |  |  |
| CRUD-059-D | Delete or archive | Record you created | 1) Delete; confirm 2) Refresh the list | — | Confirmation asked; record gone or marked archived; second delete returns 404. API: DELETE /v1/me/push-subscriptions/:id |  | Not Run |  |  |
| CRUD-059-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `message-templates` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-060-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/message-templates [message_template.manage]; POST /v1/message-templates/:id/approval; POST /v1/message-templates/:id/provider-sync |  | Not Run |  |  |
| CRUD-060-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/message-templates |  | Not Run |  |  |
| CRUD-060-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-060-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `messages` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-061-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/messages/:id/simulate-delivery; POST /v1/messages |  | Not Run |  |  |
| CRUD-061-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/messages |  | Not Run |  |  |
| CRUD-061-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-061-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `notifications` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-062-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/notifications/read; POST /v1/notifications/read-all |  | Not Run |  |  |
| CRUD-062-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/notifications; GET /v1/notifications/stream |  | Not Run |  |  |
| CRUD-062-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-062-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `organisations` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-063-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/organisations [org.manage]; GET /v1/organisations/:id [org.manage] |  | Not Run |  |  |
| CRUD-063-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/organisations/:id [org.manage]  |  | Not Run |  |  |
| CRUD-063-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-063-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `partner` (module: partner-api)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-064-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/partner/api-keys; POST /v1/partner/leads; POST /v1/partner/applications |  | Not Run |  |  |
| CRUD-064-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/partner/leads/:id; GET /v1/partner/leads; GET /v1/partner/applications/:id |  | Not Run |  |  |
| CRUD-064-D | Delete or archive | Record you created | 1) Delete; confirm 2) Refresh the list | — | Confirmation asked; record gone or marked archived; second delete returns 404. API: DELETE /v1/partner/webhooks/subscriptions/:id |  | Not Run |  |  |
| CRUD-064-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `partner-invites` (module: partner-portal)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-065-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/partner-invites |  | Not Run |  |  |
| CRUD-065-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-065-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `partner-portal` (module: partner-portal)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-066-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/partner-portal/settings |  | Not Run |  |  |
| CRUD-066-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/partner-portal/settings |  | Not Run |  |  |
| CRUD-066-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-066-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `partner-signups` (module: partner-portal)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-067-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/partner-signups; POST /v1/partner-signups/:id/approval |  | Not Run |  |  |
| CRUD-067-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/partner-signups/:token; GET /v1/partner-signups; GET /v1/partner-signups/:id |  | Not Run |  |  |
| CRUD-067-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-067-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `payout-batches` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-068-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/payout-batches [payout.disburse]; POST /v1/payout-batches/:id/dispatch-gateway [payout.disburse] |  | Not Run |  |  |
| CRUD-068-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/payout-batches/:id/bank-file [payout.disburse,payout.record_payment] |  | Not Run |  |  |
| CRUD-068-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-068-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `payout-requests` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-069-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/payout-requests; POST /v1/payout-requests [payout.request]; POST /v1/payout-requests/:id/approval [payout.approve] |  | Not Run |  |  |
| CRUD-069-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/payout-requests [payout.view]; GET /v1/payout-requests/:id [payout.view] |  | Not Run |  |  |
| CRUD-069-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-069-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `pdd-items` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-070-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/pdd-items/:id  |  | Not Run |  |  |
| CRUD-070-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-070-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `picklists` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-071-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/picklists/:category/values |  | Not Run |  |  |
| CRUD-071-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/picklists/:category |  | Not Run |  |  |
| CRUD-071-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-071-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `privacy` (module: compliance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-072-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/privacy/consent-check |  | Not Run |  |  |
| CRUD-072-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/privacy/data-sharing-records; GET /v1/privacy/stats |  | Not Run |  |  |
| CRUD-072-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-072-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `products` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-073-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/products [config.manage,product.manage]; POST /v1/products/:id/status [config.manage,product.manage]; POST /v1/products/:id/versions [config.manage,product.manage] |  | Not Run |  |  |
| CRUD-073-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/products; GET /v1/products/:id; GET /v1/products/:id/versions |  | Not Run |  |  |
| CRUD-073-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/products/:id [config.manage,product.manage]  |  | Not Run |  |  |
| CRUD-073-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-073-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `reason-masters` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-074-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/reason-masters [config.manage] |  | Not Run |  |  |
| CRUD-074-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/reason-masters [lead.read] |  | Not Run |  |  |
| CRUD-074-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/reason-masters/:id [config.manage]  |  | Not Run |  |  |
| CRUD-074-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-074-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `recalculation-proposals` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-075-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/recalculation-proposals; POST /v1/recalculation-proposals/:id/approval [adjustment.approve] |  | Not Run |  |  |
| CRUD-075-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/recalculation-proposals; GET /v1/recalculation-proposals/:id |  | Not Run |  |  |
| CRUD-075-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-075-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `reconciliation` (module: reconciliation)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-076-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/reconciliation/payouts/:id/bank-reconcile [finance.reconcile] |  | Not Run |  |  |
| CRUD-076-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-076-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `reconciliation-exceptions` (module: reconciliation)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-077-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/reconciliation-exceptions/:id/resolution [finance.reconcile] |  | Not Run |  |  |
| CRUD-077-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/reconciliation-exceptions |  | Not Run |  |  |
| CRUD-077-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-077-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `reference-lists` (module: rules)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-078-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/reference-lists/:listId/versions [config.manage] |  | Not Run |  |  |
| CRUD-078-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/reference-lists [rule.author,rule.simulate] |  | Not Run |  |  |
| CRUD-078-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-078-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `referrals` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-079-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/referrals/consent-otp; POST /v1/referrals [lead.create]; POST /v1/referrals/:leadId/documents/upload-intents |  | Not Run |  |  |
| CRUD-079-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/referrals; GET /v1/referrals/:id; GET /v1/referrals/:leadId/documents |  | Not Run |  |  |
| CRUD-079-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-079-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `report-schedules` (module: reporting)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-080-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/report-schedules |  | Not Run |  |  |
| CRUD-080-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/report-schedules |  | Not Run |  |  |
| CRUD-080-D | Delete or archive | Record you created | 1) Delete; confirm 2) Refresh the list | — | Confirmation asked; record gone or marked archived; second delete returns 404. API: DELETE /v1/report-schedules/:id |  | Not Run |  |  |
| CRUD-080-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `reporting` (module: reporting)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-081-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/reporting/refresh |  | Not Run |  |  |
| CRUD-081-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/reporting/lender-funnel; GET /v1/reporting/commission-gap; GET /v1/reporting/turnaround |  | Not Run |  |  |
| CRUD-081-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-081-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `reports` (module: reporting)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-082-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/reports/:code/runs |  | Not Run |  |  |
| CRUD-082-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/reports; GET /v1/reports/:code/extract |  | Not Run |  |  |
| CRUD-082-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-082-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `retention-policies` (module: compliance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-083-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/retention-policies [privacy.manage] |  | Not Run |  |  |
| CRUD-083-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/retention-policies/:class [privacy.manage] |  | Not Run |  |  |
| CRUD-083-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-083-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `roles` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-084-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/roles [role.manage,user.manage] |  | Not Run |  |  |
| CRUD-084-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/roles [role.read]; GET /v1/roles/:id [role.read] |  | Not Run |  |  |
| CRUD-084-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/roles/:id [role.manage,user.manage]  |  | Not Run |  |  |
| CRUD-084-D | Delete or archive | Record you created | 1) Delete; confirm 2) Refresh the list | — | Confirmation asked; record gone or marked archived; second delete returns 404. API: DELETE /v1/roles/:id [role.manage,user.manage] |  | Not Run |  |  |
| CRUD-084-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `rule-set-versions` (module: rules)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-085-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/rule-set-versions/:versionId/validate [rule.author]; POST /v1/rule-set-versions/:versionId/simulations [rule.simulate]; POST /v1/rule-set-versions/:versionId/impact-analyses [rule.simulate] |  | Not Run |  |  |
| CRUD-085-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/rule-set-versions/:versionId [rule.author,rule.simulate] |  | Not Run |  |  |
| CRUD-085-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/rule-set-versions/:versionId [rule.author] |  | Not Run |  |  |
| CRUD-085-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-085-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `rule-sets` (module: rules)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-086-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/rule-sets [rule.author]; POST /v1/rule-sets/:ruleSetId/versions [rule.author]; POST /v1/rule-sets/:ruleSetId/comparisons [rule.simulate] |  | Not Run |  |  |
| CRUD-086-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/rule-sets [rule.author,rule.simulate]; GET /v1/rule-sets/:ruleSetId [rule.author,rule.simulate]; GET /v1/rule-sets/:ruleSetId/versions [rule.author,rule.simulate] |  | Not Run |  |  |
| CRUD-086-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-086-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `rule-test-cases` (module: rules)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-087-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/rule-test-cases/:testCaseId [rule.author] |  | Not Run |  |  |
| CRUD-087-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-087-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `sanctions` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-088-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/sanctions/:id/kfs-receipts [sanction.record]; POST /v1/sanctions/:id/conditions; POST /v1/sanctions/:id/pdd-items |  | Not Run |  |  |
| CRUD-088-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/sanctions/:id/kfs-receipts [sanction.read]; GET /v1/sanctions/:id/post-sanction; GET /v1/sanctions |  | Not Run |  |  |
| CRUD-088-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/sanctions/:id/post-sanction; PATCH /v1/sanctions/:id/offer  |  | Not Run |  |  |
| CRUD-088-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-088-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `settings` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-089-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/settings/effective |  | Not Run |  |  |
| CRUD-089-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/settings/:scope/:key |  | Not Run |  |  |
| CRUD-089-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-089-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `shares` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-090-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/shares [share.create]; POST /v1/shares/:id/revocation |  | Not Run |  |  |
| CRUD-090-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/shares |  | Not Run |  |  |
| CRUD-090-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-090-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `staff-incentives` (module: finance)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-091-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/staff-incentives/plans [incentive.manage]; POST /v1/staff-incentives/runs [incentive.manage]; POST /v1/staff-incentives/runs/:id/approval [incentive.approve] |  | Not Run |  |  |
| CRUD-091-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/staff-incentives/plans; GET /v1/staff-incentives/runs; GET /v1/staff-incentives/runs/:id |  | Not Run |  |  |
| CRUD-091-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/staff-incentives/lines/:id [incentive.manage] PUT /v1/staff-incentives/plans/:id [incentive.manage] |  | Not Run |  |  |
| CRUD-091-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-091-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `support-tickets` (module: support)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-092-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/support-tickets; POST /v1/support-tickets/:id/transitions |  | Not Run |  |  |
| CRUD-092-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/support-tickets/sla-settings; GET /v1/support-tickets; GET /v1/support-tickets/:id |  | Not Run |  |  |
| CRUD-092-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/support-tickets/:id PUT /v1/support-tickets/sla-settings |  | Not Run |  |  |
| CRUD-092-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-092-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `targets` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-093-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/targets; POST /v1/targets/:id/approval |  | Not Run |  |  |
| CRUD-093-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/targets; GET /v1/targets/:id; GET /v1/targets/:id/history |  | Not Run |  |  |
| CRUD-093-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-093-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `tasks` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-094-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/tasks; POST /v1/tasks/:id/completion; POST /v1/tasks/:id/snooze |  | Not Run |  |  |
| CRUD-094-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/tasks; GET /v1/tasks/:id |  | Not Run |  |  |
| CRUD-094-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/tasks/:id  |  | Not Run |  |  |
| CRUD-094-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-094-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `teams` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-095-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/teams |  | Not Run |  |  |
| CRUD-095-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/teams; GET /v1/teams/:id |  | Not Run |  |  |
| CRUD-095-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/teams/:id PUT /v1/teams/:id/members |  | Not Run |  |  |
| CRUD-095-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-095-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `telephony` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-096-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/telephony/calls; POST /v1/telephony/callbacks/:connectionId |  | Not Run |  |  |
| CRUD-096-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/telephony/calls; GET /v1/telephony/calls/:id; GET /v1/telephony/calls/:id/recording-link |  | Not Run |  |  |
| CRUD-096-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/telephony/agent-numbers/:userId |  | Not Run |  |  |
| CRUD-096-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-096-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `tranches` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-097-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/tranches/:id/verification; POST /v1/tranches/:id/exception-approval; POST /v1/tranches/:id/void |  | Not Run |  |  |
| CRUD-097-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/tranches/:id |  | Not Run |  |  |
| CRUD-097-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-097-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `upload` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-098-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/upload/:token/otp-verification; POST /v1/upload/:token/files |  | Not Run |  |  |
| CRUD-098-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/upload/:token |  | Not Run |  |  |
| CRUD-098-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-098-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `upload-intents` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-099-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/upload-intents/:id/completion [document.upload]; POST /v1/upload-intents/:id/completion |  | Not Run |  |  |
| CRUD-099-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-099-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `upload-links` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-100-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/upload-links [document.upload]; POST /v1/upload-links/:id/revocation |  | Not Run |  |  |
| CRUD-100-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/upload-links |  | Not Run |  |  |
| CRUD-100-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-100-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `users` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-101-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/users/:id/roles [role.manage,user.manage]; POST /v1/users/invitations [user.invite]; POST /v1/users/:id/invitation/resend [user.invite] |  | Not Run |  |  |
| CRUD-101-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/users [user.manage]; GET /v1/users/:id [user.manage]; GET /v1/users/:id/roles [role.read] |  | Not Run |  |  |
| CRUD-101-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/users/:id [user.manage] PUT /v1/users/:id/role-assignments [role.manage] |  | Not Run |  |  |
| CRUD-101-D | Delete or archive | Record you created | 1) Delete; confirm 2) Refresh the list | — | Confirmation asked; record gone or marked archived; second delete returns 404. API: DELETE /v1/users/:id/roles/:roleId [role.manage,user.manage] |  | Not Run |  |  |
| CRUD-101-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `v1` (module: platform-admin)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-102-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/v1/tenants [platform.tenant.create]; POST /v1/v1/tenants/:id/${suffix} [platform.tenant.suspend]; POST /v1/v1/tenants/:id/offboarding [platform.tenant.offboard] |  | Not Run |  |  |
| CRUD-102-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API:  PUT /v1/v1/tenants/:id/entitlements [platform.tenant.entitlements] |  | Not Run |  |  |
| CRUD-102-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-102-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `verification-requests` (module: verification)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-103-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/verification-requests [verification.create]; POST /v1/verification-requests/:id/complete [verification.complete]; POST /v1/verification-requests/:id/checklist-review [document.review,verification.perform] |  | Not Run |  |  |
| CRUD-103-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/verification-requests [verification.read]; GET /v1/verification-requests/:id [verification.read] |  | Not Run |  |  |
| CRUD-103-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/verification-requests/:id [verification.perform,verification.update]  |  | Not Run |  |  |
| CRUD-103-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-103-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `verifications` (module: origination)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-104-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/verifications [verification.perform]; POST /v1/verifications/checks [verification.perform] |  | Not Run |  |  |
| CRUD-104-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/verifications [verification.read]; GET /v1/verifications/:id [verification.read] |  | Not Run |  |  |
| CRUD-104-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-104-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `visit-plans` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-105-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/visit-plans; POST /v1/visit-plans/:id/visited; POST /v1/visit-plans/:id/missed |  | Not Run |  |  |
| CRUD-105-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/visit-plans; GET /v1/visit-plans/summary |  | Not Run |  |  |
| CRUD-105-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/visit-plans/:id  |  | Not Run |  |  |
| CRUD-105-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-105-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `webhook-subscriptions` (module: partner-api)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-106-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/webhook-subscriptions [config.manage,finance.view] |  | Not Run |  |  |
| CRUD-106-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/webhook-subscriptions |  | Not Run |  |  |
| CRUD-106-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-106-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `webhooks` (module: crm)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-107-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/webhooks/messaging/:provider/:connectionPathId; POST /v1/webhooks/:provider/:connectionPathId |  | Not Run |  |  |
| CRUD-107-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-107-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

## `work-queues` (module: platform)

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRUD-108-C | Create | Role holds the create permission | 1) Open the screen; click Create/Add 2) Fill required fields with synthetic data 3) Save | Synthetic record | Saved; appears in the list; audit event written. API: POST /v1/work-queues [config.manage] |  | Not Run |  |  |
| CRUD-108-R | Read list and detail | Records exist | 1) Open the list 2) Open one record | — | List paginates; detail matches saved values; out-of-scope ID returns 404. API: GET /v1/work-queues; GET /v1/work-queues/:id |  | Not Run |  |  |
| CRUD-108-U | Update | Record you created | 1) Open it; Edit; change one field; Save 2) Refresh | Changed value | Change kept after refresh; stale edit (old ETag) rejected with 412/409. API: PATCH /v1/work-queues/:id [config.manage] PUT /v1/work-queues/:id/members |  | Not Run |  |  |
| CRUD-108-D | No hard delete | — | 1) Look for a Delete button on the record | — | No delete offered (records are retained); any close or cancel action is audited |  | Not Run |  | N/A if the screen has no delete by design |
| CRUD-108-X | Create refused without permission | Role without the permission (document 02) | 1) Repeat Create, or send the POST from the browser console | — | Button hidden; API returns 403 PERMISSION_DENIED |  | Not Run |  |  |

# 07 — API and Security Testing

All data goes through the Express API under `/v1` with the user's access token. Run these from the browser console while signed in (`fetch('/v1/…')`) or with an API client. Never paste tokens into tickets or chat.

## Cross-cutting checks

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| API-SEC-01 | No token | — | 1) Call GET /v1/leads without Authorization | — | 401 UNAUTHENTICATED; error envelope { error: { code, message, httpStatus, correlationId } } |  | Not Run |  |  |
| API-SEC-02 | Expired or tampered token | — | 1) Change one character of the token; call /v1/me | — | 401 |  | Not Run |  |  |
| API-SEC-03 | Tenant ID in body ignored | Signed in | 1) POST a lead with tenantId of another tenant | Fake tenantId | Created in the user's own tenant only |  | Not Run |  |  |
| API-SEC-04 | Unknown ID | Signed in | 1) GET /v1/leads/lead_00000000000000000000000000 | — | 404, not 500 | GET credit reports for a made-up customer ID → 404, not 500 | Pass | Browser run 10 Dec 2026 |  |
| API-SEC-05 | Idempotency | Role may create | 1) POST the same create twice with the same Idempotency-Key | — | One record; second call returns the first result |  | Not Run |  |  |
| API-SEC-06 | Optimistic locking | Record exists | 1) PATCH with an old If-Match | — | 412/409; no change |  | Not Run |  |  |
| API-SEC-07 | Sensitive data in free text | Any free-text field | 1) Enter a synthetic PAN-shaped or 12-digit Aadhaar-shaped value in remarks | ABCDE1234F | 422 VALIDATION_ERROR | Fee-disclosure proof refuses a PAN pattern, but the document review comment accepted "PAN seen ABCDE1234F matches" (F-06) | Fail | Browser run 10 Dec 2026 |  |
| API-SEC-08 | Masking in lists | Leads exist | 1) GET /v1/leads | — | Mobile and e-mail masked | GET /v1/leads returns mobileMasked and emailMasked only; /v1/users returns no e-mail or phone | Pass | Browser run 10 Dec 2026 |  |
| API-SEC-09 | No secrets in responses or console | Any screen | 1) Open DevTools Console and Network | — | No tokens, keys, raw PAN or DOB printed |  | Not Run |  |  |
| API-SEC-10 | Pagination limit | — | 1) GET a list with limit=1000 | — | Capped at 200 or 422 |  | Not Run |  |  |
| API-SEC-11 | Step-up on sensitive actions | MFA off on the project | 1) Try a role change or payout | — | Refused with "project has no second factor" (by design until MFA is on) |  | Not Run |  |  |
| API-SEC-12 | Platform realm isolation | Super admin | 1) Call GET /v1/leads as super admin | — | 403 or 404; zero business data | Super admin is in its own "Platform Operations" tenant: /v1/leads and /v1/customers 403; lenders, products 0 rows; users 2 (platform only); audit shows platform events only; only Home, Security and Platform admin screens open, 54 others refused | Pass | Browser run 10 Dec 2026 |  |

## Endpoint permission table

Each row: call it as a role that has the permission (expect 2xx) and as one that does not (expect 403). Out-of-scope record IDs return 404.

### audit

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-001 | GET | /v1/audit-events | audit.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-002 | GET | /v1/audit-events/:id | audit.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-003 | GET | /v1/audit-events/:id/decision-record | audit.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-004 | GET | /v1/audit-chain/verification | audit.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-005 | POST | /v1/audit-chain/seal | audit.seal | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-006 | POST | /v1/evidence-packs | audit.export_evidence | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-007 | GET | /v1/evidence-packs/:id | audit.export_evidence | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-008 | GET | /v1/evidence-packs/:id/download | audit.export_evidence | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-009 | GET | /v1/evidence-packs | audit.export_evidence | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### automation

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-010 | GET | /v1/automations | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-011 | POST | /v1/automations | automation.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-012 | GET | /v1/automations/executions | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-013 | GET | /v1/automations/executions/:executionId | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-014 | GET | /v1/automations/executions/:executionId/steps | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-015 | POST | /v1/automations/executions/:executionId/cancel | automation.operator | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-016 | POST | /v1/automations/executions/:executionId/resume | automation.operator | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-017 | POST | /v1/automations/executions/:executionId/steps/:stepIndex/skip | automation.operator | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-018 | GET | /v1/automations/dead-letters | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-019 | GET | /v1/automations/dead-letters/:id | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-020 | POST | /v1/automations/dead-letters/:id/resolve | automation.operator | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-021 | GET | /v1/automations/:id | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-022 | PATCH | /v1/automations/:id | automation.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-023 | GET | /v1/automations/:id/versions | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-024 | POST | /v1/automations/:id/versions | automation.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-025 | GET | /v1/automations/:id/versions/:versionId | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-026 | POST | /v1/automations/:id/versions/:versionId/review | automation.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-027 | POST | /v1/automations/:id/execute | automation.execute | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-028 | POST | /v1/automation-versions/:id/approval | automation.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-029 | POST | /v1/automation-versions/:id/enable | automation.author, automation.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-030 | POST | /v1/automation-versions/:id/dry-runs | automation.author, automation.execute, automation.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-031 | GET | /v1/automation-executions | automation.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-032 | POST | /v1/automation-executions/:id/interventions | automation.operate, automation.operator | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### compliance

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-033 | POST | /v1/data-breaches | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-034 | GET | /v1/data-breaches | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-035 | GET | /v1/data-breaches/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-036 | PATCH | /v1/data-breaches/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-037 | GET | /v1/retention-policies | privacy.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-038 | PUT | /v1/retention-policies/:class | privacy.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-039 | POST | /v1/data-subject-requests | privacy.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-040 | GET | /v1/data-subject-requests | privacy.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-041 | PATCH | /v1/data-subject-requests/:id | privacy.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-042 | GET | /v1/privacy/data-sharing-records | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-043 | GET | /v1/privacy/stats | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-044 | POST | /v1/privacy/consent-check | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### crm

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-045 | POST | /v1/activities | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-046 | PATCH | /v1/activities/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-047 | GET | /v1/activities/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-048 | GET | /v1/activities | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-049 | GET | /v1/timeline | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-050 | POST | /v1/telephony/calls | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-051 | GET | /v1/telephony/calls | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-052 | GET | /v1/telephony/calls/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-053 | GET | /v1/telephony/calls/:id/recording-link | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-054 | GET | /v1/telephony/agent-numbers | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-055 | GET | /v1/telephony/agent-numbers/me | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-056 | PUT | /v1/telephony/agent-numbers/:userId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-057 | POST | /v1/telephony/callbacks/:connectionId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-058 | GET | /v1/telephony/callbacks/:connectionId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-059 | GET | /v1/telephony/recordings/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-060 | POST | /v1/customers/:id/contact-points | customer.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-061 | POST | /v1/customers/:id/merge | lead.merge | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-062 | GET | /v1/customers/:id/profile | customer.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-063 | PUT | /v1/customers/:id/profile | customer.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-064 | GET | /v1/customers/:id/identity | customer.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-065 | PUT | /v1/customers/:id/identity | customer.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-066 | POST | /v1/customers/:id/reveal | customer.reveal_sensitive | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-067 | GET | /v1/customers/:id/addresses | customer.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-068 | POST | /v1/customers/:id/addresses | customer.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-069 | PATCH | /v1/customers/:id/addresses/:addressId | customer.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-070 | DELETE | /v1/customers/:id/addresses/:addressId | customer.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-071 | POST | /v1/customers/search | customer.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-072 | POST | /v1/customers | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-073 | GET | /v1/customers | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-074 | GET | /v1/customers/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-075 | PATCH | /v1/customers/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-076 | GET | /v1/customers/:id/consents | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-077 | POST | /v1/customers/:id/consents | consent.record | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-078 | POST | /v1/consents/:id/withdrawal | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-079 | PUT | /v1/customers/:id/preferences | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-080 | GET | /v1/feedback/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-081 | POST | /v1/feedback/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-082 | GET | /v1/feedback/settings | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-083 | PUT | /v1/feedback/settings | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-084 | GET | /v1/feedback/report | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-085 | GET | /v1/feedback-reviews | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-086 | POST | /v1/feedback-reviews/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-087 | POST | /v1/complaints | complaint.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-088 | GET | /v1/complaints | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-089 | GET | /v1/complaints/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-090 | PATCH | /v1/complaints/:id | complaint.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-091 | POST | /v1/complaints/:id/resolution | complaint.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-092 | POST | /v1/apply-links | lead.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-093 | GET | /v1/duplicate-reviews | lead.merge | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-094 | POST | /v1/duplicate-reviews/:id/resolution | lead.merge | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-095 | POST | /v1/leads/:id/reroute | lead.assign | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-096 | POST | /v1/leads/bulk-assignments | lead.assign | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-097 | POST | /v1/leads/:id/restore | lead.archive, lead.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-098 | POST | /v1/apply/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-099 | GET | /v1/lead-sources | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-100 | POST | /v1/lead-sources | integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-101 | PATCH | /v1/lead-sources/:id | integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-102 | POST | /v1/lead-sources/:id/secret | integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-103 | GET | /v1/lead-sources/:id/events | lead.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-104 | GET | /v1/lead-sources/:connectorId/events | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-105 | POST | /v1/lead-sources/:connectorId/events | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-106 | GET | /v1/reason-masters | lead.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-107 | POST | /v1/reason-masters | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-108 | PATCH | /v1/reason-masters/:id | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-109 | GET | /v1/leads/:id/enquiry-history | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-110 | POST | /v1/leads | lead.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-111 | GET | /v1/leads | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-112 | GET | /v1/leads/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-113 | GET | /v1/leads/:id/consents | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-114 | PATCH | /v1/leads/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-115 | POST | /v1/leads/:id/transitions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-116 | POST | /v1/leads/:id/assignments | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-117 | GET | /v1/leads/:id/assignments | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-118 | POST | /v1/leads/:id/call-outcomes | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-119 | POST | /v1/leads/:id/phone-reveal | lead.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-120 | POST | /v1/leads/:id/handover | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-121 | POST | /v1/drip-campaigns | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-122 | GET | /v1/drip-campaigns | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-123 | GET | /v1/drip-campaigns/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-124 | PATCH | /v1/drip-campaigns/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-125 | POST | /v1/drip-campaigns/:id/activation | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-126 | POST | /v1/drip-campaigns/:id/pause | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-127 | GET | /v1/drip-campaigns/:id/enrolments | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-128 | POST | /v1/message-templates | message_template.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-129 | POST | /v1/message-templates/:id/approval | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-130 | POST | /v1/message-templates/:id/provider-sync | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-131 | POST | /v1/messages/:id/simulate-delivery | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-132 | GET | /v1/message-templates | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-133 | POST | /v1/messages | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-134 | GET | /v1/messages | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-135 | POST | /v1/webhooks/messaging/:provider/:connectionPathId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-136 | GET | /v1/notifications | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-137 | POST | /v1/notifications/read | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-138 | POST | /v1/notifications/read-all | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-139 | GET | /v1/notifications/stream | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-140 | PATCH | /v1/me | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-141 | GET | /v1/me/push-config | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-142 | GET | /v1/me/push-subscriptions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-143 | POST | /v1/me/push-subscriptions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-144 | DELETE | /v1/me/push-subscriptions/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-145 | POST | /v1/targets | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-146 | GET | /v1/targets | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-147 | POST | /v1/targets/:id/approval | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-148 | GET | /v1/targets/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-149 | GET | /v1/targets/:id/history | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-150 | POST | /v1/tasks | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-151 | GET | /v1/tasks | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-152 | GET | /v1/tasks/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-153 | PATCH | /v1/tasks/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-154 | POST | /v1/tasks/:id/completion | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-155 | POST | /v1/tasks/:id/snooze | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-156 | POST | /v1/tasks/bulk-reassignment | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-157 | POST | /v1/visit-plans | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-158 | GET | /v1/visit-plans | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-159 | GET | /v1/visit-plans/summary | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-160 | PATCH | /v1/visit-plans/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-161 | POST | /v1/visit-plans/:id/visited | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-162 | POST | /v1/visit-plans/:id/missed | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-163 | POST | /v1/attendance/check-in | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-164 | POST | /v1/attendance/check-out | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-165 | GET | /v1/attendance/me/today | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-166 | GET | /v1/attendance | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### finance

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-167 | GET | /v1/eligibility | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-168 | GET | /v1/referrals | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-169 | GET | /v1/referrals/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-170 | POST | /v1/referrals/consent-otp | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-171 | POST | /v1/referrals | lead.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-172 | GET | /v1/statements | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-173 | GET | /v1/rate-card | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-174 | POST | /v1/payout-requests | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-175 | POST | /v1/disputes | finance.dispute | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-176 | GET | /v1/disputes | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-177 | POST | /v1/commission-plans | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-178 | GET | /v1/commission-plans | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-179 | GET | /v1/commission-plans/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-180 | PATCH | /v1/commission-plans/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-181 | POST | /v1/commission-plans/:planId/slabs | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-182 | GET | /v1/commission-plans/:planId/slabs | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-183 | POST | /v1/commission-plans/:planId/slabs/preview | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-184 | PATCH | /v1/commission-plans/:planId/slabs/:slabId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-185 | POST | /v1/commission-plans/:id/approval | commission.plan.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-186 | POST | /v1/commission-plans/:id/retirement | commission.plan.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-187 | POST | /v1/commission/calculate | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-188 | GET | /v1/commission-calculations/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-189 | GET | /v1/commission-calculations | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-190 | GET | /v1/commission-payables | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-191 | POST | /v1/clawbacks | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-192 | POST | /v1/clawbacks/:id/approval | adjustment.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-193 | POST | /v1/clawbacks/:id/rejection | adjustment.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-194 | POST | /v1/recalculation-proposals | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-195 | GET | /v1/recalculation-proposals | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-196 | GET | /v1/recalculation-proposals/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-197 | POST | /v1/recalculation-proposals/:id/approval | adjustment.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-198 | GET | /v1/finance/tds-register | export.run, invoice.view | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-199 | POST | /v1/payout-requests | payout.request | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-200 | GET | /v1/payout-requests | payout.view | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-201 | GET | /v1/payout-requests/:id | payout.view | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-202 | POST | /v1/payout-requests/:id/approval | payout.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-203 | POST | /v1/payout-requests/:id/cancel | payout.request | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-204 | POST | /v1/payout-requests/:id/payment | payout.record_payment | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-205 | POST | /v1/payout-requests/:id/payment-failure | payout.record_payment | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-206 | POST | /v1/payout-batches | payout.disburse | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-207 | GET | /v1/payout-batches/:id/bank-file | payout.disburse, payout.record_payment | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-208 | POST | /v1/payout-requests/:id/disburse-gateway | payout.disburse | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-209 | POST | /v1/payout-batches/:id/dispatch-gateway | payout.disburse | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-210 | GET | /v1/staff-incentives/plans | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-211 | POST | /v1/staff-incentives/plans | incentive.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-212 | PUT | /v1/staff-incentives/plans/:id | incentive.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-213 | GET | /v1/staff-incentives/runs | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-214 | POST | /v1/staff-incentives/runs | incentive.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-215 | GET | /v1/staff-incentives/runs/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-216 | POST | /v1/staff-incentives/runs/:id/approval | incentive.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-217 | POST | /v1/staff-incentives/runs/:id/cancellation | incentive.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-218 | GET | /v1/staff-incentives/runs/:id/payroll-file | export.run, incentive.approve, incentive.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-219 | PATCH | /v1/staff-incentives/lines/:id | incentive.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-220 | GET | /v1/staff-incentives/me | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### integrations

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-221 | POST | /v1/webhooks/:provider/:connectionPathId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-222 | POST | /v1/lender-api/webhooks/:pathId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-223 | POST | /v1/lender-email/inbound/:pathId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-224 | GET | /v1/integrations/capabilities | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-225 | GET | /v1/integrations | config.manage, integration.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-226 | GET | /v1/integrations/:provider | config.manage, integration.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-227 | PUT | /v1/integrations/:provider | config.manage, integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-228 | POST | /v1/integrations/:provider/ping | config.manage, integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-229 | GET | /v1/applications/:id/fraud-check | fraud.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-230 | GET | /v1/applications/:id/fraud-checks | fraud.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-231 | POST | /v1/applications/:id/fraud-checks | fraud.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-232 | POST | /v1/applications/:id/fraud-checks/:checkId/override | fraud.override | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-233 | GET | /v1/fraud/negative-list | fraud.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-234 | POST | /v1/fraud/negative-list | fraud.override | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-235 | POST | /v1/fraud/negative-list/:id/deactivate | fraud.override | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-236 | GET | /v1/lenders/:id/api-connection | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-237 | PUT | /v1/lenders/:id/api-connection | integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-238 | POST | /v1/lenders/:id/api-connection/test | integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-239 | GET | /v1/lender-cases/:id/api-status | lender_case.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-240 | POST | /v1/lender-cases/:id/api-push | lender_case.submit | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-241 | GET | /v1/lender-email/inbox | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-242 | POST | /v1/lender-email/inbox/secret | integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-243 | PUT | /v1/lender-email/inbox | integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-244 | GET | /v1/lenders/:id/email-rule | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-245 | PUT | /v1/lenders/:id/email-rule | integration.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-246 | GET | /v1/lender-emails | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-247 | GET | /v1/lender-emails/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-248 | POST | /v1/lender-emails/:id/accept | lender_case.update_status | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-249 | POST | /v1/lender-emails/:id/reject | lender_case.update_status | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### invoices

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-250 | POST | /v1/invoices | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-251 | GET | /v1/invoices | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-252 | GET | /v1/invoices/accounting-export | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-253 | POST | /v1/invoices/lender-commission | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-254 | GET | /v1/invoices/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-255 | POST | /v1/invoices/:id/status | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-256 | GET | /v1/connectors/:id/invoice-statements | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-257 | GET | /v1/portal/connectors/:id/statements | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### origination

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-258 | POST | /v1/applications/:id/aa-consents | bank_analysis.run | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-259 | GET | /v1/applications/:id/aa-consents/latest | bank_analysis.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-260 | GET | /v1/applications | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-261 | GET | /v1/applications/:id | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-262 | PATCH | /v1/applications/:id | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-263 | PUT | /v1/applications/:id/hold | application.hold | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-264 | GET | /v1/applications/:id/auto-review | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-265 | POST | /v1/applications/:id/auto-review | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-266 | POST | /v1/applications/:id/bank-analyses | bank_analysis.run | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-267 | GET | /v1/applications/:id/bank-analyses/latest | bank_analysis.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-268 | GET | /v1/applications/:id/checklist | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-269 | POST | /v1/applications/:id/checklist/generate | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-270 | GET | /v1/applications/:id/collateral | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-271 | POST | /v1/applications/:id/collateral | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-272 | PATCH | /v1/applications/:id/collateral/:collateralId | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-273 | DELETE | /v1/applications/:id/collateral/:collateralId | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-274 | POST | /v1/applications/:id/documents/digilocker-pulls | document.upload | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-275 | POST | /v1/document-versions/:id/rescan | document.upload | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-276 | POST | /v1/document-versions/:id/extraction | document.upload | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-277 | GET | /v1/document-types | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-278 | POST | /v1/document-types | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-279 | POST | /v1/documents/upload-intents | document.upload | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-280 | POST | /v1/upload-intents/:id/completion | document.upload | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-281 | GET | /v1/documents/:id | document.view | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-282 | POST | /v1/document-versions/:id/reviews | document.review | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-283 | POST | /v1/document-versions/:id/view-url | document.view | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-284 | POST | /v1/document-versions/:id/download-url | document.download | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-285 | POST | /v1/applications/:id/waivers | document.waive | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-286 | POST | /v1/applications/:id/completeness-checks | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-287 | GET | /v1/referrals/:leadId/documents | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-288 | POST | /v1/referrals/:leadId/documents/upload-intents | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-289 | POST | /v1/upload-intents/:id/completion | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-290 | PUT | /v1/document-uploads/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-291 | GET | /v1/document-files/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-292 | GET | /v1/applications/:id/eligibility-inputs | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-293 | PUT | /v1/applications/:id/eligibility-inputs | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-294 | POST | /v1/applications/:id/eligibility-assessments | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-295 | GET | /v1/applications/:id/eligibility-assessments | eligibility.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-296 | GET | /v1/applications/:id/eligibility-assessments/latest | eligibility.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-297 | POST | /v1/eligibility-assessments/:id/overrides | eligibility.override | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-298 | POST | /v1/applications/:id/fee-disclosures | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-299 | GET | /v1/applications/:id/fee-disclosures | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-300 | GET | /v1/applications/:id/status-history | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-301 | GET | /v1/applications/:id/lender-matches/inputs | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-302 | POST | /v1/applications/:id/lender-matches | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-303 | GET | /v1/applications/:id/lender-matches/latest | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-304 | POST | /v1/applications/:id/lender-matches/:runId/overrides | eligibility.override | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-305 | POST | /v1/emi-calculations | lender_policy.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-306 | GET | /v1/lender-cases/:id/pack | lender_case.submit | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-307 | POST | /v1/applications | application.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-308 | GET | /v1/applications/:id/parties | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-309 | POST | /v1/applications/:id/parties | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-310 | POST | /v1/applications/:id/assignments | application.assign | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-311 | POST | /v1/applications/:id/status-link | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-312 | GET | /v1/status/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-313 | POST | /v1/applications/:id/transitions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-314 | GET | /v1/customers/:id/top-up-candidates | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-315 | GET | /v1/applications/:id/insurance-lines | application.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-316 | POST | /v1/applications/:id/insurance-lines | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-317 | DELETE | /v1/applications/:id/insurance-lines/:lineId | application.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-318 | GET | /v1/lenders/:id/contacts | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-319 | PUT | /v1/lenders/:id/contacts | config.manage, lender.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-320 | DELETE | /v1/lenders/:id/contacts/:contactId | config.manage, lender.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-321 | GET | /v1/lenders/:id/pack-profile | config.manage, lender.manage, lender.read, lender_case.submit | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-322 | PUT | /v1/lenders/:id/pack-profile | config.manage, lender.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-323 | GET | /v1/lender-policies | lender_policy.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-324 | GET | /v1/lender-policies/:id | lender_policy.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-325 | POST | /v1/lender-policies | lender_policy.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-326 | PATCH | /v1/lender-policies/:id | lender_policy.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-327 | POST | /v1/lender-policies/:id/transitions | lender_policy.manage, rule.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-328 | GET | /v1/lenders | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-329 | GET | /v1/lenders/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-330 | POST | /v1/lenders | config.manage, lender.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-331 | PATCH | /v1/lenders/:id | config.manage, lender.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-332 | POST | /v1/lenders/:id/empanelments | config.manage, lender.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-333 | GET | /v1/lenders/:id/empanelments | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-334 | GET | /v1/empanelments/expiring | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-335 | PATCH | /v1/empanelments/:id | config.manage, lender.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-336 | GET | /v1/products | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-337 | GET | /v1/products/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-338 | GET | /v1/products/:id/versions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-339 | POST | /v1/products | config.manage, product.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-340 | PATCH | /v1/products/:id | config.manage, product.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-341 | POST | /v1/products/:id/status | config.manage, product.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-342 | POST | /v1/products/:id/versions | config.manage, product.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-343 | GET | /v1/product-versions/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-344 | GET | /v1/lenders/:id/reason-map | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-345 | PUT | /v1/lenders/:id/reason-map | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-346 | POST | /v1/connectors | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-347 | GET | /v1/connectors | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-348 | GET | /v1/connectors/lookup | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-349 | GET | /v1/connectors/dsa-list | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-350 | GET | /v1/connectors/summary | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-351 | GET | /v1/connectors/:id/referrals | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-352 | GET | /v1/connectors/:id/activity | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-353 | GET | /v1/connectors/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-354 | PATCH | /v1/connectors/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-355 | GET | /v1/connectors/:id/tax-profile | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-356 | PUT | /v1/connectors/:id/tax-profile | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-357 | POST | /v1/connectors/:id/activation | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-358 | POST | /v1/connectors/:id/status | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-359 | GET | /v1/connectors/:id/bank-accounts | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-360 | POST | /v1/connectors/:id/bank-accounts | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-361 | POST | /v1/connectors/:id/bank-accounts/:accountId/approval | connector.bank_change_approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-362 | GET | /v1/connectors/:id/agreements | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-363 | POST | /v1/connectors/:id/agreements | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-364 | POST | /v1/connectors/:id/kyc-consent | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-365 | GET | /v1/connectors/:id/kyc-consent | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-366 | POST | /v1/connectors/:id/compliance-records | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-367 | GET | /v1/connectors/:id/compliance | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-368 | GET | /v1/connectors/:id/kyc-checks | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-369 | POST | /v1/connectors/:id/users | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-370 | GET | /v1/connectors/:id/users | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-371 | POST | /v1/connectors/:id/users/:userId/invitation/resend | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-372 | POST | /v1/connectors/:id/users/:userId/invitation/revocation | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-373 | POST | /v1/connectors/:id/users/:userId/access | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-374 | GET | /v1/attribution-change-requests | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-375 | POST | /v1/attribution-change-requests | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-376 | POST | /v1/attribution-change-requests/:id/approval | connector.attribution_change | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-377 | GET | /v1/attribution-disputes | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-378 | POST | /v1/attribution-disputes/:id/resolution | connector.dispute_resolve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-379 | POST | /v1/upload-links | document.upload | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-380 | GET | /v1/upload-links | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-381 | POST | /v1/upload-links/:id/revocation | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-382 | POST | /v1/shares | share.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-383 | POST | /v1/shares/:id/revocation | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-384 | GET | /v1/shares | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-385 | GET | /v1/upload/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-386 | POST | /v1/upload/:token/otp-verification | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-387 | POST | /v1/upload/:token/files | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-388 | POST | /v1/lender-cases/:id/dedupe-results | lender_case.update_status | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-389 | GET | /v1/lender-cases/:id/dedupe-results | lender_case.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-390 | GET | /v1/lender-cases/:id/fees | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-391 | POST | /v1/lender-cases/:id/fees | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-392 | PATCH | /v1/lender-cases/:id/fees/:feeId | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-393 | POST | /v1/applications/:id/lender-cases | lender_case.submit | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-394 | GET | /v1/applications/:id/lender-cases | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-395 | GET | /v1/lender-cases | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-396 | GET | /v1/lender-cases/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-397 | GET | /v1/lender-cases/:id/queries | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-398 | GET | /v1/lender-cases/:id/history | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-399 | GET | /v1/lender-cases/:id/package | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-400 | POST | /v1/lender-cases/:id/package | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-401 | POST | /v1/lender-cases/:id/submission | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-402 | POST | /v1/lender-cases/:id/status-updates | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-403 | POST | /v1/lender-cases/:id/queries | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-404 | POST | /v1/lender-queries/:id/responses | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-405 | POST | /v1/lender-cases/:id/responses | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-406 | POST | /v1/lender-cases/:id/queries/responses | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-407 | POST | /v1/sanctions/:id/kfs-receipts | sanction.record | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-408 | GET | /v1/sanctions/:id/kfs-receipts | sanction.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-409 | GET | /v1/sanctions/:id/post-sanction | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-410 | PATCH | /v1/sanctions/:id/post-sanction | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-411 | POST | /v1/sanctions/:id/conditions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-412 | PATCH | /v1/conditions/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-413 | POST | /v1/sanctions/:id/pdd-items | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-414 | PATCH | /v1/pdd-items/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-415 | POST | /v1/sanctions/:id/offer | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-416 | PATCH | /v1/sanctions/:id/offer | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-417 | POST | /v1/lender-cases/:id/sanctions | sanction.record | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-418 | GET | /v1/lender-cases/:id/sanctions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-419 | GET | /v1/sanctions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-420 | GET | /v1/disbursements | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-421 | GET | /v1/sanctions/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-422 | POST | /v1/sanctions/:id/cancellation | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-423 | POST | /v1/sanctions/:id/tranches | disbursement.record | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-424 | GET | /v1/sanctions/:id/tranches | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-425 | GET | /v1/tranches/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-426 | POST | /v1/tranches/:id/verification | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-427 | POST | /v1/tranches/:id/exception-approval | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-428 | POST | /v1/tranches/:id/void | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-429 | POST | /v1/customers/:id/credit-reports | credit_report.pull | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-430 | GET | /v1/customers/:id/credit-reports/latest | credit_report.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-431 | GET | /v1/customers/:id/credit-reports | credit_report.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-432 | POST | /v1/verifications | verification.perform | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-433 | POST | /v1/verifications/checks | verification.perform | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-434 | GET | /v1/verifications | verification.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-435 | GET | /v1/verifications/:id | verification.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### partner-api

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-436 | POST | /v1/partner/api-keys | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-437 | POST | /v1/partner/leads | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-438 | GET | /v1/partner/leads/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-439 | GET | /v1/partner/leads | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-440 | POST | /v1/partner/applications | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-441 | GET | /v1/partner/applications/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-442 | GET | /v1/partner/applications/:id/offers | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-443 | POST | /v1/partner/applications/:id/documents/upload-session | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-444 | POST | /v1/partner/webhooks/subscriptions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-445 | GET | /v1/partner/webhooks/subscriptions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-446 | DELETE | /v1/partner/webhooks/subscriptions/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-447 | POST | /v1/partner/sandbox/echo | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-448 | POST | /v1/partner/sandbox/simulate-event | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-449 | POST | /v1/webhook-subscriptions | config.manage, finance.view | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-450 | GET | /v1/webhook-subscriptions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-451 | GET | /v1/webhook-deliveries | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### partner-portal

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-452 | GET | /v1/partner-signups/:token | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-453 | POST | /v1/partner-signups | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-454 | GET | /v1/referral-link | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-455 | GET | /v1/partner-portal/settings | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-456 | PUT | /v1/partner-portal/settings | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-457 | POST | /v1/partner-invites | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-458 | GET | /v1/partner-signups | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-459 | GET | /v1/partner-signups/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-460 | POST | /v1/partner-signups/:id/approval | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### platform

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-461 | GET | /v1/settings/effective | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-462 | PUT | /v1/settings/:scope/:key | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-463 | GET | /v1/labels | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-464 | PUT | /v1/labels | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-465 | GET | /v1/calendars | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-466 | PUT | /v1/calendars/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-467 | GET | /v1/picklists/:category | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-468 | POST | /v1/picklists/:category/values | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-469 | POST | /v1/config-bundles/export | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-470 | POST | /v1/config-bundles/import | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-471 | GET | /v1/dead-letters | integration.dlq_manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-472 | POST | /v1/dead-letters/:id/replay | integration.dlq_manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-473 | POST | /v1/dead-letters/:id/discard | integration.dlq_manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-474 | GET | /v1/masters/:dataset | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-475 | GET | /v1/masters/:dataset/overrides | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-476 | GET | /v1/masters/:dataset/:code | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-477 | PUT | /v1/masters/:dataset/overrides/:code | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-478 | GET | /v1/org-chart | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-479 | GET | /v1/organisations | org.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-480 | GET | /v1/organisations/:id | org.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-481 | PATCH | /v1/organisations/:id | org.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-482 | GET | /v1/work-queues | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-483 | GET | /v1/work-queues/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-484 | POST | /v1/work-queues | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-485 | PATCH | /v1/work-queues/:id | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-486 | PUT | /v1/work-queues/:id/members | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-487 | GET | /v1/me | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-488 | GET | /v1/tenant | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-489 | GET | /v1/branches | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-490 | GET | /v1/branches/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-491 | POST | /v1/branches | org.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-492 | POST | /v1/branches/:id/deactivation | org.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-493 | PATCH | /v1/branches/:id | org.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-494 | GET | /v1/config | settings.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-495 | PATCH | /v1/config | settings.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-496 | GET | /v1/roles | role.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-497 | GET | /v1/permissions | role.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-498 | GET | /v1/roles/:id | role.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-499 | POST | /v1/roles | role.manage, user.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-500 | PATCH | /v1/roles/:id | role.manage, user.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-501 | DELETE | /v1/roles/:id | role.manage, user.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-502 | GET | /v1/users | user.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-503 | GET | /v1/users/:id | user.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-504 | PATCH | /v1/users/:id | user.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-505 | POST | /v1/users/:id/roles | role.manage, user.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-506 | DELETE | /v1/users/:id/roles/:roleId | role.manage, user.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-507 | GET | /v1/users/:id/roles | role.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-508 | GET | /v1/users/:id/permissions | role.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-509 | GET | /v1/teams | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-510 | GET | /v1/teams/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-511 | POST | /v1/teams | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-512 | PATCH | /v1/teams/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-513 | PUT | /v1/teams/:id/members | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-514 | POST | /v1/users/invitations | user.invite | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-515 | POST | /v1/users/:id/invitation/resend | user.invite | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-516 | GET | /v1/users/:id/invitation | user.invite | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-517 | POST | /v1/users/:id/deactivation | user.manage, user.offboard | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-518 | POST | /v1/users/:id/erasure | user.offboard | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-519 | POST | /v1/users/:id/suspension | user.manage, user.offboard | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-520 | PUT | /v1/users/:id/role-assignments | role.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-521 | POST | /v1/users/:id/transfers | user.manage, user.offboard | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-522 | POST | /v1/imports | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-523 | POST | /v1/imports/:id/mapping | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-524 | POST | /v1/imports/:id/commit | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-525 | POST | /v1/imports/:id/validate | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-526 | POST | /v1/imports/:id/rollback | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-527 | GET | /v1/imports/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-528 | GET | /v1/imports/:id/report | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-529 | GET | /v1/lenders/:lenderId/mis-mapping | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-530 | PUT | /v1/lenders/:lenderId/mis-mapping | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-531 | GET | /v1/imports | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### platform-admin

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-532 | POST | /v1/v1/tenants | platform.tenant.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-533 | POST | /v1/v1/tenants/:id/${suffix} | platform.tenant.suspend | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-534 | POST | /v1/v1/tenants/:id/offboarding | platform.tenant.offboard | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-535 | PUT | /v1/v1/tenants/:id/entitlements | platform.tenant.entitlements | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### reconciliation

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-536 | POST | /v1/lender-statements | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-537 | GET | /v1/lender-statements | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-538 | GET | /v1/lender-statements/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-539 | POST | /v1/lender-statements/:id/match | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-540 | GET | /v1/reconciliation-exceptions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-541 | POST | /v1/reconciliation-exceptions/:id/resolution | finance.reconcile | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-542 | POST | /v1/adjustments | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-543 | POST | /v1/adjustments/:id/approval | adjustment.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-544 | GET | /v1/adjustments | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-545 | POST | /v1/disputes | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-546 | PATCH | /v1/disputes/:id | finance.reconcile | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-547 | GET | /v1/disputes | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-548 | POST | /v1/reconciliation/payouts/:id/bank-reconcile | finance.reconcile | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-549 | GET | /v1/lenders/:lenderId/statement-mapping | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-550 | PUT | /v1/lenders/:lenderId/statement-mapping | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### reporting

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-551 | GET | /v1/reporting/lender-funnel | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-552 | GET | /v1/reporting/commission-gap | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-553 | GET | /v1/reporting/turnaround | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-554 | GET | /v1/reporting/drilldown | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-555 | GET | /v1/metrics | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-556 | GET | /v1/metrics/definitions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-557 | GET | /v1/metric-definitions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-558 | GET | /v1/metric-definitions/:code | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-559 | GET | /v1/reporting/control-totals | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-560 | POST | /v1/reporting/refresh | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-561 | GET | /v1/dashboards/:code | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-562 | GET | /v1/reports | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-563 | POST | /v1/reports/:code/runs | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-564 | GET | /v1/report-runs/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-565 | GET | /v1/report-runs/:id/download | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-566 | GET | /v1/report-runs | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-567 | POST | /v1/exports | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-568 | GET | /v1/exports/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-569 | GET | /v1/exports/:id/download | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-570 | GET | /v1/exports | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-571 | POST | /v1/report-schedules | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-572 | GET | /v1/report-schedules | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-573 | DELETE | /v1/report-schedules/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-574 | GET | /v1/reports/:code/extract | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### rules

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-575 | GET | /v1/reference-lists | rule.author, rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-576 | POST | /v1/reference-lists/:listId/versions | config.manage | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-577 | GET | /v1/decision-definitions | rule.author, rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-578 | GET | /v1/decision-definitions/:key | rule.author, rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-579 | POST | /v1/rule-sets | rule.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-580 | GET | /v1/rule-sets | rule.author, rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-581 | GET | /v1/rule-sets/:ruleSetId | rule.author, rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-582 | GET | /v1/rule-sets/:ruleSetId/versions | rule.author, rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-583 | POST | /v1/rule-sets/:ruleSetId/versions | rule.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-584 | GET | /v1/rule-set-versions/:versionId | rule.author, rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-585 | PUT | /v1/rule-set-versions/:versionId | rule.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-586 | POST | /v1/rule-set-versions/:versionId/validate | rule.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-587 | POST | /v1/rule-set-versions/:versionId/simulations | rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-588 | GET | /v1/rule-simulations/:simulationId | rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-589 | POST | /v1/rule-sets/:ruleSetId/comparisons | rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-590 | POST | /v1/rule-set-versions/:versionId/impact-analyses | rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-591 | GET | /v1/rule-sets/:ruleSetId/test-cases | rule.author, rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-592 | POST | /v1/rule-sets/:ruleSetId/test-cases | rule.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-593 | PUT | /v1/rule-test-cases/:testCaseId | rule.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-594 | POST | /v1/rule-set-versions/:versionId/submit | rule.author | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-595 | POST | /v1/rule-set-versions/:versionId/reviews | rule.approve | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-596 | POST | /v1/rule-set-versions/:versionId/publish | rule.publish | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-597 | POST | /v1/rule-set-versions/:versionId/suspend | rule.suspend | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-598 | POST | /v1/rule-set-versions/:versionId/reinstate | rule.suspend | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-599 | POST | /v1/rule-set-versions/:versionId/retire | rule.publish | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-600 | POST | /v1/rule-sets/:ruleSetId/rollbacks | rule.publish | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-601 | POST | /v1/decisions/:decisionKey/evaluations | rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-602 | GET | /v1/decision-records | rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-603 | GET | /v1/decision-records/:id | rule.simulate | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### support

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-604 | GET | /v1/support-tickets/sla-settings | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-605 | PUT | /v1/support-tickets/sla-settings | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-606 | GET | /v1/support-tickets | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-607 | POST | /v1/support-tickets | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-608 | GET | /v1/support-tickets/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-609 | PATCH | /v1/support-tickets/:id | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-610 | POST | /v1/support-tickets/:id/transitions | any signed-in user, or checked inside the handler | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

### verification

| ID | Method | Path | Permission | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| API-611 | GET | /v1/verification-requests | verification.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-612 | GET | /v1/verification-requests/:id | verification.read | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-613 | POST | /v1/verification-requests | verification.create | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-614 | PATCH | /v1/verification-requests/:id | verification.perform, verification.update | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-615 | POST | /v1/verification-requests/:id/complete | verification.complete | 2xx with permission; 403 without; 404 out of scope |  | Not Run |
| API-616 | POST | /v1/verification-requests/:id/checklist-review | document.review, verification.perform | 2xx with permission; 403 without; 404 out of scope |  | Not Run |

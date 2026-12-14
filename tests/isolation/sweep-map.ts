// TEST-SEC-001 sweep map (owner: Dev 1). How the isolation sweep (cases/sweep.spec.ts) fills each path parameter of a /v1
// operation: with the id of a real tenant A row from the named table, or with a fixed literal when the parameter is not a
// record id (a code, a key, a period). The inventory (inventory.spec.ts INV-02) fails when an operation has a parameter
// this map cannot fill, so a new endpoint is swept from the day it is added.

/** `<segment>/{param}` → the table whose tenant A rows fill it. */
export const SEGMENT_TABLE: Record<string, string> = {
  activities: 'activity',
  addresses: 'customer_address',
  adjustments: 'adjustment',
  'agent-numbers': 'app_user', // P4-14: PUT /telephony/agent-numbers/{userId}
  agents: 'app_user',
  applications: 'loan_application',
  calls: 'telephony_call', // P4-14
  'message-templates': 'message_template',
  'visit-plans': 'visit_plan', // F-06 (Bhushan)
  'partner-signups': 'partner_signup', // F-09 (Bhushan)
  'feedback-reviews': 'feedback_response', // F-07 (Prathamesh; built by Bhushan)
  plans: 'staff_incentive_plan', // F-04: /staff-incentives/plans/{id} (Devyani; built by Bhushan)
  runs: 'staff_incentive_run', // F-04: /staff-incentives/runs/{id}
  lines: 'staff_incentive_line', // F-04: /staff-incentives/lines/{id}
  'drip-campaigns': 'drip_campaign', // P4-08 (Prathamesh)
  messages: 'message',
  'attribution-change-requests': 'attribution_change_request',
  'attribution-disputes': 'attribution_dispute',
  'audit-events': 'audit_event',
  automations: 'automation_definition',
  'automation-executions': 'automation_execution',
  'automation-versions': 'automation_version',
  'bank-accounts': 'connector_bank_account',
  branches: 'branch',
  calendars: 'business_calendar',
  clawbacks: 'adjustment',
  collateral: 'application_collateral',
  'commission-calculations': 'commission_calculation',
  'commission-plans': 'commission_plan',
  complaints: 'complaint',
  connectors: 'connector',
  conditions: 'sanction_condition',
  consents: 'consent_record',
  contacts: 'customer_contact_point',
  customers: 'customer',
  'data-subject-requests': 'data_subject_request',
  'data-breaches': 'data_breach', // M-176 DPDP breach register
  'dead-letters': 'wfa_dead_letter',
  'decision-records': 'decision_record',
  disputes: 'dispute',
  'duplicate-reviews': 'duplicate_review',
  'document-versions': 'document_version',
  documents: 'document',
  'eligibility-assessments': 'eligibility_assessment',
  'pdd-items': 'otc_pdd_item',
  empanelments: 'empanelment',
  'evidence-packs': 'evidence_pack',
  executions: 'automation_execution',
  exports: 'export_job',
  fees: 'lender_fee_record', // P4-09 (Devyani) — /lender-cases/{id}/fees/{feeId}
  'fraud-checks': 'fraud_check', // P4-16 (Prathamesh)
  imports: 'import_batch',
  'calling-lists': 'calling_list',
  'calling-list-entries': 'calling_list_entry',
  incidents: 'incident_record',
  invoices: 'invoice',
  leads: 'lead',
  'lender-cases': 'lender_case',
  'lender-matches': 'lender_match_run', // TC-WF3-014: POST /applications/{id}/lender-matches/{runId}/overrides
  'lender-policies': 'lender_policy', // P1-04 (Dipanshu)
  'lender-queries': 'lender_query',
  'lender-statements': 'lender_statement',
  'insurance-lines': 'application_insurance_line', // P4-04 (Dipanshu)
  'support-tickets': 'support_ticket', // P4-12 (Dipanshu)
  lenders: 'lender',
  'lender-emails': 'inbound_lender_email', // F-05: the lender email review queue
  'negative-list': 'negative_list', // P4-16 (Prathamesh)
  organisations: 'organisation',
  'payout-batches': 'payout_batch',
  'payout-requests': 'payout_request',
  'reason-masters': 'reason_master', // P4-01 (Bhushan)
  'lead-sources': 'lead_source_connector', // P4-02 (Bhushan)
  payouts: 'payout_request',
  'product-versions': 'loan_product_version',
  products: 'loan_product',
  'push-subscriptions': 'push_subscription', // P3-02 (Dipanshu)
  'recalculation-proposals': 'recalculation_proposal',
  'reconciliation-exceptions': 'reconciliation_exception',
  'reference-lists': 'reference_list',
  'report-runs': 'report_run',
  'report-schedules': 'report_schedule',
  roles: 'role',
  'rule-set-versions': 'rule_set_version',
  'rule-sets': 'rule_set',
  'rule-simulations': 'rule_simulation',
  'rule-test-cases': 'rule_test_case',
  sanctions: 'sanction',
  slabs: 'commission_plan_slab',
  shares: 'external_share',
  subscriptions: 'webhook_subscription',
  'support-access-requests': 'support_access_grant',
  targets: 'target',
  tasks: 'task',
  teams: 'team',
  tranches: 'disbursement_tranche',
  'upload-intents': 'upload_intent',
  'upload-links': 'upload_link',
  users: 'app_user',
  'verification-requests': 'verification_request',
  verifications: 'verification',
  versions: 'automation_version',
  'work-queues': 'work_queue',
};

/** Parameters that are not record ids: filled with a fixed value that is the same in every tenant. */
export const LITERAL_PARAMS: Record<string, string> = {
  code: 'pipeline',
  key: 'DK-lead.routing',
  decisionKey: 'DK-lead.routing',
  provider: 'whatsapp',
  class: 'R-LOAN',
  scope: 'TENANT',
  category: 'CALL_OUTCOME',
  dataset: 'industries',
  period: '2026-10',
  stepIndex: '0',
};

export interface PathParam {
  segment: string;
  name: string;
}

export const pathParams = (p: string): PathParam[] =>
  [...p.matchAll(/\/([^/{}]+)\/\{([^}]+)\}/g)].map((m) => ({ segment: m[1]!, name: m[2]! }));

/** Why a parameter cannot be filled, or null when the map covers it. */
export function unmapped(param: PathParam): string | null {
  if (param.name in LITERAL_PARAMS) return null;
  if (param.segment in SEGMENT_TABLE) return null;
  return `${param.segment}/{${param.name}}`;
}

import './zod-openapi';
// @dsa/contracts — the only code shared across modules and with the web app (Contracts §2, §14).
// A type used by more than one module lives here, owned by the provider of the concept.
export * from './errors';
export * from './money';
export * from './masking';
export * from './ids';
export * from './pagination';
export * from './events';
export * from './permissions';
export * from './permission-groups';
export * from './entitlements';
export * from './kernel';
export * from './users';
export * from './config';
export * from './activity';
export * from './visit-plan'; // F-06 (Bhushan)
export * from './partner-portal'; // F-09 (Bhushan)
export * from './partner-signup'; // F-09 (Bhushan)
export * from './customer-feedback'; // F-07 (Prathamesh; built by Bhushan)
export * from './messaging';
export * from './drip'; // P4-08 (Prathamesh)
export * from './notification';
export * from './document-sharing';
export * from './verification';
export * from './credit-report';
export * from './connector';
export * from './disclosure';
export * from './data-breach';
export * from './lender-case';
export * from './lender-mis-mapping';
export * from './sanction';
export * from './lenders';
export * from './products';
export * from './lender-policy'; // P1-04 (Dipanshu)
export * from './lender-pack'; // P2-04 (Dipanshu)
export * from './dsa-dashboard'; // P2-05 (Dipanshu)
export * from './bank-analysis'; // P4-15 (Vaibhav)
export * from './aa-consent'; // F-08 (Vaibhav; built by Bhushan)
export * from './masters'; // P4-06 (Vaibhav)
export * from './commission';
export * from './payouts';
export * from './reconciliation';
export * from './rules';
export * from './automation';
export * from './partner-api';
export * from './audit';
export * from './target';
export * from './reporting';
export * from './mis-reports'; // P4-05 (Bhushan)
export * from './telephony'; // P4-14 (Bhushan)
export type * from './ports/telephony-provider-port'; // P4-14 (Bhushan)
export type * from './ports/lead-intake-port'; // P4-14 (Bhushan)
export * from './calling-list'; // M-195 (Bhushan)
export * from './import-export';
export * from './compliance';
export * from './platform-admin';
export * from './platform-realm';
export * from './integrations';
export * from './invoice';
export * from './documents';
export type { Database } from './db';

export type * from './ports/crm-ports';
export type * from './ports/decision-keys';
export type * from './ports/decision-port';
export type * from './ports/rules-seeder-port';
export type * from './ports/task-port';
export type * from './ports/application-port';
export type * from './ports/complaint-subject-port';
export type * from './ports/product-version-port';
export type * from './ports/lender-case-status-port';
export type * from './ports/lender-port';
export type * from './ports/lender-policy-port'; // P1-04 (Dipanshu)
export type * from './ports/lender-case-package-port'; // P2-04 (Dipanshu)
export type * from './ports/commission-port';
export type * from './ports/connector-share-port'; // P2-03 (Bhushan)
export type * from './ports/activity-port'; // P3-01 (Bhushan)
export type * from './ports/kyc-port';
export type * from './ports/bank-analysis-port'; // P4-15 (Vaibhav)
export type * from './ports/aa-consent-port'; // F-08 (Vaibhav; built by Bhushan)
export type * from './ports/bureau-port';
export type * from './ports/whatsapp-port'; // P3-03 (Prathamesh)
export type * from './ports/channel-provider-port'; // P4-08 (Prathamesh)
export type * from './ports/template-message-port'; // P4-08 (Prathamesh)
export type * from './ports/document-ocr-port'; // P4-07 (Prathamesh)
export type * from './ports/digilocker-port'; // P4-07 (Prathamesh)
export type * from './ports/aadhaar-masking-port'; // P4-07 (Prathamesh)
export type * from './ports/lender-api-port'; // P4-11 (Prathamesh)
export type * from './ports/lender-case-api-port'; // P4-11 (Prathamesh; implemented in Devyani's lender-cases)
export type * from './ports/lender-pack-port'; // P4-11 (Prathamesh)
export * from './lender-api'; // P4-11 (Prathamesh)
export * from './lender-email'; // F-05 (Prathamesh's lane; built by Dipanshu)
export type * from './ports/fraud-subject-port'; // P4-16 (Prathamesh)
export type * from './ports/fraud-vendor-port'; // P4-16 (Prathamesh)
export type * from './ports/application-hold-port'; // P4-16 (Prathamesh; implemented in Dipanshu's applications)
export * from './fraud'; // P4-16 (Prathamesh)
export * from './s3-text';
export * from './customer-profile';
export * from './application-collateral'; // P1-03 (Bhushan)
export * from './push'; // P3-02 (Dipanshu)
export * from './telecalling'; // P3-01 (Bhushan)
export * from './reason-masters'; // P4-01 (Bhushan)
export * from './lead-sources'; // P4-02 (Bhushan)
export * from './date-only'; // P4-10 (Devyani) — calendar-day helpers for every `date` column
export * from './post-sanction'; // P4-10 (Devyani)
export type * from './ports/post-sanction-port'; // P4-10 (Devyani)
export * from './lender-fee'; // P4-09 (Devyani)
export * from './lender-statement-mapping'; // P2-02 (Devyani)
export type * from './ports/connector-payout-account-port'; // P3-04 (Devyani)
export * from './product-variant'; // P4-04 (Dipanshu)
export * from './support-ticket'; // P4-12 (Dipanshu)
export * from './dedupe'; // P4-03 (Bhushan)
export * from './partner-tax'; // F-01 (tax on partner payouts)
export * from './document-settings'; // MOD-DOC: auto-accept of staff uploads (Bhushan)
export type * from './ports/partner-tax-ports'; // F-01
export * from './staff-incentives'; // F-04 (Devyani; built by Bhushan)
export type * from './ports/staff-performance-port'; // F-04
export * from './data-migration'; // F-02 (import of a DSA's existing data)
export * from './contact-hours'; // RBI 101N contact window 09:00-19:00 (from 1 Jan 2027), shared by messaging and calls
export * from './ports/pincode-directory-port'; // real-pincode check (Dipanshu): the port and assertKnownPincode

// Production dependencies (owner: Dev 1). server.ts and the database test harnesses build the API from this one function, so
// a port that production needs cannot be missing from the tests, or the other way round. Routes treat several ports as
// required and fail closed (503) without them; test/server-wiring.spec.ts checks that each is provided here.
import type { TxRunner } from '@dsa/contracts';
import {
  createAuditPort,
  createAuthz,
  createIdGenerator,
  createOutboxPort,
  createUserDirectory,
} from '@dsa/kernel';
import { AutomationEngine } from './modules/automation/engine';
import { AutomationTriggerService } from './modules/automation/triggers';
import { createNotificationSubscriber } from './modules/crm/notifications/event-subscriber';
import { createPushSubscriber } from './modules/crm/notifications/push/push-subscriber';
import { pushTransportFromEnv } from './modules/crm/notifications/push/push-transport';
import { createCommissionSubscriber } from './modules/finance/commission-subscriber';
import { createClawbackSubscriber } from './modules/finance/clawback-subscriber';
import { PostgresDataSharingPort } from './modules/compliance/data-sharing-port';
import { createConnectorConsentPort } from './modules/crm/customers/connector-consent-port';
import { createConsentPort, createPartyPort } from './modules/crm/customers/consent-port';
import { createBorrowerFinancialsPort } from './modules/crm/customers/borrower-financials-port';
import { createFormIdentityPort } from './modules/crm/customers/form-identity-port';
import { createCompositeComplaintSubjectPort } from './modules/crm/leads/subject-port';
import { createTaskPort } from './modules/crm/tasks/task-port';
import { createActivityPort } from './modules/crm/activities/activity-port';
import { IntegrationRegistry } from './modules/integrations/integration-registry';
import { createBureauPullPort } from './modules/integrations/bureau-port';
import { createWhatsAppProviderPort } from './modules/integrations/whatsapp-port';
import { createChannelProviderPort } from './modules/integrations/channel-port';
import { createStageMessageSubscriber } from './modules/crm/messaging/stage-messages';
import { createFeedbackSubscriber } from './modules/crm/feedback/jobs'; // F-07
import { createDripSubscriber } from './modules/crm/messaging/drip-engine';
import { createExtractionSubscriber } from './modules/origination/document-jobs/extraction-jobs';
import { createTemplateMessagePort } from './modules/crm/messaging/template-message-port';
import {
  createAadhaarMaskingPort,
  createTesseractEngine,
} from './modules/origination/applications/aadhaar-mask';
import { createDocumentOcrPort } from './modules/integrations/document-ocr-port';
import { createDigiLockerPort } from './modules/integrations/digilocker-port';
import { createKycCheckPort } from './modules/integrations/kyc-port';
import { createBankAnalysisPort } from './modules/integrations/bank-analysis-port';
import { createAaConsentPort } from './modules/integrations/aa-consent-port';
import { createStaffPerformancePort } from './modules/reporting/staff-performance-port';
import { createBankAnalysisWebhookSubscriber } from './modules/origination/applications/bank-analyses';
import { createAaConsentWebhookSubscriber } from './modules/origination/applications/aa-consents';
import { createApplicationPort } from './modules/origination/applications/application-port';
import { createCommissionPort } from './modules/finance/commission-port';
import { createConnectorSharePort } from './modules/origination/connectors/share-port';
import { createConnectorPayoutAccountPort } from './modules/origination/connectors/payout-account-port';
import { createConnectorTaxPort } from './modules/origination/connectors/tax-port';
import { createPartnerTaxConfigPort } from './modules/platform/partner-tax-config-port';
import { createDocumentSettingsPort } from './modules/platform/document-settings-port';
import { createPartnerGstInvoicePort } from './modules/invoices/gst-invoice-port';
import { createConnectorImportHandler } from './modules/origination/connectors/import-target';
import { createApplicationImportHandler } from './modules/origination/applications/import-target';
import { createLenderCaseImportHandler } from './modules/origination/lender-cases/import-target';
import { createOpeningPayableImportHandler } from './modules/finance/opening-payable-import';
import { customerByMobile } from './modules/crm/customers/migration-lookup';
import { catalogueLookups } from './modules/origination/catalogue/migration-lookup';
import { applicationProduct } from './modules/origination/applications/migration-lookup';
import { createApplicationSubjectPort } from './modules/origination/applications/subject-port';
import { createLenderPort } from './modules/origination/catalogue/lender-port';
import { createLenderPolicyPort } from './modules/origination/catalogue/lender-policy-port';
import { createPincodeDirectory } from './modules/platform/masters';
import { createLenderCaseStatusPort } from './modules/origination/lender-cases/status-port';
import { createLenderCaseApiPort } from './modules/origination/lender-cases/api-port';
import { createLenderPackPort } from './modules/origination/applications/lender-pack';
import { createLenderApiPort } from './modules/integrations/lender-api-port';
import { createLenderApiPushSubscriber } from './modules/integrations/lender-api/push';
import { createLenderApiWebhookSubscriber } from './modules/integrations/lender-api/webhook';
import { createLenderEmailSubscriber } from './modules/integrations/lender-email/inbound';
import { createFraudStageSubscriber } from './modules/integrations/fraud/jobs';
import { createLeadScoreSubscriber } from './modules/crm/leads/lead-score';
import { createCustomerDuplicateSubscriber } from './modules/crm/leads/customer-duplicates';
import { createFraudVendorPort } from './modules/integrations/fraud-vendor-port';
import { createTelephonyProviderPort } from './modules/integrations/telephony-port';
import { withDepAliases } from './app';
import { createLeadIntakePort } from './modules/crm/leads/lead-intake-port';
import { createLeadService } from './modules/crm/leads/router';
import { createFraudSubjectPort } from './modules/origination/verifications/fraud-subject';
import { createApplicationHoldPort } from './modules/origination/applications/application-hold-port';
import { createSanctionTranchePort } from './modules/origination/sanctions/tranche-port';
import { SanctionService } from './modules/origination/sanctions/service';
import { SqlSanctionRepository } from './modules/origination/sanctions/repository';
import { SqlLenderCaseRepository } from './modules/origination/lender-cases/repository';
import { createProductVersionPort } from './modules/origination/catalogue/product-version-port';
import { LocalDocumentStorage } from './modules/origination/document-sharing/storage-port';
import { createLenderCasePackagePort } from './modules/origination/lender-cases/package-port';
import { createWebhookOutboxSubscriber } from './modules/partner-api/webhooks';
import { globalJobQueue } from './modules/platform/job-queue';
import type { OutboxSubscriber } from './modules/platform/outbox-relay';
import { LiveDecisionEngine } from './modules/rules/engine/decision-engine';
import type { ApiDeps } from './modules/types';

export function createProductionDeps(
  txRunner: TxRunner,
  options: {
    documentLinkSecret?: string;
    documentStore?: unknown;
    documentQuarantineStore?: unknown;
    documentScanner?: unknown;
  } = {},
): ApiDeps {
  const ids = createIdGenerator();
  const audit = createAuditPort(ids);
  const userDirectory = createUserDirectory();
  const outboxPort = createOutboxPort(ids);
  // The rule engine runs in-process behind DecisionPort (lead duplicate and routing, SLA targets, document checklist).
  const decisionPort = new LiveDecisionEngine();
  // Built before any router, so every consumer (leads, lender cases, automation) gets the same real port.
  const taskPort = createTaskPort({
    decisionPort,
    userDirectoryPort: userDirectory,
    auditPort: audit,
    outboxPort,
    idGenerator: ids,
  });
  const applicationPort = createApplicationPort({ ids, audit });
  const enqueueJob: ApiDeps['enqueueJob'] = (tx, tenantId, jobType, payload, runAt) =>
    globalJobQueue.enqueue(tx, ids.next('job'), tenantId, jobType, payload, runAt);
  const consentPort = createConsentPort();
  const whatsappPort = createWhatsAppProviderPort({ registry: new IntegrationRegistry() });
  const channelPort = createChannelProviderPort({ registry: new IntegrationRegistry() });
  const taskPortForCases = taskPort;

  const authz = createAuthz();
  const deps: ApiDeps = {
    txRunner,
    authz,
    audit,
    ids,
    userDirectory,
    userDirectoryPort: userDirectory,
    outboxPort,
    decisionPort,
    taskPort,
    // P3-01: a telecaller's call outcome on a lead is recorded as a CALL activity through this port, in the lead's transaction.
    activityPort: createActivityPort({ audit }),
    // Lead conversion creates applications through this port; lender cases read the document checklist through it.
    applicationPort,
    commissionPort: createCommissionPort(),
    // P2-03: finance pays a connector its own share of a commission through this port, never by reading the connector table.
    connectorSharePort: createConnectorSharePort(),
    connectorPayoutAccountPort: createConnectorPayoutAccountPort(),
    // F-01: finance taxes a partner's payout (TDS, GST) through these three, owned by connectors, platform and invoices.
    connectorTaxPort: createConnectorTaxPort(),
    partnerTaxConfigPort: createPartnerTaxConfigPort(),
    documentSettingsPort: createDocumentSettingsPort(),
    partnerGstInvoicePort: createPartnerGstInvoicePort(),
    migrationImportHandlers: [
      createConnectorImportHandler({ audit }),
      createApplicationImportHandler({ audit, ids }),
      createLenderCaseImportHandler({ audit, ids }),
      createOpeningPayableImportHandler({ audit, ids }),
    ],
    migrationLookupPort: { customerByMobile, ...catalogueLookups, applicationProduct },
    // P1-07: a bank's status sheet moves cases and records tranches only through these two ports, inside the
    // batch's own transaction, so it takes the same path as a person's click: same rules, audit and outbox.
    // (Wording note: do not start a sentence in this file with the word that begins an ES module statement.
    // TEST-WIRING-99 strips module statements with a regex that runs to the next semicolon, so such a sentence
    // swallows the code after it and fails the test for a reason that has nothing to do with the code.)
    lenderCaseStatusPort: createLenderCaseStatusPort({
      repository: new SqlLenderCaseRepository(),
      consentPort,
      applicationPort,
      taskPort: taskPortForCases,
      enqueueJob,
    }),
    sanctionTranchePort: createSanctionTranchePort(
      new SanctionService(new SqlSanctionRepository(), txRunner, applicationPort, audit),
    ),
    // Lender packages and submissions fail closed (503) without it: nothing is shared without consent.
    consentPort,
    // A connector's KYC consent (option A, 2026-12-07): MOD-CON records it through this port, never by writing consent_record itself.
    connectorConsentPort: createConnectorConsentPort({ audit, outbox: outboxPort, ids }),
    // Applications created from a customer (API-APP-001) and added parties (API-APP-006) read the customer through it.
    partyPort: createPartyPort(),
    // Lender matching clubs co-applicant income and reads EMIs, age, pincode and vintage from the customer profiles through it.
    borrowerFinancialsPort: createBorrowerFinancialsPort(),
    // The bank application form reads the clear PAN, date of birth, mobile and email through this port, behind step-up and consent.
    formIdentityPort: createFormIdentityPort({ audit }),
    complaintSubjectPort: createCompositeComplaintSubjectPort({
      application: createApplicationSubjectPort(),
    }),
    productVersionPort: createProductVersionPort(),
    // Complaint referrals confirm the lender exists through this port; without it every referral is refused (503).
    lenderPort: createLenderPort(),
    // Lender matching (P1-04) loads the ACTIVE policies through this port; without it a match run is refused (503).
    lenderPolicyPort: createLenderPolicyPort(),
    // Pincodes saved on leads, customers, collateral, branches and partner sign-ups must be on the India Post list (422 otherwise).
    pincodeDirectory: createPincodeDirectory(),
    // The lender pack download (P2-04) reads the case's frozen package through this port; without it the download is refused (503).
    lenderCasePackagePort: createLenderCasePackagePort(),
    // Customer upload-link files, read by the pack download. The same local store the document-sharing service writes to.
    customerUploadStore: new LocalDocumentStorage(),
    // PAN and GST checks (POST /v1/verifications/checks) run through this port; without it they fail closed (503).
    kycPort: createKycCheckPort({ registry: new IntegrationRegistry() }),
    // Bank-statement analysis (P4-15) reaches the provider through this port; without it the POST is refused (503).
    bankAnalysisPort: createBankAnalysisPort({ registry: new IntegrationRegistry() }),
    // F-08: Account Aggregator consent requests and the one fetch of an approved consent; without it the POST is refused (503).
    aaConsentPort: createAaConsentPort({ registry: new IntegrationRegistry() }),
    // F-04: the staff incentive run reads each user's approved target and monthly actual through this port; without it a run is refused (503).
    staffPerformancePort: createStaffPerformancePort(),
    // Credit-bureau pulls (POST /v1/customers/{id}/credit-reports) run through this port; without it they fail closed (503).
    bureauPort: createBureauPullPort({ registry: new IntegrationRegistry() }),
    // WhatsApp template sends and template approval lookups (P3-03) go through this port; without it WhatsApp is "not configured".
    whatsappPort,
    // SMS and email (P4-08) go through this port; without it those channels are "not configured".
    channelPort,
    // P4-07: text reading, DigiLocker and Aadhaar covering. The covering runs in this process on a local engine; no Aadhaar picture goes to a vendor.
    documentOcrPort: createDocumentOcrPort({ registry: new IntegrationRegistry() }),
    digiLockerPort: createDigiLockerPort({ registry: new IntegrationRegistry() }),
    aadhaarMasker: createAadhaarMaskingPort(createTesseractEngine()),
    // P4-11: a submitted case is pushed to a lender's partner API, and its status read back, through these ports; without them the push fails closed.
    lenderApiPort: createLenderApiPort({ registry: new IntegrationRegistry() }),
    lenderCaseApiPort: createLenderCaseApiPort({
      repository: new SqlLenderCaseRepository(),
      consentPort,
      applicationPort,
      taskPort: taskPortForCases,
    }),
    // P4-16: the fraud and risk check reads the application and its customer, asks a connected fraud vendor, and holds the application through these ports;
    // without the first and the last the check is refused (503), and without the vendor only the internal checks run.
    fraudSubjectPort: createFraudSubjectPort({ authz }),
    fraudVendorPort: createFraudVendorPort({ registry: new IntegrationRegistry() }),
    // P4-14: the dialler places calls, checks callbacks and opens recordings through this port; without it the dialler is "not configured".
    telephonyProviderPort: createTelephonyProviderPort({ registry: new IntegrationRegistry() }),
    applicationHoldPort: createApplicationHoldPort({ audit }),
    // The automation step SEND_TEMPLATE_MESSAGE sends through this port; without it the step fails closed.
    templateMessagePort: createTemplateMessagePort({ txRunner, whatsappPort, channelPort, consentPort }),
    dataSharingPort: new PostgresDataSharingPort(),
    documentLinkSecret: options.documentLinkSecret,
    // Document files: an S3-compatible bucket and clamd when configured (config.ts), else local disk and the signature check.
    documentStore: options.documentStore,
    documentQuarantineStore: options.documentQuarantineStore,
    documentScanner: options.documentScanner,
    enqueueJob,
  };
  // The pack builder needs the finished deps (the document store and the scanner), so this port is added once they exist.
  deps.lenderPackPort = createLenderPackPort(deps);
  // P4-14: a missed call or an IVR choice creates a lead through the leads module's own create path (it needs the finished deps too).
  // The lead service reads the directory, audit and id ports under their long names; give it the aliased deps, as the routers get them.
  deps.leadIntakePort = createLeadIntakePort(() => createLeadService(withDepAliases(deps)));
  return deps;
}

/** The outbox relay's subscribers: automation triggers today. Each is idempotent per event id. */
export function createOutboxSubscribers(deps: ApiDeps): OutboxSubscriber[] {
  const automationTriggers = new AutomationTriggerService({
    txRunner: deps.txRunner,
    engine: new AutomationEngine({
      txRunner: deps.txRunner,
      ids: deps.ids,
      auditPort: deps.audit,
      outboxPort: deps.outboxPort,
      decisionPort: deps.decisionPort,
      taskPort: deps.taskPort,
      userDirectoryPort: deps.userDirectory,
      templateMessagePort: deps.templateMessagePort,
    }),
  });
  return [
    (ctx, event) => automationTriggers.handleDomainEvent(ctx, event),
    // Outbound webhooks (MOD-API): one delivery per matching subscription, sent by the WEBHOOK_DELIVERY job.
    createWebhookOutboxSubscriber(deps),
    // In-app notifications for the events that name a recipient (CMP-NTF.01.1).
    createNotificationSubscriber(deps),
    // P3-02 (Dipanshu): web push for lead assignments and lender case changes; off without VAPID keys.
    createPushSubscriber(deps, pushTransportFromEnv()),
    // P2-01: a verified disbursement tranche is priced from the lender's payout grid without anyone pressing calculate.
    createCommissionSubscriber(deps),
    // P2-02: a sanction cancelled inside the lender's clawback window, or a cancelled payout, proposes the reversal
    // (PENDING only — SOD-07 still needs a second person to approve money going back out).
    createClawbackSubscriber(deps),
    // P4-15: a verified bank-analysis provider webhook updates its analysis (fail closed on an unrecognised result).
    createBankAnalysisWebhookSubscriber(deps),
    // F-08: a verified Account Aggregator consent callback moves its request on; an approval queues the one fetch.
    createAaConsentWebhookSubscriber(deps),
    // P4-08: the customer is told at each stage (a STAGE_MESSAGE job per matching channel), only for a tenant that switched it on.
    createStageMessageSubscriber(deps),
    // F-07: a fully disbursed application books one customer feedback request, for a tenant that switched feedback on.
    createFeedbackSubscriber(deps),
    // P4-08: a new lead is enrolled in the active drip campaigns, and a reply, an opt-out or a consent withdrawal stops a running enrolment at once.
    createDripSubscriber(deps),
    // P4-07: a PAN card or a bank statement that has just been scanned clean is read, and its masked fields kept, by a DOCUMENT_EXTRACT job.
    createExtractionSubscriber(deps),
    // P4-11: a case submitted by the API channel is pushed to the lender's partner API by a LENDER_API_PUSH job.
    createLenderApiPushSubscriber(deps),
    // P4-11: a lender's verified, stored status update moves its case through the same service a person's click uses.
    createLenderApiWebhookSubscriber(deps),
    // F-05: a verified lender email that is a confident match on an automatic rule moves its case (status source EMAIL_PARSED).
    createLenderEmailSubscriber(deps),
    // P4-16: an application that reaches review, or is ready for a lender, is checked for fraud and risk by a FRAUD_CHECK job.
    createFraudStageSubscriber(deps),
    // P4-02: a lead's score (0-100, with its reasons) follows every change of the lead and its calls; best effort.
    createLeadScoreSubscriber(deps),
    // P4-03: a PAN held by two customers becomes one customer-to-customer duplicate review per pair (idempotent on the pair).
    createCustomerDuplicateSubscriber(deps),
  ];
}

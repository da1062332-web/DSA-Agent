import type {
  ApplicationPort,
  AuditPort,
  BankAnalysisPort,
  AaConsentPort,
  StaffPerformancePort,
  CommissionPort,
  ConnectorSharePort,
  ConnectorPayoutAccountPort,
  ConnectorTaxPort,
  PartnerTaxConfigPort,
  DocumentSettingsPort,
  PartnerGstInvoicePort,
  MigrationImportHandler,
  MigrationLookupPort,
  LenderCaseStatusPort,
  SanctionTranchePort,
  ComplaintSubjectPort,
  LenderPort,
  LenderPolicyPort,
  LenderCasePackagePort,
  ProductVersionPort,
  Authz,
  Clock,
  ConnectorConsentPort,
  ConsentPort,
  DataSharingPort,
  DecisionPort,
  IdGenerator,
  BureauPullPort,
  AadhaarMaskingPort,
  LenderApiPort,
  LenderCaseApiPort,
  LenderPackPort,
  FraudSubjectPort,
  FraudVendorPort,
  LeadIntakePort,
  TelephonyProviderPort,
  ApplicationHoldPort,
  ChannelProviderPort,
  DigiLockerPort,
  DocumentOcrPort,
  TemplateMessagePort,
  KycCheckPort,
  OutboxPort,
  PartyPort,
  PincodeDirectoryPort,
  BorrowerFinancialsPort,
  FormIdentityPort,
  TaskPort,
  ActivityPort,
  Tx,
  TxRunner,
  UserDirectoryPort,
  WhatsAppProviderPort,
} from '@dsa/contracts';
import type { Router } from 'express';
import type { AccountProvisionerPort } from '../accounts/port';

/** Dependencies handed to every module router.
 *  Ports and services are optional and resolve to real/fallback when not passed. */
export interface ApiDeps {
  txRunner: TxRunner;
  /** Creates sign-in accounts with a random temporary password. Present only when ACCOUNT_PROVISIONING=TEMP_PASSWORD (server.ts);
   * without it new staff and tenants are invited by e-mail through the provisioning worker, as before. */
  accounts?: AccountProvisionerPort;
  authz: Authz;
  auditPort?: AuditPort;
  audit: AuditPort;
  outboxPort?: OutboxPort;
  idGenerator?: IdGenerator;
  ids: IdGenerator;
  decisionPort?: DecisionPort;
  applicationPort?: ApplicationPort;
  /** P2-01: lets invoices and reconciliation read earned commission without entering the finance module. */
  commissionPort?: CommissionPort;
  /** P2-03: a connector's own share of a lender commission, for finance. Provided by origination/connectors. */
  connectorSharePort?: ConnectorSharePort;
  /** P3-04: the payee's bank account for the NEFT payout file, for finance. Provided by origination/connectors. */
  connectorPayoutAccountPort?: ConnectorPayoutAccountPort;
  /** F-01: what finance needs to tax a partner's payout: the partner (origination/connectors), the tenant's rates (platform), and
   * whether the partner has invoiced (invoices). Without the first two a payout pays its gross, as before F-01 (unit tests only). */
  connectorTaxPort?: ConnectorTaxPort;
  partnerTaxConfigPort?: PartnerTaxConfigPort;
  /** MOD-DOC: the tenant's auto-accept setting for staff uploads (platform answers; when absent, staff uploads are accepted automatically). */
  documentSettingsPort?: DocumentSettingsPort;
  partnerGstInvoicePort?: PartnerGstInvoicePort;
  /** F-02: the four import targets of a DSA's existing data, each implemented by the module that owns its records, and the master
   * data their rows name (customers, lenders, products, empanelments, applications). Without them those targets are refused. */
  migrationImportHandlers?: MigrationImportHandler<any, any>[];
  migrationLookupPort?: MigrationLookupPort;
  /** P1-07: the MIS import moves lender cases and records tranches only through these. */
  lenderCaseStatusPort?: LenderCaseStatusPort;
  sanctionTranchePort?: SanctionTranchePort;
  /** Injected in tests so the MIS import paths run without a database; production uses the real repository. */
  misMappingRepository?: unknown;
  /** Confirms complaint subjects exist in the caller tenant (MOD-GRV). Required for complaint intake; fails closed without it. */
  complaintSubjectPort?: ComplaintSubjectPort;
  /** Checks a product version for an application transition (T-APP-01). Provided by origination/catalogue. */
  productVersionPort?: ProductVersionPort;
  /** Confirms a lender exists in the tenant, for complaint referrals. Provided by origination/catalogue. */
  lenderPort?: LenderPort;
  /** The ACTIVE lender policies a match run evaluates (P1-04). Provided by origination/catalogue; matching fails closed without it. */
  lenderPolicyPort?: LenderPolicyPort;
  /** Real-pincode check (India Post list, P4-06 masters). Without it any six digits are accepted, as before. */
  pincodeDirectory?: PincodeDirectoryPort;
  /** A lender case's current submission package, for the pack download (P2-04). Provided by origination/lender-cases; the
   *  download is refused (503) without it. */
  lenderCasePackagePort?: LenderCasePackagePort;
  /** Where files uploaded through a customer upload link are kept (document-sharing). The pack download reads them through it. */
  customerUploadStore?: { get(tenantId: string, storagePath: string): Promise<Buffer | null> };
  /** Runs provider KYC checks (PAN, GST) for POST /v1/verifications/checks. Provided by integrations. Fails closed (503) without it. */
  kycPort?: KycCheckPort;
  /** Bank-statement analysis provider calls (P4-15). Provided by integrations. POST /v1/applications/{id}/bank-analyses fails closed
   *  (503) without it, and the webhook subscriber and poll job do nothing. */
  bankAnalysisPort?: BankAnalysisPort;
  /** Account Aggregator consent requests and the one fetch of an approved one (F-08). Provided by integrations. POST
   *  /v1/applications/{id}/aa-consents fails closed (503) without it, and the callback subscriber and fetch job do nothing. */
  aaConsentPort?: AaConsentPort;
  /** F-04: each user's approved monthly target and actual, for the staff incentive run (implemented by the reporting read model). */
  staffPerformancePort?: StaffPerformancePort;
  /** Pulls credit-bureau summaries for POST /v1/customers/{id}/credit-reports. Provided by integrations. Fails closed (503) without it. */
  bureauPort?: BureauPullPort;
  /** Sends WhatsApp templates and reads a template's approval (P3-03). Provided by integrations. Without it WhatsApp is not configured:
   *  the send-guard blocks every WhatsApp send with PROVIDER_NOT_CONFIGURED and the approval check is refused (503). */
  whatsappPort?: WhatsAppProviderPort;
  /** Sends SMS and email (P4-08). Provided by integrations. Without it SMS and email are not configured: the send-guard blocks every send. */
  channelPort?: ChannelProviderPort;
  /** Has the text of a PAN card or a bank statement page read by a vendor (P4-07). Without it extraction is refused (503). */
  documentOcrPort?: DocumentOcrPort;
  /** Fetches a document a customer issued to DigiLocker (P4-07). Without it a pull is refused (503). */
  digiLockerPort?: DigiLockerPort;
  /** Paints out an Aadhaar number before a picture is stored (P4-07). Without it every Aadhaar upload is refused. */
  aadhaarMasker?: AadhaarMaskingPort;
  /** Pushes a submitted case to a lender's partner API and reads its status (P4-11). Without it the push job fails closed. */
  lenderApiPort?: LenderApiPort;
  /** Reads and moves a lender case for the lender API connector (P4-11); implemented in lender-cases. */
  lenderCaseApiPort?: LenderCaseApiPort;
  /** The ZIP of a lender case's frozen package, for the push (P4-11); implemented beside the pack download. */
  lenderPackPort?: LenderPackPort;
  /** What the fraud check may read about an application and its customer (P4-16). Without it the check is refused (503). */
  fraudSubjectPort?: FraudSubjectPort;
  /** Asks a connected fraud vendor for its view of an application (P4-16). Without it only the internal checks run. */
  fraudVendorPort?: FraudVendorPort;
  /** The tenant's click-to-call provider (P4-14). Without it the dialler answers "not configured" and callbacks are refused. */
  telephonyProviderPort?: TelephonyProviderPort;
  /** Creates a lead from a missed call or an IVR choice through the leads module (P4-14). Without it such a call is logged without a lead. */
  leadIntakePort?: LeadIntakePort;
  /** Puts an application on hold, and lifts a hold the fraud check put (P4-16); implemented in applications. Without it the check is refused (503). */
  applicationHoldPort?: ApplicationHoldPort;
  /** Sends one tenant template to one customer through the send-guard (P4-08). Used by the automation step SEND_TEMPLATE_MESSAGE, which fails closed without it. */
  templateMessagePort?: TemplateMessagePort;
  taskPort?: TaskPort;
  /** Records a CALL activity for the telecaller's call outcome (P3-01). Provided by crm/activities; the call-outcome endpoint
   *  fails closed (503) without it. */
  activityPort?: ActivityPort;
  userDirectoryPort?: UserDirectoryPort;
  userDirectory: UserDirectoryPort;
  consentPort?: ConsentPort;
  /** A connector's KYC consent (owner decision 2026-12-07, migration 0169); implemented in crm/customers. The connector KYC consent routes
   *  fail closed (503) without it. */
  connectorConsentPort?: ConnectorConsentPort;
  dataSharingPort?: DataSharingPort;
  clock?: Clock;
  leadRepository?: unknown;
  customerRepository?: unknown;
  taskRepository?: unknown;
  partyPort?: PartyPort;
  /** Profile figures of the borrowers on a file, for eligibility and lender matching (2026-11-28). */
  borrowerFinancialsPort?: BorrowerFinancialsPort;
  /** Clear PAN, date of birth, mobile and email for the bank application form (2026-12-16); implemented in crm/customers. The form-identity
   *  route fails closed (503) without it. */
  formIdentityPort?: FormIdentityPort;
  sanctionRepository?: unknown;
  apiKeyStore?: unknown;
  partnerService?: unknown;
  webhookService?: unknown;
  targetRepository?: unknown;
  reportingRepository?: unknown;
  importRepository?: unknown;
  workforceRepository?: unknown;
  invoiceRepository?: unknown;
  /** Where document bytes are stored (MOD-DOC). Local folder when absent. */
  documentStore?: unknown;
  /** Where uploaded bytes wait for their malware verdict (private; never served). Local folder when absent. */
  documentQuarantineStore?: unknown;
  /** Malware scanner for document uploads (MOD-DOC SUB-DOC.04). The file-signature check only when absent. */
  documentScanner?: unknown;
  /** Secret behind signed document links and archive encryption (derived keys). A per-process secret when absent. */
  documentLinkSecret?: string;
  /** Reads for the customer status link (P3-05). The Postgres implementation when absent. */
  statusLinkRepository?: unknown;
  /** Queues background work in the caller's transaction (platform job queue, run per tenant by the worker). */
  enqueueJob?: (
    tx: Tx,
    tenantId: string,
    jobType: string,
    payload: Record<string, unknown>,
    runAt?: Date,
  ) => Promise<string>;
}

export interface ApiModule {
  /** Folder under src/modules. */
  name: string;
  /** v1.2 Assignment Matrix §4. */
  owner: string;
  /** Mounted under /v1. Each router declares its own resource paths (e.g. /leads). */
  createRouter(deps: ApiDeps): Router;
}

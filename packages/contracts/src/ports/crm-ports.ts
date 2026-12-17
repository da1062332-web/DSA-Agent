// packages/contracts/src/ports/crm-ports.ts — frozen at Gate 1 (Contracts §4.4)
// Owners (v1.2 Assignment Matrix §2): ConsentPort, PartyPort, DataSharingPort — Dev 5; UserDirectoryPort — Dev 1.
// Fakes: fakes/fake-{consent,party,data-sharing,user-directory}.ts (Contracts §4.5).
import type { RequestContext, Tx } from '../kernel';

// BUREAU_PULL added 2026-11-28 (additive, P1-05, migration 0130): its purpose target is the credit bureau (CIBIL, CRIF, ...).
export type ConsentPurpose =
  | 'CONTACT'
  | 'LOAN_PROCESSING'
  | 'SHARE_WITH_LENDER'
  | 'VERIFICATION_CHECK'
  | 'MARKETING'
  | 'BANK_STATEMENT_ANALYSIS' // P4-15, additive 2026-11-28 (migration 0106)
  | 'BUREAU_PULL'
  | 'CALL_RECORDING' // P4-14, additive 2026-12-04 (migration 0117): a dialler call is recorded only with it; no target
  | 'BANK_STATEMENT_AA'; // F-08, additive 2026-12-08 (migration 0179): a one-time Account Aggregator request for statements; no target

export interface ConsentPort {
  /** ACTIVE consent on the customer OR on any lead whose customer_id = customerId (consents captured pre-conversion stay valid). */
  findActive(
    tx: Tx,
    q: { customerId: string; purpose: ConsentPurpose; purposeTarget?: string },
  ): Promise<{ consentId: string } | null>;
  /**
   * Withdraws every ACTIVE consent of the given purposes held by the customer, by any lead that converted into the customer, or by the named
   * lead (P3-03, additive 2026-11-30): a customer who replied STOP to a WhatsApp message. It is the system acting for the customer, so it
   * needs no permission of the caller, but it runs in the caller's transaction and writes the audit event and the outbox event itself.
   * Returns the ids it withdrew (none is not an error). Consents of other tenants are never touched.
   */
  withdrawActive(
    tx: Tx,
    ctx: RequestContext,
    q: { customerId?: string; leadId?: string; purposes: readonly ConsentPurpose[]; reason: string },
  ): Promise<{ consentIds: string[] }>;
}

/**
 * A connector's consent to its own KYC check (owner decision 2026-12-07, option A; migration 0169). Added 2026-12-07 (Contracts §15,
 * additive; owner Bhushan, customers lane, which holds consent_record). The consent is a VERIFICATION_CHECK consent whose subject is the
 * connector. The caller (MOD-CON) checks permission and that the connector is visible; the port writes the consent, its audit event
 * and its consent.granted outbox event in the caller's transaction.
 */
export interface ConnectorKycConsentRecord {
  consentId: string;
  connectorId: string;
  noticeVersion: string;
  channel: 'IN_PERSON' | 'PHONE' | 'WEB_FORM' | 'EMAIL' | 'OTP' | 'DOCUMENT';
  evidenceRef: string | null;
  capturedBy: string;
  capturedAt: string;
  expiresAt: string | null;
}

export interface ConnectorConsentPort {
  /** The connector's ACTIVE KYC consent that has not expired, or null. */
  findActive(tx: Tx, ctx: RequestContext, connectorId: string): Promise<ConnectorKycConsentRecord | null>;
  /**
   * Records a new KYC consent. An ACTIVE consent that has expired is withdrawn first (only one ACTIVE consent per subject and purpose);
   * an unexpired one is refused with 409 INVALID_STATE, so a consent is never silently replaced.
   */
  record(
    tx: Tx,
    ctx: RequestContext,
    input: {
      connectorId: string;
      noticeVersion: string;
      channel: ConnectorKycConsentRecord['channel'];
      evidenceRef: string;
      expiresAt?: string;
    },
  ): Promise<ConnectorKycConsentRecord>;
}

export interface Party {
  customerId: string;
  partyType: 'INDIVIDUAL' | 'ENTITY';
  displayNameMasked: string;
  homeBranchId: string;
}

export interface PartyPort {
  getParty(tx: Tx, customerId: string): Promise<Party | null>;
}

/**
 * What a lender looks at for one borrower, from the customer profile (P1-02), for eligibility and lender matching. Added 2026-11-28
 * (Contracts §15, additive; owner Bhushan, customers lane). Never a PAN or a date of birth: only the birth year, from which the age
 * is worked out. Money is { amount, currency }. A customer with no profile comes back with every figure null.
 */
export interface BorrowerFinancials {
  customerId: string;
  partyType: 'INDIVIDUAL' | 'ENTITY';
  monthlyIncome: { amount: string; currency: string } | null;
  /** Existing EMIs and other fixed monthly payments. */
  monthlyObligations: { amount: string; currency: string } | null;
  employmentType: string | null;
  constitution: string | null;
  vintageMonths: number | null;
  birthYear: number | null;
  /** The live CURRENT address's pincode, else OFFICE, else PERMANENT. */
  pincode: string | null;
  /** True when the customer has a saved bank account record. */
  hasBankAccount?: boolean;
  /** True when employer_name or business_name is populated on the profile. */
  hasWorkplaceName?: boolean;
}

export interface BorrowerFinancialsPort {
  /** One entry per known customer of the tenant, in no particular order; unknown ids are left out. */
  getFinancials(tx: Tx, customerIds: readonly string[]): Promise<BorrowerFinancials[]>;
}

/**
 * The clear identity values of one customer, for the bank application form. Added 2026-12-16 (Contracts §15, additive; owner Bhushan,
 * customers lane). A value the customer never gave is null. Never logged, never put in an audit payload, never cached.
 */
export interface FormIdentity {
  customerId: string;
  pan: string | null;
  /** YYYY-MM-DD. */
  dateOfBirth: string | null;
  mobile: string | null;
  email: string | null;
}

export interface FormIdentityPort {
  /**
   * Decrypts PAN and date of birth and reads the primary mobile and email of each customer, inside the caller's transaction. The caller has
   * already checked its own permission, step-up, consent and scope. This port checks the caller's customer.reveal_sensitive on each customer:
   * a customer that is unknown, in another tenant or out of that scope is left out (never an error), so the caller can say it was withheld.
   * It writes one customer.sensitive_revealed audit row per customer returned, naming the fields and the reason and never a value.
   */
  readForForm(
    tx: Tx,
    ctx: RequestContext,
    customerIds: readonly string[],
    reason: string,
  ): Promise<FormIdentity[]>;
}

export interface DataSharingRecordInput {
  subjectType: 'LOAN_APPLICATION';
  subjectId: string;
  recipientType: 'LENDER' | 'CO_LENDER' | 'PARTNER' | 'AUDITOR';
  recipientId: string;
  purpose: 'LENDER_SUBMISSION' | 'PORTFOLIO_REVIEW' | 'AUDIT_INSPECTION';
  consentIds: string[];
  items: { fields: string[]; checklistItemIds: string[] };
  channel: 'PORTAL' | 'EMAIL' | 'API' | 'PHYSICAL';
  sourceRef: string;
}

export interface DataSharingPort {
  // FR-PRV-007 sharing inventory
  record(tx: Tx, ctx: RequestContext, r: DataSharingRecordInput): Promise<{ dataSharingRecordId: string }>;
}

export interface DirectoryUser {
  userId: string;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  availability: 'AVAILABLE' | 'BUSY' | 'OFF_DUTY' | 'ON_LEAVE';
  primaryBranchId: string;
  branchIds: string[];
  /**
   * STAFF or CONNECTOR (a partner portal login). Optional and additive: a directory that does not say is read as STAFF. Only STAFF can
   * own leads and tasks or be assigned a ticket; a portal login never holds work.
   */
  userType?: string;
}

export interface DirectoryQueue {
  queueId: string;
  kind: string;
  branchId: string | null;
  active: boolean;
  recordTypes: string[];
}

export interface UserDirectoryPort {
  getUser(tx: Tx, userId: string): Promise<DirectoryUser | null>;
  getQueue(tx: Tx, queueId: string): Promise<DirectoryQueue | null>;
  /** Whether the tenant has this branch (rule set scope, additive 2026-12-11, Contracts §15; optional so older fakes still satisfy it). */
  branchExists?(tx: Tx, branchId: string): Promise<boolean>;
  findBranchQueue(tx: Tx, branchId: string, kind: 'INTAKE' | 'UNASSIGNED'): Promise<{ queueId: string }>;
  /** Round-robin among ACTIVE + AVAILABLE can_pick members (effective now); SELECT … FOR UPDATE on work_queue; advances cursor. */
  pickRoundRobin(tx: Tx, queueId: string): Promise<{ userId: string } | null>;
  /**
   * P3-01 (added 2026-12-01, Contracts §15; optional so older fakes still satisfy the port). The best active telecaller queue for a
   * lead: a queue taking LEAD records whose `languages` include `language` and whose `pincode_prefixes` are empty or match the
   * pincode. Ranked: the lead's branch before a tenant-wide queue (no branch), then the longest matching prefix, then the code.
   * Null when none matches; the caller then falls back to the branch routing.
   */
  findTelecallerQueue?(
    tx: Tx,
    input: { branchId: string; language: string; pincode: string | null },
  ): Promise<{ queueId: string } | null>;
  /**
   * P3-01. ACTIVE users not on leave holding `roleCode` through an assignment effective now, whose primary branch is `branchId`
   * or whose BRANCH-scope assignment names it, sorted by user id.
   */
  listBranchUsersWithRole?(tx: Tx, branchId: string, roleCode: string): Promise<{ userId: string }[]>;
  /**
   * P4-12 (added 2026-12-05, Contracts §15; optional so older fakes still satisfy the port). ACTIVE users not on leave holding
   * `roleCode` through a TENANT-scope assignment effective now, whatever their home branch, sorted by user id.
   */
  listTenantUsersWithRole?(tx: Tx, roleCode: string): Promise<{ userId: string }[]>;
  /**
   * Calling lists (added 2026-12-14, Contracts §15; optional so older fakes still satisfy the port). ACTIVE staff users, not on leave,
   * who hold `permissionCode` through any role assignment effective now, sorted by display name then user id.
   */
  listUsersWithPermission?(
    tx: Tx,
    permissionCode: string,
  ): Promise<{ userId: string; displayName: string }[]>;
  /**
   * F-04 (added 2026-12-08, Contracts §15; optional so older fakes still satisfy the port). Staff users (any status) who held `roleCode`
   * through an assignment of any scope at some time in [fromIso, toIso), with their display name and primary branch, sorted by user id. Used
   * to pay a month's incentive to everyone who worked in the role that month, including someone who has left since.
   */
  listUsersWithRoleBetween?(
    tx: Tx,
    roleCode: string,
    fromIso: string,
    toIso: string,
  ): Promise<{ userId: string; displayName: string; primaryBranchId: string | null }[]>;
}

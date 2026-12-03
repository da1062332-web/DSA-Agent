// packages/contracts/src/ports/fraud-subject-port.ts — owner: Prathamesh (MOD-VER provides; added 2026-12-01, additive, Contracts section 15, P4-16).
// What the fraud check may know about an application and its customer, read-only. The fraud module never reads another module's tables: it asks
// this port, which is implemented beside the verifications code and reads the application and the customer's contact points, PAN hash, address
// and employer, and the latest provider KYC result. Every method runs in the caller's transaction (row-level security) and filters by tenant.
//
// What is returned is already minimal: identifiers come back only as keyed hashes (hex) the caller compares, never as a PAN, a mobile number or an
// e-mail address. The one exception is `vendorContact`, which exists so that a connected fraud vendor can be asked, and whose answer is held in
// memory for that one call and never stored, logged or audited.
import type { RequestContext, Tx } from '../kernel';
import type { PermissionCode } from '../permissions';

export interface FraudSubject {
  applicationId: string;
  customerId: string;
  branchId: string;
  /** loan_application.status. */
  status: string;
  onHold: boolean;
  holdReason: string | null;
  productCategory: string;
  /** Money amount as a string, "300000.00". */
  requestedAmount: string;
  /** The customer's name, used only to compare with the KYC result and to ask a vendor. */
  customerName: string;
  createdAt: Date;
}

/** Keyed hashes (hex, 64 characters) of what identifies the applicant, as the customer tables hold them. */
export interface FraudIdentityKeys {
  mobile: string[];
  email: string[];
  pan: string[];
  /** The employer and business names of the customer's profile (not identifiers of a person: shown and hashed by the caller). */
  employerNames: string[];
}

/** Other applications, created inside the look-back, that share one identifying key with the checked application. */
export interface FraudKeyMatch {
  kind: 'MOBILE' | 'EMAIL' | 'PAN' | 'ADDRESS';
  /** Applications other than the checked one. */
  applicationCount: number;
  /** Distinct customers other than the checked application's customer. */
  customerCount: number;
}

export interface FraudKycNameResult {
  /** 0 to 100, from the vendor's comparison of the name typed with the name registered. */
  score: number;
  checkType: string;
  performedAt: Date;
}

export interface FraudVendorContact {
  mobile: string | null;
  email: string | null;
  pincode: string | null;
}

export interface FraudSubjectPort {
  /**
   * The application, when it exists in the caller's tenant and in the record scope of `code`. Throws NOT_FOUND (404) for another tenant's application
   * and for one out of scope (indistinguishable from one that does not exist), and FORBIDDEN (403) when it is in scope but `code` is not held.
   */
  getSubject(
    tx: Tx,
    ctx: RequestContext,
    applicationId: string,
    code: Extract<PermissionCode, 'fraud.read' | 'fraud.override'>,
  ): Promise<FraudSubject>;
  identityKeys(tx: Tx, ctx: RequestContext, subject: FraudSubject): Promise<FraudIdentityKeys>;
  /** Shared keys with other applications since `since`. Only kinds that have at least one other application are returned. */
  sharedKeyMatches(tx: Tx, ctx: RequestContext, subject: FraudSubject, since: Date): Promise<FraudKeyMatch[]>;
  /** The latest provider-automated PAN or bank-account check of the customer that scored a name, or null when there is none. */
  latestKycName(tx: Tx, ctx: RequestContext, subject: FraudSubject): Promise<FraudKycNameResult | null>;
  vendorContact(tx: Tx, ctx: RequestContext, subject: FraudSubject): Promise<FraudVendorContact>;
}

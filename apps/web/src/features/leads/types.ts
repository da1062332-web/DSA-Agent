export interface LeadResource {
  id: string;
  branchId?: string;
  fullName: string;
  mobileMasked: string;
  emailMasked: string | null;
  productCategory: string;
  indicativeAmount: { amount: string; currency: string } | null;
  pincode: string | null;
  /** P4-03: the year of birth, when the form asked for it (not the date of birth). */
  birthYear?: number | null;
  /** P3-01: ISO 639-1 upper case (EN, HI, MR, …), or null when not asked. */
  preferredLanguage?: string | null;
  source: string;
  subSource: string | null;
  campaign: string | null;
  utm: Record<string, unknown> | null;
  connectorId: string | null;
  referredAt: string | null;
  state:
    | 'NEW'
    | 'CONTACT_ATTEMPTED'
    | 'IN_PROGRESS'
    | 'QUALIFIED'
    | 'CONVERTED'
    | 'DISQUALIFIED'
    | 'NOT_CONTACTABLE'
    | 'MERGED'
    | 'ARCHIVED';
  subStageId: string | null;
  ownerUserId: string | null;
  ownerQueueId: string | null;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  customerId: string | null;
  /** Set once the lead is converted (API-LEAD-007). */
  applicationId?: string | null;
  mergedIntoId: string | null;
  duplicateFlag: 'NONE' | 'POSSIBLE' | 'EXACT' | 'ATTRIBUTION_CONFLICT';
  /** The leads this one may duplicate, when duplicateFlag is not NONE. */
  duplicateCandidateIds?: string[];
  tags: string[];
  nextFollowUpAt: string | null;
  contactAttempts: number;
  qualMonthlyIncome: string | null;
  qualApplicantType: string | null;
  qualRequestedAmount: { amount: string; currency: string } | null;
  qualTenureMonths?: number | null;
  disqualificationReason: string | null;
  /** P4-01: INTERESTED, NOT_INTERESTED or FOLLOW_UP; null until recorded. */
  enquiryOutcome?: 'INTERESTED' | 'NOT_INTERESTED' | 'FOLLOW_UP' | null;
  /** P4-01: the reason (reason master id) picked for Not interested or the disqualification. */
  reasonId?: string | null;
  /** P4-02: 0-100, null until scored; scoreReasons explains every point. */
  score?: number | null;
  scoreReasons?: { code: string; points: number; label: string }[];
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface LeadListResponse {
  data: LeadResource[];
  meta: {
    nextCursor: string | null;
    limit: number;
  };
}

export interface CreateLeadPayload {
  fullName: string;
  mobile: string;
  email?: string | null;
  productCategory: string;
  indicativeAmount?: { amount: string; currency: string } | null;
  pincode?: string | null;
  /** P4-03: optional; with the name and pincode it catches a repeat borrower who comes back with another mobile. */
  birthYear?: number | null;
  branchId: string;
  source: string;
  subSource?: string | null;
  campaign?: string | null;
  connectorId?: string | null;
  priority?: 'HIGH' | 'MEDIUM' | 'LOW';
  /** P3-01: routes the lead to a telecaller queue serving this language. */
  preferredLanguage?: string | null;
  consent: {
    purpose: string;
    noticeVersion: string;
    channel: string;
    evidenceRef?: string | null;
  };
}

/** API-LEAD-004: the details a saved lead can be corrected with. A field left out is not changed; null clears it. */
export interface UpdateLeadPayload {
  fullName?: string;
  email?: string;
  pincode?: string | null;
  indicativeAmount?: { amount: string; currency: string } | null;
  priority?: LeadResource['priority'];
  preferredLanguage?: string | null;
}

export interface LeadAssignment {
  id: string;
  leadId: string;
  fromUserId: string | null;
  fromQueueId: string | null;
  toUserId: string | null;
  toQueueId: string | null;
  reasonCode: string | null;
  actor: string;
  assignedAt: string;
}

export interface ConversionResponse {
  leadId: string;
  customerId: string;
  customerNumber: string;
  applicationId: string;
  applicationNumber: string;
  convertedAt: string;
}

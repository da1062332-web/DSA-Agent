// apps/web/src/features/verifications/verification-consents.ts — DEF-26 (manual test report, Workflow 4 and 2026-12-07). The verification
// forms asked for a consent record id (cnst_…) that no screen shows. This file holds the rules of the consent picker that replaces the typed
// id: which consents can back a verification, how an option reads and where to record one. No React here, so the rules are tested alone.
//
// The server decides in the end (verification-service assertConsentFor: ACTIVE, not expired, purpose VERIFICATION_CHECK, given by the subject;
// a loan application's subject is its customer). The picker only offers what would pass, so a person no longer has to guess.
import type { VerificationSubjectType } from '@dsa/contracts';
import type { ConsentResource } from '../customers/types';

/** A prefixed ULID (packages/contracts ids.ts): the picker only asks the server once a whole id has been typed or pasted. */
const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const COMPLETE_ID: Record<VerificationSubjectType, RegExp> = {
  CUSTOMER: new RegExp(`^cust_${ULID}$`),
  LOAN_APPLICATION: new RegExp(`^app_${ULID}$`),
  LEAD: new RegExp(`^lead_${ULID}$`),
  CONNECTOR: new RegExp(`^con_${ULID}$`),
};

export function isCompleteSubjectId(type: VerificationSubjectType, id: string): boolean {
  return COMPLETE_ID[type].test(id.trim());
}

/** The consents that can back a verification check, newest first: ACTIVE, purpose VERIFICATION_CHECK and not past their expiry. */
export function usableVerificationConsents(
  consents: readonly ConsentResource[] | null | undefined,
  now: Date,
): ConsentResource[] {
  return (consents ?? [])
    .filter(
      (c) =>
        c.status === 'ACTIVE' &&
        c.purpose === 'VERIFICATION_CHECK' &&
        (c.expiresAt === null || Date.parse(c.expiresAt) > now.getTime()),
    )
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
}

const CHANNEL_WORDS: Record<ConsentResource['channel'], string> = {
  IN_PERSON: 'in person',
  PHONE: 'by phone',
  WEB_FORM: 'web form',
  EMAIL: 'by e-mail',
  OTP: 'by OTP',
  DOCUMENT: 'signed document',
};

/** How one consent reads in the list: when and how it was given, the agency it names, and the end of its id to tell two apart. */
export function consentOptionLabel(c: ConsentResource): string {
  const given = new Date(c.capturedAt).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  const target = c.purposeTarget ? ` · ${c.purposeTarget}` : '';
  return `Given ${given} · ${CHANNEL_WORDS[c.channel] ?? c.channel}${target} · …${c.id.slice(-6)}`;
}

/**
 * The consent to show as chosen. The current choice stays while it is still offered. Otherwise, with exactly one consent on offer it is chosen
 * for the person; with none or several nothing is chosen, so a consent of another subject is never kept by mistake.
 */
export function pickConsent(options: readonly ConsentResource[], current: string): string {
  if (current && options.some((c) => c.id === current)) return current;
  return options.length === 1 ? options[0]!.id : '';
}

/** The customer's consents page with the Record dialog opened for a verification consent (customers/consent-form.ts reads `record`). */
export function recordVerificationConsentPath(customerId: string): string {
  return `/customers/${encodeURIComponent(customerId)}/consents?record=VERIFICATION_CHECK`;
}

export const SUBJECT_WORDS: Record<VerificationSubjectType, string> = {
  CUSTOMER: 'customer',
  LOAN_APPLICATION: 'loan application',
  LEAD: 'lead',
  CONNECTOR: 'connector',
};

/**
 * A connector's KYC consent (GET /v1/connectors/{id}/kyc-consent, migration 0169) in the shape of a consent, so the picker treats it like a
 * customer's. A connector has at most one active KYC consent, and it is always for verification.
 */
export interface ConnectorKycConsentLike {
  consentId: string;
  connectorId: string;
  noticeVersion: string;
  channel: string;
  evidenceRef: string | null;
  capturedBy: string;
  capturedAt: string;
  expiresAt: string | null;
}
export function connectorConsentAsConsent(c: ConnectorKycConsentLike): ConsentResource {
  return {
    id: c.consentId,
    tenantId: '',
    subjectType: 'CONNECTOR' as ConsentResource['subjectType'],
    subjectId: c.connectorId,
    purpose: 'VERIFICATION_CHECK',
    purposeTarget: null,
    noticeVersion: c.noticeVersion,
    channel: c.channel as ConsentResource['channel'],
    evidenceRef: c.evidenceRef,
    capturedBy: c.capturedBy,
    capturedAt: c.capturedAt,
    status: 'ACTIVE',
    withdrawnAt: null,
    withdrawnBy: null,
    withdrawalReason: null,
    expiresAt: c.expiresAt,
    createdAt: c.capturedAt,
  };
}

/** Where a connector's KYC consent is recorded: the Verification tab of the Connectors page. */
export const RECORD_CONNECTOR_CONSENT_PATH = '/connectors';

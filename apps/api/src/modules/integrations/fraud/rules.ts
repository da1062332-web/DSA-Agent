// apps/api/src/modules/integrations/fraud/rules.ts — owner: Prathamesh (P4-16). The rules of the fraud and risk check, as pure functions: no database,
// no clock, no network. What the rules say is a band (LOW, MEDIUM, HIGH) and the hits that explain it; what is done about a HIGH band (the hold) is the
// service's job.
//
// The numbers below are the first reading of the plan ("the third application with the same mobile in 10 days is HIGH") and are meant to be tuned with the
// first tenant's real data. They are constants on purpose: there is no per-tenant setting yet (see docs/FRAUD_CHECK_SETUP.md, "Not built").
//
//   Same mobile number or e-mail address on OTHER applications in the last 30 days:
//       2 or more applications            HIGH     (this is the third application or later)
//       1 application, another customer   MEDIUM
//       1 application, the same customer  no hit   (a customer applying twice is ordinary)
//   Same PAN:
//       2 or more applications            HIGH
//       1 application, another customer   HIGH     (one PAN under two customers is the classic identity reuse)
//       1 application, the same customer  no hit
//   Same address (the same first line and pincode) held by other customers with applications in the last 30 days:
//       4 or more customers               HIGH
//       2 or 3 customers                  MEDIUM     (a family often shares an address, so one other customer is no hit)
//   Negative list: any match (mobile, e-mail, PAN or employer)                                      HIGH
//   Name against the latest provider KYC result: score under 40 HIGH, 40 to 74 MEDIUM, 75 and over no hit.
//   Fraud vendor: its own band is added (a MEDIUM or HIGH answer is a hit); a vendor that did not answer is a MEDIUM hit and the check is not complete.
import { createHash } from 'node:crypto';
import {
  worstFraudBand,
  type FraudBand,
  type FraudHit,
  type FraudHitCode,
  type FraudKeyMatch,
  type FraudVendorOutcome,
  type FraudVendorStatus,
  type NegativeListKind,
} from '@dsa/contracts';

export const NAME_SCORE_HIGH_BELOW = 40;
export const NAME_SCORE_MEDIUM_BELOW = 75;

const KEY: Record<FraudKeyMatch['kind'], { noun: string; code: FraudHitCode }> = {
  MOBILE: { noun: 'mobile number', code: 'SAME_MOBILE' },
  EMAIL: { noun: 'e-mail address', code: 'SAME_EMAIL' },
  PAN: { noun: 'PAN', code: 'SAME_PAN' },
  ADDRESS: { noun: 'address', code: 'SAME_ADDRESS' },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The hit a shared key makes, or null. */
export function velocityHit(m: FraudKeyMatch): FraudHit | null {
  const { noun, code } = KEY[m.kind];
  const window = 'in the last 30 days';
  if (m.kind === 'ADDRESS') {
    if (m.customerCount >= 4) {
      return {
        code,
        severity: 'HIGH',
        count: m.customerCount,
        reason: `The same address is on applications of ${m.customerCount} other customers ${window}.`,
      };
    }
    if (m.customerCount >= 2) {
      return {
        code,
        severity: 'MEDIUM',
        count: m.customerCount,
        reason: `The same address is on applications of ${m.customerCount} other customers ${window}.`,
      };
    }
    return null;
  }
  const others = plural(m.applicationCount, 'other application', 'other applications');
  if (m.applicationCount >= 2) {
    return {
      code,
      severity: 'HIGH',
      count: m.applicationCount,
      reason: `The same ${noun} is on ${others} ${window}.`,
    };
  }
  if (m.applicationCount === 1 && m.customerCount >= 1) {
    return {
      code,
      severity: m.kind === 'PAN' ? 'HIGH' : 'MEDIUM',
      count: 1,
      reason: `The same ${noun} is on 1 other application, of a different customer, ${window}.`,
    };
  }
  return null;
}

const NEGATIVE_CODE: Record<NegativeListKind, { code: FraudHitCode; reason: string }> = {
  MOBILE: { code: 'NEGATIVE_MOBILE', reason: "The applicant's mobile number is on the negative list." },
  EMAIL: { code: 'NEGATIVE_EMAIL', reason: "The applicant's e-mail address is on the negative list." },
  PAN: { code: 'NEGATIVE_PAN', reason: "The applicant's PAN is on the negative list." },
  EMPLOYER: { code: 'NEGATIVE_EMPLOYER', reason: "The applicant's employer is on the negative list." },
};

export function negativeListHit(kind: NegativeListKind): FraudHit {
  const { code, reason } = NEGATIVE_CODE[kind];
  return { code, severity: 'HIGH', reason };
}

const KYC_LABEL: Record<string, string> = { PAN: 'PAN', BANK_ACCOUNT: 'bank account' };

/** The hit of a name that does not match the registered name, or null when it matches well enough. */
export function nameMismatchHit(score: number, checkType: string): FraudHit | null {
  if (!Number.isFinite(score) || score >= NAME_SCORE_MEDIUM_BELOW) return null;
  const whole = Math.max(0, Math.min(100, Math.round(score)));
  return {
    code: 'NAME_MISMATCH',
    severity: whole < NAME_SCORE_HIGH_BELOW ? 'HIGH' : 'MEDIUM',
    count: whole,
    reason: `The name used for the ${KYC_LABEL[checkType] ?? 'KYC'} check matches the registered name only ${whole} out of 100.`,
  };
}

export interface InternalInput {
  keyMatches: readonly FraudKeyMatch[];
  /** The kinds of negative-list entry the application matched (a kind once, however many entries). */
  negativeKinds: readonly NegativeListKind[];
  kycName: { score: number; checkType: string } | null;
}

const bandOf = (hits: readonly FraudHit[]): FraudBand => worstFraudBand(...hits.map((h) => h.severity));

/** The internal checks: the hits and the band they make. LOW when there is no hit. */
export function evaluateInternal(input: InternalInput): { band: FraudBand; hits: FraudHit[] } {
  const hits: FraudHit[] = [];
  for (const m of input.keyMatches) {
    const hit = velocityHit(m);
    if (hit) hits.push(hit);
  }
  for (const kind of new Set(input.negativeKinds)) hits.push(negativeListHit(kind));
  if (input.kycName) {
    const hit = nameMismatchHit(input.kycName.score, input.kycName.checkType);
    if (hit) hits.push(hit);
  }
  return { band: bandOf(hits), hits };
}

/** What the vendor part of a check contributes: its status for the record, its band, and the hit it adds (none for LOW or when it was not asked). */
export interface VendorPart {
  status: FraudVendorStatus;
  provider: string | null;
  band: FraudBand | null;
  reference: string | null;
  hit: FraudHit | null;
  /** The vendor was connected and did not answer. */
  failed: boolean;
  retryable: boolean;
}

export const NOT_ASKED = (status: 'NOT_CONFIGURED' | 'NO_CONSENT'): VendorPart => ({
  status,
  provider: null,
  band: null,
  reference: null,
  hit: null,
  failed: false,
  retryable: false,
});

export function vendorPart(outcome: FraudVendorOutcome): VendorPart {
  if (outcome.kind === 'NOT_CONFIGURED') return NOT_ASKED('NOT_CONFIGURED');
  if (outcome.kind === 'ANSWERED') {
    const signals = outcome.signalCount;
    return {
      status: 'OK',
      provider: outcome.provider,
      band: outcome.band,
      reference: outcome.reference,
      hit:
        outcome.band === 'LOW'
          ? null
          : {
              code: 'VENDOR_FLAG',
              severity: outcome.band,
              ...(signals > 0 ? { count: signals } : {}),
              reason: `The fraud vendor rated this application ${outcome.band}${signals > 0 ? ` (${plural(signals, 'signal', 'signals')})` : ''}.`,
            },
      failed: false,
      retryable: false,
    };
  }
  return {
    status: 'ERROR',
    provider: outcome.provider,
    band: null,
    reference: null,
    hit: {
      code: 'VENDOR_UNAVAILABLE',
      severity: 'MEDIUM',
      reason: 'The fraud vendor did not give an answer, so this check is not complete. Run it again.',
    },
    failed: true,
    retryable: outcome.retryable,
  };
}

export interface Verdict {
  status: 'COMPLETE' | 'VENDOR_ERROR';
  band: FraudBand;
  internalBand: FraudBand;
  hits: FraudHit[];
}

/** The internal result and the vendor part together. A vendor that did not answer makes the check VENDOR_ERROR and never LOW. */
export function combine(internal: { band: FraudBand; hits: FraudHit[] }, vendor: VendorPart): Verdict {
  const hits = vendor.hit ? [...internal.hits, vendor.hit] : internal.hits;
  return {
    status: vendor.failed ? 'VENDOR_ERROR' : 'COMPLETE',
    band: worstFraudBand(internal.band, vendor.band ?? 'LOW', ...hits.map((h) => h.severity)),
    internalBand: internal.band,
    hits,
  };
}

/**
 * A hash of what the hits are, so that a later check with the same hits as one that was overridden is not held again. A vendor that did not answer is
 * left out (it is not a finding), and so is the number of signals a vendor counted; the count of other applications is in, so a new application on the
 * same mobile number is a new finding.
 */
export function hitSignature(hits: readonly FraudHit[]): string {
  const lines = hits
    .filter((h) => h.code !== 'VENDOR_UNAVAILABLE')
    .map((h) => `${h.code}:${h.severity}:${h.code === 'VENDOR_FLAG' ? '' : (h.count ?? '')}`)
    .sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

const HOLD_LABEL: Record<FraudHitCode, string> = {
  SAME_MOBILE: 'same mobile number on other applications',
  SAME_EMAIL: 'same e-mail address on other applications',
  SAME_PAN: 'same PAN on other applications',
  SAME_ADDRESS: 'same address on several customers',
  NEGATIVE_MOBILE: 'applicant on the negative list',
  NEGATIVE_EMAIL: 'applicant on the negative list',
  NEGATIVE_PAN: 'applicant on the negative list',
  NEGATIVE_EMPLOYER: 'employer on the negative list',
  NAME_MISMATCH: 'name does not match KYC',
  VENDOR_FLAG: 'fraud vendor rated it HIGH',
  VENDOR_UNAVAILABLE: 'fraud vendor did not answer',
};

/** The reason written on the application's hold: a fixed sentence per hit, at most 200 characters, the same for the same hits. */
export function holdReason(hits: readonly FraudHit[]): string {
  const labels = [...new Set(hits.filter((h) => h.severity === 'HIGH').map((h) => HOLD_LABEL[h.code]))];
  return `Fraud check HIGH: ${labels.join('; ')}`.slice(0, 200);
}

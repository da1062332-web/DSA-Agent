// P4-16: the rules of the fraud and risk check, as pure functions. Synthetic values only.
import type { FraudKeyMatch } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  combine,
  evaluateInternal,
  hitSignature,
  holdReason,
  nameMismatchHit,
  negativeListHit,
  NOT_ASKED,
  vendorPart,
  velocityHit,
} from '../src/modules/integrations/fraud/rules';

const match = (
  kind: FraudKeyMatch['kind'],
  applicationCount: number,
  customerCount: number,
): FraudKeyMatch => ({
  kind,
  applicationCount,
  customerCount,
});
const none = { keyMatches: [], negativeKinds: [], kycName: null } as const;

describe('P4-16 fraud rules', () => {
  it('TEST-FRD-020 the third application with the same mobile number or e-mail address is HIGH; the second, of another customer, is MEDIUM; the same customer twice is no hit', () => {
    for (const kind of ['MOBILE', 'EMAIL'] as const) {
      expect(velocityHit(match(kind, 2, 0))).toMatchObject({ severity: 'HIGH', count: 2 });
      expect(velocityHit(match(kind, 5, 3))).toMatchObject({ severity: 'HIGH', count: 5 });
      expect(velocityHit(match(kind, 1, 1))).toMatchObject({ severity: 'MEDIUM', count: 1 });
      expect(velocityHit(match(kind, 1, 0))).toBeNull();
      expect(velocityHit(match(kind, 0, 0))).toBeNull();
    }
    expect(velocityHit(match('MOBILE', 2, 1))!.code).toBe('SAME_MOBILE');
    expect(velocityHit(match('EMAIL', 2, 1))!.code).toBe('SAME_EMAIL');
    expect(velocityHit(match('MOBILE', 2, 1))!.reason).toBe(
      'The same mobile number is on 2 other applications in the last 30 days.',
    );
    expect(velocityHit(match('EMAIL', 1, 1))!.reason).toBe(
      'The same e-mail address is on 1 other application, of a different customer, in the last 30 days.',
    );
  });

  it('TEST-FRD-021 one PAN under another customer is HIGH at once (identity reuse); the same customer applying twice with it is no hit; three applications is HIGH', () => {
    expect(velocityHit(match('PAN', 1, 1))).toMatchObject({ code: 'SAME_PAN', severity: 'HIGH' });
    expect(velocityHit(match('PAN', 1, 0))).toBeNull();
    expect(velocityHit(match('PAN', 2, 0))).toMatchObject({ severity: 'HIGH', count: 2 });
  });

  it('TEST-FRD-022 an address is MEDIUM with two other customers, HIGH with four, and a family sharing a home (one other customer) is no hit', () => {
    expect(velocityHit(match('ADDRESS', 3, 1))).toBeNull();
    expect(velocityHit(match('ADDRESS', 2, 2))).toMatchObject({
      code: 'SAME_ADDRESS',
      severity: 'MEDIUM',
      count: 2,
    });
    expect(velocityHit(match('ADDRESS', 9, 3))).toMatchObject({ severity: 'MEDIUM', count: 3 });
    expect(velocityHit(match('ADDRESS', 4, 4))).toMatchObject({ severity: 'HIGH', count: 4 });
  });

  it('TEST-FRD-023 a negative-list match is always HIGH, one sentence per kind, and the sentence names no value', () => {
    for (const kind of ['MOBILE', 'EMAIL', 'PAN', 'EMPLOYER'] as const) {
      const hit = negativeListHit(kind);
      expect(hit.severity).toBe('HIGH');
      expect(hit.code).toBe(`NEGATIVE_${kind}`);
      expect(hit.reason).toMatch(/is on the negative list\.$/);
    }
    const result = evaluateInternal({ ...none, negativeKinds: ['MOBILE', 'MOBILE', 'PAN'] });
    expect(result.band).toBe('HIGH');
    expect(result.hits.map((h) => h.code)).toEqual(['NEGATIVE_MOBILE', 'NEGATIVE_PAN']);
  });

  it('TEST-FRD-024 a name that matches the registered name 75 or better is no hit, 40 to 74 is MEDIUM, under 40 is HIGH, and a bad score is no hit', () => {
    expect(nameMismatchHit(96, 'PAN')).toBeNull();
    expect(nameMismatchHit(75, 'PAN')).toBeNull();
    expect(nameMismatchHit(74, 'PAN')).toMatchObject({ severity: 'MEDIUM', count: 74 });
    expect(nameMismatchHit(40, 'BANK_ACCOUNT')).toMatchObject({ severity: 'MEDIUM' });
    expect(nameMismatchHit(39, 'PAN')).toMatchObject({ severity: 'HIGH', code: 'NAME_MISMATCH' });
    expect(nameMismatchHit(0, 'PAN')!.reason).toBe(
      'The name used for the PAN check matches the registered name only 0 out of 100.',
    );
    expect(nameMismatchHit(52.4, 'BANK_ACCOUNT')!.reason).toBe(
      'The name used for the bank account check matches the registered name only 52 out of 100.',
    );
    expect(nameMismatchHit(Number.NaN, 'PAN')).toBeNull();
  });

  it('TEST-FRD-025 the internal band is the worst hit, and LOW when there is none', () => {
    expect(evaluateInternal(none)).toEqual({ band: 'LOW', hits: [] });
    expect(evaluateInternal({ ...none, keyMatches: [match('MOBILE', 1, 1)] }).band).toBe('MEDIUM');
    expect(
      evaluateInternal({
        ...none,
        keyMatches: [match('MOBILE', 1, 1)],
        kycName: { score: 10, checkType: 'PAN' },
      }).band,
    ).toBe('HIGH');
    expect(
      evaluateInternal({
        ...none,
        keyMatches: [match('MOBILE', 1, 0)],
        kycName: { score: 90, checkType: 'PAN' },
      }).band,
    ).toBe('LOW');
  });

  it('TEST-FRD-026 a vendor that answered LOW adds no hit; MEDIUM or HIGH adds one with its signals counted; no text of the vendor is kept', () => {
    const low = vendorPart({
      kind: 'ANSWERED',
      provider: 'FRAUD_REST',
      band: 'LOW',
      signalCount: 0,
      reference: 'R1',
    });
    expect(low).toMatchObject({ status: 'OK', band: 'LOW', hit: null, failed: false });
    const high = vendorPart({
      kind: 'ANSWERED',
      provider: 'FRAUD_REST',
      band: 'HIGH',
      signalCount: 3,
      reference: null,
    });
    expect(high.hit).toEqual({
      code: 'VENDOR_FLAG',
      severity: 'HIGH',
      count: 3,
      reason: 'The fraud vendor rated this application HIGH (3 signals).',
    });
    const medium = vendorPart({
      kind: 'ANSWERED',
      provider: 'FRAUD_REST',
      band: 'MEDIUM',
      signalCount: 1,
      reference: null,
    });
    expect(medium.hit!.reason).toBe('The fraud vendor rated this application MEDIUM (1 signal).');
    expect(
      vendorPart({ kind: 'ANSWERED', provider: 'P', band: 'MEDIUM', signalCount: 0, reference: null }).hit!
        .reason,
    ).toBe('The fraud vendor rated this application MEDIUM.');
    expect(vendorPart({ kind: 'NOT_CONFIGURED' })).toEqual(NOT_ASKED('NOT_CONFIGURED'));
  });

  it('TEST-FRD-027 a vendor that did not answer is a MEDIUM hit and an incomplete check: never LOW, never a pass, and retryable only when the vendor said so', () => {
    const clean = { band: 'LOW' as const, hits: [] };
    const down = vendorPart({
      kind: 'ERROR',
      provider: 'FRAUD_REST',
      reason: 'UNAVAILABLE',
      retryable: true,
    });
    expect(down).toMatchObject({ status: 'ERROR', failed: true, retryable: true, band: null });
    const verdict = combine(clean, down);
    expect(verdict).toMatchObject({ status: 'VENDOR_ERROR', band: 'MEDIUM', internalBand: 'LOW' });
    expect(verdict.hits.map((h) => h.code)).toEqual(['VENDOR_UNAVAILABLE']);
    const refused = vendorPart({
      kind: 'ERROR',
      provider: 'FRAUD_REST',
      reason: 'AUTHORISATION_REJECTED',
      retryable: false,
    });
    expect(refused.retryable).toBe(false);
    expect(combine(clean, refused).band).toBe('MEDIUM');
    // An internal HIGH stays HIGH when the vendor is down.
    const high = evaluateInternal({ ...none, negativeKinds: ['PAN'] });
    expect(combine(high, down)).toMatchObject({ status: 'VENDOR_ERROR', band: 'HIGH' });
  });

  it('TEST-FRD-028 the band of a check is the worst of the internal band and the vendor band; a complete check with no hit is LOW', () => {
    const clean = { band: 'LOW' as const, hits: [] };
    expect(combine(clean, NOT_ASKED('NO_CONSENT'))).toMatchObject({ status: 'COMPLETE', band: 'LOW' });
    const vendorHigh = vendorPart({
      kind: 'ANSWERED',
      provider: 'P',
      band: 'HIGH',
      signalCount: 2,
      reference: null,
    });
    expect(combine(clean, vendorHigh)).toMatchObject({
      status: 'COMPLETE',
      band: 'HIGH',
      internalBand: 'LOW',
    });
    const medium = evaluateInternal({ ...none, keyMatches: [match('MOBILE', 1, 1)] });
    expect(
      combine(
        medium,
        vendorPart({ kind: 'ANSWERED', provider: 'P', band: 'LOW', signalCount: 0, reference: null }),
      ).band,
    ).toBe('MEDIUM');
  });

  it('TEST-FRD-029 the signature is the same for the same hits in any order, changes when a count changes, and ignores a vendor that did not answer and the vendor signal count', () => {
    const a = velocityHit(match('MOBILE', 2, 1))!;
    const b = negativeListHit('PAN');
    expect(hitSignature([a, b])).toBe(hitSignature([b, a]));
    expect(hitSignature([a, b])).toMatch(/^[0-9a-f]{64}$/);
    expect(hitSignature([velocityHit(match('MOBILE', 3, 1))!, b])).not.toBe(hitSignature([a, b]));
    const down = vendorPart({ kind: 'ERROR', provider: 'P', reason: 'UNAVAILABLE', retryable: true }).hit!;
    expect(hitSignature([a, b, down])).toBe(hitSignature([a, b]));
    const flag = (n: number) =>
      vendorPart({ kind: 'ANSWERED', provider: 'P', band: 'HIGH', signalCount: n, reference: null }).hit!;
    expect(hitSignature([flag(2)])).toBe(hitSignature([flag(5)]));
    expect(hitSignature([flag(2)])).not.toBe(hitSignature([a]));
  });

  it('TEST-FRD-030 the hold reason is one fixed phrase per HIGH hit, the same for the same hits, shortened to 200 characters, and mentions no value', () => {
    const hits = [
      velocityHit(match('MOBILE', 2, 1))!,
      negativeListHit('MOBILE'),
      negativeListHit('EMAIL'),
      velocityHit(match('EMAIL', 1, 1))!,
    ];
    expect(holdReason(hits)).toBe(
      'Fraud check HIGH: same mobile number on other applications; applicant on the negative list',
    );
    expect(holdReason([...hits].reverse())).toContain('applicant on the negative list');
    expect(holdReason(hits)).toBe(holdReason(hits));
    const many = [
      'SAME_MOBILE',
      'SAME_EMAIL',
      'SAME_PAN',
      'SAME_ADDRESS',
      'NEGATIVE_EMPLOYER',
      'NAME_MISMATCH',
      'VENDOR_FLAG',
      'NEGATIVE_PAN',
    ].map((code) => ({ code, severity: 'HIGH', reason: 'x' })) as never;
    expect(holdReason(many).length).toBeLessThanOrEqual(200);
    expect(holdReason(many)).not.toMatch(/\d{9}|[A-Z]{5}[0-9]{4}[A-Z]/);
  });
});

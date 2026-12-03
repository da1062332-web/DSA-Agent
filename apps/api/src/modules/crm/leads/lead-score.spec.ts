// TEST-LSC-SCORE: the lead score (task P4-02). Pure: no database, no clock.
import { describe, expect, it } from 'vitest';
import { PRIME_PINCODE_PREFIXES, RESCORE_EVENTS, scoreLead, type ScoreInput } from './lead-score';

const amitPune: ScoreInput = {
  source: 'FACEBOOK',
  product_category: 'PL',
  full_name: 'Amit Synthetic',
  email: 'amit@example.test',
  pincode: '411001',
  indicative_amount: '300000.00',
  state: 'NEW',
  enquiry_outcome: null,
  contact_attempts: 0,
};
const sum = (r: { points: number }[]) => r.reduce((s, x) => s + x.points, 0);

describe('TEST-LSC-SCORE lead score', () => {
  it('TEST-LSC-SCORE-01 the worked example: a complete Facebook personal-loan lead in Pune scores 72, every point explained', () => {
    const s = scoreLead(amitPune);
    expect(s.score).toBe(72);
    expect(sum(s.reasons)).toBe(72);
    expect(s.reasons.map((r) => r.code)).toEqual([
      'SOURCE',
      'PRODUCT',
      'MOBILE',
      'FULL_NAME',
      'EMAIL',
      'PINCODE',
      'AMOUNT',
      'PRIME_PINCODE',
    ]);
    expect(s.reasons[0]).toEqual({ code: 'SOURCE', points: 15, label: 'Source: Facebook' });
  });

  it('TEST-LSC-SCORE-02 deterministic: the same lead always gives the same score and reasons', () => {
    const runs = Array.from({ length: 5 }, () => scoreLead({ ...amitPune }));
    for (const r of runs) expect(r).toEqual(runs[0]);
  });

  it('TEST-LSC-SCORE-03 a bare lead scores lower than a complete one; a missing field costs exactly its points', () => {
    const bare = scoreLead({
      ...amitPune,
      full_name: 'Amit',
      email: null,
      pincode: null,
      indicative_amount: null,
    });
    expect(bare.score).toBe(15 + 12 + 10);
    expect(scoreLead({ ...amitPune, email: null }).score).toBe(67);
    expect(scoreLead({ ...amitPune, pincode: '422001' }).score).toBe(67); // given, but not a metro pincode
  });

  it('TEST-LSC-SCORE-04 engagement: qualified +20, interested +15, follow-up +8, not interested -25, unreached after 3 calls -10', () => {
    expect(scoreLead({ ...amitPune, state: 'QUALIFIED' }).score).toBe(92);
    expect(scoreLead({ ...amitPune, enquiry_outcome: 'INTERESTED' }).score).toBe(87);
    expect(scoreLead({ ...amitPune, enquiry_outcome: 'FOLLOW_UP' }).score).toBe(80);
    expect(scoreLead({ ...amitPune, enquiry_outcome: 'NOT_INTERESTED' }).score).toBe(47);
    expect(scoreLead({ ...amitPune, contact_attempts: 2 }).score).toBe(72);
    const unreached = scoreLead({ ...amitPune, contact_attempts: 3 });
    expect(unreached.score).toBe(62);
    expect(unreached.reasons.at(-1)).toEqual({
      code: 'UNREACHED',
      points: -10,
      label: 'Not reached after 3 calls',
    });
  });

  it('TEST-LSC-SCORE-05 held within 0 and 100; a closed lead scores 0 with the reason', () => {
    const best = scoreLead({ ...amitPune, source: 'REFERRAL', product_category: 'HL', state: 'QUALIFIED' });
    expect(best.score).toBe(100);
    const worst = scoreLead({
      ...amitPune,
      source: 'OTHER',
      product_category: 'OTHER',
      full_name: 'X',
      email: null,
      pincode: null,
      indicative_amount: null,
      enquiry_outcome: 'NOT_INTERESTED',
    });
    expect(worst.score).toBe(0);
    const closed = scoreLead({ ...amitPune, state: 'DISQUALIFIED' });
    expect(closed.score).toBe(0);
    expect(closed.reasons.at(-1)).toMatchObject({ code: 'CLOSED', points: -72 });
    expect(sum(closed.reasons)).toBe(0);
  });

  it('TEST-LSC-SCORE-06 an unknown source or product scores as "other", and the reasons never carry a name, mobile or e-mail', () => {
    const s = scoreLead({ ...amitPune, source: 'SOMETHING', product_category: 'XX' });
    expect(s.reasons[0]!.points).toBe(5);
    expect(s.reasons[1]!.points).toBe(4);
    const text = JSON.stringify(scoreLead(amitPune).reasons);
    expect(text).not.toMatch(/Amit|example\.test|411001/);
  });

  it('TEST-LSC-SCORE-07 metro prefixes and the events that rescore are pinned', () => {
    expect(PRIME_PINCODE_PREFIXES).toContain('411');
    expect([...RESCORE_EVENTS].sort()).toEqual(
      [
        'lead.call_logged',
        'lead.converted',
        'lead.created',
        'lead.enquiry_recorded',
        'lead.handed_over',
        'lead.merged',
        'lead.restored',
        'lead.state_changed',
      ].sort(),
    );
  });
});

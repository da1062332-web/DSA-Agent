// TEST-LEAD-P301-S: the state a telecaller's call outcome moves a lead to (task P3-01).
import { describe, expect, it } from 'vitest';
import { CallOutcomeInputSchema, LeadHandoverInputSchema } from '@dsa/contracts';
import { parseInput, stateAfterCall } from './telecalling';

describe('TEST-LEAD-P301-S call outcome state rule', () => {
  it('TEST-LEAD-P301-S01 an unreached call moves a NEW lead to CONTACT_ATTEMPTED and leaves later states alone', () => {
    expect(stateAfterCall('NEW', 'NO_ANSWER')).toEqual({
      state: 'CONTACT_ATTEMPTED',
      transitionCode: 'T-LEAD-01',
    });
    expect(stateAfterCall('CONTACT_ATTEMPTED', 'BUSY')).toBeNull();
    expect(stateAfterCall('IN_PROGRESS', 'SWITCHED_OFF')).toBeNull();
  });

  it('TEST-LEAD-P301-S02 a call that reached the customer moves NEW or CONTACT_ATTEMPTED to IN_PROGRESS', () => {
    for (const outcome of ['CONNECTED', 'INTERESTED', 'CALLBACK_REQUESTED', 'NOT_INTERESTED']) {
      expect(stateAfterCall('NEW', outcome)).toEqual({ state: 'IN_PROGRESS', transitionCode: 'T-LEAD-02' });
      expect(stateAfterCall('CONTACT_ATTEMPTED', outcome)?.state).toBe('IN_PROGRESS');
      expect(stateAfterCall('QUALIFIED', outcome)).toBeNull();
    }
  });

  it('TEST-LEAD-P301-S03 a refused field is named in the message, not "Request validation failed."', () => {
    const refused = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return e as { code: string; message: string; details: { field: string; issue: string }[] };
      }
      throw new Error('expected a refusal');
    };
    const pan = refused(() =>
      parseInput(CallOutcomeInputSchema, { outcomeCode: 'OTHER', note: 'His PAN is ABCDE1234F' }),
    );
    expect(pan.code).toBe('VALIDATION_ERROR');
    expect(pan.message).toBe('Note must not contain identity, account or date-of-birth values.');
    expect(pan.message).not.toContain('ABCDE1234F');
    expect(pan.details[0]).toEqual({ field: 'note', issue: 'INVALID_VALUE' });
    const reason = refused(() =>
      parseInput(CallOutcomeInputSchema, { outcomeCode: 'NOT_INTERESTED', reason: 'ABCDE1234F' }),
    );
    expect(reason.message).toMatch(/^Reason must not contain/);
    const callback = refused(() => parseInput(CallOutcomeInputSchema, { outcomeCode: 'CALLBACK_REQUESTED' }));
    expect(callback.message).toBe('A callback needs a date and time');
    const handover = refused(() => parseInput(LeadHandoverInputSchema, { note: 'ABCDE1234F' }));
    expect(handover.message).toMatch(/^Note must not contain/);
    expect(parseInput(LeadHandoverInputSchema, undefined)).toEqual({});
  });
});

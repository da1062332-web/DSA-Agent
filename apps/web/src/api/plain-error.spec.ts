// Manual test report 2026-12-02, LEAD-11 / DEF-18: a version conflict showed "VERSION_CONFLICT: Resource has been modified (ETag mismatch)."
import { describe, expect, it } from 'vitest';
import {
  ACCESS_DENIED_TEXT,
  ApiError,
  SECOND_FACTOR_OFF_TEXT,
  VERSION_CONFLICT_TEXT,
  errorText,
  isStaleRecordText,
  plainErrorMessage,
} from './client';

describe('plain error messages (DEF-18)', () => {
  it('TEST-UI-ERR-01 a version conflict is put in plain words, with no code and no ETag', () => {
    const text = plainErrorMessage('VERSION_CONFLICT', 'Resource has been modified (ETag mismatch).');
    expect(text).toBe(VERSION_CONFLICT_TEXT);
    expect(text).not.toMatch(/VERSION_CONFLICT|ETag/);
    expect(
      errorText(new ApiError('VERSION_CONFLICT', 409, 'Resource has been modified (ETag mismatch).')),
    ).toBe(VERSION_CONFLICT_TEXT);
  });

  it('TEST-UI-ERR-02 other codes keep the API message', () => {
    expect(plainErrorMessage('INVALID_STATE', 'Only a draft can be approved.')).toBe(
      'Only a draft can be approved.',
    );
  });
  it('TEST-UI-ERR-03 a lead step refused because the lead moved on is put in plain words, and offers a reload (re-test LEAD-11)', () => {
    const text = plainErrorMessage(
      'INVALID_TRANSITION',
      "Cannot execute T-LEAD-02 from state 'QUALIFIED'. Only NEW or CONTACT_ATTEMPTED allowed.",
    );
    expect(text).toBe(
      'This lead is now qualified, so that step no longer applies. Reload the page to see the latest.',
    );
    expect(isStaleRecordText(text)).toBe(true);
    expect(isStaleRecordText(VERSION_CONFLICT_TEXT)).toBe(true);
    expect(isStaleRecordText('Enter a valid amount.')).toBe(false);
    expect(plainErrorMessage('INVALID_TRANSITION', 'A terminated empanelment cannot be reactivated.')).toBe(
      'A terminated empanelment cannot be reactivated.',
    );
  });

  it('TEST-UI-ERR-04 an error class of a feature, with a code, gets the same plain words', () => {
    class FeatureError extends Error {
      constructor(
        readonly code: string,
        message: string,
      ) {
        super(message);
      }
    }
    expect(
      errorText(new FeatureError('VERSION_CONFLICT', 'Resource has been modified (ETag mismatch).')),
    ).toBe(VERSION_CONFLICT_TEXT);
    expect(errorText(new Error('Network down'))).toBe('Network down');
  });

  it('TEST-UI-ERR-09 a refusal because authenticator sign-in is off does not read as a missing permission', () => {
    const fromApi =
      'This payout or approval is unavailable: the project has no second factor, so step-up MFA cannot be checked.';
    expect(errorText(new ApiError('FORBIDDEN', 403, fromApi))).toBe(SECOND_FACTOR_OFF_TEXT);
    expect(plainErrorMessage('FORBIDDEN', 'Missing permission commission.plan.approve')).toBe(
      ACCESS_DENIED_TEXT,
    );
  });
});

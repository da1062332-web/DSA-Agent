// Manual test report 2026-12-02, LEAD-11 / DEF-18: a version conflict showed "VERSION_CONFLICT: Resource has been modified (ETag mismatch)."
import { describe, expect, it } from 'vitest';
import { ApiError, VERSION_CONFLICT_TEXT, errorText, plainErrorMessage } from './client';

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
});

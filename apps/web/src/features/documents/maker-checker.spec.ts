// Document maker-checker on the review dialog: the uploader may not accept its own upload (the API refuses with SOD_VIOLATION).
import { describe, expect, it } from 'vitest';
import { isOwnUpload } from './ChecklistItemActions';

describe('document maker-checker', () => {
  it('TEST-DOC-SOD-UI-01 only the signed-in uploader is blocked; unknown either way is not', () => {
    expect(isOwnUpload({ uploadedBy: 'usr_1' }, 'usr_1')).toBe(true);
    expect(isOwnUpload({ uploadedBy: 'usr_1' }, 'usr_2')).toBe(false);
    expect(isOwnUpload(undefined, 'usr_1')).toBe(false);
    expect(isOwnUpload({ uploadedBy: 'usr_1' }, undefined)).toBe(false);
  });
});

// F-06 (QA run 11 Dec 2026): the document review comment is free text and must refuse S3 identifiers (freeTextNoS3).
import { describe, expect, it } from 'vitest';
import { ReviewDocumentVersionSchema } from './documents';

describe('document review comment', () => {
  it('TEST-DOC-159 accepts a plain comment and refuses a PAN, an Aadhaar or an account number', () => {
    expect(ReviewDocumentVersionSchema.safeParse({ decision: 'ACCEPT', comment: 'Clear copy, matches the checklist' }).success).toBe(true);
    expect(ReviewDocumentVersionSchema.safeParse({ decision: 'ACCEPT' }).success).toBe(true);
    for (const comment of ['PAN seen ABCDE1234F matches', 'Aadhaar 2345 6789 0123 on file', 'Account 123456789012']) {
      expect(ReviewDocumentVersionSchema.safeParse({ decision: 'ACCEPT', comment }).success).toBe(false);
    }
  });

  it('TEST-DOC-160 a rejection still needs a reason code, and its comment is checked the same way', () => {
    expect(ReviewDocumentVersionSchema.safeParse({ decision: 'REJECT', comment: 'Blurred' }).success).toBe(false);
    expect(
      ReviewDocumentVersionSchema.safeParse({ decision: 'REJECT', reasonCode: 'ILLEGIBLE', comment: 'PAN ABCDE1234F unreadable' }).success,
    ).toBe(false);
  });
});

// apps/web/src/features/verifications/verification-types.spec.ts — P0-04: the create dialog offers only the types a user can still create;
// the list filter keeps the three old field-check types (labelled historic) so old records stay findable.
import { CREATABLE_VERIFICATION_TYPES, VERIFICATION_TYPES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  CREATE_TYPE_OPTIONS,
  FILTER_TYPE_OPTIONS,
  HISTORIC_FILTER_LABELS,
  isHistoricVerificationType,
} from './verification-types';

const HISTORIC = ['RESIDENCE_FI', 'OFFICE_FI', 'EMPLOYMENT'];

describe('P0-04 verification types on the screens', () => {
  it('P0-04 the create dialog offers exactly the three creatable types and never a field check', () => {
    expect(CREATE_TYPE_OPTIONS.map((o) => o.value)).toEqual([...CREATABLE_VERIFICATION_TYPES]);
    expect(CREATE_TYPE_OPTIONS.map((o) => o.label)).toEqual([
      'Document Review',
      'Identity & KYC Verification',
      'Bank Statement Analysis',
    ]);
    for (const option of CREATE_TYPE_OPTIONS) expect(HISTORIC).not.toContain(option.value);
    expect(JSON.stringify(CREATE_TYPE_OPTIONS)).not.toMatch(/field|investigation|historic/i);
  });

  it('P0-04 the list filter keeps all six types, the creatable ones first and the three field checks labelled historic', () => {
    expect(FILTER_TYPE_OPTIONS.map((o) => o.value).sort()).toEqual([...VERIFICATION_TYPES].sort());
    expect(FILTER_TYPE_OPTIONS.map((o) => o.value)).toEqual([
      'DOCUMENT_REVIEW',
      'IDENTITY_KYC',
      'BANK_STATEMENT',
      'RESIDENCE_FI',
      'OFFICE_FI',
      'EMPLOYMENT',
    ]);
    for (const option of FILTER_TYPE_OPTIONS) {
      const isOld = HISTORIC.includes(option.value);
      expect(option.label.startsWith('Field check (historic)')).toBe(isOld);
    }
  });

  it('P0-04 each historic type keeps its own filter entry, so each is separately filterable', () => {
    expect(HISTORIC_FILTER_LABELS).toEqual({
      RESIDENCE_FI: 'Field check (historic): residence',
      OFFICE_FI: 'Field check (historic): office',
      EMPLOYMENT: 'Field check (historic): employment',
    });
    expect(new Set(FILTER_TYPE_OPTIONS.map((o) => o.label)).size).toBe(FILTER_TYPE_OPTIONS.length);
  });

  it('P0-04 isHistoricVerificationType is true only for the three old field checks', () => {
    for (const type of HISTORIC) expect(isHistoricVerificationType(type)).toBe(true);
    for (const type of CREATABLE_VERIFICATION_TYPES) expect(isHistoricVerificationType(type)).toBe(false);
    expect(isHistoricVerificationType('NOT_A_TYPE')).toBe(false);
  });
});

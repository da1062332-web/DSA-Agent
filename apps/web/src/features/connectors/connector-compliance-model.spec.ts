// Connector compliance model (RBI 101F/101D/101B/101C; migration 0172).
import { describe, expect, it } from 'vitest';
import type { DsaListItem } from '@dsa/contracts';
import {
  complianceBody,
  complianceFormErrors,
  csvCell,
  dsaListCsv,
  emptyComplianceForm,
} from './connector-compliance-model';

describe('connector compliance model', () => {
  it('TEST-CCOMP-UI-01 the body carries only the chosen kind’s fields', () => {
    const form = {
      ...emptyComplianceForm('TRAINING'),
      courseName: ' Fair practices ',
      completedOn: '2026-11-20',
      evidenceRef: 'synthetic-training',
      certificateNumber: 'ignored',
    };
    expect(complianceBody(form)).toEqual({
      kind: 'TRAINING',
      courseName: 'Fair practices',
      completedOn: '2026-11-20',
      evidenceRef: 'synthetic-training',
    });
    expect(emptyComplianceForm().documentVersion).toBe('DSA-UNDERTAKING-V1');
  });

  it('TEST-CCOMP-UI-02 errors: missing fields, a future day, validTo not after issuedOn, an identity number', () => {
    const empty = complianceFormErrors(emptyComplianceForm('UNDERTAKING'), '2026-12-07');
    expect(Object.keys(empty).sort()).toEqual(['evidenceRef', 'signedOn']);
    const future = complianceFormErrors(
      { ...emptyComplianceForm(), signedOn: '2026-12-08', evidenceRef: 'synthetic-scan' },
      '2026-12-07',
    );
    expect(future).toEqual({ signedOn: 'This day cannot be in the future.' });
    const cert = complianceFormErrors(
      {
        ...emptyComplianceForm('CERTIFICATION'),
        certificationType: 'DSA certification',
        issuer: 'Synthetic Institute',
        certificateNumber: 'C-1',
        issuedOn: '2026-01-01',
        validTo: '2026-01-01',
        evidenceRef: 'synthetic-cert',
      },
      '2026-12-07',
    );
    expect(Object.keys(cert)).toEqual(['validTo']);
    const pan = complianceFormErrors(
      { ...emptyComplianceForm(), signedOn: '2026-12-01', evidenceRef: 'copy ABCDE1234F' },
      '2026-12-07',
    );
    expect(Object.keys(pan)).toEqual(['evidenceRef']);
  });

  it('TEST-CCOMP-UI-03 the DSA list CSV quotes every cell and neutralises formulas', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    const item: DsaListItem = {
      connectorId: 'con_01JZ0000000000000000000001',
      legalName: 'Synthetic, "Partner"',
      connectorType: 'INDIVIDUAL',
      status: 'ACTIVE',
      primaryBranchId: 'br_1',
      agreementValidFrom: '2026-12-01T00:00:00.000Z',
      agreementValidTo: '2027-11-30T00:00:00.000Z',
      permittedProducts: ['PL', 'BL'],
      undertakingVersion: 'DSA-UNDERTAKING-V1',
      undertakingSignedOn: '2026-12-01',
      certificationType: null,
      certificationIssuer: null,
      certificateNumber: null,
      certificationValidTo: null,
      trainingCompletedOn: null,
      gaps: ['CERTIFICATION', 'TRAINING'],
    };
    const lines = dsaListCsv([item]).split('\r\n');
    expect(lines[0]).toMatch(/^"Connector ID","Legal name",/);
    expect(lines[1]).toContain('"Synthetic, ""Partner"""');
    expect(lines[1]).toContain('"2026-12-01","2027-11-30","PL; BL"');
    expect(lines[1]).toMatch(/"Certification missing; Training missing"$/);
    expect(lines[2]).toBe('');
  });
});

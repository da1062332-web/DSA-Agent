// Connector compliance contracts (RBI 101F undertaking, 101D certification, 101B training; migration 0173).
import { describe, expect, it } from 'vitest';
import {
  ACTIVATION_COMPLIANCE_GAPS,
  connectorComplianceGaps,
  DsaListQuerySchema,
  RecordConnectorComplianceSchema,
} from './connector';
import { ID_PREFIXES } from './ids';

describe('connector compliance contracts', () => {
  it('TEST-CON-RBI-001 accepts each kind with its own fields and upper-cases the undertaking version', () => {
    const u = RecordConnectorComplianceSchema.parse({
      kind: 'UNDERTAKING',
      documentVersion: 'dsa-undertaking-v1',
      signedOn: '2026-12-01',
      evidenceRef: 'synthetic-undertaking-scan-1',
    });
    expect(u).toMatchObject({ kind: 'UNDERTAKING', documentVersion: 'DSA-UNDERTAKING-V1' });
    expect(
      RecordConnectorComplianceSchema.safeParse({
        kind: 'CERTIFICATION',
        certificationType: 'DSA certification',
        issuer: 'Synthetic Institute',
        certificateNumber: 'CERT-AB-12',
        issuedOn: '2026-06-01',
        validTo: '2029-05-31',
        evidenceRef: 'synthetic-cert-1',
      }).success,
    ).toBe(true);
    expect(
      RecordConnectorComplianceSchema.safeParse({
        kind: 'TRAINING',
        courseName: 'Fair practices and code of conduct',
        completedOn: '2026-11-20',
        evidenceRef: 'synthetic-training-1',
      }).success,
    ).toBe(true);
    expect(ID_PREFIXES).toContain('ccr');
  });

  it('TEST-CON-RBI-002 refuses another kind’s fields, a validTo not after issuedOn, a bad day and identity numbers', () => {
    expect(
      RecordConnectorComplianceSchema.safeParse({
        kind: 'UNDERTAKING',
        documentVersion: 'V1',
        signedOn: '2026-12-01',
        evidenceRef: 'synthetic-1',
        courseName: 'x',
      }).success,
    ).toBe(false);
    const sameDay = RecordConnectorComplianceSchema.safeParse({
      kind: 'CERTIFICATION',
      certificationType: 'DSA certification',
      issuer: 'Synthetic Institute',
      certificateNumber: 'CERT-1',
      issuedOn: '2026-06-01',
      validTo: '2026-06-01',
      evidenceRef: 'synthetic-cert-1',
    });
    expect(sameDay.success).toBe(false);
    expect(sameDay.error?.issues[0]?.path).toEqual(['validTo']);
    expect(
      RecordConnectorComplianceSchema.safeParse({
        kind: 'TRAINING',
        courseName: 'Course',
        completedOn: '20-11-2026',
        evidenceRef: 'synthetic-1',
      }).success,
    ).toBe(false);
    expect(
      RecordConnectorComplianceSchema.safeParse({
        kind: 'UNDERTAKING',
        documentVersion: 'V1',
        signedOn: '2026-12-01',
        evidenceRef: 'scan of ABCDE1234F',
      }).success,
    ).toBe(false);
  });

  it('TEST-CON-RBI-003 gaps: undertaking and agreement block activation; certification and training are reported', () => {
    expect(
      connectorComplianceGaps({
        undertaking: null,
        certificationValidTo: null,
        training: null,
        hasActiveAgreement: false,
        today: '2026-12-07',
      }),
    ).toEqual(['UNDERTAKING', 'ACTIVE_AGREEMENT', 'CERTIFICATION', 'TRAINING']);
    expect(
      connectorComplianceGaps({
        undertaking: {},
        certificationValidTo: '2026-12-06',
        training: {},
        hasActiveAgreement: true,
        today: '2026-12-07',
      }),
    ).toEqual(['CERTIFICATION_EXPIRED']);
    expect(
      connectorComplianceGaps({
        undertaking: {},
        certificationValidTo: '2026-12-07',
        training: {},
        hasActiveAgreement: true,
        today: '2026-12-07',
      }),
    ).toEqual([]);
    expect(ACTIVATION_COMPLIANCE_GAPS).toEqual(['UNDERTAKING', 'ACTIVE_AGREEMENT']);
    expect(DsaListQuerySchema.parse({}).limit).toBe(200);
    expect(DsaListQuerySchema.safeParse({ limit: '201' }).success).toBe(false);
  });
});

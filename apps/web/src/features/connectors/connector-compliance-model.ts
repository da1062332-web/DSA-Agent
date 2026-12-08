// Connector compliance (RBI NBFC RBC Second Amendment Directions 2026, in force 2027-01-01): the signed undertaking (101F), the
// certification (101D), training (101B), and the DSA list a lender asks for (101C). Migration 0173. Rules only, no rendering: the form,
// its errors, the request body, the readable gaps and the CSV of the DSA list. The API applies the same rules.
import {
  RecordConnectorComplianceSchema,
  type ConnectorComplianceGap,
  type ConnectorComplianceKind,
  type DsaListItem,
} from '@dsa/contracts';

export const COMPLIANCE_KIND_OPTIONS: readonly { value: ConnectorComplianceKind; label: string }[] = [
  { value: 'UNDERTAKING', label: 'Signed undertaking (code of conduct)' },
  { value: 'CERTIFICATION', label: 'Certification' },
  { value: 'TRAINING', label: 'Training' },
];

export const GAP_TEXT: Record<ConnectorComplianceGap, string> = {
  UNDERTAKING: 'No signed undertaking (code of conduct) is recorded.',
  ACTIVE_AGREEMENT: 'No agreement is in force today.',
  CERTIFICATION: 'No certification is recorded.',
  CERTIFICATION_EXPIRED: 'The certification has expired.',
  TRAINING: 'No training is recorded.',
};

export const GAP_SHORT: Record<ConnectorComplianceGap, string> = {
  UNDERTAKING: 'Undertaking missing',
  ACTIVE_AGREEMENT: 'No agreement in force',
  CERTIFICATION: 'Certification missing',
  CERTIFICATION_EXPIRED: 'Certification expired',
  TRAINING: 'Training missing',
};

export interface ComplianceForm {
  kind: ConnectorComplianceKind;
  documentVersion: string;
  signedOn: string;
  certificationType: string;
  issuer: string;
  certificateNumber: string;
  issuedOn: string;
  validTo: string;
  courseName: string;
  completedOn: string;
  evidenceRef: string;
}

export const emptyComplianceForm = (kind: ConnectorComplianceKind = 'UNDERTAKING'): ComplianceForm => ({
  kind,
  documentVersion: kind === 'UNDERTAKING' ? 'DSA-UNDERTAKING-V1' : '',
  signedOn: '',
  certificationType: '',
  issuer: '',
  certificateNumber: '',
  issuedOn: '',
  validTo: '',
  courseName: '',
  completedOn: '',
  evidenceRef: '',
});

/** The request body for the form's kind: only that kind's fields. */
export function complianceBody(form: ComplianceForm): Record<string, string> {
  const common = { kind: form.kind, evidenceRef: form.evidenceRef.trim() };
  switch (form.kind) {
    case 'UNDERTAKING':
      return { ...common, documentVersion: form.documentVersion.trim(), signedOn: form.signedOn };
    case 'CERTIFICATION':
      return {
        ...common,
        certificationType: form.certificationType.trim(),
        issuer: form.issuer.trim(),
        certificateNumber: form.certificateNumber.trim(),
        issuedOn: form.issuedOn,
        validTo: form.validTo,
      };
    case 'TRAINING':
      return { ...common, courseName: form.courseName.trim(), completedOn: form.completedOn };
  }
}

const READABLE: Record<string, string> = {
  documentVersion: 'Use 2-40 letters, digits, dots, dashes or underscores.',
  signedOn: 'Choose the day it was signed.',
  certificationType: 'Enter the certification (2-120 characters).',
  issuer: 'Enter who issued it (2-120 characters).',
  certificateNumber: 'Enter the certificate number (2-60 characters).',
  issuedOn: 'Choose the day it was issued.',
  validTo: 'Choose the last day it is valid, after the issue day.',
  courseName: 'Enter the course (2-160 characters).',
  completedOn: 'Choose the day it was completed.',
  evidenceRef: 'Say where the signed copy is kept (3-512 characters, no identity or account numbers).',
};

/** The form's errors by field, from the shared contract, plus the day-in-the-future rule. `today` is YYYY-MM-DD. */
export function complianceFormErrors(
  form: ComplianceForm,
  today: string,
): Partial<Record<keyof ComplianceForm, string>> {
  const errors: Partial<Record<keyof ComplianceForm, string>> = {};
  const parsed = RecordConnectorComplianceSchema.safeParse(complianceBody(form));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? '') as keyof ComplianceForm;
      if (field && !errors[field]) errors[field] = READABLE[field] ?? issue.message;
    }
  }
  const pastField: keyof ComplianceForm =
    form.kind === 'UNDERTAKING' ? 'signedOn' : form.kind === 'CERTIFICATION' ? 'issuedOn' : 'completedOn';
  if (!errors[pastField] && form[pastField] > today) errors[pastField] = 'This day cannot be in the future.';
  return errors;
}

/** A YYYY-MM-DD day as people read it in India. */
export const dayText = (value: string | null): string => {
  if (!value) return '—';
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
};

const CSV_COLUMNS: readonly { header: string; value: (r: DsaListItem) => string }[] = [
  { header: 'Connector ID', value: (r) => r.connectorId },
  { header: 'Legal name', value: (r) => r.legalName },
  { header: 'Type', value: (r) => r.connectorType },
  { header: 'Status', value: (r) => r.status },
  { header: 'Branch', value: (r) => r.primaryBranchId },
  { header: 'Agreement from', value: (r) => r.agreementValidFrom?.slice(0, 10) ?? '' },
  { header: 'Agreement to', value: (r) => r.agreementValidTo?.slice(0, 10) ?? '' },
  { header: 'Permitted products', value: (r) => r.permittedProducts.join('; ') },
  { header: 'Undertaking version', value: (r) => r.undertakingVersion ?? '' },
  { header: 'Undertaking signed on', value: (r) => r.undertakingSignedOn ?? '' },
  { header: 'Certification', value: (r) => r.certificationType ?? '' },
  { header: 'Certification issuer', value: (r) => r.certificationIssuer ?? '' },
  { header: 'Certificate number', value: (r) => r.certificateNumber ?? '' },
  { header: 'Certification valid to', value: (r) => r.certificationValidTo ?? '' },
  { header: 'Training completed on', value: (r) => r.trainingCompletedOn ?? '' },
  { header: 'Gaps', value: (r) => r.gaps.map((g) => GAP_SHORT[g]).join('; ') },
];

/** One CSV cell: quoted, quotes doubled, and a leading = + - @ neutralised so a spreadsheet never runs it as a formula. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The DSA list as CSV (RBI 101C): one header row, one row per connector, CRLF line ends. */
export function dsaListCsv(items: readonly DsaListItem[]): string {
  const lines = [CSV_COLUMNS.map((c) => csvCell(c.header)).join(',')];
  for (const item of items) lines.push(CSV_COLUMNS.map((c) => csvCell(c.value(item))).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

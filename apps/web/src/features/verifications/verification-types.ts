// apps/web/src/features/verifications/verification-types.ts — P0-04
// The verification types as the screens offer them. React-free so plain tests can check the lists.
// A DSA does not run residence, office or employment field checks (the lender's agency does), so the create dialog offers
// only CREATABLE_VERIFICATION_TYPES. The three old field-check types stay as filter values so old records are still found.
import {
  CREATABLE_VERIFICATION_TYPES,
  VERIFICATION_TYPES,
  type CreatableVerificationType,
  type VerificationType,
} from '@dsa/contracts';

export interface VerificationTypeOption<T extends VerificationType = VerificationType> {
  value: T;
  label: string;
}

const CREATE_LABELS: Record<CreatableVerificationType, string> = {
  DOCUMENT_REVIEW: 'Document Review',
  IDENTITY_KYC: 'Identity & KYC Verification',
  BANK_STATEMENT: 'Bank Statement Analysis',
};

/** What the filter shows for a type that can still be created. */
const FILTER_LABELS: Record<CreatableVerificationType, string> = {
  DOCUMENT_REVIEW: 'Document Review',
  IDENTITY_KYC: 'Identity & KYC',
  BANK_STATEMENT: 'Bank Statement',
};

/** Label of the old field-check types in the filter. Each keeps its own value, so each stays separately filterable. */
export const HISTORIC_FILTER_LABELS: Record<Exclude<VerificationType, CreatableVerificationType>, string> = {
  RESIDENCE_FI: 'Field check (historic): residence',
  OFFICE_FI: 'Field check (historic): office',
  EMPLOYMENT: 'Field check (historic): employment',
};

export function isHistoricVerificationType(type: string): boolean {
  return (VERIFICATION_TYPES as readonly string[]).includes(type) && !isCreatableVerificationType(type);
}

export function isCreatableVerificationType(type: string): type is CreatableVerificationType {
  return (CREATABLE_VERIFICATION_TYPES as readonly string[]).includes(type);
}

/** The create dialog's options: the creatable types only. */
export const CREATE_TYPE_OPTIONS: VerificationTypeOption<CreatableVerificationType>[] =
  CREATABLE_VERIFICATION_TYPES.map((value) => ({ value, label: CREATE_LABELS[value] }));

/** The list filter's options: the creatable types first, then the historic ones, so old records stay findable. */
export const FILTER_TYPE_OPTIONS: VerificationTypeOption[] = VERIFICATION_TYPES.map((value) => ({
  value,
  label: isCreatableVerificationType(value) ? FILTER_LABELS[value] : HISTORIC_FILTER_LABELS[value],
})).sort((a, b) => Number(isHistoricVerificationType(a.value)) - Number(isHistoricVerificationType(b.value)));

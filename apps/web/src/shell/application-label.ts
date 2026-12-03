// How the shared application picker names an application (owner: Dev 1; used by the complaint, activity and automation forms).
// Re-test 4 of the manual test report (2026-12-03), CMP-01: the picker showed "App #app_01M8TP8YWAZ8VK375D05AGSYZT". It looked for an
// `applicantName` the list API never sends; the list sends `customerId`, so the name is looked up from the customers list. The number is
// the one the loan file shows (APP-XXXXXXXX), never the raw id.
import { applicationNumber } from '../features/applications/loan-file';

export interface ApplicationLabelInput {
  id: string;
  customerId?: string | null;
  applicantName?: string | null;
  productCategory?: string | null;
}

/** "Ravi Kumar · PL · APP-AGSYZT12"; without a known customer, "PL · APP-AGSYZT12". */
export function applicationLabel(app: ApplicationLabelInput, customerName?: string | null): string {
  const name = app.applicantName?.trim() || customerName?.trim() || null;
  return [name, app.productCategory || null, applicationNumber(app.id)].filter(Boolean).join(' · ');
}

/** "IN_PROGRESS" → "In progress". */
export function statusWords(code: string | null | undefined): string {
  if (!code) return '';
  const words = code.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

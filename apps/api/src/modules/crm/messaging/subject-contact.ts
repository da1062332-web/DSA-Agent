// apps/api/src/modules/crm/messaging/subject-contact.ts — owner: Prathamesh (P4-08, messaging lane)
// What an automatic message needs to know about the person it is for, and about the application it is about. The worker has only the ids an
// event carries, so the contact details and the few facts a stage message may fill are read here, in the caller's tenant transaction.
//
// EXISTING EXCEPTION to the module-boundary rule, kept to this one file: it reads app.lead, app.customer, app.customer_contact_point,
// app.loan_application, app.lender_case, app.lender, app.sanction and app.tenant directly, as send-guard.ts already does (findMessageSubject).
// The proper replacement is a read port in @dsa/contracts implemented by those modules; until then no other file in messaging may read them.
//
// Nothing here is returned to a client or logged: the contact goes to the provider and nowhere else, and a fact is only what a customer is
// told about their own loan (their name, the lender's name, an amount).
import type { Tx } from '@dsa/contracts';
import { sql } from 'kysely';

export type StageSubjectType = 'LEAD' | 'CUSTOMER' | 'LOAN_APPLICATION';

export interface SubjectContact {
  /** The name the person is addressed by. */
  name: string;
  mobile: string | null;
  email: string | null;
  leadId: string | null;
  customerId: string | null;
  applicationId: string | null;
  /** The lead's state (LEAD subjects only): a different state later means the lead moved on. */
  leadState: string | null;
}

async function customerContact(
  tx: Tx,
  customerId: string,
): Promise<{ name: string; mobile: string | null; email: string | null } | null> {
  const customer = await sql<{
    full_name: string;
  }>`SELECT full_name FROM app.customer WHERE id = ${customerId}`.execute(tx);
  const row = customer.rows[0];
  if (!row) return null;
  const points = await sql<{ kind: string; value: string }>`
    SELECT kind, value FROM app.customer_contact_point
     WHERE customer_id = ${customerId}
     ORDER BY is_primary DESC, created_at DESC`.execute(tx);
  const first = (kind: string) => points.rows.find((p) => p.kind === kind)?.value ?? null;
  return { name: row.full_name, mobile: first('MOBILE'), email: first('EMAIL') };
}

/** The contact details of a lead, a customer or an application's customer, or null when the subject does not exist in the tenant. */
export async function readSubjectContact(
  tx: Tx,
  type: StageSubjectType,
  id: string,
): Promise<SubjectContact | null> {
  if (type === 'LEAD') {
    const r = await sql<{
      full_name: string;
      mobile_e164: string | null;
      email: string | null;
      state: string;
      customer_id: string | null;
    }>`SELECT full_name, mobile_e164, email, state, customer_id FROM app.lead WHERE id = ${id}`.execute(tx);
    const row = r.rows[0];
    if (!row) return null;
    return {
      name: row.full_name,
      mobile: row.mobile_e164,
      email: row.email,
      leadId: id,
      customerId: row.customer_id,
      applicationId: null,
      leadState: row.state,
    };
  }
  if (type === 'CUSTOMER') {
    const contact = await customerContact(tx, id);
    return contact
      ? { ...contact, leadId: null, customerId: id, applicationId: null, leadState: null }
      : null;
  }
  const app = await sql<{ customer_id: string; lead_id: string | null }>`
    SELECT customer_id, lead_id FROM app.loan_application WHERE id = ${id}`.execute(tx);
  const row = app.rows[0];
  if (!row) return null;
  const contact = await customerContact(tx, row.customer_id);
  if (!contact) return null;
  // A customer created by conversion may have no contact point yet: the lead it came from is the fallback for what is missing.
  if ((!contact.mobile || !contact.email) && row.lead_id) {
    const lead = await sql<{ mobile_e164: string | null; email: string | null }>`
      SELECT mobile_e164, email FROM app.lead WHERE id = ${row.lead_id}`.execute(tx);
    contact.mobile = contact.mobile ?? lead.rows[0]?.mobile_e164 ?? null;
    contact.email = contact.email ?? lead.rows[0]?.email ?? null;
  }
  return { ...contact, leadId: row.lead_id, customerId: row.customer_id, applicationId: id, leadState: null };
}

/** The application a lender case belongs to, or null. */
export async function applicationOfLenderCase(tx: Tx, lenderCaseId: string): Promise<string | null> {
  const r = await sql<{ application_id: string }>`
    SELECT application_id FROM app.lender_case WHERE id = ${lenderCaseId}`.execute(tx);
  return r.rows[0]?.application_id ?? null;
}

export interface StageFacts {
  companyName: string | null;
  applicationId: string | null;
  lenderName: string | null;
  loanAmount: string | null;
}

/** 500000 -> "Rs 5,00,000" (Indian grouping); paise only when there are some. Another currency keeps its code. */
export function formatAmount(amount: string, currency = 'INR'): string {
  const [whole = '0', fraction = ''] = amount.trim().split('.');
  const digits = whole.replace(/\D/g, '') || '0';
  const head = digits.slice(0, -3);
  const tail = digits.slice(-3);
  const grouped = head ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}` : tail;
  const paise = /^0*$/.test(fraction) ? '' : `.${fraction.padEnd(2, '0').slice(0, 2)}`;
  return `${currency === 'INR' ? 'Rs' : currency} ${grouped}${paise}`;
}

/**
 * The facts a stage message may fill, for one application (and the lender case an event names, if any). `loanAmount` is the sanctioned amount
 * once the application is sanctioned or disbursed, otherwise the amount asked for. A fact that does not exist is null, never invented.
 */
export async function readStageFacts(
  tx: Tx,
  tenantId: string,
  input: { applicationId: string | null; lenderCaseId?: string | null; preferSanctioned: boolean },
): Promise<StageFacts> {
  const tenant = await sql<{
    legal_name: string;
  }>`SELECT legal_name FROM app.tenant WHERE id = ${tenantId}`.execute(tx);
  const facts: StageFacts = {
    companyName: tenant.rows[0]?.legal_name ?? null,
    applicationId: input.applicationId,
    lenderName: null,
    loanAmount: null,
  };
  if (!input.applicationId) return facts;

  const app = await sql<{ requested_amount: string; currency: string }>`
    SELECT requested_amount::text AS requested_amount, currency FROM app.loan_application WHERE id = ${input.applicationId}`.execute(
    tx,
  );
  const requested = app.rows[0];

  const lender = input.lenderCaseId
    ? await sql<{ name: string }>`
        SELECT l.name FROM app.lender_case lc JOIN app.lender l ON l.id = lc.lender_id
         WHERE lc.id = ${input.lenderCaseId}`.execute(tx)
    : await sql<{ name: string }>`
        SELECT l.name FROM app.lender_case lc JOIN app.lender l ON l.id = lc.lender_id
         WHERE lc.application_id = ${input.applicationId}
         ORDER BY lc.attempt_no DESC LIMIT 1`.execute(tx);
  facts.lenderName = lender.rows[0]?.name ?? null;

  if (input.preferSanctioned) {
    const sanction = await sql<{ amount: string }>`
      SELECT s.amount::text AS amount FROM app.sanction s JOIN app.lender_case lc ON lc.id = s.lender_case_id
       WHERE lc.application_id = ${input.applicationId} AND s.status = 'ACTIVE'
       ORDER BY s.version DESC LIMIT 1`.execute(tx);
    if (sanction.rows[0]) {
      facts.loanAmount = formatAmount(sanction.rows[0].amount, requested?.currency ?? 'INR');
      return facts;
    }
  }
  if (requested) facts.loanAmount = formatAmount(requested.requested_amount, requested.currency);
  return facts;
}

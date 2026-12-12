// Statement mapping form logic (owner: Devyani; task P2-02). Kept out of the card so the rules a person meets while
// filling the form can be tested without rendering anything, and so the card holds layout alone.
import {
  normaliseStatementHeader,
  REQUIRED_STATEMENT_FIELDS,
  STATEMENT_TARGET_FIELDS,
  type StatementColumnMap,
  type StatementTargetField,
} from '@dsa/contracts';

/**
 * The form is the map read the other way round.
 *
 * Stored, a mapping is header → field, because that is the direction the parser reads a file in. On screen a person
 * works field by field ("which column holds the commission?"), so the form holds field → header and is inverted on
 * the way out. An unmapped field is the empty string rather than absent, so every field has a box.
 */
export type FieldMap = Record<StatementTargetField, string>;

export const FIELD_LABELS: Record<StatementTargetField, string> = {
  loanAccount: 'Loan account number',
  customerName: 'Customer name',
  disbursedAmount: 'Disbursed amount',
  commissionAmount: 'Commission paid',
  taxDeducted: 'Tax deducted (TDS)',
  paidOn: 'Payment date',
  rawRowRef: "Banking partner's own row reference",
};

export const emptyFieldMap = (): FieldMap =>
  Object.fromEntries(STATEMENT_TARGET_FIELDS.map((f) => [f, ''])) as FieldMap;

export const isRequiredField = (field: StatementTargetField): boolean =>
  REQUIRED_STATEMENT_FIELDS.includes(field);

/** A stored mapping into the form's shape. A field the lender's file does not carry comes back empty. */
export function toFieldMap(columnMap: StatementColumnMap): FieldMap {
  const out = emptyFieldMap();
  for (const [header, field] of Object.entries(columnMap)) out[field] = header;
  return out;
}

/** The form's shape back into a stored mapping. Empty boxes are left out rather than stored as empty headers. */
export function toColumnMap(fields: FieldMap): StatementColumnMap {
  const out: StatementColumnMap = {};
  for (const field of STATEMENT_TARGET_FIELDS) {
    const header = fields[field].trim();
    if (header) out[header] = field;
  }
  return out;
}

/**
 * What stops a save, in the words of the person filling it in.
 *
 * The same two rules the contracts schema enforces, checked here so they are answered before a request rather than
 * as a 422 afterwards. Headers are compared the way the parser compares them, so the warning names exactly the
 * collisions that would actually read one column as two fields.
 */
export function mapError(fields: FieldMap): string | null {
  const missing = REQUIRED_STATEMENT_FIELDS.filter((f) => !fields[f].trim());
  if (missing.length > 0) {
    return `A statement line cannot be built without ${missing.map((f) => FIELD_LABELS[f]).join(', ')}.`;
  }

  const seen = new Map<string, StatementTargetField>();
  for (const field of STATEMENT_TARGET_FIELDS) {
    const header = fields[field].trim();
    if (!header) continue;
    const key = normaliseStatementHeader(header);
    const first = seen.get(key);
    if (first) {
      return `"${header}" is given for both ${FIELD_LABELS[first]} and ${FIELD_LABELS[field]}; one column cannot be both.`;
    }
    seen.set(key, field);
  }
  return null;
}

// Pure helpers for picking and defaulting banking-partner contacts in the Case Share Package modal.

export interface ShareLenderContact {
  id: string;
  name: string;
  role?: string | null;
  email: string | null;
  escalationLevel?: number;
}

/** Picks the primary contact (lowest escalation level, preferring entries with an email). */
export function pickPrimaryContact(contacts: readonly ShareLenderContact[]): ShareLenderContact | null {
  if (contacts.length === 0) return null;
  const sorted = [...contacts].sort(
    (a, b) => (a.escalationLevel ?? Number.MAX_SAFE_INTEGER) - (b.escalationLevel ?? Number.MAX_SAFE_INTEGER),
  );
  return sorted.find((c) => Boolean(c.email?.trim())) ?? sorted[0] ?? null;
}

/** Matches the default share purpose to the selected recipient type. */
export function defaultSharePurpose(recipientType: string): 'LENDER_SUBMISSION' | 'AUDIT_INSPECTION' {
  return recipientType === 'AUDITOR' ? 'AUDIT_INSPECTION' : 'LENDER_SUBMISSION';
}

/** Counts checklist items that actually have an uploaded document attached. */
export function countUploadedDocuments(items: readonly { documentId?: string | null }[]): number {
  return items.filter((item) => Boolean(item.documentId)).length;
}

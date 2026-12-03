// Dedupe depth at lead capture (task P4-03, owner: Bhushan; migration 0115). Beside the mobile match the lead create already makes, a
// new lead is compared with the tenant's earlier leads by e-mail, and by the normalised name with the year of birth and the pincode
// when the form gave both. A match is only flagged: the lead is still created, and each pair waits in the duplicate review queue with
// the reasons it matched, for a manager (lead.merge) to merge or dismiss. Nothing here merges, and no name or value is ever logged.
import { normalisedNameKey, type DedupeMatchReason, type Tx } from '@dsa/contracts';
import type { LeadRepository, LeadRow } from './repository';

/** At most this many earlier leads are kept as candidates for one new lead. */
export const MAX_DEDUPE_CANDIDATES = 20;

export interface DedupeKeys {
  fullName: string;
  emailHash: Buffer | null;
  pincode: string | null;
  birthYear: number | null;
}

export interface DedupeCandidate {
  lead: LeadRow;
  reasons: DedupeMatchReason[];
}

const REASON_ORDER: DedupeMatchReason[] = ['MOBILE', 'EMAIL', 'NAME_BIRTH_YEAR_PINCODE', 'PAN'];

/**
 * The candidates by e-mail and by name, birth year and pincode, each with every reason it matched (MOBILE too when it also shares
 * the mobile). Pure: the caller fetched the rows. A MERGED lead is never a candidate; the newest leads come first.
 */
export function combineCandidates(
  keys: DedupeKeys,
  rows: { mobile: LeadRow[]; email: LeadRow[]; fuzzy: LeadRow[] },
): DedupeCandidate[] {
  const byId = new Map<string, { lead: LeadRow; reasons: Set<DedupeMatchReason> }>();
  const add = (lead: LeadRow, reason: DedupeMatchReason) => {
    if (lead.state === 'MERGED') return;
    const hit = byId.get(lead.id) ?? { lead, reasons: new Set<DedupeMatchReason>() };
    hit.reasons.add(reason);
    byId.set(lead.id, hit);
  };
  for (const l of rows.email) add(l, 'EMAIL');
  const nameKey = normalisedNameKey(keys.fullName);
  if (nameKey && keys.pincode && keys.birthYear != null) {
    for (const l of rows.fuzzy) {
      if (
        l.pincode === keys.pincode &&
        l.birth_year === keys.birthYear &&
        normalisedNameKey(l.full_name) === nameKey
      ) {
        add(l, 'NAME_BIRTH_YEAR_PINCODE');
      }
    }
  }
  const mobileIds = new Set(rows.mobile.map((l) => l.id));
  for (const hit of byId.values()) if (mobileIds.has(hit.lead.id)) hit.reasons.add('MOBILE');
  return [...byId.values()]
    .sort(
      (a, b) => b.lead.created_at.getTime() - a.lead.created_at.getTime() || (a.lead.id < b.lead.id ? -1 : 1),
    )
    .slice(0, MAX_DEDUPE_CANDIDATES)
    .map((h) => ({ lead: h.lead, reasons: REASON_ORDER.filter((r) => h.reasons.has(r)) }));
}

/** Reads the e-mail and name, birth year and pincode candidates through indexed lookups (lead_email_idx, lead_dedupe_fuzzy_idx). */
export async function findDedupeCandidates(
  repo: LeadRepository,
  tx: Tx,
  tenantId: string,
  keys: DedupeKeys,
  mobileMatches: LeadRow[],
): Promise<DedupeCandidate[]> {
  const email =
    keys.emailHash && repo.findLeadsByEmailHash
      ? await repo.findLeadsByEmailHash(tx, tenantId, keys.emailHash)
      : [];
  const fuzzy =
    keys.pincode && keys.birthYear != null && repo.findLeadsByPincodeAndBirthYear
      ? await repo.findLeadsByPincodeAndBirthYear(tx, tenantId, keys.pincode, keys.birthYear)
      : [];
  return combineCandidates(keys, { mobile: mobileMatches, email, fuzzy });
}

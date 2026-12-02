// apps/api/src/modules/integrations/fraud/store.ts — owner: Prathamesh (P4-16). The reads and writes of fraud_check and negative_list (migration 0136), in
// one place. Everything runs in the caller's transaction (row-level security), and the tenant is filtered here as well as by the policy. Nothing here
// holds an identifier: a negative-list key is a keyed hash that goes in and is compared in SQL, and a check holds a band, fixed sentences and counts.
import {
  FraudHitSchema,
  type FraudBand,
  type FraudCheckResource,
  type FraudHit,
  type FraudVendorStatus,
  type NegativeListEntryResource,
  type NegativeListKind,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import {
  decodeCursor as decodeKeysetCursor,
  encodeCursor as encodeKeysetCursor,
} from '../../../http/request';

export interface FraudCheckRow {
  id: string;
  tenant_id: string;
  application_id: string;
  customer_id: string;
  trigger: 'MANUAL' | 'STAGE' | 'RETRY';
  status: 'COMPLETE' | 'VENDOR_ERROR';
  band: FraudBand;
  internal_band: FraudBand;
  vendor_status: FraudVendorStatus;
  vendor_provider: string | null;
  vendor_band: FraudBand | null;
  vendor_reference: string | null;
  hits: unknown;
  signature: string;
  hold_applied: boolean;
  suppressed_by_check_id: string | null;
  checked_at: Date;
  override_reason: string | null;
  overridden_by: string | null;
  overridden_at: Date | null;
  lock_version: number;
}

const iso = (d: Date | string) => new Date(d).toISOString();

export function checkHits(row: FraudCheckRow): FraudHit[] {
  const value = typeof row.hits === 'string' ? (JSON.parse(row.hits) as unknown) : row.hits;
  return FraudHitSchema.array().parse(value ?? []);
}

/** Nothing holds the application back on account of this check: complete and not HIGH, or HIGH and overridden. A vendor that did not answer is never cleared. */
export const isCleared = (row: Pick<FraudCheckRow, 'status' | 'band' | 'overridden_at'>): boolean =>
  row.status === 'COMPLETE' && (row.band !== 'HIGH' || row.overridden_at !== null);

export function toCheckResource(row: FraudCheckRow): FraudCheckResource {
  return {
    id: row.id,
    applicationId: row.application_id,
    trigger: row.trigger,
    status: row.status,
    band: row.band,
    internalBand: row.internal_band,
    vendor: {
      status: row.vendor_status,
      provider: row.vendor_provider,
      band: row.vendor_band,
      reference: row.vendor_reference,
    },
    hits: checkHits(row),
    holdApplied: row.hold_applied,
    cleared: isCleared(row),
    suppressedByCheckId: row.suppressed_by_check_id,
    override:
      row.override_reason && row.overridden_by && row.overridden_at
        ? {
            reason: row.override_reason,
            overriddenBy: row.overridden_by,
            overriddenAt: iso(row.overridden_at),
          }
        : null,
    checkedAt: iso(row.checked_at),
    version: Number(row.lock_version),
  };
}

const normaliseCheck = (r: Record<string, unknown>): FraudCheckRow => ({
  ...(r as unknown as FraudCheckRow),
  lock_version: Number(r.lock_version),
});

export interface NewCheck {
  id: string;
  tenantId: string;
  applicationId: string;
  customerId: string;
  trigger: FraudCheckRow['trigger'];
  status: FraudCheckRow['status'];
  band: FraudBand;
  internalBand: FraudBand;
  vendorStatus: FraudVendorStatus;
  vendorProvider: string | null;
  vendorBand: FraudBand | null;
  vendorReference: string | null;
  hits: FraudHit[];
  signature: string;
  holdApplied: boolean;
  suppressedByCheckId: string | null;
  checkedAt: Date;
  userId: string;
}

export async function insertCheck(tx: Tx, c: NewCheck): Promise<FraudCheckRow> {
  const r = await sql<Record<string, unknown>>`
    insert into app.fraud_check (id, tenant_id, application_id, customer_id, trigger, status, band, internal_band, vendor_status, vendor_provider,
                                 vendor_band, vendor_reference, hits, signature, hold_applied, suppressed_by_check_id, checked_at, created_by, updated_by)
    values (${c.id}, ${c.tenantId}, ${c.applicationId}, ${c.customerId}, ${c.trigger}, ${c.status}, ${c.band}, ${c.internalBand}, ${c.vendorStatus},
            ${c.vendorProvider}, ${c.vendorBand}, ${c.vendorReference}, ${JSON.stringify(c.hits)}::jsonb, ${c.signature}, ${c.holdApplied},
            ${c.suppressedByCheckId}, ${c.checkedAt.toISOString()}::timestamptz, ${c.userId}, ${c.userId})
    returning *`.execute(tx);
  return normaliseCheck(r.rows[0]!);
}

export async function latestCheck(
  tx: Tx,
  tenantId: string,
  applicationId: string,
): Promise<FraudCheckRow | null> {
  const r = await sql<Record<string, unknown>>`
    select * from app.fraud_check where tenant_id = ${tenantId} and application_id = ${applicationId}
     order by checked_at desc, id desc limit 1`.execute(tx);
  return r.rows[0] ? normaliseCheck(r.rows[0]) : null;
}

/** The most recent check of the application that someone overrode: what a later, identical result is not held again for. */
export async function latestOverriddenCheck(
  tx: Tx,
  tenantId: string,
  applicationId: string,
): Promise<FraudCheckRow | null> {
  const r = await sql<Record<string, unknown>>`
    select * from app.fraud_check where tenant_id = ${tenantId} and application_id = ${applicationId} and overridden_at is not null
     order by overridden_at desc, id desc limit 1`.execute(tx);
  return r.rows[0] ? normaliseCheck(r.rows[0]) : null;
}

export async function findCheck(
  tx: Tx,
  tenantId: string,
  applicationId: string,
  checkId: string,
  forUpdate = false,
): Promise<FraudCheckRow | null> {
  const r = forUpdate
    ? await sql<Record<string, unknown>>`
        select * from app.fraud_check where tenant_id = ${tenantId} and application_id = ${applicationId} and id = ${checkId} for update`.execute(
        tx,
      )
    : await sql<Record<string, unknown>>`
        select * from app.fraud_check where tenant_id = ${tenantId} and application_id = ${applicationId} and id = ${checkId}`.execute(
        tx,
      );
  return r.rows[0] ? normaliseCheck(r.rows[0]) : null;
}

const encodeCursor = (at: Date, id: string) => encodeKeysetCursor(at.toISOString(), id);
const decodeCursor = (cursor: string | undefined): { at: string; id: string } | null => {
  const c = decodeKeysetCursor(cursor);
  return c && !Number.isNaN(Date.parse(c.k)) ? { at: c.k, id: c.id } : null;
};

export async function listChecks(
  tx: Tx,
  tenantId: string,
  applicationId: string,
  limit: number,
  cursor?: string,
): Promise<{ rows: FraudCheckRow[]; nextCursor: string | null }> {
  const after = decodeCursor(cursor);
  const r = await sql<Record<string, unknown>>`
    select * from app.fraud_check
     where tenant_id = ${tenantId} and application_id = ${applicationId}
       and (${after === null} or (checked_at, id) < (${after?.at ?? new Date(0).toISOString()}::timestamptz, ${after?.id ?? ''}))
     order by checked_at desc, id desc limit ${limit + 1}`.execute(tx);
  const rows = r.rows.map(normaliseCheck);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: rows.length > limit && last ? encodeCursor(new Date(last.checked_at), last.id) : null,
  };
}

/** Records the override on a check at the version the caller read. Returns the changed row, or null when the version moved. */
export async function recordOverride(
  tx: Tx,
  tenantId: string,
  checkId: string,
  version: number,
  reason: string,
  userId: string,
  at: Date,
): Promise<FraudCheckRow | null> {
  const r = await sql<Record<string, unknown>>`
    update app.fraud_check
       set override_reason = ${reason}, overridden_by = ${userId}, overridden_at = ${at.toISOString()}::timestamptz, updated_by = ${userId}
     where tenant_id = ${tenantId} and id = ${checkId} and lock_version = ${version} and overridden_at is null
    returning *`.execute(tx);
  return r.rows[0] ? normaliseCheck(r.rows[0]) : null;
}

// ---- The negative list --------------------------------------------------------------------------------------------------------------------------

export interface NegativeListRow {
  id: string;
  tenant_id: string;
  kind: NegativeListKind;
  display_hint: string;
  reason: string;
  source: 'MANUAL' | 'INDUSTRY_LIST';
  active: boolean;
  deactivated_at: Date | null;
  deactivated_reason: string | null;
  created_at: Date;
  lock_version: number;
}

const LIST_COLUMNS = sql`id, tenant_id, kind, display_hint, reason, source, active, deactivated_at, deactivated_reason, created_at, lock_version`;

const normaliseEntry = (r: Record<string, unknown>): NegativeListRow => ({
  ...(r as unknown as NegativeListRow),
  lock_version: Number(r.lock_version),
});

export const toEntryResource = (row: NegativeListRow): NegativeListEntryResource => ({
  id: row.id,
  kind: row.kind,
  displayHint: row.display_hint,
  reason: row.reason,
  source: row.source,
  active: row.active,
  deactivatedAt: row.deactivated_at ? iso(row.deactivated_at) : null,
  deactivatedReason: row.deactivated_reason,
  createdAt: iso(row.created_at),
  version: row.lock_version,
});

export type NegativeKeys = Partial<Record<NegativeListKind, readonly string[]>>;

/**
 * The kinds of ACTIVE entry that match one of the given keys (hex). A kind is returned once. The keys are compared in SQL, so nothing is read back
 * but the kind.
 */
export async function matchNegativeKinds(
  tx: Tx,
  tenantId: string,
  keys: NegativeKeys,
): Promise<NegativeListKind[]> {
  const wanted = (['MOBILE', 'EMAIL', 'PAN', 'EMPLOYER'] as const).filter((k) => (keys[k]?.length ?? 0) > 0);
  if (wanted.length === 0) return [];
  const found = new Set<NegativeListKind>();
  for (const kind of wanted) {
    const r = await sql<{ one: number }>`
      select 1 as one from app.negative_list
       where tenant_id = ${tenantId} and kind = ${kind} and active
         and match_key in (select decode(h, 'hex') from unnest(${[...(keys[kind] ?? [])]}::text[]) as h)
       limit 1`.execute(tx);
    if (r.rows.length > 0) found.add(kind);
  }
  return [...found];
}

export async function findEntryByKey(
  tx: Tx,
  tenantId: string,
  kind: NegativeListKind,
  key: Buffer,
): Promise<NegativeListRow | null> {
  const r = await sql<Record<string, unknown>>`
    select ${LIST_COLUMNS} from app.negative_list where tenant_id = ${tenantId} and kind = ${kind} and match_key = ${key} for update`.execute(
    tx,
  );
  return r.rows[0] ? normaliseEntry(r.rows[0]) : null;
}

export async function findEntry(tx: Tx, tenantId: string, id: string): Promise<NegativeListRow | null> {
  const r = await sql<Record<string, unknown>>`
    select ${LIST_COLUMNS} from app.negative_list where tenant_id = ${tenantId} and id = ${id} for update`.execute(
    tx,
  );
  return r.rows[0] ? normaliseEntry(r.rows[0]) : null;
}

export async function insertEntry(
  tx: Tx,
  e: {
    id: string;
    tenantId: string;
    kind: NegativeListKind;
    key: Buffer;
    hint: string;
    reason: string;
    userId: string;
  },
): Promise<NegativeListRow> {
  const r = await sql<Record<string, unknown>>`
    insert into app.negative_list (id, tenant_id, kind, match_key, display_hint, reason, created_by, updated_by)
    values (${e.id}, ${e.tenantId}, ${e.kind}, ${e.key}, ${e.hint}, ${e.reason}, ${e.userId}, ${e.userId})
    returning ${LIST_COLUMNS}`.execute(tx);
  return normaliseEntry(r.rows[0]!);
}

/** A switched-off entry is switched on again with a new reason (one row per key, so its history stays in one place). */
export async function reactivateEntry(
  tx: Tx,
  tenantId: string,
  id: string,
  reason: string,
  userId: string,
): Promise<NegativeListRow> {
  const r = await sql<Record<string, unknown>>`
    update app.negative_list
       set active = true, deactivated_at = null, deactivated_by = null, deactivated_reason = null, reason = ${reason}, updated_by = ${userId}
     where tenant_id = ${tenantId} and id = ${id}
    returning ${LIST_COLUMNS}`.execute(tx);
  return normaliseEntry(r.rows[0]!);
}

export async function deactivateEntry(
  tx: Tx,
  tenantId: string,
  id: string,
  version: number,
  reason: string,
  userId: string,
  at: Date,
): Promise<NegativeListRow | null> {
  const r = await sql<Record<string, unknown>>`
    update app.negative_list
       set active = false, deactivated_at = ${at.toISOString()}::timestamptz, deactivated_by = ${userId}, deactivated_reason = ${reason}, updated_by = ${userId}
     where tenant_id = ${tenantId} and id = ${id} and lock_version = ${version} and active
    returning ${LIST_COLUMNS}`.execute(tx);
  return r.rows[0] ? normaliseEntry(r.rows[0]) : null;
}

export async function listEntries(
  tx: Tx,
  tenantId: string,
  q: { active?: boolean; kind?: NegativeListKind; limit: number; cursor?: string },
): Promise<{ rows: NegativeListRow[]; nextCursor: string | null }> {
  const after = decodeCursor(q.cursor);
  const r = await sql<Record<string, unknown>>`
    select ${LIST_COLUMNS} from app.negative_list
     where tenant_id = ${tenantId}
       and (${q.active === undefined} or active = ${q.active ?? true})
       and (${q.kind === undefined} or kind = ${q.kind ?? 'MOBILE'})
       and (${after === null} or id < ${after?.id ?? ''})
     order by id desc limit ${q.limit + 1}`.execute(tx);
  const rows = r.rows.map(normaliseEntry);
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: rows.length > q.limit && last ? encodeCursor(new Date(last.created_at), last.id) : null,
  };
}

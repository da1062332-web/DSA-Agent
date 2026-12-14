// apps/api/src/modules/crm/leads/calling-list-repository.ts — owner: Bhushan (calling lists, migration 0195). Only this file reads and
// writes calling_list and calling_list_entry. Every statement names the tenant; RLS is the backstop.
import {
  maskMobile,
  type CallingEntry,
  type CallingEntryStatus,
  type CallingList,
  type CallingSkippedRow,
  type Tx,
} from '@dsa/contracts';
import { sql, type RawBuilder } from 'kysely';
import type { CallingRow } from './calling-list-rows';

export interface EntryRow {
  id: string;
  list_id: string;
  row_number: number;
  full_name: string;
  mobile_e164: string;
  mobile_hash: Buffer;
  status: CallingEntryStatus;
  assigned_user_id: string | null;
  callback_at: Date | null;
  note: string | null;
  attempts: number;
  lead_id: string | null;
  lock_version: number;
}

export interface Page<T> {
  data: T[];
  next: { k: string; id: string } | null;
}

type Cursor = { k: string; id: string } | null;

const ENTRY_COLUMNS = sql.raw(
  `id, list_id, row_number, full_name, mobile_e164, mobile_hash, status, assigned_user_id, callback_at, note, attempts, lead_id,
   lock_version`,
);

export function toCallingEntry(row: EntryRow, names: ReadonlyMap<string, string>): CallingEntry {
  return {
    id: row.id,
    listId: row.list_id,
    fullName: row.full_name,
    mobileMasked: maskMobile(row.mobile_e164)!,
    status: row.status,
    assignedUserId: row.assigned_user_id,
    assignedUserName: row.assigned_user_id ? (names.get(row.assigned_user_id) ?? null) : null,
    callbackAt: row.callback_at ? new Date(row.callback_at).toISOString() : null,
    note: row.note,
    attempts: row.attempts,
    leadId: row.lead_id,
    lockVersion: row.lock_version,
  };
}

function pageOf<R extends { id: string; sort_key: string }>(rows: R[], limit: number): Page<R> {
  const data = rows.slice(0, limit);
  const last = data[data.length - 1];
  return { data, next: rows.length > limit && last ? { k: last.sort_key, id: last.id } : null };
}

// ---- lists ---------------------------------------------------------------------------------------------------------------------------

interface ListRow {
  id: string;
  sort_key: string;
  name: string;
  file_name: string;
  created_at: Date;
  total_rows: number;
  added_count: number;
  skipped_invalid: number;
  skipped_duplicate: number;
  skipped_listed: number;
  skipped_do_not_call: number;
  unassigned: number;
  pending: number;
  callback: number;
  interested: number;
  not_interested: number;
  wrong_number: number;
  do_not_call: number;
}

const toCallingList = (r: ListRow): CallingList => ({
  id: r.id,
  name: r.name,
  fileName: r.file_name,
  createdAt: new Date(r.created_at).toISOString(),
  totalRows: r.total_rows,
  addedCount: r.added_count,
  skipped: {
    invalid: r.skipped_invalid,
    duplicateInFile: r.skipped_duplicate,
    alreadyListed: r.skipped_listed,
    doNotCall: r.skipped_do_not_call,
  },
  progress: {
    unassigned: r.unassigned,
    pending: r.pending,
    callback: r.callback,
    interested: r.interested,
    notInterested: r.not_interested,
    wrongNumber: r.wrong_number,
    doNotCall: r.do_not_call,
  },
});

/** The lists with their progress counts, filtered by `where` (on alias l). */
const listQuery = (where: RawBuilder<unknown>, limit: number) => sql<ListRow>`
  select l.id, to_char(l.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as sort_key, l.name, l.file_name, l.created_at,
         l.total_rows, l.added_count, l.skipped_invalid, l.skipped_duplicate, l.skipped_listed, l.skipped_do_not_call, c.*
    from calling_list l
    cross join lateral (
      select count(*) filter (where e.status in ('PENDING','CALLBACK') and e.assigned_user_id is null)::int as unassigned,
             count(*) filter (where e.status = 'PENDING')::int as pending,
             count(*) filter (where e.status = 'CALLBACK')::int as callback,
             count(*) filter (where e.status = 'INTERESTED')::int as interested,
             count(*) filter (where e.status = 'NOT_INTERESTED')::int as not_interested,
             count(*) filter (where e.status = 'WRONG_NUMBER')::int as wrong_number,
             count(*) filter (where e.status = 'DO_NOT_CALL')::int as do_not_call
        from calling_list_entry e
       where e.tenant_id = l.tenant_id and e.list_id = l.id
    ) c
   where ${where}
   order by sort_key desc, l.id desc
   limit ${limit}`;

export async function listCallingLists(
  tx: Tx,
  tenantId: string,
  limit: number,
  cursor: Cursor,
): Promise<Page<CallingList>> {
  const after = cursor
    ? sql`and (to_char(l.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), l.id) < (${cursor.k}, ${cursor.id})`
    : sql``;
  const r = await listQuery(sql`l.tenant_id = ${tenantId} ${after}`, limit + 1).execute(tx);
  const page = pageOf(r.rows, limit);
  return { data: page.data.map(toCallingList), next: page.next };
}

export async function findCallingList(tx: Tx, tenantId: string, id: string): Promise<CallingList | null> {
  const r = await listQuery(sql`l.tenant_id = ${tenantId} and l.id = ${id}`, 1).execute(tx);
  return r.rows[0] ? toCallingList(r.rows[0]) : null;
}

export async function insertCallingList(
  tx: Tx,
  list: {
    id: string;
    tenantId: string;
    name: string;
    fileName: string;
    totalRows: number;
    by: string;
    at: Date;
  },
): Promise<void> {
  await sql`
    insert into calling_list (id, tenant_id, name, file_name, total_rows, added_count, created_at, created_by, updated_at, updated_by)
    values (${list.id}, ${list.tenantId}, ${list.name}, ${list.fileName}, ${list.totalRows}, 0, ${list.at}, ${list.by}, ${list.at},
            ${list.by})`.execute(tx);
}

export async function setCallingListCounts(
  tx: Tx,
  tenantId: string,
  id: string,
  added: number,
  skipped: readonly CallingSkippedRow[],
): Promise<void> {
  const n = (reason: CallingSkippedRow['reason']) => skipped.filter((s) => s.reason === reason).length;
  await sql`
    update calling_list
       set added_count = ${added},
           skipped_invalid = ${n('INVALID_NAME') + n('INVALID_MOBILE')},
           skipped_duplicate = ${n('DUPLICATE_IN_FILE')},
           skipped_listed = ${n('ALREADY_ON_A_LIST')},
           skipped_do_not_call = ${n('DO_NOT_CALL')}
     where tenant_id = ${tenantId} and id = ${id}`.execute(tx);
}

// ---- entries -------------------------------------------------------------------------------------------------------------------------

/** Of the given number hashes (hex), those on an open entry or marked "do not call". "Do not call" wins. */
export async function findListedNumbers(
  tx: Tx,
  tenantId: string,
  hashes: readonly string[],
): Promise<Map<string, 'OPEN' | 'DO_NOT_CALL'>> {
  const r = await sql<{ hash: string; do_not_call: boolean }>`
    select encode(mobile_hash, 'hex') as hash, bool_or(status = 'DO_NOT_CALL') as do_not_call
      from calling_list_entry
     where tenant_id = ${tenantId}
       and mobile_hash = any(select decode(h, 'hex') from unnest(${hashes}::text[]) as h)
       and status in ('PENDING','CALLBACK','DO_NOT_CALL')
     group by mobile_hash`.execute(tx);
  return new Map(r.rows.map((row) => [row.hash, row.do_not_call ? 'DO_NOT_CALL' : 'OPEN']));
}

/**
 * Inserts the rows and returns the row numbers that went in. A number that another upload put on a list a moment ago is left out by
 * the open-number index, so the caller counts it as already listed.
 */
export async function insertCallingEntries(
  tx: Tx,
  input: {
    tenantId: string;
    listId: string;
    by: string;
    at: Date;
    entries: (CallingRow & { id: string; mobileHash: Buffer })[];
  },
): Promise<Set<number>> {
  const e = input.entries;
  const r = await sql<{ row_number: number }>`
    insert into calling_list_entry (id, tenant_id, list_id, row_number, full_name, mobile_e164, mobile_hash,
                                    created_at, created_by, updated_at, updated_by)
    select u.id, ${input.tenantId}, ${input.listId}, u.row_number, u.full_name, u.mobile, decode(u.hash, 'hex'),
           ${input.at}, ${input.by}, ${input.at}, ${input.by}
      from unnest(${e.map((x) => x.id)}::text[], ${e.map((x) => x.rowNumber)}::int[], ${e.map((x) => x.fullName)}::text[],
                  ${e.map((x) => x.mobileE164)}::text[], ${e.map((x) => x.mobileHash.toString('hex'))}::text[])
           as u(id, row_number, full_name, mobile, hash)
    on conflict (tenant_id, mobile_hash) where status in ('PENDING','CALLBACK') do nothing
    returning row_number`.execute(tx);
  return new Set(r.rows.map((row) => row.row_number));
}

export async function listEntriesOfList(
  tx: Tx,
  tenantId: string,
  listId: string,
  q: { status?: CallingEntryStatus; limit: number; cursor: Cursor },
): Promise<Page<EntryRow>> {
  const status = q.status ? sql`and status = ${q.status}` : sql``;
  const after = q.cursor ? sql`where (sort_key, id) > (${q.cursor.k}, ${q.cursor.id})` : sql``;
  const r = await sql<EntryRow & { sort_key: string }>`
    select * from (
      select ${ENTRY_COLUMNS}, lpad(row_number::text, 8, '0') as sort_key
        from calling_list_entry
       where tenant_id = ${tenantId} and list_id = ${listId} ${status}
    ) e ${after}
    order by sort_key, id
    limit ${q.limit + 1}`.execute(tx);
  return pageOf(r.rows, q.limit);
}

/**
 * The entries given to one person. OPEN, in calling order: call backs that are due, then new numbers in list order, then call backs
 * still to come. DONE: the most recent outcome first.
 */
export async function listMyEntries(
  tx: Tx,
  tenantId: string,
  userId: string,
  q: { view: 'OPEN' | 'DONE'; now: Date; limit: number; cursor: Cursor },
): Promise<Page<EntryRow>> {
  const stamp = (column: string) => sql`to_char(${sql.raw(column)} at time zone 'UTC', 'YYYYMMDDHH24MISSUS')`;
  const sortKey =
    q.view === 'OPEN'
      ? sql`case when status = 'CALLBACK' and callback_at <= ${q.now} then '0' || ${stamp('callback_at')}
                 when status = 'PENDING' then '1' || ${stamp('created_at')} || lpad(row_number::text, 8, '0')
                 else '2' || ${stamp('callback_at')} end`
      : stamp('last_outcome_at');
  const statuses =
    q.view === 'OPEN' ? sql`status in ('PENDING','CALLBACK')` : sql`status not in ('PENDING','CALLBACK')`;
  const compare = q.view === 'OPEN' ? sql.raw('>') : sql.raw('<');
  const direction = q.view === 'OPEN' ? sql.raw('asc') : sql.raw('desc');
  const after = q.cursor ? sql`where (sort_key, id) ${compare} (${q.cursor.k}, ${q.cursor.id})` : sql``;
  const r = await sql<EntryRow & { sort_key: string }>`
    select * from (
      select ${ENTRY_COLUMNS}, ${sortKey} as sort_key
        from calling_list_entry
       where tenant_id = ${tenantId} and assigned_user_id = ${userId} and ${statuses}
    ) e ${after}
    order by sort_key ${direction}, id ${direction}
    limit ${q.limit + 1}`.execute(tx);
  return pageOf(r.rows, q.limit);
}

export async function findEntry(
  tx: Tx,
  tenantId: string,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<EntryRow | null> {
  const lock = options.forUpdate ? sql`for update` : sql``;
  const r = await sql<EntryRow>`
    select ${ENTRY_COLUMNS} from calling_list_entry where tenant_id = ${tenantId} and id = ${id} ${lock}`.execute(
    tx,
  );
  return r.rows[0] ?? null;
}

/** The entries to give out, locked: the named ones of a list, or the list's open entries nobody holds. */
export async function lockEntriesToAssign(
  tx: Tx,
  tenantId: string,
  listId: string,
  entryIds: readonly string[] | undefined,
): Promise<{ id: string; status: CallingEntryStatus }[]> {
  const which = entryIds
    ? sql`id = any(${entryIds}::text[])`
    : sql`assigned_user_id is null and status in ('PENDING','CALLBACK')`;
  const r = await sql<{ id: string; status: CallingEntryStatus }>`
    select id, status from calling_list_entry
     where tenant_id = ${tenantId} and list_id = ${listId} and ${which}
     order by row_number, id
     for update`.execute(tx);
  return r.rows;
}

export async function assignEntries(
  tx: Tx,
  tenantId: string,
  ids: readonly string[],
  userId: string,
  by: string,
  at: Date,
): Promise<void> {
  await sql`
    update calling_list_entry set assigned_user_id = ${userId}, assigned_at = ${at}, updated_by = ${by}
     where tenant_id = ${tenantId} and id = any(${ids}::text[])`.execute(tx);
}

export async function saveEntryOutcome(
  tx: Tx,
  tenantId: string,
  id: string,
  change: {
    status: CallingEntryStatus;
    callbackAt: Date | null;
    note: string | null;
    leadId: string | null;
    by: string;
    at: Date;
  },
): Promise<EntryRow> {
  const r = await sql<EntryRow>`
    update calling_list_entry
       set status = ${change.status}, callback_at = ${change.callbackAt}, note = ${change.note}, lead_id = ${change.leadId},
           attempts = attempts + 1, last_outcome_at = ${change.at}, updated_by = ${change.by}
     where tenant_id = ${tenantId} and id = ${id}
     returning ${ENTRY_COLUMNS}`.execute(tx);
  return r.rows[0]!;
}

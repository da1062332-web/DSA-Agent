// The configuration page's operational settings (owner: Dev 1; GET and PATCH /v1/config). Manual test report 2026-12-02, ADM-02 and ADM-03:
// the values were never stored (GET answered fixed defaults and PATCH echoed the request), and an end of business before its start was not
// refused. They are kept as TENANT-scope rows of the M-082 `setting` table (ENT-012), one key each, so no new table is needed.
import { AppError, OperationalSettings, type RequestContext, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../types';

type Ops = OperationalSettings;
type OpsField = keyof Ops;

/** The `setting.key` of each field. The key format is the table's CHECK (lower camel case segments joined by dots). */
export const OPS_SETTING_KEYS: Record<OpsField, string> = {
  defaultSlaMinutes: 'ops.defaultSlaMinutes',
  leadRoutingMode: 'ops.leadRoutingMode',
  businessHoursStart: 'ops.businessHoursStart',
  businessHoursEnd: 'ops.businessHoursEnd',
  dataRetentionDays: 'ops.dataRetentionDays',
};

/** The platform defaults, used for any key the tenant has not set. */
export const OPS_DEFAULTS: Ops = OperationalSettings.parse({});

const FIELDS = Object.keys(OPS_SETTING_KEYS) as OpsField[];

/** The tenant's stored settings over the defaults. A stored value that no longer validates falls back to the default. */
export async function readOperationalSettings(tx: Tx, tenantId: string): Promise<Ops> {
  const rows = await sql<{ key: string; value: unknown }>`
    select key, value from setting
     where tenant_id = ${tenantId} and scope_type = 'TENANT' and scope_id = ${tenantId}
       and key = any(${Object.values(OPS_SETTING_KEYS)})`.execute(tx);
  const stored: Record<string, unknown> = {};
  for (const field of FIELDS) {
    const row = rows.rows.find((r) => r.key === OPS_SETTING_KEYS[field]);
    if (row) stored[field] = row.value;
  }
  const merged = { ...OPS_DEFAULTS };
  for (const field of FIELDS) {
    if (!(field in stored)) continue;
    const one = OperationalSettings.shape[field].safeParse(stored[field]);
    if (one.success) (merged as Record<string, unknown>)[field] = one.data;
  }
  return merged;
}

/** Why these business hours are wrong, or null. Times are HH:MM, so text order is time order. */
export function businessHoursProblem(
  ops: Pick<Ops, 'businessHoursStart' | 'businessHoursEnd'>,
): string | null {
  return ops.businessHoursEnd > ops.businessHoursStart
    ? null
    : 'The end of business hours must be after the start.';
}

/**
 * Applies the changed fields: one row per key, created or updated, and one audit event listing what changed. Returns the settings as stored.
 * Refuses business hours whose end is not after their start (422) before anything is written.
 */
export async function writeOperationalSettings(
  deps: Pick<ApiDeps, 'ids' | 'audit'>,
  tx: Tx,
  ctx: RequestContext,
  patch: Partial<Ops> | undefined,
): Promise<Ops> {
  const tenantId = ctx.principal.tenantId;
  const current = await readOperationalSettings(tx, tenantId);
  const next: Ops = {
    ...current,
    ...Object.fromEntries(Object.entries(patch ?? {}).filter(([, v]) => v !== undefined)),
  };
  const problem = businessHoursProblem(next);
  if (problem) {
    throw AppError.of('VALIDATION_ERROR', problem, [
      { field: 'operationalSettings.businessHoursEnd', issue: 'END_NOT_AFTER_START' },
    ]);
  }
  const changed = FIELDS.filter((f) => next[f] !== current[f]);
  for (const field of changed) {
    await sql`
      insert into setting (id, tenant_id, scope_type, scope_id, key, value, locked, created_by, updated_by)
      values (${deps.ids.next('set')}, ${tenantId}, 'TENANT', ${tenantId}, ${OPS_SETTING_KEYS[field]},
              ${JSON.stringify(next[field])}::jsonb, false, ${ctx.principal.id}, ${ctx.principal.id})
      on conflict (tenant_id, scope_type, scope_id, key)
      do update set value = excluded.value, lock_version = setting.lock_version + 1, updated_by = excluded.updated_by`.execute(
      tx,
    );
  }
  if (changed.length > 0) {
    await deps.audit.record(tx, ctx, {
      action: 'setting.changed',
      entityType: 'SETTING',
      entityId: `TENANT:${tenantId}:ops`,
      before: Object.fromEntries(changed.map((f) => [f, current[f]])),
      after: Object.fromEntries(changed.map((f) => [f, next[f]])),
      permissionUsed: 'settings.manage',
    });
  }
  return next;
}

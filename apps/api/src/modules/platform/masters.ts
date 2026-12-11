// MOD-CFG business masters (owner: Vaibhav; task P4-06; migration 0108). Reads: any staff. Tenant overrides: config.manage.
//   GET /v1/masters/{dataset}?q=&limit=&includeInactive=   active values (all with includeInactive=true) whose code or label starts with q, platform list plus tenant overrides.
//   GET /v1/masters/{dataset}/{code}           one value, also when hidden or retired, so an old record keeps its label.
//                                              For ifsc it returns the bank and branch in attributes.
//   GET /v1/masters/{dataset}/overrides        the tenant's overrides of one list.
//   PUT /v1/masters/{dataset}/overrides/{code} add, rename or hide a value; If-Match (0 creates). Audited.
// Platform defaults (master_data_item) are changed only through the platform console (platform.master_data, platform realm).
import {
  AppError,
  CLOSED_MASTER_DATASETS,
  IFSC_PATTERN,
  MASTER_CODE_PATTERN,
  MasterDatasetSchema,
  MasterOverridePutSchema,
  MasterSearchQuerySchema,
  OVERRIDABLE_MASTER_DATASETS,
  withLegacy,
  type MasterDataset,
  type MasterOverride,
  type MasterValue,
  type PermissionCode,
  type PincodeDirectoryPort,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import type { Router } from 'express';
import { sql } from 'kysely';
import { ifMatchVersion, requireCtx, sendResource } from '../../http/request';
import type { ApiDeps } from '../types';

type Row = Record<string, unknown>;

function dataset(raw: unknown): MasterDataset {
  const parsed = MasterDatasetSchema.safeParse(raw);
  if (!parsed.success) throw AppError.of('NOT_FOUND', 'Master list not found.');
  return parsed.data;
}

function requireConfigManage(ctx: RequestContext): void {
  const allowed: PermissionCode[] = withLegacy('settings.manage');
  if (!ctx.principal.grants.some((g) => allowed.includes(g.code))) {
    throw AppError.of('FORBIDDEN', 'Permission denied: config.manage required.');
  }
}

/** Escapes LIKE wildcards so the search is a plain prefix match. */
const prefix = (q: string) => `${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const toValue = (r: Row): MasterValue => ({
  code: String(r.code),
  label: String(r.label),
  active: Boolean(r.active),
  source: r.platform ? (r.overridden ? 'OVERRIDDEN' : 'PLATFORM') : 'TENANT',
  attributes: (r.attributes as Record<string, unknown> | null) ?? {},
});

const toOverride = (ds: MasterDataset, r: Row): MasterOverride => ({
  id: String(r.id),
  dataset: ds,
  code: String(r.code),
  label: r.label == null ? null : String(r.label),
  active: Boolean(r.is_active),
  version: Number(r.lock_version),
});

/** The cache version of a list for this tenant: platform list version, then the tenant's override count and last change. */
async function listVersion(tx: Tx, ds: MasterDataset): Promise<string> {
  if (ds === 'document_types') {
    const r = (
      await sql<Row>`select count(*)::int n, coalesce(sum(lock_version), 0)::bigint s from document_type`.execute(
        tx,
      )
    ).rows[0]!;
    return `d.${r.n}.${r.s}`;
  }
  const p = (await sql<Row>`select version from master_dataset_version where dataset = ${ds}`.execute(tx))
    .rows[0];
  const t = (
    await sql<Row>`select count(*)::int n, coalesce(sum(lock_version), 0)::bigint s
                     from tenant_master_override where dataset = ${ds}`.execute(tx)
  ).rows[0]!;
  return `${p ? String(p.version) : '0'}.${t.n}.${t.s}`;
}

async function search(
  tx: Tx,
  ds: MasterDataset,
  q: string | undefined,
  limit: number,
  all = false,
): Promise<MasterValue[]> {
  if (ds === 'document_types') {
    const like = q ? prefix(q.toLowerCase()) : '%';
    const rows = await sql<Row>`
      select code, name as label, active, true as platform, false as overridden,
             jsonb_build_object('category', category) as attributes
        from document_type
       where (${all} or active) and (lower(code) like ${like} or lower(name) like ${like})
       order by name, code limit ${limit}`.execute(tx);
    return rows.rows.map(toValue);
  }
  // Each side is filtered by the prefix first, so the indexes on (dataset, code) and (dataset, lower(label)) do the work.
  const codeLike = q ? prefix(q.toUpperCase()) : null;
  const rawLike = q ? prefix(q) : null;
  const labelLike = q ? prefix(q.toLowerCase()) : null;
  const rows = await sql<Row>`
    with p as (
      select code, label, is_active, metadata from master_data_item
       where dataset = ${ds}
         and (${q === undefined} or code like ${codeLike} or code like ${rawLike} or lower(label) like ${labelLike})
       order by code limit ${limit * 4}
    ), o as (
      select code, label, is_active from tenant_master_override where dataset = ${ds}
    ), hits as (
      select code from p
      union
      select code from o
       where ${q === undefined} or code like ${codeLike} or code like ${rawLike} or lower(label) like ${labelLike}
    )
    select h.code,
           coalesce(o.label, p.label, mi.label) as label,
           coalesce(o.is_active, p.is_active, mi.is_active) as active,
           (coalesce(p.code, mi.code) is not null) as platform,
           (o.code is not null) as overridden,
           coalesce(p.metadata, mi.metadata) as attributes
      from hits h
      left join p on p.code = h.code
      left join o on o.code = h.code
      left join master_data_item mi on p.code is null and mi.dataset = ${ds} and mi.code = h.code
     where (${all} or coalesce(o.is_active, p.is_active, mi.is_active))
       and coalesce(o.label, p.label, mi.label) is not null
     order by coalesce(o.label, p.label, mi.label), h.code
     limit ${limit}`.execute(tx);
  return rows.rows.map(toValue);
}

async function lookup(tx: Tx, ds: MasterDataset, code: string): Promise<MasterValue | null> {
  if (ds === 'document_types') {
    const r = await sql<Row>`
      select code, name as label, active, true as platform, false as overridden,
             jsonb_build_object('category', category) as attributes
        from document_type where code = ${code}`.execute(tx);
    return r.rows[0] ? toValue(r.rows[0]) : null;
  }
  const r = await sql<Row>`
    select coalesce(m.code, o.code) as code, coalesce(o.label, m.label) as label,
           coalesce(o.is_active, m.is_active) as active, (m.code is not null) as platform, (o.code is not null) as overridden,
           m.metadata as attributes
      from (select * from master_data_item where dataset = ${ds} and code = ${code}) m
      full join (select * from tenant_master_override where dataset = ${ds} and code = ${code}) o on o.code = m.code`.execute(
    tx,
  );
  const row = r.rows[0];
  return row && row.label != null ? toValue(row) : null;
}

/** The official India Post file has 19,586 pincodes; a database with fewer than this holds only sample rows (tests, local). */
const OFFICIAL_PINCODE_LIST_MIN = 10_000;
const LIST_CHECK_TTL_MS = 10 * 60_000;

/**
 * The pincode directory other modules check a pincode against (PincodeDirectoryPort, contributed by Dipanshu). A pincode is known when
 * it is an active row of the platform list. Whether the official list is loaded is read once and kept for ten minutes, so a check
 * costs one indexed lookup.
 */
export function createPincodeDirectory(): PincodeDirectoryPort {
  let loaded: { value: boolean; at: number } | null = null;
  return {
    async isKnown(tx, pincode) {
      if (!loaded || Date.now() - loaded.at > LIST_CHECK_TTL_MS) {
        const c = await sql<{ n: number }>`
          select count(*)::int as n from master_data_item where dataset = 'pincodes'`.execute(tx);
        loaded = { value: (c.rows[0]?.n ?? 0) >= OFFICIAL_PINCODE_LIST_MIN, at: Date.now() };
      }
      if (!loaded.value) return null;
      const r = await sql<Row>`
        select 1 from master_data_item where dataset = 'pincodes' and code = ${pincode} and is_active`.execute(
        tx,
      );
      return r.rows.length > 0;
    },
  };
}

export function registerMasterRoutes(router: Router, deps: ApiDeps): void {
  router.get('/masters/:dataset', async (req, res) => {
    const ctx = requireCtx(req);
    const ds = dataset(req.params.dataset);
    const q = MasterSearchQuerySchema.parse(req.query);
    const term = q.q ? q.q : undefined;
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const [data, version] = [
        await search(tx, ds, term, q.limit, q.includeInactive === 'true'),
        await listVersion(tx, ds),
      ];
      return { data, meta: { nextCursor: null, limit: q.limit, dataset: ds, version } };
    });
    res.set('Cache-Control', 'private, max-age=60');
    res.json(body);
  });

  router.get('/masters/:dataset/overrides', async (req, res) => {
    const ctx = requireCtx(req);
    const ds = dataset(req.params.dataset);
    const rows = await deps.txRunner.withTenantTx(
      ctx,
      async (tx) =>
        (await sql<Row>`select * from tenant_master_override where dataset = ${ds} order by code`.execute(tx))
          .rows,
    );
    const data = rows.map((r) => toOverride(ds, r));
    res.json({ data, meta: { nextCursor: null, limit: data.length } });
  });

  router.get('/masters/:dataset/:code', async (req, res) => {
    const ctx = requireCtx(req);
    const ds = dataset(req.params.dataset);
    const code = String(req.params.code);
    if (ds === 'ifsc' ? !IFSC_PATTERN.test(code) : !MASTER_CODE_PATTERN.test(code)) {
      throw AppError.of(
        'VALIDATION_ERROR',
        ds === 'ifsc' ? 'An IFSC is 11 characters, like ABCD0123456.' : 'Invalid code.',
        [{ field: 'code', issue: 'INVALID' }],
      );
    }
    const value = await deps.txRunner.withTenantTx(ctx, (tx) => lookup(tx, ds, code));
    if (!value) throw AppError.of('NOT_FOUND', 'Value not found.');
    res.json(value);
  });

  router.put('/masters/:dataset/overrides/:code', async (req, res) => {
    const ctx = requireCtx(req);
    requireConfigManage(ctx);
    const ds = dataset(req.params.dataset);
    if (!(OVERRIDABLE_MASTER_DATASETS as readonly string[]).includes(ds)) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'This list is published by the platform and cannot be changed by a tenant.',
        [{ field: 'dataset', issue: 'NOT_OVERRIDABLE' }],
      );
    }
    const code = String(req.params.code).toUpperCase();
    if (!MASTER_CODE_PATTERN.test(code)) {
      throw AppError.of('VALIDATION_ERROR', 'A code is letters, digits, _ or -, up to 40 characters.', [
        { field: 'code', issue: 'INVALID' },
      ]);
    }
    const expected = ifMatchVersion(req);
    const input = MasterOverridePutSchema.parse(req.body);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const platform = (
        await sql<Row>`select label from master_data_item where dataset = ${ds} and code = ${code}`.execute(
          tx,
        )
      ).rows[0];
      if (!platform && (CLOSED_MASTER_DATASETS as readonly string[]).includes(ds)) {
        throw AppError.of(
          'VALIDATION_ERROR',
          'This list follows fixed codes used by other screens; a value can be hidden or renamed, not added.',
          [{ field: 'code', issue: 'NOT_IN_LIST' }],
        );
      }
      if (!platform && input.label === null) {
        throw AppError.of('VALIDATION_ERROR', 'A new value needs a label.', [
          { field: 'label', issue: 'REQUIRED' },
        ]);
      }
      const cur = (
        await sql<Row>`select * from tenant_master_override where dataset = ${ds} and code = ${code} for update`.execute(
          tx,
        )
      ).rows[0];
      const current = cur ? Number(cur.lock_version) : 0;
      if (current !== expected) {
        throw AppError.of(
          'VERSION_CONFLICT',
          'The value was changed by someone else. Reload and try again.',
          [{ field: 'If-Match', issue: 'STALE', meta: { currentVersion: current } }],
        );
      }
      const row = cur
        ? (
            await sql<Row>`update tenant_master_override set label = ${input.label}, is_active = ${input.active},
                                  updated_by = ${ctx.principal.id}
                            where id = ${String(cur.id)} returning *`.execute(tx)
          ).rows[0]!
        : (
            await sql<Row>`
              insert into tenant_master_override (id, tenant_id, dataset, code, label, is_active, created_by, updated_by)
              values (${deps.ids.next('tmo')}, ${ctx.principal.tenantId}, ${ds}, ${code}, ${input.label}, ${input.active},
                      ${ctx.principal.id}, ${ctx.principal.id})
              returning *`.execute(tx)
          ).rows[0]!;
      await deps.audit.record(tx, ctx, {
        action: 'master.override_changed',
        entityType: 'TENANT_MASTER_OVERRIDE',
        entityId: String(row.id),
        permissionUsed: 'config.manage',
        before: cur ? { label: cur.label, active: cur.is_active } : undefined,
        after: {
          dataset: ds,
          code,
          label: input.label,
          active: input.active,
          platformValue: Boolean(platform),
        },
      });
      return toOverride(ds, row);
    });
    sendResource(res, expected === 0 ? 201 : 200, body);
  });
}

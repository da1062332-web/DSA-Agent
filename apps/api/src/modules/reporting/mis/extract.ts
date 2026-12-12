// apps/api/src/modules/reporting/mis/extract.ts — P4-05 standard MIS extracts (owner: Bhushan, guest work in MOD-RPT, folder owner
// Dipanshu). Who may run an extract, what they see (their branch or their own records), the filters, the audit record, and the CSV
// encoding. Shared by the streaming download, the report runner and the scheduled email.
import {
  AppError,
  MIS_REPORTS,
  type AuditPort,
  type MisExtractQuery,
  type MisReportCode,
  type PermissionCode,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sanitizeFormulaInjection } from '../../platform/imports/csv-parser';
import {
  MIS_DEFINITIONS,
  type MisDefinition,
  type MisResolvedQuery,
  type MisRow,
  type MisScope,
} from './definitions';

/** Rows read per database round trip. Small enough to keep memory flat, large enough that 50,000 rows take 25 trips. */
export const MIS_PAGE_SIZE = 2000;

const READ_CODES: PermissionCode[] = ['report.read', 'report.manage', 'config.manage'];
const EXPORT_CODES: PermissionCode[] = ['export.run', 'config.manage'];

const holds = (ctx: RequestContext, codes: PermissionCode[]) =>
  ctx.principal.grants.some((g) => codes.includes(g.code));

/** report.read (or report.manage / config.manage) and export.run (or config.manage): 403 otherwise. */
export function authorizeMisExtract(ctx: RequestContext): void {
  if (!holds(ctx, READ_CODES))
    throw AppError.of('FORBIDDEN', 'Principal does not have report.read permission.');
  if (!holds(ctx, EXPORT_CODES))
    throw AppError.of('FORBIDDEN', 'Principal does not have export.run permission.');
}

/** The widest scope among the grants of `codes`: TENANT, else the union of BRANCH grants, else own (TEAM: own and managed). */
function scopeOf(ctx: RequestContext, codes: PermissionCode[]): MisScope {
  const grants = ctx.principal.grants.filter((g) => codes.includes(g.code));
  if (grants.some((g) => g.scope === 'TENANT')) return { branchIds: null, ownerIds: null };
  const branchGrants = grants.filter((g) => g.scope === 'BRANCH');
  if (branchGrants.length > 0) {
    const ids = new Set<string>();
    for (const g of branchGrants) {
      if (g.branchIds.length > 0) g.branchIds.forEach((b) => ids.add(b));
      else if (ctx.principal.primaryBranchId) ids.add(ctx.principal.primaryBranchId);
    }
    return { branchIds: [...ids].sort(), ownerIds: null };
  }
  const owners = new Set<string>([ctx.principal.id]);
  if (grants.some((g) => g.scope === 'TEAM'))
    ctx.principal.managedTeamMemberIds.forEach((u) => owners.add(u));
  return { branchIds: null, ownerIds: [...owners].sort() };
}

const intersect = (a: string[] | null, b: string[] | null): string[] | null =>
  a === null ? b : b === null ? a : a.filter((x) => b.includes(x));

/** What the caller may extract: the narrower of their report.read and export.run scopes. */
export function resolveMisScope(ctx: RequestContext): MisScope {
  const read = scopeOf(ctx, READ_CODES);
  const exp = scopeOf(ctx, EXPORT_CODES);
  return {
    branchIds: intersect(read.branchIds, exp.branchIds),
    ownerIds: intersect(read.ownerIds, exp.ownerIds),
  };
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;
const istMidnight = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - IST_OFFSET_MS);
export const istDate = (instant: Date) =>
  new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * Filters + scope → the query a definition runs. A filter the report does not take is refused (422); a branch outside the caller's
 * scope is refused (403, as the rest of reporting does), and an empty scope (branch grant without any branch) reads nothing.
 */
export function resolveMisQuery(
  tenantId: string,
  code: MisReportCode,
  filters: MisExtractQuery,
  scope: MisScope,
  now: Date,
): MisResolvedQuery {
  const info = MIS_REPORTS[code];
  if (filters.lenderId && !info.filters.includes('LENDER')) {
    throw AppError.of('VALIDATION_ERROR', `${info.title} cannot be filtered by banking partner.`, [
      { field: 'lenderId', issue: 'Not a filter of this report' },
    ]);
  }
  let branchIds = scope.branchIds;
  if (filters.branchId) {
    if (branchIds && !branchIds.includes(filters.branchId)) {
      throw AppError.of('FORBIDDEN', 'Principal not authorized to extract for requested branch.');
    }
    branchIds = [filters.branchId];
  }
  return {
    tenantId,
    from: filters.from ?? null,
    to: filters.to ?? null,
    fromInstant: filters.from ? istMidnight(filters.from).toISOString() : null,
    toInstantExclusive: filters.to
      ? new Date(istMidnight(filters.to).getTime() + DAY_MS).toISOString()
      : null,
    lenderId: filters.lenderId ?? null,
    scope: { branchIds, ownerIds: scope.ownerIds },
    asOf: now.toISOString(),
    asOfDate: istDate(now),
  };
}

/** Every page of an extract, in key order. */
export async function* misRows(
  tx: Tx,
  def: MisDefinition,
  q: MisResolvedQuery,
  pageSize = MIS_PAGE_SIZE,
): AsyncGenerator<MisRow[]> {
  let after: string | null = null;
  for (;;) {
    const { rows, lastKey } = await def.page(tx, q, after, pageSize);
    if (rows.length > 0) yield rows;
    if (lastKey === null || rows.length < pageSize) return;
    after = lastKey;
  }
}

const cell = (v: unknown): string =>
  v === null || v === undefined ? '' : `"${sanitizeFormulaInjection(String(v)).replace(/"/g, '""')}"`;

export const csvHeaderLine = (def: MisDefinition): string =>
  `${def.columns.map((c) => cell(c.header)).join(',')}\r\n`;
export const csvRowLine = (def: MisDefinition, row: MisRow): string =>
  `${def.columns.map((c) => cell(row[c.key])).join(',')}\r\n`;

export const misDefinition = (code: MisReportCode): MisDefinition => MIS_DEFINITIONS[code];

export const misFilename = (code: MisReportCode, q: MisResolvedQuery): string =>
  `${code.toLowerCase()}_${q.from ?? 'all'}_${q.to ?? q.asOfDate}.csv`;

export type MisChannel = 'DOWNLOAD' | 'RUN' | 'SCHEDULE';

/**
 * One audit record per extract, with the filter used and the scope applied (branch ids, or that it was limited to own records).
 * Never a row value.
 */
export async function auditMisExtract(
  tx: Tx,
  ctx: RequestContext,
  audit: AuditPort,
  input: {
    code: MisReportCode;
    filters: MisExtractQuery;
    query: MisResolvedQuery;
    channel: MisChannel;
    entityId?: string;
  },
): Promise<void> {
  await audit.record(tx, ctx, {
    action: 'report.extracted',
    entityType: 'REPORT',
    entityId: input.entityId ?? input.code,
    after: {
      reportCode: input.code,
      channel: input.channel,
      filters: { ...input.filters },
      scope: {
        branchIds: input.query.scope.branchIds,
        ownRecordsOnly: input.query.scope.ownerIds !== null,
      },
      asOf: input.query.asOf,
    },
    permissionUsed: 'export.run',
  });
}

/** The whole extract as one CSV buffer (report runner and scheduled email). Stops at `maxBytes` and says so. */
export async function misCsvBuffer(
  tx: Tx,
  code: MisReportCode,
  q: MisResolvedQuery,
  maxBytes = Number.POSITIVE_INFINITY,
): Promise<{ buffer: Buffer; rowCount: number; truncated: boolean }> {
  const def = misDefinition(code);
  const parts: string[] = [csvHeaderLine(def)];
  let bytes = Buffer.byteLength(parts[0]!);
  let rowCount = 0;
  for await (const page of misRows(tx, def, q)) {
    for (const row of page) {
      const line = csvRowLine(def, row);
      bytes += Buffer.byteLength(line);
      if (bytes > maxBytes) return { buffer: Buffer.from(parts.join(''), 'utf8'), rowCount, truncated: true };
      parts.push(line);
      rowCount++;
    }
  }
  return { buffer: Buffer.from(parts.join(''), 'utf8'), rowCount, truncated: false };
}

// apps/api/src/modules/platform/imports/migration-runner.ts — written for F-02 (import of a DSA's existing data).
// Runs the rows of a CONNECTOR, APPLICATION, LENDER_CASE or OPENING_PAYABLE batch through the target's handler, which lives in the
// module that owns the records. Two modes over the same code, so the preview and the commit can never disagree about a row:
//
//   preview  checks every row and writes no record; the outcome is stored on the batch (status READY) and returned.
//   commit   checks every row again (the data may have moved since the preview) and creates each valid one inside its own
//            savepoint, so one row the database refuses costs that row only. Each created record gets an import_record_link.
//
// A row whose key (partner code, file number, lender and reference, balance reference) is already linked, by this batch or an earlier
// one, is skipped before any check: the same file imported twice changes nothing and reports nothing as an error.
// Undo goes through app.undo_import_record, which removes a record only if it is untouched and nothing refers to it.
import {
  AppError,
  IMPORT_TEMPLATES,
  freeTextNoS3,
  type ImportPreviewResponse,
  type ImportUndoResult,
  type MigrationImportHandler,
  type MigrationImportTarget,
  type MigrationRowError,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { redactSecrets } from '../../../http/redact';
import type { ApiDeps } from '../../types';

/** Columns whose content is a structured value its handler validates strictly (a mobile, an amount, a date, the partner's PAN). The
 *  S3 free-text guard would refuse a 10-digit mobile as an account-number pattern, so these are left to the handler. */
const STRUCTURED: Record<MigrationImportTarget, ReadonlySet<string>> = {
  CONNECTOR: new Set(['mobile', 'pan', 'email', 'gstin', 'connectorType']),
  APPLICATION: new Set(['customerMobile', 'requestedAmount', 'tenureMonths']),
  LENDER_CASE: new Set(['submittedOn', 'lenderReference']),
  OPENING_PAYABLE: new Set(['amount', 'asOfDate']),
};

const MAX_PREVIEW_ERRORS = 1000;

export interface MigrationRunOutcome {
  totalRows: number;
  validRows: number;
  importedRows: number;
  alreadyImportedRows: number;
  errors: MigrationRowError[];
}

export function handlerFor(
  deps: ApiDeps,
  target: MigrationImportTarget,
): MigrationImportHandler<unknown, unknown> {
  const handler = deps.migrationImportHandlers?.find((h) => h.target === target);
  if (!handler || !deps.migrationLookupPort) {
    throw AppError.of('DEPENDENCY_UNAVAILABLE', `The ${target} import is not available.`);
  }
  return handler;
}

/** The mapping of a batch, or the identity mapping when the file's headings are the template's own (no mapping step needed). */
export function effectiveMapping(
  target: MigrationImportTarget,
  stored: Record<string, string> | null | undefined,
  headers: string[],
): Record<string, string> {
  if (stored && Object.keys(stored).length > 0) return stored;
  const names = new Set(IMPORT_TEMPLATES[target].map((c) => c.name));
  return Object.fromEntries(headers.filter((h) => names.has(h)).map((h) => [h, h]));
}

/** The template's required columns that the mapping leaves out. */
export function missingRequiredColumns(
  target: MigrationImportTarget,
  mapping: Record<string, string>,
): string[] {
  const mapped = new Set(Object.values(mapping));
  return IMPORT_TEMPLATES[target].filter((c) => c.required && !mapped.has(c.name)).map((c) => c.name);
}

async function linkedKeys(
  tx: Tx,
  tenantId: string,
  entity: MigrationImportTarget,
): Promise<Map<string, string>> {
  const res = await sql<{ source_key: string; record_id: string }>`
    select source_key, record_id from import_record_link where tenant_id = ${tenantId} and entity = ${entity}`.execute(
    tx,
  );
  return new Map(res.rows.map((r) => [r.source_key, r.record_id]));
}

export async function runMigrationRows(
  tx: Tx,
  ctx: RequestContext,
  deps: ApiDeps,
  batch: { id: string; target_entity: string },
  rows: Record<string, string>[],
  mapping: Record<string, string>,
  mode: 'preview' | 'commit',
): Promise<MigrationRunOutcome> {
  const target = batch.target_entity as MigrationImportTarget;
  const handler = handlerFor(deps, target);
  const tenantId = ctx.principal.tenantId;
  const state = handler.prepare ? await handler.prepare(tx, ctx) : undefined;
  const known = await linkedKeys(tx, tenantId, target);
  const otherKeys = new Map<MigrationImportTarget, Map<string, string>>();
  const env = {
    lookup: deps.migrationLookupPort!,
    refs: {
      async resolve(entity: MigrationImportTarget, key: string) {
        if (entity === target) return known.get(key) ?? null;
        let keys = otherKeys.get(entity);
        if (!keys) {
          keys = await linkedKeys(tx, tenantId, entity);
          otherKeys.set(entity, keys);
        }
        return keys.get(key) ?? null;
      },
    },
  };

  const out: MigrationRunOutcome = {
    totalRows: rows.length,
    validRows: 0,
    importedRows: 0,
    alreadyImportedRows: 0,
    errors: [],
  };
  const seen = new Set<string>();
  const structured = STRUCTURED[target];

  for (let i = 0; i < rows.length; i++) {
    const rowNumber = i + 2; // the heading is row 1
    const raw = rows[i]!;
    const row: Record<string, string> = {};
    for (const [source, field] of Object.entries(mapping)) row[field] = String(raw[source] ?? '');

    const key = handler.sourceKey(row);
    if (key && (known.has(key) || seen.has(key))) {
      out.alreadyImportedRows++;
      continue;
    }

    // S3 guard (TEST-SECRETS): no PAN, Aadhaar, account number or written date of birth in any free-text column.
    const leak = Object.entries(row).find(
      ([field, value]) => !structured.has(field) && value && freeTextNoS3(value),
    );
    if (leak) {
      out.errors.push({
        rowNumber,
        field: leak[0],
        issue: 'SENSITIVE_DATA',
        message:
          'This column holds what looks like a PAN, Aadhaar, account number or date of birth, which is not imported.',
      });
      continue;
    }

    const checked = await handler.check(tx, ctx, row, env, state);
    if (!checked.ok) {
      const e = checked.error;
      out.errors.push({
        rowNumber,
        ...e,
        ...(e.rawValue !== undefined ? { rawValue: redactSecrets(String(e.rawValue)) } : {}),
      });
      continue;
    }
    if (!key) {
      out.errors.push({ rowNumber, issue: 'REQUIRED', message: 'The row has no key to identify it by.' });
      continue;
    }
    seen.add(key);
    out.validRows++;
    if (mode === 'preview') continue;

    await sql`SAVEPOINT import_row`.execute(tx);
    try {
      const created = await handler.create(tx, ctx, batch.id, checked.plan, state);
      await sql`
        insert into import_record_link (id, tenant_id, batch_id, entity, record_id, source_key, record_lock_version, created_by)
        values (${deps.ids.next('irl')}, ${tenantId}, ${batch.id}, ${target}, ${created.recordId}, ${key},
                ${created.lockVersion}, ${ctx.principal.id})`.execute(tx);
      await sql`RELEASE SAVEPOINT import_row`.execute(tx);
      known.set(key, created.recordId);
      out.importedRows++;
    } catch (err: unknown) {
      await sql`ROLLBACK TO SAVEPOINT import_row`.execute(tx);
      out.validRows--;
      out.errors.push({
        rowNumber,
        issue: err instanceof AppError ? err.code : 'NOT_CREATED',
        // An AppError's message is written for people; a database error is not shown, it may quote the row.
        message: err instanceof AppError ? err.message : 'The record could not be created.',
      });
    }
  }
  return out;
}

export function toPreviewResponse(
  batchId: string,
  target: MigrationImportTarget,
  outcome: MigrationRunOutcome,
  durationMs: number,
): ImportPreviewResponse {
  return {
    batchId,
    targetEntity: target,
    totalRows: outcome.totalRows,
    validRows: outcome.validRows,
    invalidRows: outcome.errors.length,
    alreadyImportedRows: outcome.alreadyImportedRows,
    errors: outcome.errors.slice(0, MAX_PREVIEW_ERRORS),
    durationMs,
  };
}

/** Undo every record of the batch that nobody has changed since: newest first, through app.undo_import_record. */
export async function undoMigrationBatch(
  tx: Tx,
  ctx: RequestContext,
  batchId: string,
): Promise<ImportUndoResult> {
  const links = await sql<{ entity: string; record_id: string }>`
    select entity, record_id from import_record_link
     where tenant_id = ${ctx.principal.tenantId} and batch_id = ${batchId}
     order by created_at desc, id desc`.execute(tx);
  const result: ImportUndoResult = { deleted: 0, changed: 0, inUse: 0, gone: 0 };
  for (const link of links.rows) {
    const res = await sql<{ outcome: string }>`
      select app.undo_import_record(${batchId}, ${link.entity}, ${link.record_id}) as outcome`.execute(tx);
    const outcome = res.rows[0]?.outcome;
    if (outcome === 'DELETED') result.deleted++;
    else if (outcome === 'CHANGED') result.changed++;
    else if (outcome === 'IN_USE') result.inUse++;
    else result.gone++;
  }
  return result;
}

// apps/api/src/modules/reporting/mis/routes.ts — P4-05 standard MIS extracts (owner: Bhushan, guest work in MOD-RPT, folder owner
// Dipanshu). API-RPT-MIS-001 GET /v1/reports/{code}/extract streams one extract as CSV.
//
// The response is written page by page inside one read transaction, so a 50,000-row extract never sits in memory and the first bytes
// leave as soon as the first page is read. The first page is read BEFORE any header goes out: a query that fails answers with the
// normal error envelope instead of a broken file. The audit record is committed in its own transaction first, so an extract that
// starts is on record even if the client hangs up half-way.
import { AppError, MisExtractQuerySchema, isMisReportCode, type MisExtractQuery } from '@dsa/contracts';
import type { Request, Response, Router } from 'express';
import { ZodError } from 'zod';
import { secondFactorSkipped } from '../../../http/mfa-switch';
import { requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import {
  auditMisExtract,
  authorizeMisExtract,
  csvHeaderLine,
  csvRowLine,
  misDefinition,
  misFilename,
  misRows,
  resolveMisQuery,
  resolveMisScope,
} from './extract';

const firstValue = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v);

export function parseMisExtractQuery(raw: Record<string, unknown>): MisExtractQuery {
  const input: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const value = firstValue(v);
    if (value !== undefined && value !== '') input[k] = value;
  }
  try {
    return MisExtractQuerySchema.parse(input);
  } catch (err) {
    if (err instanceof ZodError) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'Request validation failed',
        err.issues.map((i) => ({
          field: i.path.join('.') || (i as { keys?: string[] }).keys?.join(',') || 'query',
          issue: i.message,
        })),
      );
    }
    throw err;
  }
}

/** Waits until the socket has room again, so a slow client slows the reader instead of filling memory. */
const drained = (res: Response) =>
  new Promise<void>((resolve, reject) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', closed);
      resolve();
    };
    const closed = () => {
      res.off('drain', done);
      reject(new Error('client closed the extract download'));
    };
    res.on('drain', done);
    res.once('close', closed);
  });

export function registerMisExtractRoutes(router: Router, deps: ApiDeps): void {
  router.get('/reports/:code/extract', async (req: Request, res: Response) => {
    const ctx = requireCtx(req);
    const rawCode = String(firstValue(req.params.code) ?? '').toUpperCase();
    authorizeMisExtract(ctx);
    if (!isMisReportCode(rawCode)) throw AppError.of('NOT_FOUND', `Report ${rawCode} has no extract.`);
    // The same rule as POST /v1/exports: customer data leaves the system only after a recent second factor.
    if (!secondFactorSkipped()) deps.authz.requireStepUp(ctx, 900);

    const filters = parseMisExtractQuery(req.query as Record<string, unknown>);
    const query = resolveMisQuery(ctx.principal.tenantId, rawCode, filters, resolveMisScope(ctx), ctx.now);
    const def = misDefinition(rawCode);

    await deps.txRunner.withTenantTx(ctx, (tx) =>
      auditMisExtract(tx, ctx, deps.audit, { code: rawCode, filters, query, channel: 'DOWNLOAD' }),
    );

    try {
      await deps.txRunner.withTenantTx(ctx, async (tx) => {
        let started = false;
        const start = () => {
          res.status(200);
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${misFilename(rawCode, query)}"`);
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          // A byte-order mark, so Excel opens the file as UTF-8.
          res.write(`${String.fromCharCode(0xfeff)}${csvHeaderLine(def)}`);
          started = true;
        };
        for await (const page of misRows(tx, def, query)) {
          if (!started) start();
          let chunk = '';
          for (const row of page) chunk += csvRowLine(def, row);
          if (!res.write(chunk)) await drained(res);
        }
        if (!started) start();
      });
      res.end();
    } catch (err) {
      // Once the file has started, an error can only cut it short: never append a JSON envelope to a CSV.
      if (res.headersSent) {
        res.destroy();
        return;
      }
      throw err;
    }
  });
}

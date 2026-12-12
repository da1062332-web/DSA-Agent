// apps/api/src/modules/reconciliation/statement-mapping-router.ts — owner: Devyani (MOD-REC, P2-02).
// Registered onto the module's router by one line in router.ts, and its paths onto the registry by one line in
// openapi-paths.ts, so the two sets of routes do not share a file and three people's merges stay out of each other's.
import {
  AppError,
  LenderStatementMappingResponseSchema,
  SaveLenderStatementMappingInputSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import type { Router, Request, Response, NextFunction } from 'express';
import { z, ZodError } from 'zod';
import { requireCtx } from '../../http/request';
import type { StatementMappingService } from './statement-mapping-service';

function body<T>(schema: { parse: (v: unknown) => T }, req: Request): T {
  try {
    return schema.parse(req.body);
  } catch (err) {
    if (err instanceof ZodError) {
      const details = err.issues.map((i) => ({ field: i.path.join('.'), issue: i.message }));
      throw AppError.of('VALIDATION_ERROR', 'Request validation failed', details);
    }
    throw err;
  }
}

const param = (req: Request, name: string): string => {
  const raw = req.params[name];
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
};

/**
 * If-Match, if the caller sent one.
 *
 * Read here rather than through ifMatchVersion because this route accepts its absence: the first save of a
 * lender's mapping has no version to match. The service refuses a missing header once a mapping exists.
 */
const optionalIfMatch = (req: Request): number | null => {
  const raw = req.get('if-match')?.trim();
  const m = raw ? /^(?:W\/)?"?(\d{1,9})"?$/.exec(raw) : null;
  if (raw && !m) {
    throw AppError.of('MALFORMED_REQUEST', 'If-Match must be the current ETag.', [
      { field: 'If-Match', issue: 'MALFORMED' },
    ]);
  }
  return m ? Number(m[1]) : null;
};

const route =
  (handler: (req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (err) {
      next(err);
    }
  };

export function registerStatementMappingRoutes(router: Router, service: StatementMappingService): void {
  router.get(
    '/lenders/:lenderId/statement-mapping',
    route(async (req, res) => {
      const mapping = await service.findMapping(requireCtx(req), param(req, 'lenderId'));
      if (!mapping) {
        res.status(204).end();
        return;
      }
      res.setHeader('ETag', `"${mapping.lockVersion}"`);
      res.json(mapping);
    }),
  );

  router.put(
    '/lenders/:lenderId/statement-mapping',
    route(async (req, res) => {
      const input = body(SaveLenderStatementMappingInputSchema, req);
      const { mapping, created } = await service.saveMapping(
        requireCtx(req),
        param(req, 'lenderId'),
        input,
        optionalIfMatch(req),
      );
      res.setHeader('ETag', `"${mapping.lockVersion}"`);
      res.status(created ? 201 : 200).json(mapping);
    }),
  );
}

const TAG = 'MOD-REC Reconciliation';
const json = <T extends z.ZodTypeAny>(schema: T) => ({ 'application/json': { schema } });

export function registerStatementMappingOpenApi(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/v1/lenders/{lenderId}/statement-mapping',
    operationId: 'API-REC-020',
    summary: "API-REC-020: Read a lender's statement column mapping",
    description:
      'How this lender’s remittance statement is read: which column holds what, how it writes dates and how it ' +
      'writes a reversal. A lender with no mapping is parsed the old way, by inferring columns from the header row.',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: { params: z.object({ lenderId: z.string() }) },
    responses: {
      200: { description: 'The mapping', content: json(LenderStatementMappingResponseSchema) },
      204: { description: 'This lender has no mapping yet (no body)' },
      404: { description: 'No such lender' },
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/v1/lenders/{lenderId}/statement-mapping',
    operationId: 'API-REC-021',
    summary: "API-REC-021: Create or replace a lender's statement column mapping",
    description:
      'If-Match is required only once a mapping exists; the first save has no version to match. The map must name ' +
      'every field a statement line cannot be built without, and must not point two columns at the same field.',
    tags: [TAG],
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ lenderId: z.string() }),
      headers: z.object({ 'If-Match': z.string().optional() }),
      body: { content: json(SaveLenderStatementMappingInputSchema) },
    },
    responses: {
      200: { description: 'Replaced', content: json(LenderStatementMappingResponseSchema) },
      201: { description: 'Created', content: json(LenderStatementMappingResponseSchema) },
      400: { description: 'A mapping exists and no If-Match was sent' },
      409: { description: 'The mapping changed since the ETag was read' },
      422: { description: 'The map omits a required field, or points two columns at one field' },
    },
  });
}

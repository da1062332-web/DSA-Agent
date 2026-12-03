// apps/api/src/modules/origination/lender-cases/fees-router.ts — owner: Devyani (MOD-LNC, P4-09).
// Registered onto the module's router by one line in router.ts, so the two sets of routes do not share a file and
// three people's merges stay out of each other's way.
//
// There is no payment route here, and there never will be: a DSA must not take borrower loan money (RBI Digital
// Lending Directions). These three endpoints record what the LENDER collected.
import { AppError, CreateLenderFeeInputSchema, UpdateLenderFeeInputSchema } from '@dsa/contracts';
import type { Router, Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { ifMatchVersion, requireCtx } from '../../../http/request';
import type { LenderFeeService } from './fees-service';

function body<T>(schema: { parse: (v: unknown) => T }, req: Request): T {
  try {
    return schema.parse(req.body);
  } catch (err) {
    if (err instanceof ZodError) {
      const details = err.issues.map((i) => ({ field: i.path.join('.'), issue: i.message }));
      // Rethrown as the envelope every other route uses, rather than leaking zod's shape to the client.
      throw AppError.of('VALIDATION_ERROR', 'Request validation failed', details);
    }
    throw err;
  }
}

const id = (req: Request, name = 'id'): string => {
  const raw = req.params[name];
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
};

/** Single resources are returned bare with the lock version as their ETag (Contracts §6). */
function sent(res: Response, status: number, payload: { lockVersion: number }): void {
  res.setHeader('ETag', `"${payload.lockVersion}"`);
  res.status(status).json(payload);
}

const route =
  (handler: (req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (err) {
      next(err);
    }
  };

export function registerLenderFeeRoutes(router: Router, service: LenderFeeService): void {
  /**
   * Every fee on one case, each judged overdue against a single day.
   *
   * Returned as { data } with no `meta`: this is a bounded sub-resource of one case, a handful of rows that the card
   * shows in full, not a top-level collection anyone pages through. The post-sanction tab reads the same way.
   */
  router.get(
    '/lender-cases/:id/fees',
    route(async (req, res) => {
      const result = await service.listFees(requireCtx(req), id(req));
      res.json(result);
    }),
  );

  router.post(
    '/lender-cases/:id/fees',
    route(async (req, res) => {
      const input = body(CreateLenderFeeInputSchema, req);
      const result = await service.createFee(requireCtx(req), id(req), input);
      sent(res, 201, result);
    }),
  );

  // Nested under its case on purpose: the case is what the caller has been given, and a fee id on its own would let
  // somebody probe for fees on cases they cannot see.
  router.patch(
    '/lender-cases/:id/fees/:feeId',
    route(async (req, res) => {
      const input = body(UpdateLenderFeeInputSchema, req);
      const result = await service.updateFee(
        requireCtx(req),
        id(req),
        id(req, 'feeId'),
        input,
        ifMatchVersion(req),
      );
      sent(res, 200, result);
    }),
  );
}

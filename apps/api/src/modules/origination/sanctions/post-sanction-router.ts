// apps/api/src/modules/origination/sanctions/post-sanction-router.ts — owner: Devyani (MOD-SND, P4-10).
// Registered onto the module's router by one line in router.ts, so the two sets of routes do not share a file and
// three people's merges stay out of each other's way.
import {
  AppError,
  CreateOtcPddItemInputSchema,
  CreateSanctionConditionInputSchema,
  SaveSanctionOfferInputSchema,
  UpdateOtcPddItemInputSchema,
  UpdatePostSanctionStateInputSchema,
  UpdateSanctionConditionInputSchema,
} from '@dsa/contracts';
import type { Router, Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { ifMatchVersion, requireCtx } from '../../../http/request';
import type { PostSanctionService } from './post-sanction-service';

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

export function registerPostSanctionRoutes(router: Router, service: PostSanctionService): void {
  // The whole tab in one read: state, offer, conditions and documents, all judged overdue against one day.
  router.get(
    '/sanctions/:id/post-sanction',
    route(async (req, res) => {
      const result = await service.getPostSanction(requireCtx(req), id(req));
      res.setHeader('ETag', `"${result.state.lockVersion}"`);
      res.json(result);
    }),
  );

  router.patch(
    '/sanctions/:id/post-sanction',
    route(async (req, res) => {
      const input = body(UpdatePostSanctionStateInputSchema, req);
      const result = await service.updateState(requireCtx(req), id(req), input, ifMatchVersion(req));
      sent(res, 200, result);
    }),
  );

  router.post(
    '/sanctions/:id/conditions',
    route(async (req, res) => {
      const input = body(CreateSanctionConditionInputSchema, req);
      const result = await service.createCondition(requireCtx(req), id(req), input);
      sent(res, 201, result);
    }),
  );

  router.patch(
    '/conditions/:id',
    route(async (req, res) => {
      const input = body(UpdateSanctionConditionInputSchema, req);
      const result = await service.updateCondition(requireCtx(req), id(req), input, ifMatchVersion(req));
      sent(res, 200, result);
    }),
  );

  router.post(
    '/sanctions/:id/pdd-items',
    route(async (req, res) => {
      const input = body(CreateOtcPddItemInputSchema, req);
      const result = await service.createItem(requireCtx(req), id(req), input);
      sent(res, 201, result);
    }),
  );

  router.patch(
    '/pdd-items/:id',
    route(async (req, res) => {
      const input = body(UpdateOtcPddItemInputSchema, req);
      const result = await service.updateItem(requireCtx(req), id(req), input, ifMatchVersion(req));
      sent(res, 200, result);
    }),
  );

  // POST creates the first offer, PATCH replaces it: If-Match is required on PUT, and there is no version to
  // match before the first one exists.
  router.post(
    '/sanctions/:id/offer',
    route(async (req, res) => {
      const input = body(SaveSanctionOfferInputSchema, req);
      const result = await service.createOffer(requireCtx(req), id(req), input);
      sent(res, 201, result);
    }),
  );

  router.patch(
    '/sanctions/:id/offer',
    route(async (req, res) => {
      const input = body(SaveSanctionOfferInputSchema, req);
      const result = await service.updateOffer(requireCtx(req), id(req), input, ifMatchVersion(req));
      sent(res, 200, result);
    }),
  );
}

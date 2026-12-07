// apps/api/src/modules/crm/visits/router.ts — owner: Bhushan (task F-06, field visit planning; migration 0171).
//   POST  /v1/visit-plans                 plan a visit (Idempotency-Key)
//   GET   /v1/visit-plans?date=           the caller's day, or another person's with attendance.manage
//   GET   /v1/visit-plans/summary?date=   planned against done per person, for the people the caller manages
//   PATCH /v1/visit-plans/:id             reorder or cancel a PLANNED visit (If-Match)
//   POST  /v1/visit-plans/:id/visited     mark visited: a VISIT activity, location only with consent (If-Match, Idempotency-Key)
//   POST  /v1/visit-plans/:id/missed      mark missed with a reason and raise the follow-up task (If-Match)
import {
  AppError,
  CreateVisitPlanSchema,
  ListVisitPlansQuerySchema,
  MarkMissedSchema,
  MarkVisitedSchema,
  UpdateVisitPlanSchema,
  VisitSummaryQuerySchema,
  type RequestContext,
} from '@dsa/contracts';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import { idempotencyKey, ifMatchVersion, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { VisitPlanService } from './service';

function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'Invalid request.',
      r.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message || 'INVALID' })),
    );
  }
  return r.data;
}

export function createRouter(deps: ApiDeps, serviceOverride?: VisitPlanService): Router {
  const router = Router();
  const service = serviceOverride ?? new VisitPlanService(deps);
  const handle =
    (fn: (ctx: RequestContext, req: Request, res: Response) => Promise<void>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await fn(requireCtx(req), req, res);
      } catch (err) {
        next(err);
      }
    };

  router.post(
    '/visit-plans',
    handle(async (ctx, req, res) => {
      const { plan, isReplayed } = await service.create(
        ctx,
        parse(CreateVisitPlanSchema, req.body),
        idempotencyKey(req),
      );
      if (isReplayed) res.setHeader('Idempotent-Replayed', 'true');
      res.setHeader('ETag', `"${plan.lockVersion}"`);
      res.status(isReplayed ? 200 : 201).json(plan);
    }),
  );

  router.get(
    '/visit-plans',
    handle(async (ctx, req, res) => {
      const { data, limit } = await service.list(ctx, parse(ListVisitPlansQuerySchema, req.query));
      res.json({ data, meta: { nextCursor: null, limit } });
    }),
  );

  router.get(
    '/visit-plans/summary',
    handle(async (ctx, req, res) => {
      res.json(await service.summary(ctx, parse(VisitSummaryQuerySchema, req.query).date));
    }),
  );

  router.patch(
    '/visit-plans/:id',
    handle(async (ctx, req, res) => {
      const plan = await service.update(
        ctx,
        String(req.params.id),
        ifMatchVersion(req),
        parse(UpdateVisitPlanSchema, req.body),
      );
      res.setHeader('ETag', `"${plan.lockVersion}"`);
      res.json(plan);
    }),
  );

  router.post(
    '/visit-plans/:id/visited',
    handle(async (ctx, req, res) => {
      const { plan, isReplayed } = await service.markVisited(
        ctx,
        String(req.params.id),
        ifMatchVersion(req),
        parse(MarkVisitedSchema, req.body ?? {}),
        idempotencyKey(req),
      );
      if (isReplayed) res.setHeader('Idempotent-Replayed', 'true');
      res.setHeader('ETag', `"${plan.lockVersion}"`);
      res.json(plan);
    }),
  );

  router.post(
    '/visit-plans/:id/missed',
    handle(async (ctx, req, res) => {
      const plan = await service.markMissed(
        ctx,
        String(req.params.id),
        ifMatchVersion(req),
        parse(MarkMissedSchema, req.body),
      );
      res.setHeader('ETag', `"${plan.lockVersion}"`);
      res.json(plan);
    }),
  );

  return router;
}

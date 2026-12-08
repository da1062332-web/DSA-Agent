// apps/api/src/modules/crm/feedback/router.ts — owner: Prathamesh (task F-07, customer feedback; built by Bhushan; migration 0177).
//   GET  /v1/feedback/settings            the switch, the delay and the link address (config.manage)
//   PUT  /v1/feedback/settings            change them (config.manage; If-Match)
//   GET  /v1/feedback/report              score distribution by branch, RM, lender or month (report.read, branch scope)
//   GET  /v1/feedback-reviews             low scores with a comment, by review state (report.read, branch scope)
//   POST /v1/feedback-reviews/:id         raise as a complaint or dismiss (complaint.create; If-Match)
import {
  AppError,
  FeedbackReportQuerySchema,
  ListFeedbackReviewsQuerySchema,
  ReviewFeedbackSchema,
  UpdateFeedbackSettingsSchema,
  type RequestContext,
} from '@dsa/contracts';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import { ifMatchVersion, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import {
  feedbackReport,
  listFeedbackReviews,
  readFeedbackSettings,
  reviewFeedback,
  updateFeedbackSettings,
} from './service';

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

export function createRouter(deps: ApiDeps): Router {
  const router = Router();
  const handle =
    (fn: (ctx: RequestContext, req: Request, res: Response) => Promise<void>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await fn(requireCtx(req), req, res);
      } catch (err) {
        next(err);
      }
    };

  router.get(
    '/feedback/settings',
    handle(async (ctx, _req, res) => {
      deps.authz.requirePermission(ctx, 'config.manage');
      const s = await deps.txRunner.withTenantTx(ctx, (tx) =>
        readFeedbackSettings(tx, ctx.principal.tenantId),
      );
      res.setHeader('ETag', `"${s.version}"`);
      res.json(s);
    }),
  );

  router.put(
    '/feedback/settings',
    handle(async (ctx, req, res) => {
      deps.authz.requirePermission(ctx, 'config.manage');
      const expected = ifMatchVersion(req);
      const patch = parse(UpdateFeedbackSettingsSchema, req.body);
      const s = await deps.txRunner.withTenantTx(ctx, (tx) =>
        updateFeedbackSettings(deps, tx, ctx, patch, expected),
      );
      res.setHeader('ETag', `"${s.version}"`);
      res.json(s);
    }),
  );

  router.get(
    '/feedback/report',
    handle(async (ctx, req, res) => {
      const q = parse(FeedbackReportQuerySchema, req.query);
      res.json(await deps.txRunner.withTenantTx(ctx, (tx) => feedbackReport(tx, ctx, q)));
    }),
  );

  router.get(
    '/feedback-reviews',
    handle(async (ctx, req, res) => {
      const q = parse(ListFeedbackReviewsQuerySchema, req.query);
      res.json(await deps.txRunner.withTenantTx(ctx, (tx) => listFeedbackReviews(tx, ctx, q)));
    }),
  );

  router.post(
    '/feedback-reviews/:id',
    handle(async (ctx, req, res) => {
      const expected = ifMatchVersion(req);
      const input = parse(ReviewFeedbackSchema, req.body);
      const item = await deps.txRunner.withTenantTx(ctx, (tx) =>
        reviewFeedback(deps, tx, ctx, String(req.params.id), expected, input),
      );
      res.setHeader('ETag', `"${item.version}"`);
      res.json(item);
    }),
  );

  return router;
}

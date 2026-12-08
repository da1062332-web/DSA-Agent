// apps/api/src/modules/crm/feedback/public-router.ts — owner: Prathamesh (task F-07; built by Bhushan). The customer's one-question page,
// mounted under /public/v1 with no sign-in:
//   GET  /public/v1/feedback/:token   the DSA's name and the question, while the link is open; 410 otherwise
//   POST /public/v1/feedback/:token   the answer (score 0-10, optional comment); single use; rate limited; a honeypot gets 202
import { AppError, SubmitFeedbackSchema } from '@dsa/contracts';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { rateLimit } from '../../../http/rate-limit';
import type { ApiDeps } from '../../types';
import { feedbackLinkSigner } from './link';
import { publicFeedbackView, submitFeedback, systemCtx } from './service';

export function createPublicFeedbackRouter(deps: ApiDeps): Router {
  const router = express.Router();
  const limiter = rateLimit({ perMinute: 20 });
  const wrap =
    (fn: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) =>
      fn(req, res).catch(next);
  const claimsOf = (req: Request) => {
    const token = String(req.params.token);
    // The key is read per request, not when the app is built, so a server without HMAC_SECRET still starts (the link then fails closed).
    const claims = feedbackLinkSigner().verify(token, Math.floor(Date.now() / 1000));
    // A bad signature and an expired link get the same answer as an unknown one.
    if (!claims) throw AppError.of('LINK_EXPIRED', 'This link is invalid or has expired.');
    return { token, claims };
  };

  router.get(
    '/feedback/:token',
    limiter,
    wrap(async (req, res) => {
      const { token, claims } = claimsOf(req);
      const ctx = systemCtx(claims.t, req.correlationId);
      const view = await deps.txRunner.withTenantTx(ctx, (tx) =>
        publicFeedbackView(tx, claims.t, claims.r, token, ctx.now),
      );
      res.set('Cache-Control', 'no-store');
      res.json(view);
    }),
  );

  router.post(
    '/feedback/:token',
    limiter,
    wrap(async (req, res) => {
      const parsed = SubmitFeedbackSchema.safeParse(req.body);
      if (!parsed.success) {
        if (parsed.error.issues.some((i) => i.path[0] === 'website')) {
          res.status(202).json({ status: 'RECEIVED' });
          return;
        }
        throw AppError.of(
          'VALIDATION_ERROR',
          'Invalid request.',
          parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message || 'INVALID' })),
        );
      }
      const { token, claims } = claimsOf(req);
      const ctx = systemCtx(claims.t, req.correlationId);
      await deps.txRunner.withTenantTx(ctx, (tx) =>
        submitFeedback(deps, tx, ctx, claims.r, token, parsed.data),
      );
      res.set('Cache-Control', 'no-store');
      res.status(201).json({ status: 'RECEIVED' });
    }),
  );

  return router;
}

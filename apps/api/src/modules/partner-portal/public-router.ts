// apps/api/src/modules/partner-portal/public-router.ts — owner: Bhushan (task F-09; migration 0172). The unauthenticated sign-up behind an
// invite link, mounted under /public/v1:
//   GET  /public/v1/partner-signups/:token   the DSA's name and the agreement version, while the link is open; 404 otherwise
//   POST /public/v1/partner-signups          the form; the token is in the body; rate limited; a honeypot gets the same answer as a real one
import { AppError, SubmitPartnerSignupSchema } from '@dsa/contracts';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { rateLimit } from '../../http/rate-limit';
import type { ApiDeps } from '../types';
import { PartnerSignupService } from './signup-service';

export function createPublicPartnerSignupRouter(
  deps: ApiDeps,
  serviceOverride?: PartnerSignupService,
): Router {
  const router = express.Router();
  const service = serviceOverride ?? new PartnerSignupService(deps);
  // A person fills this in a few times at most.
  const limiter = rateLimit({ perMinute: 10 });
  const wrap =
    (fn: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) =>
      fn(req, res).catch(next);

  router.get(
    '/partner-signups/:token',
    limiter,
    wrap(async (req, res) => {
      res.json(await service.inviteInfo(String(req.params.token)));
    }),
  );

  router.post(
    '/partner-signups',
    limiter,
    wrap(async (req, res) => {
      const parsed = SubmitPartnerSignupSchema.safeParse(req.body);
      if (!parsed.success) {
        // A filled honeypot gets the same answer as a real submission, so a bot learns nothing.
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
      const out = await service.submit(parsed.data);
      // The partner gets a reference, never the internal record.
      res.status(201).json({ status: 'RECEIVED', reference: out.reference });
    }),
  );
  return router;
}

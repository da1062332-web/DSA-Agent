// apps/api/src/modules/partner-portal/router.ts — owner: Bhushan (task F-09; migration 0172).
//   GET /v1/partner-portal/settings   the owner's switch and sections (partner_portal.manage or connector.manage)
//   PUT /v1/partner-portal/settings   change them (partner_portal.manage: the DSA owner; If-Match)
//   POST /v1/partner-invites          send a partner a single-use sign-up link (connector.manage; Idempotency-Key)
//   GET  /v1/partner-signups          the sign-up queue, mobile and e-mail masked (partner_signup.approve or connector.manage)
//   GET  /v1/partner-signups/:id      one sign-up in full, for the callback before approving
//   POST /v1/partner-signups/:id/approval   approve (creates the connector and its portal login) or reject with a reason (If-Match, Idempotency-Key)
import {
  AppError,
  CreatePartnerInviteSchema,
  DecidePartnerSignupSchema,
  ListPartnerSignupsQuerySchema,
  UpdatePartnerPortalSettingsSchema,
  type RequestContext,
} from '@dsa/contracts';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import { idempotencyKey, ifMatchVersion, requireCtx, sendResource } from '../../http/request';
import type { ApiDeps } from '../types';
import { PartnerPortalSettingsService } from './settings-service';
import { PartnerSignupService } from './signup-service';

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

export function createRouter(
  deps: ApiDeps,
  settingsOverride?: PartnerPortalSettingsService,
  signupOverride?: PartnerSignupService,
): Router {
  const router = Router();
  const settings = settingsOverride ?? new PartnerPortalSettingsService(deps);
  const signups = signupOverride ?? new PartnerSignupService(deps);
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
    '/partner-portal/settings',
    handle(async (ctx, _req, res) => {
      const out = await settings.get(ctx);
      res.setHeader('ETag', `"${out.lockVersion}"`);
      res.json(out);
    }),
  );

  router.put(
    '/partner-portal/settings',
    handle(async (ctx, req, res) => {
      const out = await settings.update(
        ctx,
        ifMatchVersion(req),
        parse(UpdatePartnerPortalSettingsSchema, req.body),
      );
      res.setHeader('ETag', `"${out.lockVersion}"`);
      res.json(out);
    }),
  );

  router.post(
    '/partner-invites',
    handle(async (ctx, req, res) => {
      const out = await signups.createInvite(
        ctx,
        parse(CreatePartnerInviteSchema, req.body ?? {}),
        idempotencyKey(req),
      );
      sendResource(res, 201, out.invite, out.replayed);
    }),
  );

  router.get(
    '/partner-signups',
    handle(async (ctx, req, res) => {
      res.json(await signups.list(ctx, parse(ListPartnerSignupsQuerySchema, req.query)));
    }),
  );

  router.get(
    '/partner-signups/:id',
    handle(async (ctx, req, res) => {
      const out = await signups.get(ctx, String(req.params.id));
      sendResource(res, 200, out);
    }),
  );

  router.post(
    '/partner-signups/:id/approval',
    handle(async (ctx, req, res) => {
      const out = await signups.decide(
        ctx,
        String(req.params.id),
        ifMatchVersion(req),
        parse(DecidePartnerSignupSchema, req.body),
        idempotencyKey(req),
      );
      sendResource(res, 200, out.signup, out.replayed);
    }),
  );

  return router;
}

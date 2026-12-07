// apps/api/src/modules/partner-portal/router.ts — owner: Bhushan (task F-09; migration 0172).
//   GET /v1/partner-portal/settings   the owner's switch and sections (partner_portal.manage or connector.manage)
//   PUT /v1/partner-portal/settings   change them (partner_portal.manage: the DSA owner; If-Match)
import { AppError, UpdatePartnerPortalSettingsSchema, type RequestContext } from '@dsa/contracts';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import { ifMatchVersion, requireCtx } from '../../http/request';
import type { ApiDeps } from '../types';
import { PartnerPortalSettingsService } from './settings-service';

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

export function createRouter(deps: ApiDeps, settingsOverride?: PartnerPortalSettingsService): Router {
  const router = Router();
  const settings = settingsOverride ?? new PartnerPortalSettingsService(deps);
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

  return router;
}

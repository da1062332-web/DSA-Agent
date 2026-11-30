// apps/api/src/modules/crm/messaging/drip-router.ts — owner: Prathamesh (P4-08, messaging lane)
// Drip campaigns, mounted by the messaging router under /v1:
//   POST   /drip-campaigns                      create a draft campaign (Idempotency-Key)
//   GET    /drip-campaigns                      list (status filter, cursor pagination)
//   GET    /drip-campaigns/:id                  one campaign with its steps and how many enrolments are running (ETag)
//   PATCH  /drip-campaigns/:id                  change it (If-Match): steps only while DRAFT; name and stop switches while DRAFT or PAUSED
//   POST   /drip-campaigns/:id/activation       start it (If-Match)
//   POST   /drip-campaigns/:id/pause            stop it and every running enrolment (If-Match)
//   GET    /drip-campaigns/:id/enrolments       who is in it, and why a finished enrolment stopped
// A campaign of another tenant is a 404; message_template.manage changes, message.send or message_template.manage reads (403 otherwise).
import {
  AppError,
  CreateDripCampaignSchema,
  ListDripCampaignsQuerySchema,
  ListDripEnrolmentsQuerySchema,
  UpdateDripCampaignSchema,
  type DripCampaign,
} from '@dsa/contracts';
import { Router, type Response } from 'express';
import { idempotencyKey, ifMatchVersion, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { DripService } from './drip-service';

const sendCampaign = (res: Response, status: number, campaign: DripCampaign): void => {
  res.set('ETag', `"${campaign.lockVersion}"`);
  res.status(status).json(campaign);
};

export function createDripRouter(deps: ApiDeps, serviceOverride?: DripService): Router {
  const router = Router();
  // Built on the first request, so a deployment without the audit and outbox services still starts, and refuses these routes (503).
  let built: DripService | undefined = serviceOverride;
  const svc = (): DripService => {
    if (!built) {
      const audit = deps.audit;
      const outbox = deps.outboxPort;
      if (!audit || !outbox) {
        // Fail closed rather than change a campaign without its audit and outbox record.
        throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Drip campaigns need the audit and outbox services');
      }
      built = new DripService({ txRunner: deps.txRunner, audit, outbox });
    }
    return built;
  };

  router.post('/drip-campaigns', async (req, res, next) => {
    try {
      const ctx = requireCtx(req);
      const key = idempotencyKey(req);
      const input = CreateDripCampaignSchema.parse(req.body);
      const { campaign, replayed } = await svc().create(ctx, input, key);
      if (replayed) res.set('Idempotent-Replayed', 'true');
      sendCampaign(res, replayed ? 200 : 201, campaign);
    } catch (err) {
      next(err);
    }
  });

  router.get('/drip-campaigns', async (req, res, next) => {
    try {
      const ctx = requireCtx(req);
      res.status(200).json(await svc().list(ctx, ListDripCampaignsQuerySchema.parse(req.query)));
    } catch (err) {
      next(err);
    }
  });

  router.get('/drip-campaigns/:id', async (req, res, next) => {
    try {
      sendCampaign(res, 200, await svc().get(requireCtx(req), String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/drip-campaigns/:id', async (req, res, next) => {
    try {
      const ctx = requireCtx(req);
      const version = ifMatchVersion(req);
      const input = UpdateDripCampaignSchema.parse(req.body);
      sendCampaign(res, 200, await svc().update(ctx, String(req.params.id), input, version));
    } catch (err) {
      next(err);
    }
  });

  router.post('/drip-campaigns/:id/activation', async (req, res, next) => {
    try {
      const ctx = requireCtx(req);
      sendCampaign(res, 200, await svc().activate(ctx, String(req.params.id), ifMatchVersion(req)));
    } catch (err) {
      next(err);
    }
  });

  router.post('/drip-campaigns/:id/pause', async (req, res, next) => {
    try {
      const ctx = requireCtx(req);
      sendCampaign(res, 200, await svc().pause(ctx, String(req.params.id), ifMatchVersion(req)));
    } catch (err) {
      next(err);
    }
  });

  router.get('/drip-campaigns/:id/enrolments', async (req, res, next) => {
    try {
      const ctx = requireCtx(req);
      const query = ListDripEnrolmentsQuerySchema.parse(req.query);
      res.status(200).json(await svc().listEnrolments(ctx, String(req.params.id), query));
    } catch (err) {
      next(err);
    }
  });

  return router;
}

// apps/api/src/modules/crm/activities/telephony/routes.ts — owner: Bhushan (task P4-14). Mounted by the activities router (/v1) and by app.ts
// (/public/v1):
//   API-TEL-001 POST /v1/telephony/calls                        telephony.call; Idempotency-Key. Bridges the agent and the customer.
//   API-TEL-004 GET  /v1/telephony/calls?subjectType&subjectId  the subject's read permission. The call log.
//   API-TEL-005 GET  /v1/telephony/calls/{id}                   the subject's read permission. Live status (the screen polls it).
//   API-TEL-003 GET  /v1/telephony/calls/{id}/recording-link    call_recording.read. A link that opens the recording for five minutes.
//   API-TEL-006 GET  /v1/telephony/agent-numbers                settings.manage. Settings > Telephony.
//   API-TEL-007 PUT  /v1/telephony/agent-numbers/{userId}       settings.manage; If-Match ("0" for a new mapping).
//   API-TEL-008 GET  /v1/telephony/agent-numbers/me             telephony.call. The phone the Call button rings, masked.
//   API-TEL-002 POST /public/v1/telephony/callbacks/{connectionId}  (and GET: Exotel's passthru applet calls with GET) the provider's signed
//                                                                   callback; 401 when it does not verify.
//               GET  /public/v1/telephony/recordings/{token}    the recording, while the link is open; 404 otherwise.
import {
  AppError,
  ListCallsQuerySchema,
  PutAgentNumberRequestSchema,
  StartCallRequestSchema,
} from '@dsa/contracts';
import express, { type Request, type Router } from 'express';
import { idempotencyKey, ifMatchVersion, requireCtx } from '../../../../http/request';
import { rateLimit } from '../../../../http/rate-limit';
import type { ApiDeps } from '../../../types';
import { TelephonyService } from './service';

const parse = <T>(
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: Array<{ path: PropertyKey[]; code: string }> } };
  },
  v: unknown,
): T => {
  const r = schema.safeParse(v);
  if (!r.success)
    throw AppError.of(
      'VALIDATION_ERROR',
      'The request is not valid.',
      r.error.issues.map((i) => ({ field: i.path.map(String).join('.') || 'body', issue: i.code })),
    );
  return r.data;
};

const ID = /^[A-Za-z0-9_-]{3,80}$/;
const param = (req: Request, name: string) => {
  const v = String(req.params[name] ?? '');
  if (!ID.test(v)) throw AppError.of('NOT_FOUND', 'Not found.');
  return v;
};

export function registerTelephonyRoutes(router: Router, deps: ApiDeps): void {
  const service = new TelephonyService(deps);

  router.post('/telephony/calls', async (req, res) => {
    const ctx = requireCtx(req);
    const key = idempotencyKey(req);
    const input = parse(StartCallRequestSchema, req.body);
    const { call, replayed } = await service.startCall(ctx, input, key);
    res.set('ETag', `"${call.lockVersion}"`);
    if (replayed) res.set('Idempotent-Replayed', 'true');
    res.status(replayed ? 200 : 201).json(call);
  });

  router.get('/telephony/calls', async (req, res) => {
    const ctx = requireCtx(req);
    const q = parse(ListCallsQuerySchema, req.query);
    res.json(await service.listCalls(ctx, q.subjectType, q.subjectId, q.limit));
  });

  router.get('/telephony/calls/:id', async (req, res) => {
    const call = await service.getCall(requireCtx(req), param(req, 'id'));
    res.set('ETag', `"${call.lockVersion}"`).set('Cache-Control', 'no-store').json(call);
  });

  router.get('/telephony/calls/:id/recording-link', async (req, res) => {
    const link = await service.recordingLink(requireCtx(req), param(req, 'id'), '');
    res.set('Cache-Control', 'no-store').json(link);
  });

  router.get('/telephony/agent-numbers', async (req, res) => {
    res.json(await service.listAgentNumbers(requireCtx(req)));
  });

  router.get('/telephony/agent-numbers/me', async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await service.myAgentNumber(requireCtx(req)));
  });

  router.put('/telephony/agent-numbers/:userId', async (req, res) => {
    const ctx = requireCtx(req);
    const version = ifMatchVersion(req);
    const input = parse(PutAgentNumberRequestSchema, req.body);
    const dto = await service.putAgentNumber(ctx, param(req, 'userId'), input, version);
    res.set('ETag', `"${dto.lockVersion}"`).json(dto);
  });
}

/** The provider's callbacks and the recording links, under /public/v1 (whose JSON parser keeps the raw body for signatures). */
export function createPublicTelephonyRouter(deps: ApiDeps, opts: { perMinute?: number } = {}): Router {
  const router = express.Router();
  const service = new TelephonyService(deps);
  const limiter = rateLimit({ perMinute: opts.perMinute ?? 600 });
  // Exotel posts status callbacks as JSON (StatusCallbackContentType) and calls the passthru applet with GET; a form body is accepted too.
  const form = express.urlencoded({ extended: false, limit: '64kb' });

  const callback = async (req: Request, res: express.Response) => {
    const connectionId = String(req.params.connectionId ?? '');
    const query = Object.fromEntries(
      Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' ? v : undefined]),
    ) as Record<string, string | undefined>;
    const headers = Object.fromEntries(
      ['x-telephony-timestamp', 'x-telephony-signature'].map((h) => [h, req.get(h) ?? undefined]),
    ) as Record<string, string | undefined>;
    const rawBody =
      (req as unknown as { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const result = await service.applyCallback(connectionId, {
      query,
      headers,
      rawBody,
      body: req.body ?? {},
      nowSeconds: Date.now() / 1000,
    });
    res.status(200).json(result);
  };
  router.post('/telephony/callbacks/:connectionId', limiter, form, callback);
  router.get('/telephony/callbacks/:connectionId', limiter, callback);

  router.get('/telephony/recordings/:token', limiter, async (req, res) => {
    const file = await service.openRecording(String(req.params.token ?? ''));
    if (!file) throw AppError.of('NOT_FOUND', 'The recording link has expired or does not exist.');
    res
      .set('Content-Type', file.contentType)
      .set('Cache-Control', 'no-store')
      .set('X-Content-Type-Options', 'nosniff')
      .set('Content-Disposition', 'inline; filename="call-recording"')
      .send(file.body);
  });
  return router;
}

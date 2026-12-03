// apps/api/src/modules/integrations/fraud/routes.ts — owner: Prathamesh (P4-16). The fraud and risk check of an application, and the negative list.
//   API-FRD-001 GET  /v1/applications/{id}/fraud-check                        fraud.read: the latest check (404 when none has been run)
//   API-FRD-002 GET  /v1/applications/{id}/fraud-checks                       fraud.read: the history, newest first
//   API-FRD-003 POST /v1/applications/{id}/fraud-checks                       fraud.read; Idempotency-Key: run (or run again) the check
//   API-FRD-004 POST /v1/applications/{id}/fraud-checks/{checkId}/override    fraud.override; If-Match; Idempotency-Key: a reason is required
//   API-FRD-005 GET  /v1/fraud/negative-list                                  fraud.read
//   API-FRD-006 POST /v1/fraud/negative-list                                  fraud.override; Idempotency-Key
//   API-FRD-007 POST /v1/fraud/negative-list/{id}/deactivate                  fraud.override; If-Match; Idempotency-Key; a reason is required
// The application and its record scope are decided by the kernel through FraudSubjectPort (another tenant's application and one out of scope are 404, one in
// scope without the code is 403). A check is written with its audit event and its outbox event in the same transaction. A mobile number, an e-mail address or
// a PAN typed to add an entry is turned into a keyed hash here, before the idempotency record is made, so the record holds the hash and never the value.
import {
  CreateNegativeListEntrySchema,
  DeactivateNegativeListEntrySchema,
  FraudCheckListQuerySchema,
  NegativeListQuerySchema,
  OverrideFraudCheckSchema,
  RunFraudCheckSchema,
  AppError,
  type FraudCheckResource,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { idempotencyKey, ifMatchVersion, requireCtx, sendResource } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { negativeListKey } from './keys';
import {
  addNegativeEntry,
  deactivateNegativeEntry,
  fraudDeps,
  overrideFraudCheck,
  runFraudCheck,
} from './service';
import { latestCheck, listChecks, listEntries, toCheckResource, toEntryResource } from './store';

export function registerFraudRoutes(router: Router, deps: ApiDeps): void {
  const subjects = () => {
    if (!deps.fraudSubjectPort)
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The fraud check is not available on this server.');
    return deps.fraudSubjectPort;
  };

  // ---- API-FRD-001 -------------------------------------------------------------------------------------------------------------
  router.get('/applications/:id/fraud-check', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'fraud.read');
    const applicationId = String(req.params.id);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const subject = await subjects().getSubject(tx, ctx, applicationId, 'fraud.read');
      const row = await latestCheck(tx, ctx.principal.tenantId as string, subject.applicationId);
      if (!row) throw AppError.of('NOT_FOUND', 'No fraud check has been run for this application.');
      return toCheckResource(row);
    });
    sendResource(res, 200, body);
  });

  // ---- API-FRD-002 -------------------------------------------------------------------------------------------------------------
  router.get('/applications/:id/fraud-checks', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'fraud.read');
    const query = FraudCheckListQuerySchema.parse(req.query);
    const applicationId = String(req.params.id);
    const page = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const subject = await subjects().getSubject(tx, ctx, applicationId, 'fraud.read');
      return listChecks(
        tx,
        ctx.principal.tenantId as string,
        subject.applicationId,
        query.limit,
        query.cursor,
      );
    });
    res.json({
      data: page.rows.map(toCheckResource),
      meta: { nextCursor: page.nextCursor, limit: query.limit },
    });
  });

  // ---- API-FRD-003 -------------------------------------------------------------------------------------------------------------
  router.post('/applications/:id/fraud-checks', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'fraud.read');
    const key = idempotencyKey(req);
    RunFraudCheckSchema.parse(req.body ?? {});
    const service = fraudDeps(deps);
    const applicationId = String(req.params.id);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/applications/${applicationId}/fraud-checks`, body: {} },
        async () => {
          const { row } = await runFraudCheck(service, tx, ctx, { applicationId, trigger: 'MANUAL' });
          return { status: 201, body: toCheckResource(row), resourceRef: row.id };
        },
      ),
    );
    sendResource(res, result.status, result.body as FraudCheckResource, result.replayed);
  });

  // ---- API-FRD-004 -------------------------------------------------------------------------------------------------------------
  router.post('/applications/:id/fraud-checks/:checkId/override', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'fraud.override');
    const key = idempotencyKey(req);
    const version = ifMatchVersion(req);
    const input = OverrideFraudCheckSchema.parse(req.body);
    const service = fraudDeps(deps);
    const applicationId = String(req.params.id);
    const checkId = String(req.params.checkId);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        {
          key,
          method: 'POST',
          path: `/v1/applications/${applicationId}/fraud-checks/${checkId}/override`,
          body: { reason: input.reason, version },
        },
        async () => {
          const { row, holdReleased } = await overrideFraudCheck(service, tx, ctx, {
            applicationId,
            checkId,
            version,
            reason: input.reason,
          });
          return { status: 200, body: { ...toCheckResource(row), holdReleased }, resourceRef: row.id };
        },
      ),
    );
    sendResource(res, result.status, result.body as FraudCheckResource, result.replayed);
  });

  // ---- API-FRD-005 -------------------------------------------------------------------------------------------------------------
  router.get('/fraud/negative-list', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'fraud.read');
    const query = NegativeListQuerySchema.parse(req.query);
    const page = await deps.txRunner.withTenantTx(ctx, (tx) =>
      listEntries(tx, ctx.principal.tenantId as string, query),
    );
    res.json({
      data: page.rows.map(toEntryResource),
      meta: { nextCursor: page.nextCursor, limit: query.limit },
    });
  });

  // ---- API-FRD-006 -------------------------------------------------------------------------------------------------------------
  router.post('/fraud/negative-list', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'fraud.override');
    const key = idempotencyKey(req);
    const input = CreateNegativeListEntrySchema.parse(req.body);
    const service = fraudDeps(deps);
    // The value becomes a keyed hash and a masked form here. The idempotency record holds the hash, never the mobile number, e-mail address or PAN.
    const made = negativeListKey(ctx.principal.tenantId as string, input.kind, input.value);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        {
          key,
          method: 'POST',
          path: '/v1/fraud/negative-list',
          body: { kind: input.kind, key: made.key.toString('hex'), reason: input.reason },
        },
        async () => {
          const { row, created } = await addNegativeEntry(service, tx, ctx, input, made);
          return { status: created ? 201 : 200, body: toEntryResource(row), resourceRef: row.id };
        },
      ),
    );
    sendResource(res, result.status, result.body as { version?: number }, result.replayed);
  });

  // ---- API-FRD-007 -------------------------------------------------------------------------------------------------------------
  router.post('/fraud/negative-list/:id/deactivate', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'fraud.override');
    const key = idempotencyKey(req);
    const version = ifMatchVersion(req);
    const input = DeactivateNegativeListEntrySchema.parse(req.body);
    const id = String(req.params.id);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        {
          key,
          method: 'POST',
          path: `/v1/fraud/negative-list/${id}/deactivate`,
          body: { reason: input.reason, version },
        },
        async () => {
          const row = await deactivateNegativeEntry(deps, tx, ctx, { id, version, reason: input.reason });
          return { status: 200, body: toEntryResource(row), resourceRef: row.id };
        },
      ),
    );
    sendResource(res, result.status, result.body as { version?: number }, result.replayed);
  });
}

// apps/api/src/modules/integrations/lender-api/routes.ts — owner: Prathamesh (P4-11). The lender API connection, for the people who set it up, and the
// case's view of it.
//   API-LAC-001 GET  /v1/lenders/{id}/api-connection        integration.read (or integration.manage)
//   API-LAC-002 PUT  /v1/lenders/{id}/api-connection        integration.manage; If-Match when the connection already exists
//   API-LAC-003 POST /v1/lenders/{id}/api-connection/test   integration.manage; Idempotency-Key
//   API-LAC-004 GET  /v1/lender-cases/{id}/api-status       lender_case.read, with the case's branch scope
//   API-LAC-005 POST /v1/lender-cases/{id}/api-push         lender_case.submit; Idempotency-Key; pushes a submitted case again
// A connection is per lender and environment. Nothing secret is ever accepted or returned: the credentials are a vault reference that must be this
// tenant's own, and the webhook is verified with a secret that stays in the vault. Audit events are written in the transaction of the change.
import {
  AppError,
  PutLenderApiConnectionSchema,
  STANDARD_CAPABILITY_DESCRIPTORS,
  type LenderApiConnectionResource,
  type LenderCaseApiStatus,
  type PermissionCode,
  type RequestContext,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import crypto from 'node:crypto';
import type { Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, ifMatchVersion, requireCtx, sendResource } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { findLenderConnection, toResource } from './connection-store';
import { bookPush } from './push';
import { ensurePollScheduled } from './poll';

const KNOWN_PROVIDERS = new Set(
  STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === 'LENDER.CASE_STATUS')?.supportedProviders ??
    [],
);

const can = (ctx: RequestContext, code: PermissionCode) => ctx.principal.grants.some((g) => g.code === code);

/** Reads need integration.read, and whoever may manage may read. */
function requireRead(deps: ApiDeps, ctx: RequestContext): void {
  if (can(ctx, 'integration.manage')) return;
  deps.authz.requirePermission(ctx, 'integration.read');
}

const invalid = (field: string, issue: string, message: string) =>
  AppError.of('VALIDATION_ERROR', message, [{ field, issue }]);

export function registerLenderApiRoutes(router: Router, deps: ApiDeps): void {
  const lenderExists = async (
    tx: Parameters<typeof findLenderConnection>[0],
    tenantId: string,
    lenderId: string,
  ) => {
    const r = await sql<{
      id: string;
    }>`select id from lender where tenant_id = ${tenantId} and id = ${lenderId}`.execute(tx);
    if (!r.rows[0]) throw AppError.of('NOT_FOUND', 'Banking partner not found.');
  };

  // ---- API-LAC-001 -------------------------------------------------------------------------------------------------------------
  router.get('/lenders/:id/api-connection', async (req, res) => {
    const ctx = requireCtx(req);
    requireRead(deps, ctx);
    const tenantId = ctx.principal.tenantId as string;
    const environment =
      req.query.environment === 'PRODUCTION' || req.query.environment === 'SANDBOX'
        ? req.query.environment
        : undefined;
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await lenderExists(tx, tenantId, String(req.params.id));
      const row = await findLenderConnection(tx, tenantId, String(req.params.id), environment);
      return row ? toResource(row) : null;
    });
    // No connection yet is the usual state of a partner, not a failure. Another firm's partner is still 404.
    if (!body) {
      res.status(204).end();
      return;
    }
    sendResource(res, 200, body);
  });

  // ---- API-LAC-002 -------------------------------------------------------------------------------------------------------------
  router.put('/lenders/:id/api-connection', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'integration.manage');
    const input = PutLenderApiConnectionSchema.parse(req.body);
    const tenantId = ctx.principal.tenantId as string;
    const lenderId = String(req.params.id);

    // Rules that need no database.
    if (!KNOWN_PROVIDERS.has(input.provider)) {
      throw invalid(
        'provider',
        'UNKNOWN_PROVIDER',
        `The provider must be one of ${[...KNOWN_PROVIDERS].join(', ')}.`,
      );
    }
    if (input.provider === 'MOCK' && input.environment === 'PRODUCTION') {
      throw invalid(
        'provider',
        'MOCK_NOT_ALLOWED_IN_PRODUCTION',
        'A simulated provider cannot be used for a production connection.',
      );
    }
    // One tenant's credentials are never used for another, and a sandbox credential never serves production.
    if (!input.credentialsRef.startsWith(`vault://tenants/${tenantId}/${input.environment.toLowerCase()}/`)) {
      throw invalid(
        'credentialsRef',
        'NOT_THIS_TENANTS_REFERENCE',
        `The credential reference must be this organisation's own, in the ${input.environment.toLowerCase()} area of the vault.`,
      );
    }
    if (input.active && input.provider !== 'MOCK' && !input.config.apiEndpoint) {
      throw invalid(
        'config.apiEndpoint',
        'REQUIRED',
        'An active connection needs the banking partner API endpoint.',
      );
    }

    const result = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await lenderExists(tx, tenantId, lenderId);
      const existing = await findLenderConnection(tx, tenantId, lenderId, input.environment);
      let row = existing;
      if (existing) {
        const expected = ifMatchVersion(req);
        if (existing.lock_version !== expected) {
          throw AppError.of(
            'VERSION_CONFLICT',
            `Version conflict: expected ${existing.lock_version}, got ${expected}.`,
          );
        }
        await sql`
          update lender_api_connection
             set provider = ${input.provider}, credentials_ref = ${input.credentialsRef}, config = ${JSON.stringify(input.config)}::jsonb,
                 status_map = ${JSON.stringify(input.statusMap)}::jsonb, active = ${input.active}, updated_by = ${ctx.principal.id}
           where tenant_id = ${tenantId} and id = ${existing.id}`.execute(tx);
      } else {
        const id = deps.ids.next('lac');
        await sql`
          insert into lender_api_connection (id, tenant_id, lender_id, provider, environment, credentials_ref, config, status_map, webhook_path_id,
                                             active, created_by, updated_by)
          values (${id}, ${tenantId}, ${lenderId}, ${input.provider}, ${input.environment}, ${input.credentialsRef}, ${JSON.stringify(input.config)}::jsonb,
                  ${JSON.stringify(input.statusMap)}::jsonb, ${`lw_${crypto.randomBytes(24).toString('base64url')}`}, ${input.active},
                  ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
      }
      row = await findLenderConnection(tx, tenantId, lenderId, input.environment);
      await deps.audit.record(tx, ctx, {
        action: 'lender_api.connection_saved',
        entityType: 'LENDER',
        entityId: lenderId,
        after: {
          connectionId: row!.id,
          environment: input.environment,
          provider: input.provider,
          active: input.active,
          statusWords: Object.keys(input.statusMap).length,
          created: !existing,
        },
        permissionUsed: 'integration.manage',
      });
      // A connection that is switched on starts being asked about its open cases.
      if (input.active) await ensurePollScheduled(deps, tx, tenantId);
      return { status: existing ? 200 : 201, body: toResource(row!) };
    });
    sendResource(res, result.status, result.body);
  });

  // ---- API-LAC-003 -------------------------------------------------------------------------------------------------------------
  router.post('/lenders/:id/api-connection/test', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'integration.manage');
    const key = idempotencyKey(req);
    const tenantId = ctx.principal.tenantId as string;
    const lenderId = String(req.params.id);
    const port = deps.lenderApiPort;
    if (!port)
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The banking partner API connector is not available.');
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/lenders/${lenderId}/api-connection/test`, body: {} },
        async () => {
          await lenderExists(tx, tenantId, lenderId);
          if (!(await findLenderConnection(tx, tenantId, lenderId))) {
            throw AppError.of('NOT_FOUND', 'This banking partner has no API connection.');
          }
          const outcome = await port.test(tx, ctx, lenderId);
          return {
            status: 200,
            body: { ...outcome, checkedAt: ctx.now.toISOString() },
            resourceRef: lenderId,
          };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // ---- API-LAC-004 -------------------------------------------------------------------------------------------------------------
  router.get('/lender-cases/:id/api-status', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'lender_case.read');
    const cases = deps.lenderCaseApiPort;
    if (!cases)
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The banking partner cases module is not available.');
    const tenantId = ctx.principal.tenantId as string;
    const body = await deps.txRunner.withTenantTx(ctx, async (tx): Promise<LenderCaseApiStatus> => {
      const snapshot = await cases.getInScope(tx, ctx, String(req.params.id));
      const row = await findLenderConnection(tx, tenantId, snapshot.lenderId);
      return {
        connected: !!row && row.active,
        provider: row?.provider ?? null,
        environment: row?.environment ?? null,
        lastSyncAt: row?.last_sync_at ? new Date(row.last_sync_at).toISOString() : null,
        lastSyncOutcome: row?.last_sync_outcome ?? null,
        statusSource: snapshot.statusSource,
        lastStatusAt: snapshot.lastStatusAt ? snapshot.lastStatusAt.toISOString() : null,
        status: snapshot.status,
      };
    });
    res.json(body);
  });

  // ---- API-LAC-005 -------------------------------------------------------------------------------------------------------------
  router.post('/lender-cases/:id/api-push', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'lender_case.submit');
    const key = idempotencyKey(req);
    const cases = deps.lenderCaseApiPort;
    const lenderApi = deps.lenderApiPort;
    if (!cases || !lenderApi)
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The banking partner API connector is not available.');
    const caseId = String(req.params.id);
    const tenantId = ctx.principal.tenantId as string;
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/lender-cases/${caseId}/api-push`, body: {} },
        async () => {
          const snapshot = await cases.getInScope(tx, ctx, caseId);
          if (snapshot.status !== 'SUBMITTED' || snapshot.submissionChannel !== 'API') {
            throw AppError.of(
              'INVALID_STATE',
              'Only a case submitted by the API channel and still SUBMITTED can be pushed again.',
            );
          }
          if (snapshot.lenderReference) {
            throw AppError.of(
              'INVALID_STATE',
              'The banking partner has already taken this case: it carries the banking partner reference.',
            );
          }
          if (!(await lenderApi.isConfigured(tx, ctx, snapshot.lenderId))) {
            throw AppError.of(
              'DEPENDENCY_UNAVAILABLE',
              'The banking partner has no active API connection here.',
            );
          }
          const booked = await bookPush(deps, tx, tenantId, caseId, `redrive:${key}`);
          await deps.audit.record(tx, ctx, {
            action: 'lender_api.push_requested',
            entityType: 'LENDER_CASE',
            entityId: caseId,
            after: { booked },
            permissionUsed: 'lender_case.submit',
          });
          return { status: 202, body: { queued: true }, resourceRef: caseId };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });
}

export type { LenderApiConnectionResource };

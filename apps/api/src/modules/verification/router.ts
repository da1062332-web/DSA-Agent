// apps/api/src/modules/verification/router.ts — owner: Developer 2
// Verification requests: the verifier work queue and the interim checklist attestation (PA-03, MOD-DOC SUB-DOC.05).
// Served at /v1/verification-requests. /v1/verifications belongs to the verification records of MOD-VER (Module 22,
// API-VER-001/002), implemented in origination/verifications; the two used to share that path and this router shadowed it.
import {
  AppError,
  ChecklistAttestationRequestSchema,
  CompleteVerificationRequestSchema,
  CreateVerificationRequestSchema,
  UpdateVerificationRequestSchema,
  VerificationListQuerySchema,
  type PermissionCode,
  type RequestContext,
} from '@dsa/contracts';
import { createOutboxPort } from '@dsa/kernel';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { monotonicFactory } from 'ulid';
import type { ApiDeps } from '../types';
import { assertCreatableVerificationType } from './creatable-type';
import {
  completeVerification,
  createVerification,
  getVerificationById,
  listVerifications,
  reviewChecklistItem,
  updateVerification,
} from './db';

const nextUlid = monotonicFactory();

function getContext(req: Request): RequestContext {
  if (!req.ctx || !req.ctx.principal) {
    throw AppError.of('UNAUTHENTICATED', 'Missing or invalid access token.');
  }
  return req.ctx;
}

function requirePermission(ctx: RequestContext, code: PermissionCode): void {
  const { principal } = ctx;
  if (principal.kind === 'SERVICE') return;
  const hasGrant = principal.grants.some((g) => g.code === code);
  if (!hasGrant) {
    throw AppError.of('FORBIDDEN', `Permission denied: ${code} required.`);
  }
}

function requireAnyPermission(ctx: RequestContext, codes: PermissionCode[]): void {
  const { principal } = ctx;
  if (principal.kind === 'SERVICE') return;
  const hasGrant = principal.grants.some((g) => codes.includes(g.code));
  if (!hasGrant) {
    throw AppError.of('FORBIDDEN', `Permission denied: one of [${codes.join(', ')}] required.`);
  }
}

function parseIfMatch(req: Request): number {
  const header = req.header('If-Match');
  if (!header) {
    throw AppError.of('VALIDATION_ERROR', 'If-Match header is required for updates.', [
      { field: 'If-Match', issue: 'REQUIRED' },
    ]);
  }
  const clean = header.replace(/^"|"$/g, '').trim();
  const ver = parseInt(clean, 10);
  if (isNaN(ver)) {
    throw AppError.of('VALIDATION_ERROR', 'Invalid If-Match version.', [
      { field: 'If-Match', issue: 'INVALID' },
    ]);
  }
  return ver;
}

function extractId(req: Request): string {
  const id = req.params.id;
  if (!id || typeof id !== 'string') {
    throw AppError.of('VALIDATION_ERROR', 'Verification id is required.');
  }
  return id;
}

export function createRouter(deps: ApiDeps): Router {
  const router = Router();
  // The notification subscriber reads these events (CMP-NTF.01.1). Each is written in the transaction of the change it reports.
  const outbox = () => deps.outboxPort ?? createOutboxPort(deps.ids);

  /**
   * GET /verifications
   * List verification cases with filtering and pagination
   */
  router.get('/verification-requests', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = getContext(req);
      requirePermission(ctx, 'verification.read');

      const query = VerificationListQuerySchema.parse(req.query);

      const result = await deps.txRunner.withTenantTx(ctx, async (tx) => {
        return listVerifications(tx, ctx, query);
      });

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /verifications/:id
   * Get verification case details
   */
  router.get('/verification-requests/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = getContext(req);
      requirePermission(ctx, 'verification.read');

      const id = extractId(req);

      const result = await deps.txRunner.withTenantTx(ctx, async (tx) => {
        return getVerificationById(tx, ctx, id);
      });

      res.setHeader('ETag', `"${result.lockVersion}"`);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /verifications
   * Initiate a new verification request
   */
  router.post('/verification-requests', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = getContext(req);
      requirePermission(ctx, 'verification.create');

      // P0-04: a removed field-check type gets a 422 that names it; the permission check above stays first.
      assertCreatableVerificationType(req.body);
      const body = CreateVerificationRequestSchema.parse(req.body);
      const id = `vrf_${nextUlid()}`;

      const created = await deps.txRunner.withTenantTx(ctx, async (tx) => {
        const made = await createVerification(tx, ctx, id, body);
        await outbox().emit(tx, ctx, {
          type: 'verification.requested',
          subject: { type: 'VERIFICATION_REQUEST', id },
          data: {
            verificationId: id,
            applicationId: made.applicationId,
            verificationType: made.verificationType,
            assignedToUserId: made.assignedToUserId,
            assignedToQueueId: made.assignedToQueueId,
            createdByUserId: ctx.principal.id,
          },
        });
        return made;
      });

      res.setHeader('ETag', `"${created.lockVersion}"`);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  /**
   * PATCH /verifications/:id
   * Update verification details (schedule, assignee, notes) with optimistic concurrency
   */
  router.patch('/verification-requests/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = getContext(req);
      requireAnyPermission(ctx, ['verification.update', 'verification.perform']);

      const id = extractId(req);
      const ifMatch = parseIfMatch(req);
      const body = UpdateVerificationRequestSchema.parse(req.body);

      const updated = await deps.txRunner.withTenantTx(ctx, async (tx) => {
        // Only a change of verifier is told, so the assignee before the update is read in the same transaction.
        const before = body.assignedToUserId ? await getVerificationById(tx, ctx, id) : null;
        const changed = await updateVerification(tx, ctx, id, ifMatch, body);
        if (changed.assignedToUserId && changed.assignedToUserId !== before?.assignedToUserId) {
          await outbox().emit(tx, ctx, {
            type: 'verification.assigned',
            subject: { type: 'VERIFICATION_REQUEST', id },
            data: {
              verificationId: id,
              applicationId: changed.applicationId,
              assignedToUserId: changed.assignedToUserId,
              assignedByUserId: ctx.principal.id,
            },
          });
        }
        return changed;
      });

      res.setHeader('ETag', `"${updated.lockVersion}"`);
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /verifications/:id/complete
   * Complete verification assessment (positive/negative outcome)
   */
  router.post(
    '/verification-requests/:id/complete',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ctx = getContext(req);
        requirePermission(ctx, 'verification.complete');

        const id = extractId(req);

        let ifMatch: number | null = null;
        if (req.header('If-Match')) {
          ifMatch = parseIfMatch(req);
        }

        const body = CompleteVerificationRequestSchema.parse(req.body);

        const completed = await deps.txRunner.withTenantTx(ctx, async (tx) => {
          const done = await completeVerification(tx, ctx, id, ifMatch, body);
          await outbox().emit(tx, ctx, {
            type: 'verification.completed',
            subject: { type: 'VERIFICATION_REQUEST', id },
            data: {
              verificationId: id,
              applicationId: done.applicationId,
              status: done.status,
              createdByUserId: done.createdBy,
              completedByUserId: ctx.principal.id,
            },
          });
          return done;
        });

        res.setHeader('ETag', `"${completed.lockVersion}"`);
        res.status(200).json(completed);
      } catch (err) {
        next(err);
      }
    },
  );

  /**
   * POST /verifications/:id/checklist-review
   * Review and attest a document checklist item
   */
  router.post(
    '/verification-requests/:id/checklist-review',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ctx = getContext(req);
        requireAnyPermission(ctx, ['document.review', 'verification.perform']);

        const id = extractId(req);

        const body = ChecklistAttestationRequestSchema.parse(req.body);

        const reviewed = await deps.txRunner.withTenantTx(ctx, async (tx) => {
          const item = await reviewChecklistItem(tx, ctx, id, body);
          // A verified document can complete the checklist; the applications module decides whether that moves the file on.
          await deps.applicationPort?.onChecklistItemChanged(tx, ctx, item.checklistItemId);
          return item;
        });

        res.status(200).json(reviewed);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

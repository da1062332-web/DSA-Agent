// apps/api/src/modules/integrations/lender-email/routes.ts — task F-05 (Prathamesh's lane, built by Dipanshu). The tenant's inbound address, each
// lender's email rule, and the review queue. Contracts: packages/contracts/src/lender-email.ts (API-LEM-001..009).
// The signing secret is shown once, when it is issued, and never stored in plain text (not even in the idempotency store: issuing is guarded by
// If-Match instead of an Idempotency-Key, so a retry cannot replay the secret from a table). Every change is audited in its transaction, with
// ids and fixed words only. Accepting an email moves the case as the person accepting it, so their permission and branch scope apply.
import {
  AcceptLenderEmailSchema,
  AppError,
  LenderEmailListQuerySchema,
  PutLenderEmailInboxSchema,
  PutLenderEmailRuleSchema,
  RejectLenderEmailSchema,
  SimulateLenderEmailSchema,
  type InboundLenderEmail,
  type LenderEmailInboxSecret,
  type LenderEmailServiceState,
  type LenderEmailStatus,
  type PermissionCode,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import type { Router } from 'express';
import { sql } from 'kysely';
import { decodeCursor, encodeCursor, ifMatchVersion, requireCtx, sendResource } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { storeLenderEmail } from './inbound';
import {
  EMAIL_VIEW,
  applyEmailStatus,
  deploymentSecretOf,
  newInboxPathId,
  newInboxSecret,
  sealInboxSecret,
  toInbox,
  toInboundEmail,
  toRule,
  type Row,
} from './store';

const can = (ctx: RequestContext, code: PermissionCode) => ctx.principal.grants.some((g) => g.code === code);

function requireAny(ctx: RequestContext, ...codes: PermissionCode[]): void {
  if (codes.some((c) => can(ctx, c))) return;
  throw AppError.of('FORBIDDEN', `One of these permissions is required: ${codes.join(', ')}.`);
}

const READ_SETUP: PermissionCode[] = ['integration.read', 'integration.manage'];
const READ_QUEUE: PermissionCode[] = ['lender_case.update_status', 'integration.manage'];

async function lenderExists(tx: Tx, lenderId: string): Promise<void> {
  const r = await sql<{ id: string }>`select id from lender where id = ${lenderId}`.execute(tx);
  if (!r.rows[0]) throw AppError.of('NOT_FOUND', 'Banking partner not found.');
}

async function loadEmail(tx: Tx, id: string, forUpdate = false): Promise<Row> {
  const r = forUpdate
    ? await sql<Row>`select * from inbound_lender_email where id = ${id} for update`.execute(tx)
    : await sql<Row>`select x.* from ${EMAIL_VIEW} where x.id = ${id}`.execute(tx);
  const row = r.rows[0];
  if (!row) throw AppError.of('NOT_FOUND', 'Banking partner email not found.');
  return row;
}

async function readEmail(tx: Tx, id: string): Promise<InboundLenderEmail> {
  return toInboundEmail(await loadEmail(tx, id));
}

export function registerLenderEmailRoutes(router: Router, deps: ApiDeps): void {
  // ---- API-LEM-001 the inbox -----------------------------------------------------------------------------------------------------
  router.get('/lender-email/inbox', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, ...READ_SETUP);
    const row = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      return (await sql<Row>`select * from lender_email_inbox limit 1`.execute(tx)).rows[0];
    });
    const body = toInbox(row);
    if (body.version !== null) res.set('ETag', `"${body.version}"`);
    res.json(body);
  });

  // ---- API-LEM-011 whether emails can arrive, for the reviewers of the queue -----------------------------------------------------
  router.get('/lender-email/status', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, 'lender_case.update_status', ...READ_SETUP);
    const row = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      return (
        await sql<Row>`
          select (select active from lender_email_inbox limit 1) as active,
                 (select max(received_at) from inbound_lender_email) as last_received_at`.execute(tx)
      ).rows[0]!;
    });
    const body: LenderEmailServiceState = {
      configured: row.active !== null,
      active: row.active === true,
      lastReceivedAt: row.last_received_at
        ? new Date(row.last_received_at as string | Date).toISOString()
        : null,
    };
    res.json(body);
  });

  // ---- API-LEM-002 issue (or rotate) the signing secret --------------------------------------------------------------------------
  router.post('/lender-email/inbox/secret', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'integration.manage');
    const deploymentSecret = deploymentSecretOf(deps);
    const secret = newInboxSecret();
    const sealed = sealInboxSecret(secret, deploymentSecret);
    const hint = secret.slice(-4);
    const row = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const existing = (await sql<Row>`select * from lender_email_inbox limit 1 for update`.execute(tx))
        .rows[0];
      let saved: Row;
      if (existing) {
        const expected = ifMatchVersion(req);
        if (Number(existing.lock_version) !== expected)
          throw AppError.of(
            'VERSION_CONFLICT',
            `Version conflict: expected ${existing.lock_version}, got ${expected}.`,
          );
        saved = (
          await sql<Row>`
            update lender_email_inbox set secret_sealed = ${sealed}, secret_hint = ${hint}, updated_by = ${ctx.principal.id}
             where id = ${String(existing.id)} returning *`.execute(tx)
        ).rows[0]!;
      } else {
        saved = (
          await sql<Row>`
            insert into lender_email_inbox (id, tenant_id, path_id, secret_sealed, secret_hint, active, created_by, updated_by)
            values (${deps.ids.next('lei')}, ${ctx.principal.tenantId}, ${newInboxPathId()}, ${sealed}, ${hint}, true,
                    ${ctx.principal.id}, ${ctx.principal.id})
            on conflict (tenant_id) do nothing
            returning *`.execute(tx)
        ).rows[0]!;
        if (!saved)
          throw AppError.of(
            'VERSION_CONFLICT',
            'The inbox was just created by someone else: reload and rotate it.',
          );
      }
      await deps.audit.record(tx, ctx, {
        action: existing ? 'lender_email_inbox.secret_rotated' : 'lender_email_inbox.created',
        entityType: 'LENDER_EMAIL_INBOX',
        entityId: String(saved.id),
        after: { secretHint: hint, active: Boolean(saved.active) },
        permissionUsed: 'integration.manage',
      });
      return saved;
    });
    const body: LenderEmailInboxSecret = { ...toInbox(row), signingSecret: secret };
    res.set('Cache-Control', 'no-store');
    sendResource(res, 200, body as LenderEmailInboxSecret & { version: number });
  });

  // ---- API-LEM-003 switch the inbox on or off ------------------------------------------------------------------------------------
  router.put('/lender-email/inbox', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'integration.manage');
    const input = PutLenderEmailInboxSchema.parse(req.body);
    const expected = ifMatchVersion(req);
    const row = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const existing = (await sql<Row>`select * from lender_email_inbox limit 1 for update`.execute(tx))
        .rows[0];
      if (!existing)
        throw AppError.of('NOT_FOUND', 'There is no inbound email address yet: issue a secret first.');
      if (Number(existing.lock_version) !== expected)
        throw AppError.of(
          'VERSION_CONFLICT',
          `Version conflict: expected ${existing.lock_version}, got ${expected}.`,
        );
      const saved = (
        await sql<Row>`
          update lender_email_inbox set active = ${input.active}, updated_by = ${ctx.principal.id}
           where id = ${String(existing.id)} returning *`.execute(tx)
      ).rows[0]!;
      await deps.audit.record(tx, ctx, {
        action: 'lender_email_inbox.updated',
        entityType: 'LENDER_EMAIL_INBOX',
        entityId: String(saved.id),
        before: { active: Boolean(existing.active) },
        after: { active: input.active },
        permissionUsed: 'integration.manage',
      });
      return saved;
    });
    const body = toInbox(row);
    sendResource(res, 200, { ...body, version: body.version ?? 0 });
  });

  // ---- API-LEM-004 a lender's rule -----------------------------------------------------------------------------------------------
  router.get('/lenders/:id/email-rule', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, ...READ_SETUP);
    const lenderId = String(req.params.id);
    const row = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await lenderExists(tx, lenderId);
      return (await sql<Row>`select * from lender_email_rule where lender_id = ${lenderId}`.execute(tx))
        .rows[0];
    });
    // No rule yet is the usual state of a partner, not a failure. Another firm's partner is still 404 (lenderExists).
    if (!row) {
      res.status(204).end();
      return;
    }
    sendResource(res, 200, toRule(row));
  });

  // ---- API-LEM-005 set a lender's rule -------------------------------------------------------------------------------------------
  router.put('/lenders/:id/email-rule', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'integration.manage');
    const input = PutLenderEmailRuleSchema.parse(req.body);
    const lenderId = String(req.params.id);
    const words = JSON.stringify(input.statusWords);
    const result = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      await lenderExists(tx, lenderId);
      const existing = (
        await sql<Row>`select * from lender_email_rule where lender_id = ${lenderId} for update`.execute(tx)
      ).rows[0];
      let saved: Row;
      if (existing) {
        const expected = ifMatchVersion(req);
        if (Number(existing.lock_version) !== expected)
          throw AppError.of(
            'VERSION_CONFLICT',
            `Version conflict: expected ${existing.lock_version}, got ${expected}.`,
          );
        saved = (
          await sql<Row>`
            update lender_email_rule
               set sender_domain = ${input.senderDomain}, subject_contains = ${input.subjectContains ?? null},
                   reference_pattern = ${input.referencePattern}, status_words = ${words}::jsonb, automatic = ${input.automatic},
                   active = ${input.active}, updated_by = ${ctx.principal.id}
             where id = ${String(existing.id)} returning *`.execute(tx)
        ).rows[0]!;
      } else {
        saved = (
          await sql<Row>`
            insert into lender_email_rule (id, tenant_id, lender_id, sender_domain, subject_contains, reference_pattern, status_words,
                                           automatic, active, created_by, updated_by)
            values (${deps.ids.next('ler')}, ${ctx.principal.tenantId}, ${lenderId}, ${input.senderDomain}, ${input.subjectContains ?? null},
                    ${input.referencePattern}, ${words}::jsonb, ${input.automatic}, ${input.active}, ${ctx.principal.id}, ${ctx.principal.id})
            returning *`.execute(tx)
        ).rows[0]!;
      }
      await deps.audit.record(tx, ctx, {
        action: existing ? 'lender_email_rule.updated' : 'lender_email_rule.created',
        entityType: 'LENDER_EMAIL_RULE',
        entityId: String(saved.id),
        before: existing
          ? { senderDomain: existing.sender_domain, automatic: existing.automatic, active: existing.active }
          : undefined,
        after: {
          lenderId,
          senderDomain: input.senderDomain,
          automatic: input.automatic,
          active: input.active,
        },
        permissionUsed: 'integration.manage',
      });
      return { row: saved, created: !existing };
    });
    sendResource(res, result.created ? 201 : 200, toRule(result.row));
  });

  // ---- API-LEM-006 the review queue ----------------------------------------------------------------------------------------------
  router.get('/lender-emails', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, ...READ_QUEUE);
    const q = LenderEmailListQuerySchema.parse(req.query);
    const after = decodeCursor(q.cursor);
    const rows = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`
        select x.* from ${EMAIL_VIEW}
         where true
           ${q.state ? sql`and x.state = ${q.state}` : sql``}
           ${q.lenderId ? sql`and x.lender_id = ${q.lenderId}` : sql``}
           ${after ? sql`and (x.received_at, x.id) < (${after.k}::timestamptz, ${after.id})` : sql``}
         order by x.received_at desc, x.id desc
         limit ${q.limit + 1}`.execute(tx);
      return r.rows;
    });
    const page = rows.slice(0, q.limit).map(toInboundEmail);
    const last = page[page.length - 1];
    res.json({
      data: page,
      meta: {
        nextCursor: rows.length > q.limit && last ? encodeCursor(last.receivedAt, last.id) : null,
        limit: q.limit,
      },
    });
  });

  // ---- API-LEM-007 one email -----------------------------------------------------------------------------------------------------
  router.get('/lender-emails/:id', async (req, res) => {
    const ctx = requireCtx(req);
    requireAny(ctx, ...READ_QUEUE);
    const body = await deps.txRunner.withTenantTx(ctx, (tx) => readEmail(tx, String(req.params.id)));
    sendResource(res, 200, body);
  });

  // ---- API-LEM-008 accept: apply the (corrected) case and status -----------------------------------------------------------------
  router.post('/lender-emails/:id/accept', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'lender_case.update_status');
    const input = AcceptLenderEmailSchema.parse(req.body ?? {});
    const expected = ifMatchVersion(req);
    const id = String(req.params.id);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const row = await loadEmail(tx, id, true);
      if (Number(row.lock_version) !== expected)
        throw AppError.of(
          'VERSION_CONFLICT',
          `Version conflict: expected ${row.lock_version}, got ${expected}.`,
        );
      if (row.state !== 'PENDING')
        throw AppError.of('INVALID_STATE', `This email is already ${String(row.state).toLowerCase()}.`);
      if (!row.lender_id)
        throw AppError.of(
          'VALIDATION_ERROR',
          'No banking partner rule matched this email: it cannot be applied to a case. Reject it.',
          [{ field: 'lenderId', issue: 'NO_LENDER' }],
        );
      const caseId = input.caseId ?? (row.matched_case_id ? String(row.matched_case_id) : null);
      const status = (input.status ?? row.parsed_status) as LenderEmailStatus | null;
      if (!caseId)
        throw AppError.of('VALIDATION_ERROR', 'Choose the banking partner case.', [
          { field: 'caseId', issue: 'REQUIRED' },
        ]);
      if (!status)
        throw AppError.of('VALIDATION_ERROR', 'Choose the status.', [{ field: 'status', issue: 'REQUIRED' }]);

      const result = await applyEmailStatus(deps, tx, ctx, {
        caseId,
        lenderId: String(row.lender_id),
        status,
        emailId: id,
        queryText: String(row.excerpt_masked),
        reference: row.parsed_reference ? String(row.parsed_reference) : null,
        ...(input.declineReasonCode ? { declineReasonCode: input.declineReasonCode } : {}),
      });
      if (!result.applied) {
        const messages: Record<string, string> = {
          NO_CASE: "That lender case was not found among this lender's cases.",
          ALREADY_IN_STATUS: 'The case is already in that status: reject the email instead.',
          TRANSITION_REFUSED: 'The case cannot move to that status from where it is now.',
          APPLY_FAILED: 'The case could not be moved. Reload it and try again.',
        };
        throw AppError.of(
          result.outcome === 'NO_CASE'
            ? 'NOT_FOUND'
            : result.outcome === 'APPLY_FAILED'
              ? 'VERSION_CONFLICT'
              : 'INVALID_TRANSITION',
          messages[result.outcome]!,
          [{ field: result.outcome === 'NO_CASE' ? 'caseId' : 'status', issue: result.outcome }],
        );
      }
      await sql`
        update inbound_lender_email
           set state = 'APPLIED', outcome = 'APPLIED_BY_REVIEW', matched_case_id = ${caseId}, applied_status = ${result.status},
               automatic = false, resolved_by = ${ctx.principal.id}, resolved_at = ${ctx.now}, updated_by = ${ctx.principal.id}
         where id = ${id}`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'lender_email.applied',
        entityType: 'INBOUND_LENDER_EMAIL',
        entityId: id,
        before: {
          state: 'PENDING',
          suggestedCaseId: row.matched_case_id,
          suggestedStatus: row.parsed_status,
        },
        after: {
          state: 'APPLIED',
          caseId,
          status: result.status,
          ...(result.referenceSaved ? { referenceSaved: true } : {}),
          ...(result.status === 'REJECTED' ? { declineReasonCode: input.declineReasonCode ?? 'OTHER' } : {}),
        },
        permissionUsed: 'lender_case.update_status',
      });
      return readEmail(tx, id);
    });
    sendResource(res, 200, body);
  });

  // ---- API-LEM-009 reject ---------------------------------------------------------------------------------------------------------
  router.post('/lender-emails/:id/reject', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'lender_case.update_status');
    RejectLenderEmailSchema.parse(req.body ?? {});
    const expected = ifMatchVersion(req);
    const id = String(req.params.id);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const row = await loadEmail(tx, id, true);
      if (Number(row.lock_version) !== expected)
        throw AppError.of(
          'VERSION_CONFLICT',
          `Version conflict: expected ${row.lock_version}, got ${expected}.`,
        );
      if (row.state !== 'PENDING')
        throw AppError.of('INVALID_STATE', `This email is already ${String(row.state).toLowerCase()}.`);
      await sql`
        update inbound_lender_email
           set state = 'REJECTED', outcome = 'REJECTED_BY_REVIEW', automatic = false,
               resolved_by = ${ctx.principal.id}, resolved_at = ${ctx.now}, updated_by = ${ctx.principal.id}
         where id = ${id}`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'lender_email.rejected',
        entityType: 'INBOUND_LENDER_EMAIL',
        entityId: id,
        before: { state: 'PENDING', outcome: row.outcome },
        after: { state: 'REJECTED' },
        permissionUsed: 'lender_case.update_status',
      });
      return readEmail(tx, id);
    });
    sendResource(res, 200, body);
  });

  // ---- API-LEM-012 a made-up email, for testing and demonstration -----------------------------------------------------------------
  // Read against the same rules a delivered email is read against, so a test proves what a real one would do. It carries no
  // authentication, so it is stored unverified and never automatic: it cannot move a case without a person, and the table's CHECK
  // keeps that true. Marked simulated in the queue so nobody mistakes it for an email a banking partner really sent.
  router.post('/lender-email/simulate', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'integration.manage');
    const input = SimulateLenderEmailSchema.parse(req.body ?? {});
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const inbox = (await sql<Row>`select * from lender_email_inbox limit 1`.execute(tx)).rows[0];
      if (!inbox)
        throw AppError.of('NOT_FOUND', 'There is no inbound email address yet: issue a secret first.');
      const stored = await storeLenderEmail(
        deps,
        tx,
        ctx,
        { messageId: `sim_${deps.ids.next('lme')}@simulated.invalid`, ...input },
        {
          tenantId: String(ctx.principal.tenantId),
          inboxId: String(inbox.id),
          now: ctx.now,
          simulated: true,
        },
      );
      if (!stored.emailId)
        throw AppError.of('VERSION_CONFLICT', 'That simulated email was just recorded: reload the queue.');
      await deps.audit.record(tx, ctx, {
        action: 'lender_email.simulated',
        entityType: 'INBOUND_LENDER_EMAIL',
        entityId: stored.emailId,
        after: { simulated: true, senderDomain: String(input.from).split('@').pop() ?? null },
        permissionUsed: 'integration.manage',
      });
      return readEmail(tx, stored.emailId);
    });
    res.set('Cache-Control', 'no-store');
    sendResource(res, 201, body);
  });
}

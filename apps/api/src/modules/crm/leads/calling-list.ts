// apps/api/src/modules/crm/leads/calling-list.ts — owner: Bhushan (calling lists, migration 0194; asked for on 2026-12-14).
// The Owner uploads names and mobile numbers and shares them out; a telecaller calls their own entries. A lead exists only once a
// telecaller records "interested", and is then made by LeadService.createLead like any other (duplicate check, routing, consent).
//   API-CALL-001 POST /v1/calling-lists                          calling_list.manage; Idempotency-Key. Upload a CSV.
//   API-CALL-002 GET  /v1/calling-lists                          calling_list.manage
//   API-CALL-003 GET  /v1/calling-lists/{id}/entries             calling_list.manage; numbers masked
//   API-CALL-004 POST /v1/calling-lists/{id}/assignments         calling_list.manage; Idempotency-Key
//   API-CALL-005 GET  /v1/calling-list-assignees                 calling_list.manage
//   API-CALL-006 GET  /v1/calling-list-entries                   calling_list.work; the caller's own entries, numbers masked
//   API-CALL-007 POST /v1/calling-list-entries/{id}/phone-reveal calling_list.work, own open entry; audited, no-store
//   API-CALL-008 POST /v1/calling-list-entries/{id}/outcomes     calling_list.work, own open entry; If-Match; Idempotency-Key
// Someone else's entry answers 404. Every change writes its audit and outbox rows in the same transaction.
import {
  AppError,
  AssignCallingEntriesSchema,
  CALLING_SKIP_REASONS,
  CallingListEntriesQuerySchema,
  CallingListQuerySchema,
  CallingOutcomeInputSchema,
  CONTACT_HOURS_TEXT,
  CreateCallingListSchema,
  isOutsideContactHours,
  MyCallingEntriesQuerySchema,
  type CallingAssignee,
  type CallingOutcomeInput,
  type CallingSkippedRow,
  type OutboxPort,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { createOutboxPort, withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import {
  decodeCursor,
  encodeCursor,
  idempotencyKey,
  ifMatchVersion,
  requireCtx,
} from '../../../http/request';
import type { ApiDeps } from '../../types';
import {
  assignEntries,
  findCallingList,
  findEntry,
  findListedNumbers,
  insertCallingEntries,
  insertCallingList,
  listCallingLists,
  listEntriesOfList,
  listMyEntries,
  lockEntriesToAssign,
  saveEntryOutcome,
  setCallingListCounts,
  toCallingEntry,
  type EntryRow,
} from './calling-list-repository';
import { prepareCallingRows, shareOut } from './calling-list-rows';
import { writeLeadScore } from './lead-score';
import type { LeadService } from './lead-service';
import { computeMobileHash, mobileHashCandidates } from './normalizer';
import type { LeadRepository } from './repository';
import { applyCallOutcome, parseInput, tenantTimezone } from './telecalling';
import { CreateLeadInputSchema } from './types';

/** The role permission a person needs to be given entries. */
const WORK = 'calling_list.work';
const MANAGE = 'calling_list.manage';
const MAX_CALLBACK_DAYS = 90;
/** How many left-out rows an upload reports back; the counts cover all of them. */
const MAX_REPORTED_SKIPS = 100;
const NOTICE_VERSION = 'calling-list-v1';

const notFound = () => AppError.of('NOT_FOUND', 'Calling list entry not found.');

export function registerCallingListRoutes(
  router: Router,
  deps: ApiDeps,
  service: LeadService,
  repo: LeadRepository,
): void {
  const outbox = (): OutboxPort => deps.outboxPort ?? createOutboxPort(deps.ids);

  const assignees = async (tx: Tx): Promise<CallingAssignee[]> => {
    const directory = deps.userDirectoryPort ?? deps.userDirectory;
    if (!directory?.listUsersWithPermission) {
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The list of telecallers cannot be read right now.');
    }
    return directory.listUsersWithPermission(tx, WORK);
  };
  const namesOf = async (tx: Tx) => new Map((await assignees(tx)).map((a) => [a.userId, a.displayName]));

  /** The caller's own entry, or 404: another telecaller's entry is not something they may learn about. */
  const ownEntry = async (tx: Tx, ctx: RequestContext, id: string, forUpdate = false): Promise<EntryRow> => {
    const entry = await findEntry(tx, ctx.principal.tenantId, id, { forUpdate });
    if (!entry || entry.assigned_user_id !== ctx.principal.id) throw notFound();
    return entry;
  };
  const assertOpen = (entry: EntryRow) => {
    if (entry.status !== 'PENDING' && entry.status !== 'CALLBACK') {
      throw AppError.of('INVALID_STATE', 'This number is closed. Its outcome has already been recorded.', [
        { field: 'status', issue: 'ENTRY_CLOSED' },
      ]);
    }
  };

  // API-CALL-001
  router.post('/calling-lists', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, MANAGE);
    const key = idempotencyKey(req);
    const input = parseInput(CreateCallingListSchema, req.body);
    const prepared = prepareCallingRows(Buffer.from(input.contentBase64, 'base64'));
    const tenantId = ctx.principal.tenantId;

    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(tx, ctx, { key, method: 'POST', path: '/v1/calling-lists', body: input }, async () => {
        const listId = deps.ids.next('cls');
        await insertCallingList(tx, {
          id: listId,
          tenantId,
          name: input.name,
          fileName: input.fileName,
          totalRows: prepared.totalRows,
          by: ctx.principal.id,
          at: ctx.now,
        });

        const candidates = new Map(
          prepared.rows.map((r) => [
            r.rowNumber,
            mobileHashCandidates(tenantId, r.mobileE164).map((h) => h.toString('hex')),
          ]),
        );
        const listed = await findListedNumbers(tx, tenantId, [...candidates.values()].flat());
        const skipped: CallingSkippedRow[] = [...prepared.skipped];
        const fresh = prepared.rows.filter((r) => {
          const states = candidates.get(r.rowNumber)!.map((h) => listed.get(h));
          if (states.includes('DO_NOT_CALL')) skipped.push({ rowNumber: r.rowNumber, reason: 'DO_NOT_CALL' });
          else if (states.includes('OPEN'))
            skipped.push({ rowNumber: r.rowNumber, reason: 'ALREADY_ON_A_LIST' });
          else return true;
          return false;
        });

        const added = fresh.length
          ? await insertCallingEntries(tx, {
              tenantId,
              listId,
              by: ctx.principal.id,
              at: ctx.now,
              entries: fresh.map((r) => ({
                ...r,
                id: deps.ids.next('cle'),
                mobileHash: computeMobileHash(tenantId, r.mobileE164),
              })),
            })
          : new Set<number>();
        for (const r of fresh) {
          if (!added.has(r.rowNumber)) skipped.push({ rowNumber: r.rowNumber, reason: 'ALREADY_ON_A_LIST' });
        }
        await setCallingListCounts(tx, tenantId, listId, added.size, skipped);

        const counts = Object.fromEntries(
          CALLING_SKIP_REASONS.map((reason) => [reason, skipped.filter((s) => s.reason === reason).length]),
        );
        await deps.audit.record(tx, ctx, {
          action: 'calling_list.uploaded',
          entityType: 'calling_list',
          entityId: listId,
          after: { totalRows: prepared.totalRows, added: added.size, skipped: counts },
          permissionUsed: MANAGE,
        });
        await outbox().emit(tx, ctx, {
          type: 'calling_list.uploaded',
          subject: { type: 'CALLING_LIST', id: listId },
          data: { listId, added: added.size, skipped: skipped.length },
        });

        const body = {
          ...(await findCallingList(tx, tenantId, listId))!,
          skippedRows: skipped.sort((a, b) => a.rowNumber - b.rowNumber).slice(0, MAX_REPORTED_SKIPS),
        };
        return { status: 201, body, resourceRef: listId };
      }),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // API-CALL-002
  router.get('/calling-lists', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, MANAGE);
    const q = parseInput(CallingListQuerySchema, req.query);
    const page = await deps.txRunner.withTenantTx(ctx, (tx) =>
      listCallingLists(tx, ctx.principal.tenantId, q.limit, decodeCursor(q.cursor)),
    );
    res.json({
      data: page.data,
      meta: { nextCursor: page.next ? encodeCursor(page.next.k, page.next.id) : null, limit: q.limit },
    });
  });

  // API-CALL-003
  router.get('/calling-lists/:id/entries', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, MANAGE);
    const q = parseInput(CallingListEntriesQuerySchema, req.query);
    const listId = String(req.params.id);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      if (!(await findCallingList(tx, ctx.principal.tenantId, listId))) {
        throw AppError.of('NOT_FOUND', 'Calling list not found.');
      }
      const page = await listEntriesOfList(tx, ctx.principal.tenantId, listId, {
        status: q.status,
        limit: q.limit,
        cursor: decodeCursor(q.cursor),
      });
      const names = await namesOf(tx);
      return {
        data: page.data.map((e) => toCallingEntry(e, names)),
        meta: { nextCursor: page.next ? encodeCursor(page.next.k, page.next.id) : null, limit: q.limit },
      };
    });
    res.json(body);
  });

  // API-CALL-004
  router.post('/calling-lists/:id/assignments', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, MANAGE);
    const key = idempotencyKey(req);
    const input = parseInput(AssignCallingEntriesSchema, req.body);
    const listId = String(req.params.id);
    const tenantId = ctx.principal.tenantId;
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/calling-lists/${listId}/assignments`, body: input },
        async () => {
          if (!(await findCallingList(tx, tenantId, listId))) {
            throw AppError.of('NOT_FOUND', 'Calling list not found.');
          }
          const allowed = new Set((await assignees(tx)).map((a) => a.userId));
          if (input.userIds.some((u) => !allowed.has(u))) {
            throw AppError.of('INVALID_ASSIGNEE', 'Choose people who work calling lists.', [
              { field: 'userIds', issue: 'NOT_A_TELECALLER' },
            ]);
          }
          const entries = await lockEntriesToAssign(tx, tenantId, listId, input.entryIds);
          if (input.entryIds) {
            if (entries.length !== new Set(input.entryIds).size) throw notFound();
            if (entries.some((e) => e.status !== 'PENDING' && e.status !== 'CALLBACK')) {
              throw AppError.of('INVALID_STATE', 'A closed number cannot be given to anyone.', [
                { field: 'entryIds', issue: 'ENTRY_CLOSED' },
              ]);
            }
          }
          const shares = shareOut(
            entries.map((e) => e.id),
            input.userIds,
          );
          const perUser: { userId: string; count: number }[] = [];
          for (const [userId, ids] of shares) {
            if (ids.length) await assignEntries(tx, tenantId, ids, userId, ctx.principal.id, ctx.now);
            perUser.push({ userId, count: ids.length });
          }
          if (entries.length) {
            await deps.audit.record(tx, ctx, {
              action: 'calling_list.assigned',
              entityType: 'calling_list',
              entityId: listId,
              after: { assigned: entries.length, perUser, named: Boolean(input.entryIds) },
              permissionUsed: MANAGE,
            });
            await outbox().emit(tx, ctx, {
              type: 'calling_list.assigned',
              subject: { type: 'CALLING_LIST', id: listId },
              data: { listId, assigned: entries.length, userIds: input.userIds },
            });
          }
          return { status: 200, body: { assigned: entries.length, perUser }, resourceRef: listId };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // API-CALL-005
  router.get('/calling-list-assignees', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, MANAGE);
    res.json({ data: await deps.txRunner.withTenantTx(ctx, assignees) });
  });

  // API-CALL-006
  router.get('/calling-list-entries', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, WORK);
    const q = parseInput(MyCallingEntriesQuerySchema, req.query);
    const page = await deps.txRunner.withTenantTx(ctx, (tx) =>
      listMyEntries(tx, ctx.principal.tenantId, ctx.principal.id, {
        view: q.view,
        now: ctx.now,
        limit: q.limit,
        cursor: decodeCursor(q.cursor),
      }),
    );
    // Every entry here is the caller's own, so no other person's name is needed.
    res.json({
      data: page.data.map((e) => toCallingEntry(e, new Map())),
      meta: { nextCursor: page.next ? encodeCursor(page.next.k, page.next.id) : null, limit: q.limit },
    });
  });

  // API-CALL-007
  router.post('/calling-list-entries/:id/phone-reveal', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, WORK);
    const id = String(req.params.id);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const entry = await ownEntry(tx, ctx, id);
      assertOpen(entry);
      // The same calling hours as a lead's number (RBI 101N, 09:00 to 19:00 in the tenant's time zone).
      if (isOutsideContactHours(ctx.now, await tenantTimezone(tx, ctx.principal.tenantId))) {
        throw AppError.of('INVALID_STATE', `${CONTACT_HOURS_TEXT} The number is shown again from 9:00 AM.`, [
          { field: 'time', issue: 'OUTSIDE_CONTACT_HOURS' },
        ]);
      }
      await deps.audit.record(tx, ctx, {
        action: 'calling_list.number_revealed',
        entityType: 'calling_list_entry',
        entityId: entry.id,
        after: { purpose: 'CALL' },
        permissionUsed: WORK,
      });
      return {
        entryId: entry.id,
        mobile: entry.mobile_e164,
        telUri: `tel:${entry.mobile_e164}`,
        revealedAt: ctx.now.toISOString(),
      };
    });
    res.set('Cache-Control', 'no-store');
    res.status(200).json(body);
  });

  /** "Interested": one lead through the lead service, already counted as called, so it is ready to hand over to the RM. */
  const createLeadFor = async (tx: Tx, ctx: RequestContext, entry: EntryRow, input: CallingOutcomeInput) => {
    const details = input.lead!;
    if (!deps.activityPort) {
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Call outcomes cannot be recorded right now.');
    }
    const directory = deps.userDirectoryPort ?? deps.userDirectory;
    if (directory?.branchExists && !(await directory.branchExists(tx, details.branchId))) {
      throw AppError.of('VALIDATION_ERROR', 'Choose a branch of your company.', [
        { field: 'lead.branchId', issue: 'UNKNOWN_BRANCH' },
      ]);
    }
    const created = await service.createLead(
      tx,
      ctx,
      CreateLeadInputSchema.parse({
        fullName: details.fullName,
        mobile: entry.mobile_e164,
        productCategory: details.productCategory,
        branchId: details.branchId,
        pincode: details.pincode ?? null,
        preferredLanguage: details.preferredLanguage ?? null,
        source: 'PHONE',
        subSource: 'CALLING_LIST',
        consent: { purpose: 'CONTACT', noticeVersion: NOTICE_VERSION, channel: 'PHONE' },
      }),
      // One lead per entry, whatever the request's own key is.
      `calling_entry_${entry.id}`,
    );
    const leadId = created.resource.id;
    await writeLeadScore(tx, ctx.principal.tenantId, leadId, ctx.now);
    const lead = await repo.findLeadByIdForUpdate(tx, ctx.principal.tenantId, leadId);
    // A lead waiting in a queue takes no call until someone holds it (TC-LEAD-WF2-020).
    if (lead?.owner_user_id) {
      await applyCallOutcome(deps, service, repo, tx, ctx, lead, {
        outcomeCode: 'INTERESTED',
        ...(input.note ? { note: input.note } : {}),
      });
    }
    return { leadId, duplicateFlag: created.resource.duplicateFlag };
  };

  // API-CALL-008
  router.post('/calling-list-entries/:id/outcomes', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, WORK);
    const version = ifMatchVersion(req);
    const key = idempotencyKey(req);
    const input = parseInput(CallingOutcomeInputSchema, req.body);
    const id = String(req.params.id);
    const tenantId = ctx.principal.tenantId;

    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/calling-list-entries/${id}/outcomes`, body: input },
        async () => {
          const entry = await ownEntry(tx, ctx, id, true);
          if (entry.lock_version !== version) {
            throw AppError.of('VERSION_CONFLICT', 'This number was changed. Reload and try again.', [
              { field: 'If-Match', issue: 'STALE', meta: { currentVersion: entry.lock_version } },
            ]);
          }
          assertOpen(entry);

          const callbackAt = input.callbackAt ? new Date(input.callbackAt) : null;
          if (callbackAt) {
            const ahead = callbackAt.getTime() - ctx.now.getTime();
            if (ahead <= 0 || ahead > MAX_CALLBACK_DAYS * 86_400_000) {
              throw AppError.of(
                'VALIDATION_ERROR',
                ahead <= 0
                  ? 'That callback time has already passed. Choose a later time.'
                  : `The callback must be within the next ${MAX_CALLBACK_DAYS} days.`,
                [{ field: 'callbackAt', issue: ahead <= 0 ? 'IN_PAST' : 'OUT_OF_RANGE' }],
              );
            }
          }

          const lead = input.outcome === 'INTERESTED' ? await createLeadFor(tx, ctx, entry, input) : null;
          const saved = await saveEntryOutcome(tx, tenantId, entry.id, {
            status: input.outcome,
            callbackAt,
            note: input.note ?? null,
            leadId: lead?.leadId ?? null,
            by: ctx.principal.id,
            at: ctx.now,
          });

          await deps.audit.record(tx, ctx, {
            action: 'calling_list.outcome_recorded',
            entityType: 'calling_list_entry',
            entityId: entry.id,
            before: { status: entry.status },
            after: { status: saved.status, attempts: saved.attempts, leadId: saved.lead_id },
            permissionUsed: WORK,
          });
          await outbox().emit(tx, ctx, {
            type: 'calling_list.outcome_recorded',
            subject: { type: 'CALLING_LIST_ENTRY', id: entry.id },
            data: { entryId: entry.id, listId: entry.list_id, outcome: input.outcome, leadId: saved.lead_id },
          });

          return {
            status: 200,
            body: { ...toCallingEntry(saved, new Map()), leadDuplicateFlag: lead?.duplicateFlag ?? null },
            resourceRef: entry.id,
          };
        },
      ),
    );
    res.set('ETag', `"${result.body.lockVersion}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });
}

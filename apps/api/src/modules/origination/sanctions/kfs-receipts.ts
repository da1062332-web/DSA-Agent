// MOD-SND Key Facts Statement receipt (owner: Vaibhav, sanctions lane with Devyani's review; migration 0174). The lender issues the KFS
// (RBI KFS directions); the DSA records that the customer received it, which protects the DSA if the terms are disputed later.
//   POST /v1/sanctions/{id}/kfs-receipts (Idem)   sanction.record   record the receipt: day, channel, the lender's KFS reference, evidence
//   GET  /v1/sanctions/{id}/kfs-receipts          sanction.read     the sanction's receipts, newest first (empty: not yet recorded)
// Append-only: a correction is recorded again. It blocks nothing; the sanction screen shows it as missing until recorded.
import {
  AppError,
  RecordKfsReceiptSchema,
  dateToDateOnly,
  todayDateOnly,
  withLegacy,
  type KfsReceipt,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { requireAnyPermission } from '../../../http/permissions';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';

type Row = Record<string, unknown>;
const day = (v: unknown): string => (v instanceof Date ? dateToDateOnly(v) : String(v).slice(0, 10));

function toKfsReceipt(r: Row): KfsReceipt {
  return {
    id: String(r.id),
    sanctionId: String(r.sanction_id),
    receivedOn: day(r.received_on),
    channel: r.channel as KfsReceipt['channel'],
    kfsReference: (r.kfs_reference as string | null) ?? null,
    evidenceRef: String(r.evidence_ref),
    recordedBy: String(r.recorded_by),
    recordedAt: new Date(r.recorded_at as Date).toISOString(),
  };
}

async function findSanction(tx: Tx, id: string) {
  const r = await sql<Row>`select id, status from sanction where id = ${id}`.execute(tx);
  if (!r.rows[0]) throw AppError.of('NOT_FOUND', `Approval ${id} not found`);
  return r.rows[0];
}

export function registerKfsReceiptRoutes(router: Router, deps: ApiDeps): void {
  router.post('/sanctions/:id/kfs-receipts', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'sanction.record');
    const key = idempotencyKey(req);
    const input = RecordKfsReceiptSchema.parse(req.body);
    const sanctionId = String(req.params.id);
    if (input.receivedOn > todayDateOnly(ctx.now)) {
      throw AppError.of('VALIDATION_ERROR', 'receivedOn cannot be a day in the future.', [
        { field: 'receivedOn', issue: 'IN_FUTURE' },
      ]);
    }
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/sanctions/${sanctionId}/kfs-receipts`, body: input },
        async () => {
          const sanction = await findSanction(tx, sanctionId);
          if (sanction.status === 'CANCELLED') {
            throw AppError.of('INVALID_STATE', 'A key facts sheet receipt cannot be recorded for a cancelled approval.', [
              { field: 'status', issue: 'SANCTION_CANCELLED' },
            ]);
          }
          const id = deps.ids.next('kfr');
          const row = await sql<Row>`
            insert into kfs_receipt (id, tenant_id, sanction_id, received_on, channel, kfs_reference, evidence_ref, recorded_by,
                                     recorded_at)
            values (${id}, ${ctx.principal.tenantId}, ${sanctionId}, ${input.receivedOn}::date, ${input.channel},
                    ${input.kfsReference ?? null}, ${input.evidenceRef}, ${ctx.principal.id}, ${ctx.now}::timestamptz)
            returning *`.execute(tx);
          await deps.audit.record(tx, ctx, {
            action: 'sanction.kfs_received',
            entityType: 'sanction',
            entityId: sanctionId,
            after: { receiptId: id, receivedOn: input.receivedOn, channel: input.channel },
            // The permission checked above (role test 2026-12-09, O-10): every audit row names the grant that allowed it.
            permissionUsed: 'sanction.record',
          });
          return { status: 201, body: toKfsReceipt(row.rows[0]!), resourceRef: id };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  router.get('/sanctions/:id/kfs-receipts', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(deps.authz, ctx, withLegacy('sanction.read'));
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const sanction = await findSanction(tx, String(req.params.id));
      const r = await sql<Row>`
        select * from kfs_receipt where sanction_id = ${String(sanction.id)}
         order by recorded_at desc, id desc limit 200`.execute(tx);
      return { data: r.rows.map(toKfsReceipt), meta: { nextCursor: null, limit: 200 } };
    });
    res.status(200).json(body);
  });
}

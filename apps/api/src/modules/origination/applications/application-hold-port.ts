// ApplicationHoldPort (owner: Dev 3, Dipanshu reviews; written by Prathamesh as guest work for P4-16, the fraud and risk check). It puts an application
// on hold, and lifts a hold, through the application module's own hold: the columns on_hold, hold_reason and hold_until of loan_application, written the
// way PUT /v1/applications/{id}/hold writes them (the row is locked, the version is bumped by the touch trigger, the change is audited as
// application.hold_set or application.hold_cleared). The fraud module never writes an application row itself.
//
// It never replaces somebody else's hold: an application that is already held keeps its hold and its reason, and a hold is lifted only when its reason
// is exactly the one named, so a fraud override never clears a hold a person set for another reason. A closed, rejected, withdrawn or cancelled
// application is not held (a hold would mean nothing). It does not check the caller's permission: the fraud service has already decided who may ask.
import type { ApplicationHoldPort, AuditPort } from '@dsa/contracts';
import { sql } from 'kysely';
import { iso, type Row } from './db';
import { TERMINAL_STATUSES } from './schemas';

export interface ApplicationHoldPortOptions {
  audit: AuditPort;
}

const snapshot = (r: Row) => ({
  onHold: Boolean(r.on_hold),
  holdReason: (r.hold_reason as string | null) ?? null,
  holdUntil: r.hold_until ? iso(r.hold_until) : null,
  status: r.status,
});

export function createApplicationHoldPort(options: ApplicationHoldPortOptions): ApplicationHoldPort {
  const { audit } = options;
  const lock = async (tx: Parameters<ApplicationHoldPort['placeHold']>[0], applicationId: string) =>
    (await sql<Row>`select * from loan_application where id = ${applicationId} for update`.execute(tx))
      .rows[0];

  return {
    async placeHold(tx, ctx, applicationId, reason) {
      const current = await lock(tx, applicationId);
      if (!current) return 'NOT_FOUND';
      if (TERMINAL_STATUSES.includes(current.status as never)) return 'NOT_HOLDABLE';
      if (current.on_hold) return 'ALREADY_HELD';
      const r = await sql<Row>`
        update loan_application set on_hold = true, hold_reason = ${reason}, hold_until = null, updated_by = ${ctx.principal.id}
         where id = ${applicationId} returning *`.execute(tx);
      await audit.record(tx, ctx, {
        action: 'application.hold_set',
        entityType: 'LOAN_APPLICATION',
        entityId: applicationId,
        before: snapshot(current),
        after: snapshot(r.rows[0]!),
        reason,
        permissionUsed: 'fraud.read',
      });
      return 'HELD';
    },

    async releaseHold(tx, ctx, applicationId, expectedReason) {
      const current = await lock(tx, applicationId);
      if (!current) return 'NOT_FOUND';
      if (!current.on_hold) return 'NOT_HELD';
      if (current.hold_reason !== expectedReason) return 'HOLD_CHANGED';
      const r = await sql<Row>`
        update loan_application set on_hold = false, hold_reason = null, hold_until = null, updated_by = ${ctx.principal.id}
         where id = ${applicationId} returning *`.execute(tx);
      await audit.record(tx, ctx, {
        action: 'application.hold_cleared',
        entityType: 'LOAN_APPLICATION',
        entityId: applicationId,
        before: snapshot(current),
        after: snapshot(r.rows[0]!),
        permissionUsed: 'fraud.override',
      });
      return 'RELEASED';
    },
  };
}

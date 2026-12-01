// apps/api/src/modules/crm/activities/activity-port.ts — owner: Bhushan (task P3-01). The ActivityPort (Contracts §4, added
// 2026-12-01): records an activity another module's workflow produced (the telecaller's call outcome on a lead) in the caller's
// transaction, with the same row shape and audit event as POST /v1/activities. The caller has already checked its own
// permission and scope on the subject.
import type { ActivityPort, AuditPort } from '@dsa/contracts';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';

const nextUlid = monotonicFactory();

export function createActivityPort(deps: { audit: AuditPort }): ActivityPort {
  return {
    async record(tx, ctx, cmd) {
      const id = `act_${nextUlid()}`;
      // Server-controlled attribution (FR-ACT-005), as in ActivityService.createActivity.
      const actorBranchId = ctx.principal.primaryBranchId ?? 'DEFAULT';
      const actorTeamId = ctx.principal.managedTeamMemberIds?.[0] ?? null;
      await sql`
        insert into activity (id, tenant_id, subject_type, subject_id, kind, outcome_code, occurred_at, duration_s,
                              note, actor_id, actor_branch_id, actor_team_id, created_at, lock_version, is_hidden)
        values (${id}, ${ctx.principal.tenantId}, ${cmd.subjectType}, ${cmd.subjectId}, ${cmd.kind}, ${cmd.outcomeCode},
                ${cmd.occurredAt}, ${cmd.durationSeconds ?? null}, ${cmd.note ?? null}, ${ctx.principal.id},
                ${actorBranchId}, ${actorTeamId}, ${ctx.now}, 0, false)`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'activity.created',
        entityType: 'activity',
        entityId: id,
        after: {
          kind: cmd.kind,
          outcomeCode: cmd.outcomeCode,
          subjectType: cmd.subjectType,
          subjectId: cmd.subjectId,
        },
      });
      return { activityId: id };
    },
  };
}

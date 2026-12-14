// UserDirectoryPort (Contracts §4.5) — owner: Dev 1 — TASK-104 / TASK-435.
// Read-only view of users and queues for other modules, plus round-robin assignment. Only pickRoundRobin
// writes work_queue.routing_state, under SELECT … FOR UPDATE so concurrent picks never hand out the same turn.
import { AppError, type DirectoryQueue, type DirectoryUser, type UserDirectoryPort } from '@dsa/contracts';
import { sql } from 'kysely';

export function createUserDirectory(): UserDirectoryPort {
  return {
    async getUser(tx, userId) {
      const r = await sql<{
        id: string;
        status: DirectoryUser['status'];
        availability: DirectoryUser['availability'];
        primary_branch_id: string;
        user_type: string;
        branch_ids: string[];
      }>`
        select u.id, u.status, u.availability, u.primary_branch_id, u.user_type,
               array(select distinct b from unnest(array[u.primary_branch_id] || array(
                 select t.branch_id from team_membership m join team t on t.id = m.team_id
                  where m.user_id = u.id and m.effective_range @> now() and t.branch_id is not null)) b) as branch_ids
          from app_user u where u.id = ${userId}`.execute(tx);
      const u = r.rows[0];
      return u
        ? {
            userId: u.id,
            status: u.status,
            availability: u.availability,
            primaryBranchId: u.primary_branch_id,
            branchIds: u.branch_ids,
            userType: u.user_type,
          }
        : null;
    },

    async branchExists(tx, branchId) {
      const r = await sql<{ id: string }>`select id from branch where id = ${branchId}`.execute(tx);
      return r.rows.length > 0;
    },

    async getQueue(tx, queueId) {
      const r = await sql<{
        id: string;
        kind: string;
        branch_id: string | null;
        active: boolean;
        record_types: string[];
      }>`
        select id, kind, branch_id, active, record_types from work_queue where id = ${queueId}`.execute(tx);
      const q = r.rows[0];
      return q
        ? ({
            queueId: q.id,
            kind: q.kind,
            branchId: q.branch_id,
            active: q.active,
            recordTypes: q.record_types,
          } satisfies DirectoryQueue)
        : null;
    },

    async findBranchQueue(tx, branchId, kind) {
      const r = await sql<{ id: string }>`
        select id from work_queue where branch_id = ${branchId} and kind = ${kind} and active`.execute(tx);
      const q = r.rows[0];
      if (!q) throw AppError.of('INVALID_STATE', `The branch has no active ${kind} queue.`);
      return { queueId: q.id };
    },

    async pickRoundRobin(tx, queueId) {
      const locked = await sql<{ routing_state: { rrLastUserId?: string } }>`
        select routing_state from work_queue where id = ${queueId} and active for update`.execute(tx);
      const queue = locked.rows[0];
      if (!queue) return null;

      const members = await sql<{ user_id: string }>`
        select m.user_id from work_queue_member m join app_user u on u.id = m.user_id
         where m.queue_id = ${queueId} and m.can_pick and m.effective_range @> now()
           and u.status = 'ACTIVE' and u.availability = 'AVAILABLE'
         order by m.user_id`.execute(tx);
      if (!members.rows.length) return null;

      const ids = members.rows.map((m) => m.user_id);
      const last = queue.routing_state.rrLastUserId;
      const next = ids.find((id) => last === undefined || id > last) ?? ids[0]!;

      await sql`
        update work_queue set routing_state = routing_state || ${JSON.stringify({ rrLastUserId: next })}::jsonb
         where id = ${queueId}`.execute(tx);
      return { userId: next };
    },

    // P3-01 (migration 0116): a queue with languages is a telecaller queue. Same branch before tenant-wide, then the longest
    // matching pincode prefix, then the queue code, so the choice is stable.
    async findTelecallerQueue(tx, { branchId, language, pincode }) {
      const r = await sql<{ id: string }>`
        select q.id
          from work_queue q
          left join lateral (
            select max(length(p)) as len from unnest(q.pincode_prefixes) p
             where ${pincode}::text is not null and starts_with(${pincode}::text, p)) m on true
         where q.active and 'LEAD' = any(q.record_types) and ${language}::text = any(q.languages)
           and (q.branch_id = ${branchId} or q.branch_id is null)
           and (cardinality(q.pincode_prefixes) = 0 or m.len is not null)
         order by (q.branch_id is not null) desc, coalesce(m.len, 0) desc, q.code
         limit 1`.execute(tx);
      return r.rows[0] ? { queueId: r.rows[0].id } : null;
    },

    // P3-01: who in a branch holds a role now (the handover target). A user on leave is left out.
    async listBranchUsersWithRole(tx, branchId, roleCode) {
      const r = await sql<{ id: string }>`
        select distinct u.id
          from app_user u
          join user_role_assignment a on a.user_id = u.id and a.effective_range @> now()
          join role r on r.id = a.role_id and r.code = ${roleCode}
         where u.status = 'ACTIVE' and u.availability <> 'ON_LEAVE'
           and (u.primary_branch_id = ${branchId} or ${branchId}::text = any(a.scope_branch_ids))
         order by u.id`.execute(tx);
      return r.rows.map((row) => ({ userId: row.id }));
    },

    // P4-12: who holds a role for the whole tenant now (who hears of a breach when the branch has nobody).
    async listTenantUsersWithRole(tx, roleCode) {
      const r = await sql<{ id: string }>`
        select distinct u.id
          from app_user u
          join user_role_assignment a on a.user_id = u.id and a.effective_range @> now() and a.scope_type = 'TENANT'
          join role r on r.id = a.role_id and r.code = ${roleCode}
         where u.status = 'ACTIVE' and u.availability <> 'ON_LEAVE'
         order by u.id`.execute(tx);
      return r.rows.map((row) => ({ userId: row.id }));
    },

    // Calling lists: who can be given entries (they hold calling_list.work).
    async listUsersWithPermission(tx, permissionCode) {
      const r = await sql<{ id: string; display_name: string }>`
        select distinct u.id, u.display_name
          from app_user u
          join user_role_assignment a on a.user_id = u.id and a.effective_range @> now()
          join role_permission p on p.role_id = a.role_id and p.permission_code = ${permissionCode}
         where u.status = 'ACTIVE' and u.availability <> 'ON_LEAVE' and u.user_type = 'STAFF'
         order by u.display_name, u.id`.execute(tx);
      return r.rows.map((row) => ({ userId: row.id, displayName: row.display_name }));
    },

    // F-04: who held a role at some time in a month (a month's staff incentive). Any status, so a user who left since is still paid.
    async listUsersWithRoleBetween(tx, roleCode, fromIso, toIso) {
      const r = await sql<{ id: string; display_name: string; primary_branch_id: string | null }>`
        select distinct u.id, u.display_name, u.primary_branch_id
          from app_user u
          join user_role_assignment a on a.user_id = u.id
                                     and a.effective_range && tstzrange(${fromIso}::timestamptz, ${toIso}::timestamptz, '[)')
          join role r on r.id = a.role_id and r.code = ${roleCode}
         where u.user_type = 'STAFF'
         order by u.id`.execute(tx);
      return r.rows.map((row) => ({
        userId: row.id,
        displayName: row.display_name,
        primaryBranchId: row.primary_branch_id,
      }));
    },
  };
}

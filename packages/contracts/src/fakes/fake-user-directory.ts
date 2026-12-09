// Fake UserDirectoryPort (Contracts §4.5): in-memory maps seeded by the test; pickRoundRobin cycles the seeded list.
import { AppError, type Tx } from '../kernel';
import type { DirectoryQueue, DirectoryUser, UserDirectoryPort } from '../ports/crm-ports';

export class FakeUserDirectoryPort implements UserDirectoryPort {
  /** Keyed by userId. */
  readonly users = new Map<string, DirectoryUser>();
  /** Keyed by queueId. */
  readonly queues = new Map<string, DirectoryQueue>();
  /** Keyed by `${branchId}:${kind}` → queueId. */
  readonly branchQueues = new Map<string, string>();
  /** Keyed by queueId → member userIds, picked in order. */
  readonly roundRobinMembers = new Map<string, string[]>();
  private readonly cursors = new Map<string, number>();
  /** P3-01: telecaller queues, checked in insertion order; the first match wins. */
  readonly telecallerQueues: Array<{
    queueId: string;
    branchId: string | null;
    languages: string[];
    pincodePrefixes: string[];
  }> = [];
  /** P3-01: keyed by `${branchId}:${roleCode}` → userIds. */
  readonly branchRoleUsers = new Map<string, string[]>();

  async getUser(_tx: Tx, userId: string): Promise<DirectoryUser | null> {
    return this.users.get(userId) ?? null;
  }

  async getQueue(_tx: Tx, queueId: string): Promise<DirectoryQueue | null> {
    return this.queues.get(queueId) ?? null;
  }

  async findBranchQueue(
    _tx: Tx,
    branchId: string,
    kind: 'INTAKE' | 'UNASSIGNED',
  ): Promise<{ queueId: string }> {
    const queueId = this.branchQueues.get(`${branchId}:${kind}`);
    if (!queueId) throw AppError.of('NOT_FOUND', `No ${kind} queue seeded for branch ${branchId}`);
    return { queueId };
  }

  async pickRoundRobin(_tx: Tx, queueId: string): Promise<{ userId: string } | null> {
    const members = this.roundRobinMembers.get(queueId) ?? [];
    if (members.length === 0) return null;
    const cursor = this.cursors.get(queueId) ?? 0;
    this.cursors.set(queueId, (cursor + 1) % members.length);
    const userId = members[cursor % members.length];
    return userId ? { userId } : null;
  }

  async findTelecallerQueue(
    _tx: Tx,
    input: { branchId: string; language: string; pincode: string | null },
  ): Promise<{ queueId: string } | null> {
    const fits = this.telecallerQueues.filter(
      (q) =>
        (q.branchId === null || q.branchId === input.branchId) &&
        q.languages.includes(input.language) &&
        (q.pincodePrefixes.length === 0 ||
          (input.pincode !== null && q.pincodePrefixes.some((p) => input.pincode!.startsWith(p)))),
    );
    const best = fits.sort((a, b) => Number(b.branchId !== null) - Number(a.branchId !== null))[0];
    return best ? { queueId: best.queueId } : null;
  }

  /** P4-12: keyed by roleCode → userIds holding it for the whole tenant. */
  readonly tenantRoleUsers = new Map<string, string[]>();

  async listTenantUsersWithRole(_tx: Tx, roleCode: string): Promise<{ userId: string }[]> {
    return (this.tenantRoleUsers.get(roleCode) ?? []).map((userId) => ({ userId }));
  }

  async listBranchUsersWithRole(_tx: Tx, branchId: string, roleCode: string): Promise<{ userId: string }[]> {
    return (this.branchRoleUsers.get(`${branchId}:${roleCode}`) ?? []).map((userId) => ({ userId }));
  }

  /** F-04: keyed by roleCode → the users who held it in the month asked for (the fake ignores the dates). */
  readonly roleUsersBetween = new Map<
    string,
    { userId: string; displayName: string; primaryBranchId: string | null }[]
  >();

  async listUsersWithRoleBetween(
    _tx: Tx,
    roleCode: string,
  ): Promise<{ userId: string; displayName: string; primaryBranchId: string | null }[]> {
    return this.roleUsersBetween.get(roleCode) ?? [];
  }
}

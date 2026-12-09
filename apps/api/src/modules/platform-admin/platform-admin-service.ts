// apps/api/src/modules/platform-admin/platform-admin-service.ts
// Module: platform-admin — owner: Platform squad (MOD-ADM: SUB-ADM.01 to SUB-ADM.08)
import {
  AppError,
  type ApproveSupportAccessRequest,
  type CreateSupportAccessRequest,
  type DeadLetterItem,
  type FeatureFlag,
  type JobQueueInfo,
  type ListPlatformTenantsQuery,
  type ListPlatformUsersQuery,
  type MasterDataImportRequest,
  type MasterDataItem,
  type PauseQueueRequest,
  type PlatformActiveUsersPage,
  type PlatformTenantSummary,
  type ReleaseRegisterItem,
  type RequestContext,
  type ResumeQueueRequest,
  type SupportTenantView,
  type SupportViewLogEntry,
  type SupportAccessGrant,
  type SystemHealthReport,
  type TenantFeatureFlag,
  type UpdateFeatureFlagRequest,
  type UpdateReleaseRequest,
  type UpdateTenantFeatureFlagRequest,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../types';
import {
  MASTER_DATA_DEFAULT_LIMIT,
  PgPlatformStore,
  type MasterDataImportResult,
  type PlatformStore,
} from './platform-store';

/** A probe slower than this makes the database DEGRADED in the health report. */
const DB_DEGRADED_LATENCY_MS = 500;

export class PlatformAdminService {
  private startTimestamp: number = Date.now();

  private readonly store: PlatformStore;

  /** Tenant metadata, support access, flags, master data, the release register and the background queues are all read and written through the platform store (platform-store.ts); this service keeps no records of its own (only its start time, for the uptime). */
  constructor(
    private readonly deps: ApiDeps,
    store?: PlatformStore,
  ) {
    this.store = store ?? new PgPlatformStore(deps);
  }

  // ==========================================
  // SUB-ADM.01: Platform Console (API-TEN-002)
  // ==========================================

  async listTenants(
    ctx: RequestContext,
    query: ListPlatformTenantsQuery,
  ): Promise<{ data: PlatformTenantSummary[]; meta: { total: number } }> {
    // Platform console restriction: tenant metadata only, no business data. The database allows this read in the platform
    // realm only. A failure is reported, never replaced by sample tenants.
    let filtered = await this.store.listTenants(ctx);
    if (query.status) {
      filtered = filtered.filter((t) => t.status === query.status);
    }
    if (query.search) {
      const q = query.search.toLowerCase();
      filtered = filtered.filter(
        (t) => t.legalName.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q),
      );
    }
    return { data: filtered, meta: { total: filtered.length } };
  }

  /** M-184: the super admin's list of active users across tenants (platform.users), emails masked in the database. */
  async listActiveUsers(
    ctx: RequestContext,
    query: ListPlatformUsersQuery,
  ): Promise<PlatformActiveUsersPage> {
    return this.store.listActiveUsers(ctx, query);
  }

  /** One customer tenant's metadata. An unknown id and the platform tenant itself are both NOT_FOUND. */
  async getTenant(ctx: RequestContext, tenantId: string): Promise<PlatformTenantSummary> {
    const tenant = await this.store.getTenant(ctx, tenantId);
    if (!tenant) throw AppError.of('NOT_FOUND', `Tenant '${tenantId}' was not found.`);
    return tenant;
  }

  /**
   * The read-only support view of one tenant, for the signed-in operator. Only metadata and configuration. The
   * database checks the operator's approved window (migration 0088); this method adds nothing that could widen it.
   */
  async getSupportTenantView(ctx: RequestContext, tenantId: string): Promise<SupportTenantView> {
    return this.store.getSupportTenantView(ctx, tenantId, ctx.principal.id);
  }

  /** The recent support-view events for one tenant (who looked, when, and refused attempts). Platform realm only. */
  async listSupportViewLog(ctx: RequestContext, tenantId: string): Promise<SupportViewLogEntry[]> {
    return this.store.listSupportViewLog(ctx, tenantId);
  }

  // ==========================================
  // SUB-ADM.02: Feature Flags (API-ADM-001 / API-ADM-002)
  // ==========================================

  async listFeatureFlags(ctx: RequestContext): Promise<{ data: FeatureFlag[]; meta: { total: number } }> {
    const list = await this.store.listFlags(ctx);
    return { data: list, meta: { total: list.length } };
  }

  async getFeatureFlag(ctx: RequestContext, key: string, scope: string = 'GLOBAL'): Promise<FeatureFlag> {
    const flag = await this.store.getFlag(ctx, key, scope);
    if (!flag) {
      throw AppError.of('NOT_FOUND', `Feature flag '${key}' in scope '${scope}' was not found.`);
    }
    return flag;
  }

  async putFeatureFlag(
    ctx: RequestContext,
    key: string,
    input: UpdateFeatureFlagRequest,
    ifMatchHeader: string | undefined,
  ): Promise<FeatureFlag> {
    return this.store.putFlag(ctx, key, input, ifMatchHeader);
  }

  // Per-tenant overrides of TENANT-scope flags. The tenant comes from the URL and is checked to exist; the write goes to the override
  // table only, so it cannot reach a GLOBAL flag or the TENANT default (see migration 0068).
  async listTenantFeatureFlags(
    ctx: RequestContext,
    tenantId: string,
  ): Promise<{ data: TenantFeatureFlag[]; meta: { total: number } }> {
    await this.getTenant(ctx, tenantId);
    const data = await this.store.listTenantFlags(ctx, tenantId);
    return { data, meta: { total: data.length } };
  }

  async putTenantFeatureFlag(
    ctx: RequestContext,
    tenantId: string,
    key: string,
    input: UpdateTenantFeatureFlagRequest,
    ifMatchHeader: string | undefined,
  ): Promise<TenantFeatureFlag> {
    // Strict: a tenant override is always written against the version the operator saw (0 = no override yet).
    const expected = ifMatchHeader === undefined ? NaN : parseInt(ifMatchHeader.replace(/"/g, ''), 10);
    if (Number.isNaN(expected) || expected < 0) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'If-Match is required for a tenant flag: send the version you read (0 when the tenant has no override yet).',
        [{ field: 'If-Match', issue: 'REQUIRED' }],
      );
    }
    await this.getTenant(ctx, tenantId);
    return this.store.putTenantFlag(ctx, tenantId, key, input.value, expected);
  }

  // ==========================================
  // SUB-ADM.03: Master Data (API-ADM-003)
  // ==========================================

  async getMasterData(
    ctx: RequestContext,
    listCode?: string,
    limit?: number,
  ): Promise<{
    data: Record<string, MasterDataItem[]>;
    meta: { listsCount: number; limit: number; totals: Record<string, number> };
  }> {
    const effective = limit ?? MASTER_DATA_DEFAULT_LIMIT;
    const result = await this.store.listMasterData(ctx, listCode, effective);
    return {
      data: result.data,
      meta: { listsCount: Object.keys(result.data).length, limit: effective, totals: result.totals },
    };
  }

  async importMasterData(ctx: RequestContext, req: MasterDataImportRequest): Promise<MasterDataImportResult> {
    return this.store.importMasterData(ctx, req);
  }

  // ==========================================
  // SUB-ADM.04: Background Jobs (API-ADM-004 / API-ADM-005)
  // ==========================================

  /**
   * SUB-ADM.04: the real background queues (the outbox relay and the job queue) with their pause flags and the items parked
   * after their last attempt, from the store's queue operations (M-069). When there are none, the lists are empty: the screen
   * says so. There is no sample data.
   */
  async getJobsAndQueues(
    ctx: RequestContext,
  ): Promise<{ queues: JobQueueInfo[]; deadLetters: DeadLetterItem[] }> {
    return this.store.queueOps.overview(ctx);
  }

  private async setPaused(
    ctx: RequestContext,
    queueName: string,
    paused: boolean,
    reason: string,
  ): Promise<JobQueueInfo> {
    if (!reason || reason.trim().length < 5) {
      throw AppError.of(
        'VALIDATION_ERROR',
        `A reason is required when ${paused ? 'pausing' : 'resuming'} a queue (minimum 5 characters).`,
      );
    }
    const ops = this.store.queueOps;
    await ops.setPaused(ctx, queueName, paused, reason.trim());
    return (await ops.overview(ctx)).queues.find((q) => q.queue === queueName)!;
  }

  async pauseQueue(ctx: RequestContext, queueName: string, req: PauseQueueRequest): Promise<JobQueueInfo> {
    return this.setPaused(ctx, queueName, true, req.reason);
  }

  async resumeQueue(ctx: RequestContext, queueName: string, req: ResumeQueueRequest): Promise<JobQueueInfo> {
    return this.setPaused(ctx, queueName, false, req.reason);
  }

  private async deadLetterAction(
    ctx: RequestContext,
    id: string,
    action: 'REPLAY' | 'DISCARD',
  ): Promise<DeadLetterItem> {
    const status: DeadLetterItem['status'] = action === 'REPLAY' ? 'REPLAYED' : 'DISCARDED';
    const ops = this.store.queueOps;
    const before = (await ops.overview(ctx)).deadLetters.find((d) => d.id === id);
    await ops.deadLetterAction(ctx, id, action);
    return {
      ...(before ?? {
        id,
        queue: 'unknown',
        originalJobId: id,
        payload: {},
        errorReason: '',
        failedAt: ctx.now.toISOString(),
        retryCount: 0,
      }),
      status,
    };
  }

  async replayDeadLetter(ctx: RequestContext, id: string): Promise<DeadLetterItem> {
    return this.deadLetterAction(ctx, id, 'REPLAY');
  }

  async discardDeadLetter(ctx: RequestContext, id: string): Promise<DeadLetterItem> {
    return this.deadLetterAction(ctx, id, 'DISCARD');
  }

  // ==========================================
  // SUB-ADM.05: System Health (Health Dashboard)
  // ==========================================

  async getSystemHealth(): Promise<SystemHealthReport> {
    // The database is probed for real: a failed probe is DOWN (it used to be reported as UP with a made-up latency), a slow one is
    // DEGRADED, and pool utilisation is the share of the server's connection slots in use. The overall status follows the database.
    const start = performance.now();
    let dbStatus: 'UP' | 'DEGRADED' | 'DOWN' = 'UP';
    let poolUtilization = 0;

    try {
      const probe = await this.deps.txRunner.withTenantTx(
        {
          principal: {
            kind: 'SERVICE',
            id: 'SYSTEM:health',
            tenantId: 'ten_health_probe',
            primaryBranchId: null,
            managedTeamMemberIds: [],
            queueIds: [],
            grants: [],
            authTime: null,
          },
          correlationId: 'probe',
          now: new Date(),
        },
        async (tx) => {
          const r = await sql<{ in_use: number | string; max_connections: number | string }>`
            SELECT (SELECT count(*) FROM pg_stat_activity) AS in_use, current_setting('max_connections')::int AS max_connections`.execute(
            tx,
          );
          return r.rows[0];
        },
      );
      if (probe && Number(probe.max_connections) > 0) {
        poolUtilization = Math.min(
          100,
          Math.round((Number(probe.in_use) / Number(probe.max_connections)) * 1000) / 10,
        );
      }
    } catch {
      dbStatus = 'DOWN';
    }
    const latencyMs = Math.round((performance.now() - start) * 10) / 10;
    if (dbStatus === 'UP' && latencyMs > DB_DEGRADED_LATENCY_MS) dbStatus = 'DEGRADED';
    const overall: SystemHealthReport['status'] =
      dbStatus === 'DOWN' ? 'DOWN' : dbStatus === 'DEGRADED' ? 'DEGRADED' : 'HEALTHY';

    const mem = process.memoryUsage();
    const uptime = Math.floor((Date.now() - this.startTimestamp) / 1000);

    return {
      status: overall,
      timestamp: new Date().toISOString(),
      uptimeSeconds: uptime,
      version: 'v0.1.0-rc.1',
      dependencies: {
        database: {
          status: dbStatus,
          latencyMs,
          poolUtilization,
        },
        redisQueue: {
          status: 'SIMULATED',
          message: 'Synchronous in-memory pipeline active per ADR-4D-02',
        },
        authService: {
          status: 'UP',
          provider: 'Supabase Auth (asymmetric ES256/RS256)',
        },
      },
      memoryUsage: {
        rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
        heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
      },
    };
  }

  // ==========================================
  // SUB-ADM.06: Support Access (API-ADM-006 / API-ADM-007)
  // ==========================================

  async listSupportAccessRequests(
    ctx: RequestContext,
    tenantId?: string,
  ): Promise<{ data: SupportAccessGrant[]; meta: { total: number } }> {
    const list = await this.store.listSupportGrants(ctx, tenantId);
    return { data: list, meta: { total: list.length } };
  }

  async createSupportAccessRequest(
    ctx: RequestContext,
    req: CreateSupportAccessRequest,
  ): Promise<SupportAccessGrant> {
    // Constraint: ends_at must be no more than four hours after starts_at
    if (req.durationHours > 4.0 || req.durationHours <= 0) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'Access duration must be greater than zero and cannot exceed 4.0 hours.',
      );
    }
    return this.store.createSupportGrant(ctx, req);
  }

  async approveSupportAccessRequest(
    ctx: RequestContext,
    grantId: string,
    req: ApproveSupportAccessRequest,
  ): Promise<SupportAccessGrant> {
    return this.store.decideSupportGrant(ctx, grantId, req.decision);
  }

  async revokeSupportAccessRequest(ctx: RequestContext, grantId: string): Promise<SupportAccessGrant> {
    return this.store.revokeSupportGrant(ctx, grantId);
  }

  // ==========================================
  // SUB-ADM.08: Release Management (Release Register)
  // ==========================================

  async getReleases(
    ctx: RequestContext,
  ): Promise<{ candidate: string | null; releases: ReleaseRegisterItem[] }> {
    const releases = await this.store.listReleases(ctx);
    const candidate = releases.find((r) => r.status === 'CANDIDATE') ?? null;
    return { candidate: candidate?.version ?? null, releases };
  }

  async updateRelease(
    ctx: RequestContext,
    version: string,
    patch: UpdateReleaseRequest,
    ifMatch: string | undefined,
  ): Promise<ReleaseRegisterItem> {
    return this.store.updateRelease(ctx, version, patch, ifMatch);
  }
}

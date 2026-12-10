// apps/web/src/features/platform-admin/api.ts
// Module 30: Administration and Platform Operations (MOD-ADM) Client API
import type {
  ApproveSupportAccessRequest,
  CreateSupportAccessRequest,
  DeadLetterItem,
  FeatureFlag,
  JobQueueInfo,
  ListPlatformTenantsQuery,
  ListPlatformUsersQuery,
  MasterDataImportRequest,
  MasterDataItem,
  PlatformActiveUsersPage,
  PlatformTenantSummary,
  SupportTenantView,
  SupportViewLogEntry,
  ReleaseRegisterItem,
  SupportAccessGrant,
  SystemHealthReport,
  TenantFeatureFlag,
  UpdateFeatureFlagRequest,
} from '@dsa/contracts';
import { apiFetch } from '../../api/client';

// SUB-ADM.01: Platform Console
export async function fetchPlatformTenants(
  query?: ListPlatformTenantsQuery,
): Promise<{ data: PlatformTenantSummary[]; meta: { total: number } }> {
  return apiFetch<{ data: PlatformTenantSummary[]; meta: { total: number } }>('/platform/v1/tenants', {
    query: query as Record<string, string | number | undefined>,
  });
}

/** API-TEN-001: what the server answers after it provisions a tenant (the owner starts as INVITED). */
export interface ProvisionedTenant {
  id: string;
  slug: string;
  legalName: string;
  tenantType: string;
  status: string;
  adminUserId: string;
  adminStatus: string;
  /** The starting roles the tenant was made with (M-189). */
  rolePreset?: 'OWNER_ONLY' | 'SMALL_DSA';
  staffRolesCreated?: number;
  /** TEMP_PASSWORD when the server made the owner's sign-in account itself; OPERATOR_TOOL when an operator still has to. */
  adminDelivery?: 'TEMP_PASSWORD' | 'OPERATOR_TOOL';
  /** Shown once to the super admin, never stored. Present only with TEMP_PASSWORD, and not on a replay of the same request. */
  temporaryPassword?: string;
}

/**
 * Creates a customer tenant with its head-office branch, Owner role and first owner (API-TEN-001). The server asks for a recent
 * authenticator check (the client opens the step-up dialog) and treats the same `idempotencyKey` as the same request.
 */
export async function createPlatformTenant(
  body: {
    slug: string;
    legalName: string;
    tenantType: string;
    rolePreset?: 'OWNER_ONLY' | 'SMALL_DSA';
    admin: { email: string; displayName: string };
  },
  idempotencyKey: string,
): Promise<ProvisionedTenant> {
  return apiFetch<ProvisionedTenant>('/platform/v1/tenants', { method: 'POST', body, idempotencyKey });
}

/** What the server answers when the super admin sends a tenant's owner a new invitation. */
export interface OwnerInvitationResult {
  tenantId: string;
  /** EMAIL: a new link was queued for the e-mail worker. TEMP_PASSWORD: a new one-time password is in `temporaryPassword`. */
  delivery: 'EMAIL' | 'TEMP_PASSWORD';
  temporaryPassword?: string;
}

/**
 * Sends the tenant's first owner a new invitation (they must not have signed in yet). Needs a recent authenticator check; the client
 * opens the step-up dialog. The owner's address never reaches the browser.
 */
export async function resendOwnerInvitation(
  tenantId: string,
  method: 'EMAIL' | 'TEMP_PASSWORD',
): Promise<OwnerInvitationResult> {
  return apiFetch<OwnerInvitationResult>(
    `/platform/v1/tenants/${encodeURIComponent(tenantId)}/owner-invitation`,
    {
      method: 'POST',
      body: { method },
    },
  );
}

/** M-184: the super admin's read-only list of active users across tenants (emails masked by the database). */
export type PlatformUsersPage = PlatformActiveUsersPage;

export async function fetchPlatformUsers(
  query?: Partial<ListPlatformUsersQuery>,
): Promise<PlatformUsersPage> {
  return apiFetch<PlatformUsersPage>('/platform/v1/users', {
    query: query as Record<string, string | number | undefined>,
  });
}

const needTenant = (tenantId: string): string => {
  // A per-tenant call without a tenant would otherwise look like a call for "all": refuse it before it is sent.
  if (!tenantId) throw new Error('A tenant id is required.');
  return encodeURIComponent(tenantId);
};

/** One customer tenant's overview (the tenant page). */
export async function fetchPlatformTenant(tenantId: string): Promise<PlatformTenantSummary> {
  return apiFetch<PlatformTenantSummary>(`/platform/v1/tenants/${needTenant(tenantId)}`);
}

/**
 * The read-only support view (metadata and configuration). The server answers 403 unless this operator holds an
 * approved, unexpired support-access window for this tenant.
 */
export async function fetchSupportTenantView(tenantId: string): Promise<SupportTenantView> {
  return apiFetch<SupportTenantView>(`/platform/v1/tenants/${needTenant(tenantId)}/support-view`);
}

/** Who has viewed this tenant's set-up through the support view, newest first (platform operators only). */
export async function fetchSupportViewLog(tenantId: string): Promise<{ data: SupportViewLogEntry[] }> {
  return apiFetch<{ data: SupportViewLogEntry[] }>(
    `/platform/v1/tenants/${needTenant(tenantId)}/support-view-log`,
  );
}

/** The TENANT-scope flags as this one tenant sees them: platform default plus its own override. */
export async function fetchTenantFeatureFlags(
  tenantId: string,
): Promise<{ data: TenantFeatureFlag[]; meta: { total: number } }> {
  return apiFetch<{ data: TenantFeatureFlag[]; meta: { total: number } }>(
    `/platform/v1/tenants/${needTenant(tenantId)}/flags`,
  );
}

/**
 * Sets this tenant's override. The tenant is in the path, the body is only the value, and `version` is the override version the page
 * read (0 = none yet), sent as If-Match. The platform-wide flags are not reachable from here.
 */
export async function updateTenantFeatureFlag(
  tenantId: string,
  key: string,
  value: boolean,
  version: number,
): Promise<TenantFeatureFlag> {
  return apiFetch<TenantFeatureFlag>(
    `/platform/v1/tenants/${needTenant(tenantId)}/flags/${encodeURIComponent(key)}`,
    {
      method: 'PUT',
      body: { value },
      version,
    },
  );
}

// SUB-ADM.02: Feature Flags
export async function fetchFeatureFlags(): Promise<{ data: FeatureFlag[]; meta: { total: number } }> {
  return apiFetch<{ data: FeatureFlag[]; meta: { total: number } }>('/platform/v1/flags');
}

export async function updateFeatureFlag(
  key: string,
  input: UpdateFeatureFlagRequest,
  etag?: string,
): Promise<FeatureFlag> {
  const headers: Record<string, string> = {};
  if (etag) headers['If-Match'] = etag;
  return apiFetch<FeatureFlag>(`/platform/v1/flags/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers,
    body: input,
  });
}

// SUB-ADM.03: Master Data
/** Each list holds at most `meta.limit` rows; `meta.totals` has the true size of every list (IFSC alone has over 180,000). */
export interface MasterDataListResponse {
  data: Record<string, MasterDataItem[]>;
  meta: { listsCount: number; limit: number; totals: Record<string, number> };
}

export async function fetchMasterData(listCode?: string): Promise<MasterDataListResponse> {
  const query = listCode ? { listCode } : undefined;
  return apiFetch<MasterDataListResponse>('/platform/v1/master-data', { query });
}

export async function importMasterData(req: MasterDataImportRequest): Promise<{
  dryRun: boolean;
  listCode: string;
  totalSubmitted: number;
  newItemsCount: number;
  updatedItemsCount: number;
  preview: MasterDataItem[];
}> {
  return apiFetch('/platform/v1/master-data/imports', {
    method: 'POST',
    body: req,
  });
}

/** GET /platform/v1/jobs: the real queues and the items parked after their last attempt. There is no sample data (P0-05). */
export interface JobsAndQueues {
  queues: JobQueueInfo[];
  deadLetters: DeadLetterItem[];
}

export async function fetchJobsAndQueues(): Promise<JobsAndQueues> {
  return apiFetch<JobsAndQueues>('/platform/v1/jobs');
}

export async function pauseQueue(queueName: string, reason: string): Promise<JobQueueInfo> {
  return apiFetch<JobQueueInfo>(`/platform/v1/queues/${encodeURIComponent(queueName)}/pause`, {
    method: 'POST',
    body: { reason },
  });
}

export async function resumeQueue(queueName: string, reason: string): Promise<JobQueueInfo> {
  return apiFetch<JobQueueInfo>(`/platform/v1/queues/${encodeURIComponent(queueName)}/resume`, {
    method: 'POST',
    body: { reason },
  });
}

export async function replayDeadLetter(id: string): Promise<DeadLetterItem> {
  return apiFetch<DeadLetterItem>(`/platform/v1/dead-letters/${encodeURIComponent(id)}/replay`, {
    method: 'POST',
  });
}

export async function discardDeadLetter(id: string): Promise<DeadLetterItem> {
  return apiFetch<DeadLetterItem>(`/platform/v1/dead-letters/${encodeURIComponent(id)}/discard`, {
    method: 'POST',
  });
}

// SUB-ADM.05: System Health
export async function fetchSystemHealth(): Promise<SystemHealthReport> {
  return apiFetch<SystemHealthReport>('/platform/v1/health');
}

// SUB-ADM.06: Support Access
export async function fetchSupportAccessRequests(
  tenantId?: string,
): Promise<{ data: SupportAccessGrant[]; meta: { total: number } }> {
  const query = tenantId ? { tenantId } : undefined;
  return apiFetch<{ data: SupportAccessGrant[]; meta: { total: number } }>(
    '/platform/v1/support-access-requests',
    {
      query,
    },
  );
}

export async function createSupportAccessRequest(
  req: CreateSupportAccessRequest,
): Promise<SupportAccessGrant> {
  return apiFetch<SupportAccessGrant>('/platform/v1/support-access-requests', {
    method: 'POST',
    body: req,
  });
}

export async function approveSupportAccessRequest(
  id: string,
  decision: 'APPROVED' | 'DENIED',
  comments?: string,
): Promise<SupportAccessGrant> {
  const body: ApproveSupportAccessRequest = { decision, comments };
  return apiFetch<SupportAccessGrant>(`/v1/support-access-requests/${encodeURIComponent(id)}/approval`, {
    method: 'POST',
    body,
  });
}

// SUB-ADM.08: Release Management
export async function fetchReleases(): Promise<{ candidate: string; releases: ReleaseRegisterItem[] }> {
  return apiFetch<{ candidate: string; releases: ReleaseRegisterItem[] }>('/platform/v1/releases');
}

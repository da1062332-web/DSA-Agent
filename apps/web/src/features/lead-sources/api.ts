// Lead-source connectors (task P4-02, owner: Bhushan). Every call goes through the shared client (token, error envelope, Idempotency-Key
// on POST, If-Match from `version`).
import type {
  LeadFieldMappingEntry,
  LeadSourceConnector,
  LeadSourceConnectorWithSecret,
  LeadSourceEvent,
  LeadSourceProvider,
} from '@dsa/contracts';
import { apiFetch } from '../../api/client';
import { readConfig } from '../../config';

export interface ConnectorForm {
  name: string;
  provider: LeadSourceProvider;
  branchId: string;
  productCategory: string | null;
  campaign: string | null;
  noticeVersion: string;
  fieldMapping: LeadFieldMappingEntry[];
  /** Facebook only: the app secret, pasted once. */
  secret?: string;
}

export const listLeadSources = () => apiFetch<{ data: LeadSourceConnector[] }>('/v1/lead-sources');

export function createLeadSource(f: ConnectorForm): Promise<LeadSourceConnectorWithSecret> {
  const body: Record<string, unknown> = {
    name: f.name.trim(),
    provider: f.provider,
    branchId: f.branchId,
    noticeVersion: f.noticeVersion.trim(),
    fieldMapping: f.fieldMapping,
  };
  if (f.productCategory) body.productCategory = f.productCategory;
  if (f.campaign?.trim()) body.campaign = f.campaign.trim();
  if (f.provider === 'FACEBOOK' && f.secret) body.secret = f.secret.trim();
  return apiFetch<LeadSourceConnectorWithSecret>('/v1/lead-sources', { method: 'POST', body });
}

export function updateLeadSource(
  c: LeadSourceConnector,
  patch: Partial<Omit<ConnectorForm, 'provider' | 'secret'>> & { active?: boolean },
): Promise<LeadSourceConnector> {
  return apiFetch<LeadSourceConnector>(`/v1/lead-sources/${encodeURIComponent(c.id)}`, {
    method: 'PATCH',
    body: patch,
    version: c.lockVersion,
  });
}

export function rotateLeadSourceSecret(
  c: LeadSourceConnector,
  secret?: string,
): Promise<LeadSourceConnectorWithSecret> {
  return apiFetch<LeadSourceConnectorWithSecret>(`/v1/lead-sources/${encodeURIComponent(c.id)}/secret`, {
    method: 'POST',
    body: secret ? { secret: secret.trim() } : {},
    version: c.lockVersion,
  });
}

export const listLeadSourceEvents = (id: string) =>
  apiFetch<{ data: LeadSourceEvent[] }>(`/v1/lead-sources/${encodeURIComponent(id)}/events`, {
    query: { limit: 50 },
  });

/** The full address the provider posts to. */
export function webhookUrl(c: Pick<LeadSourceConnector, 'webhookPath'>): string {
  const cfg = readConfig();
  const base = cfg.success ? cfg.data.VITE_API_BASE_URL.replace(/\/$/, '') : '';
  return `${base}${c.webhookPath}`;
}

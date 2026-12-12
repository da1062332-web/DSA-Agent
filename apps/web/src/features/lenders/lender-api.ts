// The lender API connection on the lender page (P4-11): the form's rules, the body it sends, and the sentences it shows. Pure and React-free so the rules can
// be tested. The rules mirror PutLenderApiConnectionSchema and what the API adds on top of it; the API checks them all again.
import {
  LENDER_API_REPORTABLE_STATUSES,
  freeTextNoS3,
  type LenderApiConnectionResource,
  type LenderApiReportableStatus,
  type LenderApiSyncOutcome,
  type PutLenderApiConnectionInput,
} from '@dsa/contracts';

export const PROVIDERS = [
  { id: 'LENDER_REST', label: 'Banking partner REST API' },
  { id: 'MOCK', label: 'Simulated banking partner (testing only)' },
] as const;

export const STATUS_LABELS: Record<LenderApiReportableStatus, string> = {
  SUBMITTED: 'Submitted (received)',
  UNDER_PROCESSING: 'Under processing',
  QUERY_RAISED: 'Query raised',
  QUERY_RESPONDED: 'Query responded',
  SANCTIONED: 'Sanctioned',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  SANCTION_EXPIRED: 'Sanction expired',
  SANCTION_CANCELLED: 'Sanction cancelled',
  PARTIALLY_DISBURSED: 'Partially disbursed',
  DISBURSED: 'Disbursed',
  CLOSED: 'Closed',
};
export const STATUS_OPTIONS = LENDER_API_REPORTABLE_STATUSES.map((value) => ({
  value,
  label: STATUS_LABELS[value],
}));

export interface StatusRow {
  word: string;
  status: LenderApiReportableStatus | '';
}

export interface ConnectionDraft {
  provider: string;
  environment: 'SANDBOX' | 'PRODUCTION';
  credentialsRef: string;
  apiEndpoint: string;
  timeoutMs: string;
  pollIntervalMinutes: string;
  active: boolean;
  rows: StatusRow[];
}

/** The vault reference every connection of this tenant uses, so a person is never asked to type the long form. */
export const credentialsRefFor = (tenantId: string, environment: 'SANDBOX' | 'PRODUCTION', name = 'lender') =>
  `vault://tenants/${tenantId}/${environment.toLowerCase()}/${name}/credentials`;

export function draftFrom(
  resource: LenderApiConnectionResource | null,
  tenantId: string,
  environment: 'SANDBOX' | 'PRODUCTION' = 'SANDBOX',
): ConnectionDraft {
  if (!resource) {
    return {
      provider: 'LENDER_REST',
      environment,
      credentialsRef: credentialsRefFor(tenantId, environment),
      apiEndpoint: '',
      timeoutMs: '',
      pollIntervalMinutes: '',
      active: false,
      rows: [{ word: '', status: '' }],
    };
  }
  return {
    provider: resource.provider,
    environment: resource.environment,
    credentialsRef: resource.credentialsRef,
    apiEndpoint: resource.config.apiEndpoint ?? '',
    timeoutMs: resource.config.timeoutMs === undefined ? '' : String(resource.config.timeoutMs),
    pollIntervalMinutes:
      resource.config.pollIntervalMinutes === undefined ? '' : String(resource.config.pollIntervalMinutes),
    active: resource.active,
    rows: Object.entries(resource.statusMap).map(([word, status]) => ({ word, status })),
  };
}

const filled = (rows: StatusRow[]) => rows.filter((r) => r.word.trim() !== '' || r.status !== '');

/** The first thing wrong with the form, in plain words, or null when it can be saved. */
export function connectionProblem(draft: ConnectionDraft, tenantId: string): string | null {
  if (draft.provider === 'MOCK' && draft.environment === 'PRODUCTION') {
    return 'The simulated banking partner cannot be used for a production connection.';
  }
  if (!draft.credentialsRef.startsWith(`vault://tenants/${tenantId}/${draft.environment.toLowerCase()}/`)) {
    return `The credential reference must be your own, in the ${draft.environment.toLowerCase()} area: vault://tenants/${tenantId}/${draft.environment.toLowerCase()}/…`;
  }
  if (
    !/^vault:\/\/tenants\/[A-Za-z0-9_-]+\/(sandbox|production)\/[A-Za-z0-9_-]+\/credentials$/.test(
      draft.credentialsRef,
    )
  ) {
    return 'The credential reference must end with /<name>/credentials and use only letters, digits, dash and underscore.';
  }
  const endpoint = draft.apiEndpoint.trim();
  if (endpoint !== '' && !/^https:\/\/[^\s/$.?#][^\s]*$/.test(endpoint))
    return 'The API endpoint must be an https address.';
  if (draft.active && draft.provider !== 'MOCK' && endpoint === '')
    return 'An active connection needs the banking partner API endpoint.';
  const timeout = draft.timeoutMs.trim();
  if (timeout !== '' && !(/^\d+$/.test(timeout) && Number(timeout) >= 100 && Number(timeout) <= 30000)) {
    return 'The timeout is a whole number of milliseconds between 100 and 30000.';
  }
  const poll = draft.pollIntervalMinutes.trim();
  if (poll !== '' && !(/^\d+$/.test(poll) && Number(poll) >= 5 && Number(poll) <= 1440)) {
    return 'The polling interval is a whole number of minutes between 5 and 1440.';
  }
  const rows = filled(draft.rows);
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const word = r.word.trim();
    if (word === '' || r.status === '')
      return `Status row ${i + 1} needs both the banking partner's word and the status it means.`;
    if (word.length > 60 || !/^[A-Za-z0-9 _.-]+$/.test(word)) {
      return `Status row ${i + 1}: the banking partner's word is plain words only (letters, digits, space, dot, dash, underscore), at most 60 characters.`;
    }
    if (freeTextNoS3(word))
      return `Status row ${i + 1}: the banking partner's word must not look like an identity or account number.`;
    if (seen.has(word.toLowerCase())) return `Status row ${i + 1}: "${word}" is listed twice.`;
    seen.add(word.toLowerCase());
  }
  if (draft.active && rows.length === 0) return 'A connection cannot be switched on without a status map.';
  if (rows.length > 100) return 'At most 100 status words.';
  return null;
}

export function toPutBody(draft: ConnectionDraft): PutLenderApiConnectionInput {
  const config: PutLenderApiConnectionInput['config'] = {};
  if (draft.apiEndpoint.trim() !== '') config.apiEndpoint = draft.apiEndpoint.trim();
  if (draft.timeoutMs.trim() !== '') config.timeoutMs = Number(draft.timeoutMs);
  if (draft.pollIntervalMinutes.trim() !== '') config.pollIntervalMinutes = Number(draft.pollIntervalMinutes);
  const statusMap: Record<string, LenderApiReportableStatus> = {};
  for (const r of filled(draft.rows)) statusMap[r.word.trim()] = r.status as LenderApiReportableStatus;
  return {
    provider: draft.provider,
    environment: draft.environment,
    credentialsRef: draft.credentialsRef,
    config,
    statusMap,
    active: draft.active,
  };
}

const OUTCOME_WORDS: Record<LenderApiSyncOutcome, string> = {
  PUSHED: 'case pushed',
  UPDATED: 'status updated',
  NO_CHANGE: 'nothing changed',
  FAILED: 'failed',
  TEST_OK: 'test passed',
  TEST_FAILED: 'test failed',
};

/** The sentence under the connection: when it last did something with the lender, and how it went. */
export function syncLine(
  resource: Pick<LenderApiConnectionResource, 'lastSyncAt' | 'lastSyncOutcome'>,
  format: (iso: string) => string = (iso) => new Date(iso).toLocaleString(),
): string {
  if (!resource.lastSyncAt) return 'Never synced.';
  const outcome = resource.lastSyncOutcome ? ` (${OUTCOME_WORDS[resource.lastSyncOutcome]})` : '';
  return `Last synced ${format(resource.lastSyncAt)}${outcome}.`;
}

export const syncFailed = (resource: Pick<LenderApiConnectionResource, 'lastSyncOutcome'>): boolean =>
  resource.lastSyncOutcome === 'FAILED' || resource.lastSyncOutcome === 'TEST_FAILED';

/** The whole address the lender is given for its webhook: our API's address and the connection's path. */
export const webhookUrl = (apiBase: string, webhookPath: string): string =>
  `${apiBase.replace(/\/+$/, '')}${webhookPath}`;

export function canManage(can: (code: string) => boolean): boolean {
  return can('integration.manage');
}
export function canRead(can: (code: string) => boolean): boolean {
  return can('integration.read') || can('integration.manage');
}

/** A sentence for the test button's answer. */
export function testSummary(r: { healthy: boolean; message: string; latencyMs: number }): string {
  return r.healthy
    ? `The banking partner API answers (${r.latencyMs} ms).`
    : `The banking partner API did not pass the test: ${r.message}`;
}

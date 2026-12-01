// P2-05 DSA dashboards (owner: Dipanshu): the three report calls and the drill-down. Read-only; the API applies the caller's scope.
import type { CommissionGapDto, DsaDrilldownList, LenderFunnelDto, TurnaroundDto } from '@dsa/contracts';
import { apiFetch } from '../../../api/client';

export interface DsaDrill {
  period: string;
  branchId?: string;
  userId?: string;
}

const query = (d: DsaDrill) => ({ period: d.period, branchId: d.branchId, userId: d.userId });

export const fetchLenderFunnel = (d: DsaDrill) =>
  apiFetch<LenderFunnelDto>('/v1/reporting/lender-funnel', { query: query(d) });
export const fetchCommissionGap = (d: DsaDrill) =>
  apiFetch<CommissionGapDto>('/v1/reporting/commission-gap', { query: query(d) });
export const fetchTurnaround = (d: DsaDrill) =>
  apiFetch<TurnaroundDto>('/v1/reporting/turnaround', { query: query(d) });
export const fetchDrilldown = (d: DsaDrill, cursor?: string) =>
  apiFetch<DsaDrilldownList>('/v1/reporting/drilldown', { query: { ...query(d), cursor, limit: 25 } });

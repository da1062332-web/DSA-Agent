// apps/web/src/features/staff-incentives/api.ts — staff incentives (task F-04): the API client. Goes through the shared client, so the
// session token, the step-up dialog and the error envelope are handled in one place.
import type {
  AdjustIncentiveLineInput,
  CreateIncentivePlanInput,
  IncentiveLine,
  IncentivePlan,
  IncentiveRun,
  IncentiveRunDetail,
  MyIncentiveItem,
  UpdateIncentivePlanInput,
} from '@dsa/contracts';
import { apiDownload, apiFetch } from '../../api/client';

export type { IncentiveLine, IncentivePlan, IncentiveRun, IncentiveRunDetail, MyIncentiveItem };

export async function listPlans(): Promise<IncentivePlan[]> {
  return (await apiFetch<{ data: IncentivePlan[] }>('/v1/staff-incentives/plans')).data;
}

export function createPlan(input: CreateIncentivePlanInput): Promise<IncentivePlan> {
  return apiFetch<IncentivePlan>('/v1/staff-incentives/plans', { method: 'POST', body: input });
}

export function updatePlan(
  plan: Pick<IncentivePlan, 'id' | 'lockVersion'>,
  input: UpdateIncentivePlanInput,
): Promise<IncentivePlan> {
  return apiFetch<IncentivePlan>(`/v1/staff-incentives/plans/${plan.id}`, {
    method: 'PUT',
    body: input,
    version: plan.lockVersion,
  });
}

export async function listRuns(): Promise<IncentiveRun[]> {
  return (await apiFetch<{ data: IncentiveRun[] }>('/v1/staff-incentives/runs', { query: { limit: 36 } }))
    .data;
}

export function getRun(id: string): Promise<IncentiveRunDetail> {
  return apiFetch<IncentiveRunDetail>(`/v1/staff-incentives/runs/${id}`);
}

export function prepareRun(period: string): Promise<IncentiveRunDetail> {
  return apiFetch<IncentiveRunDetail>('/v1/staff-incentives/runs', { method: 'POST', body: { period } });
}

export function approveRun(run: Pick<IncentiveRun, 'id' | 'lockVersion'>): Promise<IncentiveRunDetail> {
  return apiFetch<IncentiveRunDetail>(`/v1/staff-incentives/runs/${run.id}/approval`, {
    method: 'POST',
    version: run.lockVersion,
  });
}

export function cancelRun(
  run: Pick<IncentiveRun, 'id' | 'lockVersion'>,
  reason: string,
): Promise<IncentiveRunDetail> {
  return apiFetch<IncentiveRunDetail>(`/v1/staff-incentives/runs/${run.id}/cancellation`, {
    method: 'POST',
    body: { reason },
    version: run.lockVersion,
  });
}

export function adjustLine(
  line: Pick<IncentiveLine, 'id' | 'lockVersion'>,
  input: AdjustIncentiveLineInput,
): Promise<IncentiveLine> {
  return apiFetch<IncentiveLine>(`/v1/staff-incentives/lines/${line.id}`, {
    method: 'PATCH',
    body: input,
    version: line.lockVersion,
  });
}

export function downloadPayrollFile(run: Pick<IncentiveRun, 'id' | 'period'>): Promise<void> {
  return apiDownload(
    `/v1/staff-incentives/runs/${run.id}/payroll-file`,
    `staff-incentives-${run.period}.csv`,
  );
}

export async function listMine(): Promise<MyIncentiveItem[]> {
  return (await apiFetch<{ data: MyIncentiveItem[] }>('/v1/staff-incentives/me')).data;
}

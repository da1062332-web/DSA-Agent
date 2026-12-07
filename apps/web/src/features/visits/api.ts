// apps/web/src/features/visits/api.ts — field visit planning (task F-06): the API client. Goes through the shared client, so the session
// token, the step-up dialog and the error envelope are handled in one place.
import type {
  CreateVisitPlanInput,
  MarkMissedInput,
  MarkVisitedInput,
  UpdateVisitPlanInput,
  VisitPlanResource,
  VisitSummaryRow,
} from '@dsa/contracts';
import { apiFetch } from '../../api/client';

export type VisitPlan = VisitPlanResource;
export type VisitSummary = VisitSummaryRow;

export async function listVisitPlans(date: string, ownerUserId?: string): Promise<VisitPlan[]> {
  const res = await apiFetch<{ data: VisitPlan[] }>('/v1/visit-plans', { query: { date, ownerUserId } });
  return res.data;
}

export async function getVisitSummary(date: string): Promise<VisitSummary[]> {
  const res = await apiFetch<{ data: VisitSummary[] }>('/v1/visit-plans/summary', { query: { date } });
  return res.data;
}

export function createVisitPlan(input: CreateVisitPlanInput): Promise<VisitPlan> {
  return apiFetch<VisitPlan>('/v1/visit-plans', { method: 'POST', body: input });
}

export function updateVisitPlan(
  plan: Pick<VisitPlan, 'id' | 'lockVersion'>,
  input: UpdateVisitPlanInput,
): Promise<VisitPlan> {
  return apiFetch<VisitPlan>(`/v1/visit-plans/${plan.id}`, {
    method: 'PATCH',
    body: input,
    version: plan.lockVersion,
  });
}

export function markVisited(
  plan: Pick<VisitPlan, 'id' | 'lockVersion'>,
  input: MarkVisitedInput,
): Promise<VisitPlan> {
  return apiFetch<VisitPlan>(`/v1/visit-plans/${plan.id}/visited`, {
    method: 'POST',
    body: input,
    version: plan.lockVersion,
  });
}

export function markMissed(
  plan: Pick<VisitPlan, 'id' | 'lockVersion'>,
  input: MarkMissedInput,
): Promise<VisitPlan> {
  return apiFetch<VisitPlan>(`/v1/visit-plans/${plan.id}/missed`, {
    method: 'POST',
    body: input,
    version: plan.lockVersion,
  });
}

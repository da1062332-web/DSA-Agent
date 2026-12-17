import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../api/client';
import type { StageKey } from './loan-file';

export interface ReadinessItem {
  code: string;
  label: string;
  state: 'done' | 'todo' | 'optional';
  hint?: string;
  fixPath?: string;
}

export interface StageBlocker {
  code: string;
  field: string;
  message: string;
  fixPath: string;
}

export interface StageReadiness {
  key: StageKey;
  label: string;
  status: string;
  position: 'done' | 'current' | 'upcoming' | 'stopped';
  readyToAdvance: boolean;
  openCount: number;
  items: ReadinessItem[];
  blockers: StageBlocker[];
}

export interface ApplicationReadiness {
  applicationId: string;
  customerId: string;
  status: string;
  activeStage: StageKey;
  stages: StageReadiness[];
  summary: {
    productChosen: boolean;
    primaryProfileComplete: boolean;
    primaryProfileMissing: string[];
    bankAccountComplete: boolean;
    coApplicantCount: number;
    coApplicantProfilesComplete: boolean;
    collateralCount: number;
    collateralRequired: boolean;
    checklistTotal: number;
    checklistMandatory: number;
    checklistOutstandingMandatory: number;
    checklistComplete: boolean;
    eligibleLenders: number;
    feeDisclosureCount: number;
    lenderCaseCount: number;
  };
}

const STAGE_ORDER: readonly StageKey[] = [
  'draft',
  'documents',
  'review',
  'ready',
  'lender',
  'sanctioned',
  'disbursed',
];

export function useApplicationReadiness(applicationId?: string | null) {
  return useQuery({
    queryKey: [`/v1/applications/${applicationId}/readiness`],
    queryFn: () => apiFetch<ApplicationReadiness>(`/v1/applications/${encodeURIComponent(applicationId!)}/readiness`),
    enabled: Boolean(applicationId),
    staleTime: 10_000,
  });
}

/** Returns all earlier stages before `targetStage` that still have blocking prerequisite items. */
export function incompletePriorStages(
  readiness: ApplicationReadiness | undefined,
  targetStage: StageKey,
): StageReadiness[] {
  if (!readiness) return [];
  const targetIdx = STAGE_ORDER.indexOf(targetStage);
  if (targetIdx <= 0) return [];
  return readiness.stages.filter((stage) => {
    const idx = STAGE_ORDER.indexOf(stage.key);
    return idx >= 0 && idx < targetIdx && stage.blockers.length > 0;
  });
}

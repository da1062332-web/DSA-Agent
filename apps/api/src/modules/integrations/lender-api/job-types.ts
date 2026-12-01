// apps/api/src/modules/integrations/lender-api/job-types.ts — owner: Prathamesh (P4-11). The two job types of the lender API connector, in a file of their
// own so that pushing a case (push.ts) and polling (poll.ts) can each name the other's job without importing each other.
export const LENDER_API_PUSH_JOB = 'LENDER_API_PUSH';
export const LENDER_API_SWEEP_JOB = 'LENDER_API_SWEEP';

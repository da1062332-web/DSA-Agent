// The live status badge of a lender case (P4-11): whether the case is fed by its lender's API, and what the last sync did. Pure and React-free so the rules can
// be tested. The API answers the connection's state; this says it in words and decides when "push again" is offered.
import type {
  LenderApiSyncOutcome,
  LenderCaseApiStatus,
  LenderCaseStatus,
  SubmissionChannel,
} from '@dsa/contracts';

export type BadgeTone = 'success' | 'info' | 'warning' | 'default';

export interface ApiBadge {
  label: string;
  tone: BadgeTone;
  explanation: string;
  /** The last attempt to reach the lender failed. */
  failed: boolean;
}

const OUTCOME_WORDS: Record<LenderApiSyncOutcome, string> = {
  PUSHED: 'case pushed',
  UPDATED: 'status updated',
  NO_CHANGE: 'nothing changed',
  FAILED: 'failed',
  TEST_OK: 'test passed',
  TEST_FAILED: 'test failed',
};

/** The badge for a case, or null when the lender's API has nothing to do with it (no connection, and the status was never set by it). */
export function apiBadge(
  s: Pick<LenderCaseApiStatus, 'connected' | 'statusSource' | 'lastSyncOutcome'>,
): ApiBadge | null {
  const failed = s.lastSyncOutcome === 'FAILED';
  const fromApi = s.statusSource === 'LENDER_API';
  if (s.connected && fromApi) {
    return {
      label: "Live from the banking partner's API",
      tone: failed ? 'warning' : 'success',
      explanation: failed
        ? "The status comes from the banking partner's API, but the last attempt to reach the banking partner failed."
        : 'The status comes straight from the banking partner: its signed updates and our regular checks.',
      failed,
    };
  }
  if (s.connected) {
    return {
      label: 'Banking partner API connected',
      tone: failed ? 'warning' : 'info',
      explanation: failed
        ? 'The last attempt to reach the banking partner failed. The status was last set by hand or from a sheet.'
        : "The status was last set by hand or from a sheet; the banking partner's own updates will replace it when they arrive.",
      failed,
    };
  }
  if (fromApi) {
    return {
      label: 'Banking partner API switched off',
      tone: 'default',
      explanation:
        "This status came from the banking partner's API, which is now switched off: it will not change on its own.",
      failed: false,
    };
  }
  return null;
}

/** "Last synced 1 Dec 2026, 10:05 (status updated)." or "Not synced yet." */
export function lastSyncLine(
  s: Pick<LenderCaseApiStatus, 'lastSyncAt' | 'lastSyncOutcome'>,
  format: (iso: string) => string = (iso) => new Date(iso).toLocaleString(),
): string {
  if (!s.lastSyncAt) return 'Not synced yet.';
  const outcome = s.lastSyncOutcome ? ` (${OUTCOME_WORDS[s.lastSyncOutcome]})` : '';
  return `Last synced ${format(s.lastSyncAt)}${outcome}.`;
}

/** Push the case to the lender again: only a case submitted by the API channel, still SUBMITTED and not yet taken by the lender, by someone who may submit. */
export function canPushAgain(
  c: {
    status: LenderCaseStatus;
    submissionChannel?: SubmissionChannel | null;
    lenderReference?: string | null;
  },
  connected: boolean,
  can: (code: string) => boolean,
): boolean {
  return (
    connected &&
    c.status === 'SUBMITTED' &&
    c.submissionChannel === 'API' &&
    !c.lenderReference &&
    can('lender_case.submit')
  );
}

// apps/api/src/modules/integrations/lender-api/apply-update.ts — owner: Prathamesh (P4-11). The one place a lender's status becomes a case status,
// whether it arrived by signed webhook or by polling: the lender's own word is mapped through the connection's status map, the case is found by the
// lender's reference (scoped to the lender), and the move goes down the same path a person's click takes (LenderCaseApiPort, which calls
// LenderCaseService). It never writes lender_case itself.
//
// What it will not do: apply a word the map does not know (it says so in the audit trail, with the word, and changes nothing), apply a move the state
// machine refuses (it says so, with both statuses, and changes nothing: the lender disagreeing with our record is a thing for a person to look at,
// not a failure of the call), or store text that looks like an identity or account number (it is replaced by a fixed sentence). Audit and outbox
// events are written in the caller's transaction by the services it calls, and the audit events of this file carry ids and fixed words only.
import {
  AppError,
  freeTextNoS3,
  type LenderApiReportableStatus,
  type LenderApiSyncOutcome,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import type { ApiDeps } from '../../types';
import { recordSync, type LenderApiConnectionRow } from './connection-store';

export const LENDER_API_ACTOR = 'SYSTEM:lender-api';
const WITHHELD =
  'The lender sent text that was withheld because it looks like an identity or account number.';
const DEFAULT_QUERY = 'The lender asked for more information. Open the lender case for the details.';

/** The service principal for what the connector does: it may move a case and read its package, nothing else. */
export const lenderApiContext = (tenantId: string, correlationId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: LENDER_API_ACTOR,
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [
      { code: 'lender_case.update_status', scope: 'TENANT', branchIds: [] },
      { code: 'lender_case.submit', scope: 'TENANT', branchIds: [] },
    ],
    authTime: null,
  },
  correlationId,
  now: new Date(),
});

/** The status a lender's word means, or null. Case and the spaces around a word do not matter. */
export function mapLenderStatus(
  statusMap: Record<string, string>,
  lenderWord: string,
): LenderApiReportableStatus | null {
  const wanted = lenderWord.trim().toLowerCase();
  for (const [word, status] of Object.entries(statusMap)) {
    if (word.trim().toLowerCase() === wanted) return status as LenderApiReportableStatus;
  }
  return null;
}

/** Text from a lender as it may be stored: bounded, and never an identity or account number. */
export function safeLenderText(raw: string | null | undefined, max = 1000): string | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const text = raw.trim().slice(0, max);
  return freeTextNoS3(text) ? WITHHELD : text;
}

export type LenderUpdateResult =
  | 'APPLIED'
  | 'QUERY_RECORDED'
  | 'NO_CHANGE'
  | 'UNMAPPED_STATUS'
  | 'UNMATCHED_REFERENCE'
  | 'REFUSED_TRANSITION';

export interface LenderUpdate {
  connection: LenderApiConnectionRow;
  /** The lender's reference for the case. */
  lenderReference: string;
  lenderStatus: string;
  reasonText: string | null;
  query: { text: string; dueDate: string | null } | null;
  /** How it arrived, for the audit trail. */
  via: 'WEBHOOK' | 'POLL';
}

const SYNC_OF: Record<LenderUpdateResult, LenderApiSyncOutcome> = {
  APPLIED: 'UPDATED',
  QUERY_RECORDED: 'UPDATED',
  NO_CHANGE: 'NO_CHANGE',
  UNMAPPED_STATUS: 'FAILED',
  UNMATCHED_REFERENCE: 'FAILED',
  REFUSED_TRANSITION: 'FAILED',
};

export async function applyLenderUpdate(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  update: LenderUpdate,
): Promise<LenderUpdateResult> {
  const cases = deps.lenderCaseApiPort;
  if (!cases) throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The banking partner cases module is not available.');
  const { connection } = update;
  const tenantId = ctx.principal.tenantId as string;
  const finish = async (result: LenderUpdateResult): Promise<LenderUpdateResult> => {
    await recordSync(tx, tenantId, connection.id, SYNC_OF[result], ctx.now);
    return result;
  };

  const toStatus = mapLenderStatus(connection.status_map, update.lenderStatus);
  if (!toStatus) {
    await deps.audit.record(tx, ctx, {
      action: 'lender_api.status_unmapped',
      entityType: 'LENDER',
      entityId: connection.lender_id,
      // The word is a plain status word (the contract refuses anything else) and is needed to fix the map.
      after: {
        connectionId: connection.id,
        via: update.via,
        lenderStatus: safeLenderText(update.lenderStatus, 60) ?? null,
      },
    });
    return finish('UNMAPPED_STATUS');
  }

  const found = await cases.findByReference(tx, connection.lender_id, update.lenderReference);
  if (!found) {
    await deps.audit.record(tx, ctx, {
      action: 'lender_api.reference_unmatched',
      entityType: 'LENDER',
      entityId: connection.lender_id,
      after: { connectionId: connection.id, via: update.via },
    });
    return finish('UNMATCHED_REFERENCE');
  }

  // A poll repeats what the lender said last time: a case already where the lender says it is, is left alone (no history row, no event).
  if (found.status === toStatus) return finish('NO_CHANGE');

  try {
    if (toStatus === 'QUERY_RAISED') {
      await cases.recordQuery(
        tx,
        ctx,
        found.id,
        {
          text: safeLenderText(update.query?.text) ?? safeLenderText(update.reasonText) ?? DEFAULT_QUERY,
          lenderDueDate: update.query?.dueDate ?? null,
        },
        found.lockVersion,
      );
      return finish('QUERY_RECORDED');
    }
    await cases.applyStatus(
      tx,
      ctx,
      found.id,
      {
        toStatus,
        ...(safeLenderText(update.reasonText) ? { reasonText: safeLenderText(update.reasonText)! } : {}),
        ...(toStatus === 'REJECTED' && update.reasonText
          ? { declineReasonText: update.reasonText.trim().slice(0, 200) }
          : {}),
      },
      found.lockVersion,
    );
    return finish('APPLIED');
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    // A refused move is the lender disagreeing with our record (it re-opened a closed case, or sent a stage out of order): it belongs in the
    // trail for a person, not in a retry loop. Nothing was written by the refused call.
    await deps.audit.record(tx, ctx, {
      action: 'lender_api.transition_refused',
      entityType: 'LENDER_CASE',
      entityId: found.id,
      after: {
        connectionId: connection.id,
        via: update.via,
        fromStatus: found.status,
        toStatus,
        code: err.code,
      },
    });
    return finish('REFUSED_TRANSITION');
  }
}

// apps/api/src/modules/finance/payee-bank-account.ts — AUD-P1-02 (owner decision 2026-12-08: fix the payout bank account check next).
// A partner can be paid only into a bank account that someone other than its creator has approved (connector_bank_account, status
// ACTIVE, dual control). A payout request, or its approval, for a partner with no such account would sit in the queue and then stop the
// bank file (P3-04), so it is refused at the start, where the person can still act on it. The question goes through the finance-facing
// port (ConnectorPayoutAccountPort.hasActiveAccount): finance never reads the connector tables, and the account number is never read.
import { AppError, type ConnectorPayoutAccountPort, type RequestContext, type Tx } from '@dsa/contracts';

/** The issue code a screen or a test matches on. */
export const PAYEE_BANK_ACCOUNT_REQUIRED = 'PAYEE_BANK_ACCOUNT_REQUIRED';

/**
 * Who is told. A partner is sent to their relationship manager (a partner cannot add or approve an account), staff are told what to do:
 * add the account on the connector's Bank accounts tab, then have a different user with connector.bank_change_approve approve it.
 */
export type PayeeAudience = 'PARTNER' | 'STAFF' | 'APPROVER';

const MESSAGES: Record<PayeeAudience, string> = {
  PARTNER:
    'You have no approved bank account on file, so a payout cannot be requested yet. Ask your relationship manager to add your bank account; it is approved by a second person, and then you can request the payout.',
  STAFF:
    'This partner has no approved bank account. Add the account on the connector’s Bank accounts tab and have it approved by a different user (connector.bank_change_approve) before a payout is requested.',
  APPROVER:
    'This partner no longer has an approved bank account (it was removed or disabled after the request was made). Restore or approve an account for the partner first, or reject the request.',
};

/**
 * Throws 409 INVALID_STATE with the issue PAYEE_BANK_ACCOUNT_REQUIRED when the connector has no ACTIVE bank account. Without the port
 * (a unit test of the service alone) there is nothing to ask and the check is skipped; production always wires it (TEST-WIRING).
 * Nothing about the connector or its accounts goes into the message: not an id, not a name, not a digit.
 */
export async function assertPayeeHasBankAccount(
  port: ConnectorPayoutAccountPort | undefined,
  tx: Tx,
  ctx: RequestContext,
  connectorId: string,
  audience: PayeeAudience,
): Promise<void> {
  if (!port) return;
  if (await port.hasActiveAccount(tx, ctx, connectorId)) return;
  throw AppError.of('INVALID_STATE', MESSAGES[audience], [
    { field: 'connectorId', issue: PAYEE_BANK_ACCOUNT_REQUIRED },
  ]);
}

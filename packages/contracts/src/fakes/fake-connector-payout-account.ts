// Fake ConnectorPayoutAccountPort (Contracts §4.5) for route and service tests — P3-04 (Devyani).
//
// Deliberately has no default: a connector nobody registered an account for returns null, because that is the case
// the bank file has to refuse and the one a test with a convenient default would never reach.
import type { RequestContext, Tx } from '../kernel';
import type {
  ConnectorPayoutAccount,
  ConnectorPayoutAccountPort,
} from '../ports/connector-payout-account-port';

export class FakeConnectorPayoutAccountPort implements ConnectorPayoutAccountPort {
  /** connectorId → the ACTIVE account, as the real implementation would return it. */
  readonly accounts = new Map<string, ConnectorPayoutAccount>();

  /** Every connectorId asked about, in order, so a test can assert the file resolved each payee exactly once. */
  readonly asked: string[] = [];

  /** Every connectorId hasActiveAccount was asked about, kept apart from `asked` so the bank file's one-lookup-per-payee test stays exact. */
  readonly checked: string[] = [];

  set(connectorId: string, account: ConnectorPayoutAccount): this {
    this.accounts.set(connectorId, account);
    return this;
  }

  async getActiveAccount(
    _tx: Tx,
    _ctx: RequestContext,
    connectorId: string,
  ): Promise<ConnectorPayoutAccount | null> {
    this.asked.push(connectorId);
    return this.accounts.get(connectorId) ?? null;
  }

  async hasActiveAccount(_tx: Tx, _ctx: RequestContext, connectorId: string): Promise<boolean> {
    this.checked.push(connectorId);
    return this.accounts.has(connectorId);
  }
}

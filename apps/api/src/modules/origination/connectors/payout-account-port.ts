// apps/api/src/modules/origination/connectors/payout-account-port.ts — lane owner: Bhushan; written for P3-04 (Devyani), review requested.
// ConnectorPayoutAccountPort. The finance module writes the NEFT bulk-payment file a DSA uploads to its corporate bank portal, and the
// bank pays whatever account number is in it. The beneficiary lives in connector_bank_account, which belongs to this module; finance
// never reads that table and asks through this port, exactly as it asks for the commission split through share-port.ts.
//
// The account number is encrypted at rest by encryptData in connector-service.ts. decryptAccountNumber below is the inverse of it and
// nothing else: same AES-256-GCM, same sha256(ENCRYPTION_KEY) derivation, same iv ‖ tag ‖ ciphertext layout. Unlike the customer
// identity ciphertext (crm/customers/identity-crypto.ts) this one carries no version byte and no AAD, so there is none to check here.
import type { ConnectorPayoutAccount, ConnectorPayoutAccountPort, RequestContext, Tx } from '@dsa/contracts';
import { createDecipheriv, createHash } from 'node:crypto';
import { sql } from 'kysely';
import { secretFromEnv } from '../../../secrets';

const IV_BYTES = 12;
const TAG_BYTES = 16;

function decryptAccountNumber(stored: Buffer): string {
  if (stored.length <= IV_BYTES + TAG_BYTES) {
    throw new Error('Unreadable connector account ciphertext.');
  }
  const key = createHash('sha256').update(secretFromEnv('ENCRYPTION_KEY')).digest();
  const decipher = createDecipheriv('aes-256-gcm', key, stored.subarray(0, IV_BYTES));
  decipher.setAuthTag(stored.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(stored.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString('utf8');
}

export function createConnectorPayoutAccountPort(): ConnectorPayoutAccountPort {
  return {
    async getActiveAccount(
      tx: Tx,
      ctx: RequestContext,
      connectorId: string,
    ): Promise<ConnectorPayoutAccount | null> {
      // ACTIVE only, and connector_bank_account_active_uq already guarantees at most one per connector, so there is
      // no ordering to pick a winner by. A PENDING_APPROVAL account is deliberately not payable: the SOD check on
      // that table means nobody has yet confirmed the number belongs to this partner.
      const res = await sql<{
        account_holder_name: string;
        encrypted_account_number: Buffer;
        ifsc_code: string;
      }>`
        SELECT account_holder_name, encrypted_account_number, ifsc_code
          FROM app.connector_bank_account
         WHERE tenant_id = ${ctx.principal.tenantId}
           AND connector_id = ${connectorId}
           AND status = 'ACTIVE'`.execute(tx);

      const row = res.rows[0];
      if (!row) return null;

      return {
        accountHolderName: row.account_holder_name,
        // Decrypted here and held only for as long as the caller builds the file. Never logged, never audited.
        accountNumber: decryptAccountNumber(row.encrypted_account_number),
        ifscCode: row.ifsc_code,
      };
    },

    async hasActiveAccount(tx: Tx, ctx: RequestContext, connectorId: string): Promise<boolean> {
      // The same rule as getActiveAccount (ACTIVE only), asked without reading or decrypting the number.
      const res = await sql<{ id: string }>`
        SELECT id FROM app.connector_bank_account
         WHERE tenant_id = ${ctx.principal.tenantId}
           AND connector_id = ${connectorId}
           AND status = 'ACTIVE'
         LIMIT 1`.execute(tx);
      return res.rows.length > 0;
    },
  };
}

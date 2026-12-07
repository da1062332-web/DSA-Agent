// An approved (ACTIVE) bank account for a synthetic connector, inserted straight into the table with the superuser connection. A payout
// request, and its approval, need one since AUD-P1-02 (owner decision 2026-12-08), so every test that requests a payout seeds it first.
// The number is a placeholder: the payout checks ask whether an account exists and never read the number.
import crypto from 'node:crypto';
import type pg from 'pg';

export async function seedApprovedBankAccount(
  admin: pg.Client,
  tenantId: string,
  connectorId: string,
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'DISABLED' = 'ACTIVE',
): Promise<string> {
  const id = `cba_${connectorId}`;
  const active = status === 'ACTIVE' || status === 'DISABLED';
  await admin.query(
    `insert into app.connector_bank_account (id, tenant_id, connector_id, account_holder_name, encrypted_account_number, account_hash,
                                             account_masked, ifsc_code, status, approved_at, approved_by, created_by, updated_by)
     values ($1, $2, $3, 'Synthetic Holder', $4, $5, 'XXXXXX1234', 'HDFC0001234', $6, ${active ? 'now()' : 'null'},
             ${active ? "'usr_synthetic_approver'" : 'null'}, 'usr_synthetic_creator', 'usr_synthetic_creator')`,
    [
      id,
      tenantId,
      connectorId,
      Buffer.from('synthetic'),
      crypto.createHash('sha256').update(`acct-${connectorId}`).digest(),
      status,
    ],
  );
  return id;
}

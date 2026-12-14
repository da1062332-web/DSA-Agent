// Checks that the application's primary borrower has saved bank account details before proceeding past draft/review.
import { AppError, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';

export async function primaryCustomerHasBankAccount(
  deps: Pick<ApiDeps, 'borrowerFinancialsPort'>,
  tx: Tx,
  applicationId: string,
  fallbackCustomerId: string,
): Promise<boolean> {
  if (!deps.borrowerFinancialsPort) return true;
  const primary = await sql<{ customer_id: string }>`
    select customer_id from application_party
     where application_id = ${applicationId} and role = 'PRIMARY' and removed_at is null
     limit 1`.execute(tx);
  const primaryCustomerId = primary.rows[0]?.customer_id ?? fallbackCustomerId;
  const [financials] = await deps.borrowerFinancialsPort.getFinancials(tx, [primaryCustomerId]);
  return Boolean(financials?.hasBankAccount);
}

export async function assertPrimaryCustomerHasBankAccount(
  deps: Pick<ApiDeps, 'borrowerFinancialsPort'>,
  tx: Tx,
  applicationId: string,
  fallbackCustomerId: string,
): Promise<void> {
  const ok = await primaryCustomerHasBankAccount(deps, tx, applicationId, fallbackCustomerId);
  if (!ok) {
    throw AppError.of(
      'COMPLETENESS_FAILED',
      'Customer bank account details are required on the customer profile before proceeding.',
      [{ field: 'bankAccount', issue: 'BANK_ACCOUNT_REQUIRED' }],
    );
  }
}

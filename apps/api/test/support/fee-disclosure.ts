// Test support (RBI 101N; migration 0174): a lender case is submitted only after the customer was shown that lender's rate and fees.
// Tests about submission, not about disclosure, seed one with this through the admin connection. Synthetic data only.
import crypto from 'node:crypto';

interface Queryable {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

const ulidOf = (seed: string): string =>
  `01JZ${crypto
    .createHash('sha256')
    .update(seed)
    .digest('hex')
    .toUpperCase()
    .replace(/[ILOU]/g, '0')
    .slice(0, 22)}`;

/** Records that the customer was shown a 10.50%-14.00% rate and a 1.5% processing fee by this lender, an hour ago, in person. */
export async function seedFeeDisclosure(
  db: Queryable,
  tenantId: string,
  applicationId: string,
  lenderId: string,
  by = 'iso',
): Promise<void> {
  await db.query(
    `insert into app.fee_disclosure (id, tenant_id, application_id, lender_id, rate_min_bps, rate_max_bps, processing_fee_bps, channel,
                                     disclosed_at, evidence_ref, recorded_by)
     values ($1, $2, $3, $4, 1050, 1400, 150, 'IN_PERSON', now() - interval '1 hour', 'synthetic-signed-fee-sheet', $5)`,
    [`fdc_${ulidOf(`${tenantId}-${applicationId}-${lenderId}`)}`, tenantId, applicationId, lenderId, by],
  );
}

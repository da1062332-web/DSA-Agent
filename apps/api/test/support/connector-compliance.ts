// Test support (RBI 101F; migration 0172): activation needs the connector's signed undertaking and an agreement in force. Tests that
// activate a connector seed both with this, through the admin connection, so the test stays about what it checks. Synthetic data only.
import crypto from 'node:crypto';

interface Queryable {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

/** A ULID-shaped suffix (26 characters) from a seed, so the ids pass the prefixed-ULID shape. */
const ulidOf = (seed: string): string =>
  `01JZ${crypto
    .createHash('sha256')
    .update(seed)
    .digest('hex')
    .toUpperCase()
    .replace(/[ILOU]/g, '0')
    .slice(0, 22)}`;

/** Records an undertaking signed yesterday and an ACTIVE agreement from yesterday for a year, for one connector. */
export async function seedActivationCompliance(
  db: Queryable,
  tenantId: string,
  connectorId: string,
  by = 'iso',
): Promise<void> {
  await db.query(
    `insert into app.connector_compliance_record (id, tenant_id, connector_id, kind, document_version, signed_on, evidence_ref, recorded_by)
     values ($1, $2, $3, 'UNDERTAKING', 'DSA-UNDERTAKING-V1', current_date - 1, 'synthetic-undertaking-scan', $4)`,
    [`ccr_${ulidOf(`u-${tenantId}-${connectorId}`)}`, tenantId, connectorId, by],
  );
  await db.query(
    `insert into app.connector_agreement (id, tenant_id, connector_id, version, valid_from, valid_to, permitted_products, share_rule_scope,
                                         evidence_ref, status, created_by, updated_by)
     values ($1, $2, $3, 1, now() - interval '1 day', now() + interval '365 days', array['PL'], 'STANDARD',
             'synthetic-agreement-scan', 'ACTIVE', $4, $4)`,
    [`cag_${ulidOf(`a-${tenantId}-${connectorId}`)}`, tenantId, connectorId, by],
  );
}

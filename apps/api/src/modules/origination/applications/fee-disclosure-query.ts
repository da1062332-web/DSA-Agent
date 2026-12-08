// MOD-APP fee disclosure lookup (owner: Vaibhav, applications lane; migration 0174). Kept apart from fee-disclosures.ts on purpose:
// application-port.ts reads this, and fee-disclosures.ts loads route code that imports documents.ts, which imports application-port.ts.
// That loop stopped the API at start ("Cannot access 'DEFAULT_TYPES' before initialization"). Import no route module here.
import type { Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import { iso, type Row } from './db';

/** The newest disclosure of the application for this lender, or null (used by ApplicationPort.getFeeDisclosure). */
export async function newestFeeDisclosure(
  tx: Tx,
  applicationId: string,
  lenderId: string,
): Promise<{ id: string; disclosedAt: string } | null> {
  const r = await sql<Row>`
    select id, disclosed_at from fee_disclosure
     where application_id = ${applicationId} and lender_id = ${lenderId}
     order by disclosed_at desc, id desc limit 1`.execute(tx);
  const row = r.rows[0];
  return row ? { id: String(row.id), disclosedAt: iso(row.disclosed_at) } : null;
}

// apps/api/src/modules/origination/sanctions/post-sanction-repository.ts — owner: Devyani (MOD-SND, P4-10).
//
// Kept apart from repository.ts on purpose: that file is the sanction and tranche store three people's merges go
// through, and none of this touches those tables. The in-memory implementation is what the unit tests run against,
// the same arrangement as InMemorySanctionRepository.
import type { Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { OtcPddItemRow, SanctionConditionRow, SanctionOfferRow } from './post-sanction-types';

/** The post-sanction state carried on the sanction row itself: one mandate and one agreement per sanction. */
export interface SanctionStateRow {
  id: string;
  tenant_id: string;
  mandate_status: 'NOT_STARTED' | 'INITIATED' | 'REGISTERED' | 'FAILED' | 'NOT_REQUIRED';
  mandate_reference: string | null;
  esign_status: 'NOT_STARTED' | 'SENT' | 'SIGNED' | 'DECLINED' | 'NOT_REQUIRED';
  esign_completed_at: Date | null;
  lock_version: number;
}

/** An item the sweep found past its due day, with what the task needs to name an owner. */
export interface OverdueRow {
  id: string;
  sanction_id: string;
  lender_case_id: string;
  application_id: string;
  owner_user_id: string | null;
  updated_by: string;
  label: string;
}

export interface PostSanctionRepository {
  listConditions(tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionConditionRow[]>;
  findCondition(tx: Tx, tenantId: string, id: string): Promise<SanctionConditionRow | null>;
  findOpenConditionByText(
    tx: Tx,
    tenantId: string,
    sanctionId: string,
    text: string,
  ): Promise<SanctionConditionRow | null>;
  insertCondition(tx: Tx, row: SanctionConditionRow): Promise<SanctionConditionRow>;
  updateCondition(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<SanctionConditionRow>,
  ): Promise<SanctionConditionRow | null>;

  listItems(tx: Tx, tenantId: string, sanctionId: string): Promise<OtcPddItemRow[]>;
  findItem(tx: Tx, tenantId: string, id: string): Promise<OtcPddItemRow | null>;
  insertItem(tx: Tx, row: OtcPddItemRow): Promise<OtcPddItemRow>;
  updateItem(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<OtcPddItemRow>,
  ): Promise<OtcPddItemRow | null>;

  findOffer(tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionOfferRow | null>;
  insertOffer(tx: Tx, row: SanctionOfferRow): Promise<SanctionOfferRow>;
  updateOffer(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<SanctionOfferRow>,
  ): Promise<SanctionOfferRow | null>;

  /** The four post-sanction columns on the sanction row, with the lock version an If-Match is checked against. */
  findState(tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionStateRow | null>;
  updateState(
    tx: Tx,
    tenantId: string,
    sanctionId: string,
    expectedLockVersion: number,
    updates: Pick<
      SanctionStateRow,
      'mandate_status' | 'mandate_reference' | 'esign_status' | 'esign_completed_at'
    > & {
      updated_by: string;
    },
  ): Promise<SanctionStateRow | null>;

  /** Everything still open and past `today`, across the tenant. `today` is a calendar day, never now(). */
  listOverdue(
    tx: Tx,
    tenantId: string,
    today: string,
  ): Promise<{ conditions: OverdueRow[]; items: OverdueRow[] }>;
}

export class SqlPostSanctionRepository implements PostSanctionRepository {
  async listConditions(tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionConditionRow[]> {
    const res = await sql<SanctionConditionRow>`
      SELECT * FROM app.sanction_condition
      WHERE tenant_id = ${tenantId} AND sanction_id = ${sanctionId}
      ORDER BY due_date NULLS LAST, created_at
    `.execute(tx);
    return res.rows;
  }

  async findCondition(tx: Tx, tenantId: string, id: string): Promise<SanctionConditionRow | null> {
    const res = await sql<SanctionConditionRow>`
      SELECT * FROM app.sanction_condition WHERE tenant_id = ${tenantId} AND id = ${id}
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  /**
   * Matched case-insensitively on trimmed text, because a bank's feed echoes the condition in its own spacing and
   * capitalisation. Only OPEN rows: a condition already met must not be re-closed by a later sheet, which would
   * rewrite who cleared it and when.
   */
  async findOpenConditionByText(
    tx: Tx,
    tenantId: string,
    sanctionId: string,
    text: string,
  ): Promise<SanctionConditionRow | null> {
    const res = await sql<SanctionConditionRow>`
      SELECT * FROM app.sanction_condition
      WHERE tenant_id = ${tenantId} AND sanction_id = ${sanctionId} AND status = 'OPEN'
        AND lower(btrim(text)) = lower(btrim(${text}))
      ORDER BY created_at
      LIMIT 1
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async insertCondition(tx: Tx, row: SanctionConditionRow): Promise<SanctionConditionRow> {
    const res = await sql<SanctionConditionRow>`
      INSERT INTO app.sanction_condition (
        id, tenant_id, sanction_id, text, status, owner_user_id, due_date, source,
        lock_version, created_by, updated_by
      ) VALUES (
        ${row.id}, ${row.tenant_id}, ${row.sanction_id}, ${row.text}, ${row.status}, ${row.owner_user_id},
        ${row.due_date}, ${row.source}, ${row.lock_version}, ${row.created_by}, ${row.updated_by}
      )
      RETURNING *
    `.execute(tx);
    return res.rows[0]!;
  }

  async updateCondition(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<SanctionConditionRow>,
  ): Promise<SanctionConditionRow | null> {
    // COALESCE is wrong for the nullable fields: clearing an owner or a due date has to be able to write null, and
    // the caller has already merged the row, so every column is sent as it should end up.
    const res = await sql<SanctionConditionRow>`
      UPDATE app.sanction_condition SET
        text = ${updates.text},
        status = ${updates.status},
        owner_user_id = ${updates.owner_user_id ?? null},
        due_date = ${updates.due_date ?? null},
        met_at = ${updates.met_at ?? null},
        met_by = ${updates.met_by ?? null},
        updated_by = ${updates.updated_by},
        lock_version = lock_version + 1
      WHERE tenant_id = ${tenantId} AND id = ${id} AND lock_version = ${expectedLockVersion}
      RETURNING *
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async listItems(tx: Tx, tenantId: string, sanctionId: string): Promise<OtcPddItemRow[]> {
    const res = await sql<OtcPddItemRow>`
      SELECT * FROM app.otc_pdd_item
      WHERE tenant_id = ${tenantId} AND sanction_id = ${sanctionId}
      ORDER BY kind, due_date NULLS LAST, created_at
    `.execute(tx);
    return res.rows;
  }

  async findItem(tx: Tx, tenantId: string, id: string): Promise<OtcPddItemRow | null> {
    const res = await sql<OtcPddItemRow>`
      SELECT * FROM app.otc_pdd_item WHERE tenant_id = ${tenantId} AND id = ${id}
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async insertItem(tx: Tx, row: OtcPddItemRow): Promise<OtcPddItemRow> {
    const res = await sql<OtcPddItemRow>`
      INSERT INTO app.otc_pdd_item (
        id, tenant_id, sanction_id, kind, description, status, due_date, document_id,
        lock_version, created_by, updated_by
      ) VALUES (
        ${row.id}, ${row.tenant_id}, ${row.sanction_id}, ${row.kind}, ${row.description}, ${row.status},
        ${row.due_date}, ${row.document_id}, ${row.lock_version}, ${row.created_by}, ${row.updated_by}
      )
      RETURNING *
    `.execute(tx);
    return res.rows[0]!;
  }

  async updateItem(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<OtcPddItemRow>,
  ): Promise<OtcPddItemRow | null> {
    const res = await sql<OtcPddItemRow>`
      UPDATE app.otc_pdd_item SET
        description = ${updates.description},
        status = ${updates.status},
        due_date = ${updates.due_date ?? null},
        document_id = ${updates.document_id ?? null},
        received_at = ${updates.received_at ?? null},
        received_by = ${updates.received_by ?? null},
        updated_by = ${updates.updated_by},
        lock_version = lock_version + 1
      WHERE tenant_id = ${tenantId} AND id = ${id} AND lock_version = ${expectedLockVersion}
      RETURNING *
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async findOffer(tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionOfferRow | null> {
    const res = await sql<SanctionOfferRow>`
      SELECT * FROM app.sanction_offer WHERE tenant_id = ${tenantId} AND sanction_id = ${sanctionId}
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async insertOffer(tx: Tx, row: SanctionOfferRow): Promise<SanctionOfferRow> {
    const res = await sql<SanctionOfferRow>`
      INSERT INTO app.sanction_offer (
        id, tenant_id, sanction_id, final_amount, final_tenure_months, final_rate_value, final_rate_type,
        emi_amount, processing_fee, accepted_on, notes, lock_version, created_by, updated_by
      ) VALUES (
        ${row.id}, ${row.tenant_id}, ${row.sanction_id}, ${row.final_amount}, ${row.final_tenure_months},
        ${row.final_rate_value}, ${row.final_rate_type}, ${row.emi_amount}, ${row.processing_fee},
        ${row.accepted_on}, ${row.notes}, ${row.lock_version}, ${row.created_by}, ${row.updated_by}
      )
      RETURNING *
    `.execute(tx);
    return res.rows[0]!;
  }

  async updateOffer(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<SanctionOfferRow>,
  ): Promise<SanctionOfferRow | null> {
    const res = await sql<SanctionOfferRow>`
      UPDATE app.sanction_offer SET
        final_amount = ${updates.final_amount ?? null},
        final_tenure_months = ${updates.final_tenure_months ?? null},
        final_rate_value = ${updates.final_rate_value ?? null},
        final_rate_type = ${updates.final_rate_type ?? null},
        emi_amount = ${updates.emi_amount ?? null},
        processing_fee = ${updates.processing_fee ?? null},
        accepted_on = ${updates.accepted_on ?? null},
        notes = ${updates.notes ?? null},
        updated_by = ${updates.updated_by},
        lock_version = lock_version + 1
      WHERE tenant_id = ${tenantId} AND id = ${id} AND lock_version = ${expectedLockVersion}
      RETURNING *
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async findState(tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionStateRow | null> {
    const res = await sql<SanctionStateRow>`
      SELECT id, tenant_id, mandate_status, mandate_reference, esign_status, esign_completed_at, lock_version
      FROM app.sanction WHERE tenant_id = ${tenantId} AND id = ${sanctionId}
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async updateState(
    tx: Tx,
    tenantId: string,
    sanctionId: string,
    expectedLockVersion: number,
    updates: Pick<
      SanctionStateRow,
      'mandate_status' | 'mandate_reference' | 'esign_status' | 'esign_completed_at'
    > & {
      updated_by: string;
    },
  ): Promise<SanctionStateRow | null> {
    const res = await sql<SanctionStateRow>`
      UPDATE app.sanction SET
        mandate_status = ${updates.mandate_status},
        mandate_reference = ${updates.mandate_reference},
        esign_status = ${updates.esign_status},
        esign_completed_at = ${updates.esign_completed_at},
        updated_by = ${updates.updated_by},
        lock_version = lock_version + 1
      WHERE tenant_id = ${tenantId} AND id = ${sanctionId} AND lock_version = ${expectedLockVersion}
      RETURNING id, tenant_id, mandate_status, mandate_reference, esign_status, esign_completed_at, lock_version
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  /**
   * The sweep's read. Joined up to the lender case and application because a task needs a branch, and this module
   * must not read loan_application itself — the branch is resolved through ApplicationPort by the caller, which is
   * why application_id travels with each row rather than the branch.
   */
  async listOverdue(
    tx: Tx,
    tenantId: string,
    today: string,
  ): Promise<{ conditions: OverdueRow[]; items: OverdueRow[] }> {
    const conditions = await sql<OverdueRow>`
      SELECT c.id, c.sanction_id, s.lender_case_id, lc.application_id, c.owner_user_id, c.updated_by,
             c.text AS label
      FROM app.sanction_condition c
      JOIN app.sanction s ON s.tenant_id = c.tenant_id AND s.id = c.sanction_id
      JOIN app.lender_case lc ON lc.tenant_id = s.tenant_id AND lc.id = s.lender_case_id
      WHERE c.tenant_id = ${tenantId} AND c.status = 'OPEN'
        AND c.due_date IS NOT NULL AND c.due_date < ${today}::date
      ORDER BY c.due_date
    `.execute(tx);

    const items = await sql<OverdueRow>`
      SELECT i.id, i.sanction_id, s.lender_case_id, lc.application_id, NULL::text AS owner_user_id, i.updated_by,
             i.description AS label
      FROM app.otc_pdd_item i
      JOIN app.sanction s ON s.tenant_id = i.tenant_id AND s.id = i.sanction_id
      JOIN app.lender_case lc ON lc.tenant_id = s.tenant_id AND lc.id = s.lender_case_id
      WHERE i.tenant_id = ${tenantId} AND i.status = 'PENDING'
        AND i.due_date IS NOT NULL AND i.due_date < ${today}::date
      ORDER BY i.due_date
    `.execute(tx);

    return { conditions: conditions.rows, items: items.rows };
  }
}

/**
 * What the unit tests run against. Same contract, no database: the rules worth testing here (optimistic locking,
 * which rows the sweep picks up, that a met condition is never re-closed) are all decisions in the service.
 */
export class InMemoryPostSanctionRepository implements PostSanctionRepository {
  conditions: SanctionConditionRow[] = [];
  items: OtcPddItemRow[] = [];
  offers: SanctionOfferRow[] = [];
  states: SanctionStateRow[] = [];
  /** Filled by the test when it needs the sweep to resolve a case; keyed by sanction id. */
  caseOf: Record<string, { lenderCaseId: string; applicationId: string }> = {};

  private static day(value: Date | null): string | null {
    if (value === null) return null;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }

  async listConditions(_tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionConditionRow[]> {
    return this.conditions.filter((c) => c.tenant_id === tenantId && c.sanction_id === sanctionId);
  }

  async findCondition(_tx: Tx, tenantId: string, id: string): Promise<SanctionConditionRow | null> {
    return this.conditions.find((c) => c.tenant_id === tenantId && c.id === id) ?? null;
  }

  async findOpenConditionByText(
    _tx: Tx,
    tenantId: string,
    sanctionId: string,
    text: string,
  ): Promise<SanctionConditionRow | null> {
    const wanted = text.trim().toLowerCase();
    return (
      this.conditions.find(
        (c) =>
          c.tenant_id === tenantId &&
          c.sanction_id === sanctionId &&
          c.status === 'OPEN' &&
          c.text.trim().toLowerCase() === wanted,
      ) ?? null
    );
  }

  async insertCondition(_tx: Tx, row: SanctionConditionRow): Promise<SanctionConditionRow> {
    this.conditions.push(row);
    return row;
  }

  async updateCondition(
    _tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<SanctionConditionRow>,
  ): Promise<SanctionConditionRow | null> {
    const index = this.conditions.findIndex(
      (c) => c.tenant_id === tenantId && c.id === id && c.lock_version === expectedLockVersion,
    );
    if (index < 0) return null;
    const merged = { ...this.conditions[index]!, ...updates, lock_version: expectedLockVersion + 1 };
    this.conditions[index] = merged;
    return merged;
  }

  async listItems(_tx: Tx, tenantId: string, sanctionId: string): Promise<OtcPddItemRow[]> {
    return this.items.filter((i) => i.tenant_id === tenantId && i.sanction_id === sanctionId);
  }

  async findItem(_tx: Tx, tenantId: string, id: string): Promise<OtcPddItemRow | null> {
    return this.items.find((i) => i.tenant_id === tenantId && i.id === id) ?? null;
  }

  async insertItem(_tx: Tx, row: OtcPddItemRow): Promise<OtcPddItemRow> {
    this.items.push(row);
    return row;
  }

  async updateItem(
    _tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<OtcPddItemRow>,
  ): Promise<OtcPddItemRow | null> {
    const index = this.items.findIndex(
      (i) => i.tenant_id === tenantId && i.id === id && i.lock_version === expectedLockVersion,
    );
    if (index < 0) return null;
    const merged = { ...this.items[index]!, ...updates, lock_version: expectedLockVersion + 1 };
    this.items[index] = merged;
    return merged;
  }

  async findOffer(_tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionOfferRow | null> {
    return this.offers.find((o) => o.tenant_id === tenantId && o.sanction_id === sanctionId) ?? null;
  }

  async insertOffer(_tx: Tx, row: SanctionOfferRow): Promise<SanctionOfferRow> {
    this.offers.push(row);
    return row;
  }

  async updateOffer(
    _tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<SanctionOfferRow>,
  ): Promise<SanctionOfferRow | null> {
    const index = this.offers.findIndex(
      (o) => o.tenant_id === tenantId && o.id === id && o.lock_version === expectedLockVersion,
    );
    if (index < 0) return null;
    const merged = { ...this.offers[index]!, ...updates, lock_version: expectedLockVersion + 1 };
    this.offers[index] = merged;
    return merged;
  }

  async findState(_tx: Tx, tenantId: string, sanctionId: string): Promise<SanctionStateRow | null> {
    return this.states.find((s) => s.tenant_id === tenantId && s.id === sanctionId) ?? null;
  }

  async updateState(
    _tx: Tx,
    tenantId: string,
    sanctionId: string,
    expectedLockVersion: number,
    updates: Pick<
      SanctionStateRow,
      'mandate_status' | 'mandate_reference' | 'esign_status' | 'esign_completed_at'
    > & {
      updated_by: string;
    },
  ): Promise<SanctionStateRow | null> {
    const index = this.states.findIndex(
      (s) => s.tenant_id === tenantId && s.id === sanctionId && s.lock_version === expectedLockVersion,
    );
    if (index < 0) return null;
    const { updated_by: _ignored, ...columns } = updates;
    const merged = { ...this.states[index]!, ...columns, lock_version: expectedLockVersion + 1 };
    this.states[index] = merged;
    return merged;
  }

  async listOverdue(
    _tx: Tx,
    tenantId: string,
    today: string,
  ): Promise<{ conditions: OverdueRow[]; items: OverdueRow[] }> {
    const link = (sanctionId: string) =>
      this.caseOf[sanctionId] ?? { lenderCaseId: `lcs_${sanctionId}`, applicationId: `app_${sanctionId}` };

    const conditions = this.conditions
      .filter(
        (c) =>
          c.tenant_id === tenantId &&
          c.status === 'OPEN' &&
          c.due_date !== null &&
          InMemoryPostSanctionRepository.day(c.due_date)! < today,
      )
      .map((c) => ({
        id: c.id,
        sanction_id: c.sanction_id,
        lender_case_id: link(c.sanction_id).lenderCaseId,
        application_id: link(c.sanction_id).applicationId,
        owner_user_id: c.owner_user_id,
        updated_by: c.updated_by,
        label: c.text,
      }));

    const items = this.items
      .filter(
        (i) =>
          i.tenant_id === tenantId &&
          i.status === 'PENDING' &&
          i.due_date !== null &&
          InMemoryPostSanctionRepository.day(i.due_date)! < today,
      )
      .map((i) => ({
        id: i.id,
        sanction_id: i.sanction_id,
        lender_case_id: link(i.sanction_id).lenderCaseId,
        application_id: link(i.sanction_id).applicationId,
        owner_user_id: null,
        updated_by: i.updated_by,
        label: i.description,
      }));

    return { conditions, items };
  }
}

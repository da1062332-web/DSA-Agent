// apps/api/src/modules/origination/lender-cases/fees-repository.ts — owner: Devyani (MOD-LNC, P4-09).
//
// Kept apart from repository.ts on purpose: that file is the lender-case store three people's merges go through,
// and none of this touches those tables. lender_case itself is read here only to prove a case exists before a fee
// is hung off it — same module, same owner, so no port is needed.
//
// The in-memory implementation is what the unit tests run against, the same arrangement as the post-sanction repo.
import type { Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { LenderFeeRow } from './fees-types';

/** A fee the reminder sweep found still unpaid, with what the task needs to name an owner and a branch. */
export interface RemindableFeeRow {
  id: string;
  lender_case_id: string;
  application_id: string;
  updated_by: string;
  fee_type: string;
  amount: string;
}

export interface LenderFeeRepository {
  caseExists(tx: Tx, tenantId: string, lenderCaseId: string): Promise<boolean>;
  listByCase(tx: Tx, tenantId: string, lenderCaseId: string): Promise<LenderFeeRow[]>;
  find(tx: Tx, tenantId: string, id: string): Promise<LenderFeeRow | null>;
  insert(tx: Tx, row: LenderFeeRow): Promise<LenderFeeRow>;
  update(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<LenderFeeRow>,
  ): Promise<LenderFeeRow | null>;
  /** Fees still EXPECTED whose chase day has passed, i.e. recorded before `chaseBefore`. */
  listRemindable(tx: Tx, tenantId: string, chaseBefore: string): Promise<RemindableFeeRow[]>;
}

export class SqlLenderFeeRepository implements LenderFeeRepository {
  async caseExists(tx: Tx, tenantId: string, lenderCaseId: string): Promise<boolean> {
    const res = await sql<{ id: string }>`
      SELECT id FROM app.lender_case WHERE tenant_id = ${tenantId} AND id = ${lenderCaseId}
    `.execute(tx);
    return res.rows.length > 0;
  }

  async listByCase(tx: Tx, tenantId: string, lenderCaseId: string): Promise<LenderFeeRow[]> {
    const res = await sql<LenderFeeRow>`
      SELECT * FROM app.lender_fee_record
      WHERE tenant_id = ${tenantId} AND lender_case_id = ${lenderCaseId}
      ORDER BY created_at
    `.execute(tx);
    return res.rows;
  }

  async find(tx: Tx, tenantId: string, id: string): Promise<LenderFeeRow | null> {
    const res = await sql<LenderFeeRow>`
      SELECT * FROM app.lender_fee_record WHERE tenant_id = ${tenantId} AND id = ${id}
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async insert(tx: Tx, row: LenderFeeRow): Promise<LenderFeeRow> {
    const res = await sql<LenderFeeRow>`
      INSERT INTO app.lender_fee_record (
        id, tenant_id, lender_case_id, fee_type, amount, mode, receipt_ref, paid_on, status, notes,
        lock_version, created_by, updated_by
      ) VALUES (
        ${row.id}, ${row.tenant_id}, ${row.lender_case_id}, ${row.fee_type}, ${row.amount}, ${row.mode},
        ${row.receipt_ref}, ${row.paid_on}, ${row.status}, ${row.notes},
        ${row.lock_version}, ${row.created_by}, ${row.updated_by}
      )
      RETURNING *
    `.execute(tx);
    return res.rows[0]!;
  }

  async update(
    tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<LenderFeeRow>,
  ): Promise<LenderFeeRow | null> {
    // COALESCE is wrong for the nullable fields: clearing a mode, a receipt reference or a payment date has to be
    // able to write null, and the caller has already merged the row, so every column is sent as it should end up.
    const res = await sql<LenderFeeRow>`
      UPDATE app.lender_fee_record SET
        fee_type = ${updates.fee_type},
        amount = ${updates.amount},
        mode = ${updates.mode ?? null},
        receipt_ref = ${updates.receipt_ref ?? null},
        paid_on = ${updates.paid_on ?? null},
        status = ${updates.status},
        notes = ${updates.notes ?? null},
        updated_by = ${updates.updated_by},
        lock_version = lock_version + 1
      WHERE tenant_id = ${tenantId} AND id = ${id} AND lock_version = ${expectedLockVersion}
      RETURNING *
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async listRemindable(tx: Tx, tenantId: string, chaseBefore: string): Promise<RemindableFeeRow[]> {
    // created_at is a timestamptz and chaseBefore a calendar day, so the comparison is made on days in the server's
    // own zone rather than on the instant, which is the same rule the response's `overdue` follows.
    const res = await sql<RemindableFeeRow>`
      SELECT f.id, f.lender_case_id, lc.application_id, f.updated_by, f.fee_type, f.amount
      FROM app.lender_fee_record f
      JOIN app.lender_case lc ON lc.tenant_id = f.tenant_id AND lc.id = f.lender_case_id
      WHERE f.tenant_id = ${tenantId} AND f.status = 'EXPECTED'
        AND f.created_at::date < ${chaseBefore}::date
      ORDER BY f.created_at
    `.execute(tx);
    return res.rows;
  }
}

/**
 * What the unit tests run against. Same contract, no database: the rules worth testing here — optimistic locking,
 * the dated-status rule, which fees the sweep picks up, that a fee is never deleted — are decisions in the service.
 */
export class InMemoryLenderFeeRepository implements LenderFeeRepository {
  readonly fees = new Map<string, LenderFeeRow>();
  readonly cases = new Set<string>();

  /** Tests declare the cases that exist; anything else is a 404, as an unknown id must be. */
  addCase(tenantId: string, lenderCaseId: string, applicationId = 'app_SEED'): void {
    this.cases.add(`${tenantId}:${lenderCaseId}`);
    this.applications.set(`${tenantId}:${lenderCaseId}`, applicationId);
  }

  private readonly applications = new Map<string, string>();

  async caseExists(_tx: Tx, tenantId: string, lenderCaseId: string): Promise<boolean> {
    return this.cases.has(`${tenantId}:${lenderCaseId}`);
  }

  async listByCase(_tx: Tx, tenantId: string, lenderCaseId: string): Promise<LenderFeeRow[]> {
    return [...this.fees.values()]
      .filter((f) => f.tenant_id === tenantId && f.lender_case_id === lenderCaseId)
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  }

  async find(_tx: Tx, tenantId: string, id: string): Promise<LenderFeeRow | null> {
    const row = this.fees.get(id);
    return row && row.tenant_id === tenantId ? row : null;
  }

  async insert(_tx: Tx, row: LenderFeeRow): Promise<LenderFeeRow> {
    this.fees.set(row.id, { ...row });
    return { ...row };
  }

  async update(
    _tx: Tx,
    tenantId: string,
    id: string,
    expectedLockVersion: number,
    updates: Partial<LenderFeeRow>,
  ): Promise<LenderFeeRow | null> {
    const row = this.fees.get(id);
    if (!row || row.tenant_id !== tenantId || row.lock_version !== expectedLockVersion) return null;
    const next: LenderFeeRow = {
      ...row,
      ...updates,
      mode: updates.mode ?? null,
      receipt_ref: updates.receipt_ref ?? null,
      paid_on: updates.paid_on ?? null,
      notes: updates.notes ?? null,
      lock_version: row.lock_version + 1,
      updated_at: new Date(),
    };
    this.fees.set(id, next);
    return { ...next };
  }

  async listRemindable(_tx: Tx, tenantId: string, chaseBefore: string): Promise<RemindableFeeRow[]> {
    const cut = new Date(`${chaseBefore}T00:00:00`);
    return [...this.fees.values()]
      .filter((f) => f.tenant_id === tenantId && f.status === 'EXPECTED' && f.created_at < cut)
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
      .map((f) => ({
        id: f.id,
        lender_case_id: f.lender_case_id,
        application_id: this.applications.get(`${tenantId}:${f.lender_case_id}`) ?? 'app_SEED',
        updated_by: f.updated_by,
        fee_type: f.fee_type,
        amount: f.amount,
      }));
  }
}

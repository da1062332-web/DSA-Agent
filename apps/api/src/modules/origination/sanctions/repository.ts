import type { Tx } from '@dsa/contracts';
import type { DisbursementTrancheRow, SanctionRow } from './types';

export interface OutboxEventRecord {
  id: string;
  tenantId: string;
  eventName: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  occurredAt?: string;
}

export interface LenderCaseSummary {
  id: string;
  tenant_id: string;
  application_id: string;
  lender_id: string;
  product_version_id: string | null;
  status: string;
  lock_version: number;
}

/** DEF-R11-02: one stored response per (tenant, principal, Idempotency-Key) in the kernel idempotency_key table. */
export interface StoredIdempotentResponse {
  requestHash: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  responseStatus: number | null;
  responseBody: unknown;
}

export interface SanctionRepository {
  findLenderCase(tx: Tx, tenantId: string, caseId: string): Promise<LenderCaseSummary | null>;
  listLenderCasesByApplication(tx: Tx, tenantId: string, applicationId: string): Promise<LenderCaseSummary[]>;
  /** A payout proof: an uploaded, scan-passed document of this application. */
  isProofDocument(tx: Tx, tenantId: string, documentId: string, applicationId: string): Promise<boolean>;
  findSanctionById(tx: Tx, tenantId: string, id: string): Promise<SanctionRow | null>;
  listSanctionsByCase(tx: Tx, tenantId: string, lenderCaseId: string): Promise<SanctionRow[]>;
  listAllSanctions(
    tx: Tx,
    tenantId: string,
    filter?: { status?: string; limit?: number },
  ): Promise<SanctionRow[]>;
  insertSanction(tx: Tx, row: SanctionRow): Promise<SanctionRow>;
  updateSanction(tx: Tx, row: SanctionRow): Promise<SanctionRow>;
  findTrancheById(tx: Tx, tenantId: string, id: string): Promise<DisbursementTrancheRow | null>;
  listTranchesBySanction(tx: Tx, tenantId: string, sanctionId: string): Promise<DisbursementTrancheRow[]>;
  listAllTranches(
    tx: Tx,
    tenantId: string,
    filter?: { status?: string; limit?: number },
  ): Promise<DisbursementTrancheRow[]>;
  insertTranche(tx: Tx, row: DisbursementTrancheRow): Promise<DisbursementTrancheRow>;
  updateTranche(tx: Tx, row: DisbursementTrancheRow): Promise<DisbursementTrancheRow>;
  updateLenderCaseStatus(
    tx: Tx,
    tenantId: string,
    caseId: string,
    newStatus: string,
    actor: string,
    reasonText?: string | null,
  ): Promise<void>;
  findExpiringSanctions(tx: Tx, tenantId: string, currentDate: string): Promise<SanctionRow[]>;
  emitOutboxEvent(tx: Tx, event: OutboxEventRecord): Promise<void>;
  /** Serialises requests that share an Idempotency-Key until the transaction ends, then reads the stored response. */
  lockAndFindIdempotent(
    tx: Tx,
    tenantId: string,
    principalId: string,
    key: string,
  ): Promise<StoredIdempotentResponse | null>;
  saveIdempotent(
    tx: Tx,
    row: {
      tenantId: string;
      principalId: string;
      key: string;
      method: string;
      path: string;
      requestHash: string;
      responseStatus: number;
      responseBody: unknown;
      resourceRef: string | null;
    },
  ): Promise<void>;
}

/**
 * DEF-R11-07: node-postgres turns a `date` column into a JS Date at local midnight, which then serialises as the
 * previous day in UTC ("2026-12-04T18:30:00.000Z" for 5 Dec in IST) and never compares equal to a YYYY-MM-DD string
 * (so the sanction-expiry check silently passed). Date-only columns are handed back as YYYY-MM-DD.
 */
const DATE_ONLY_COLUMNS = ['sanction_date', 'valid_until', 'disbursed_on'] as const;

function toDateOnly(value: unknown): unknown {
  if (!(value instanceof Date)) return value;
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, '0');
  const d = String(value.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Rows come from an untyped driver result (as everywhere in this repository), so the helper keeps that type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withDateOnly(rows: any[]): any[] {
  return rows.map((row: Record<string, unknown>) => {
    const r = { ...row };
    for (const c of DATE_ONLY_COLUMNS) if (c in r) r[c] = toDateOnly(r[c]);
    return r;
  });
}

export class SqlSanctionRepository implements SanctionRepository {
  async isProofDocument(
    tx: Tx,
    tenantId: string,
    documentId: string,
    applicationId: string,
  ): Promise<boolean> {
    const res = await (tx as any).query(
      `SELECT 1 FROM app.document d
         JOIN app.document_version v ON v.tenant_id = d.tenant_id AND v.id = d.current_version_id
        WHERE d.tenant_id = $1 AND d.id = $2 AND d.application_id = $3
          AND d.status = 'ACTIVE' AND v.scan_status = 'CLEAN'`,
      [tenantId, documentId, applicationId],
    );
    return res.rows.length > 0;
  }

  async findLenderCase(tx: Tx, tenantId: string, caseId: string): Promise<LenderCaseSummary | null> {
    const res = await (tx as any).query(
      `SELECT id, tenant_id, application_id, lender_id, product_version_id, status, lock_version
       FROM app.lender_case
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, caseId],
    );
    return res.rows[0] ?? null;
  }

  async listLenderCasesByApplication(
    tx: Tx,
    tenantId: string,
    applicationId: string,
  ): Promise<LenderCaseSummary[]> {
    const res = await (tx as any).query(
      `SELECT id, tenant_id, application_id, lender_id, product_version_id, status, lock_version
       FROM app.lender_case
       WHERE tenant_id = $1 AND application_id = $2`,
      [tenantId, applicationId],
    );
    return res.rows;
  }

  async findSanctionById(tx: Tx, tenantId: string, id: string): Promise<SanctionRow | null> {
    const res = await (tx as any).query(`SELECT * FROM app.sanction WHERE tenant_id = $1 AND id = $2`, [
      tenantId,
      id,
    ]);
    return withDateOnly(res.rows)[0] ?? null;
  }

  async listSanctionsByCase(tx: Tx, tenantId: string, lenderCaseId: string): Promise<SanctionRow[]> {
    const res = await (tx as any).query(
      `SELECT s.*, c.lender_id, c.application_id FROM app.sanction s
         LEFT JOIN app.lender_case c ON c.tenant_id = s.tenant_id AND c.id = s.lender_case_id
        WHERE s.tenant_id = $1 AND s.lender_case_id = $2
        ORDER BY s.version ASC`,
      [tenantId, lenderCaseId],
    );
    return withDateOnly(res.rows);
  }

  async listAllSanctions(
    tx: Tx,
    tenantId: string,
    filter?: { status?: string; limit?: number },
  ): Promise<SanctionRow[]> {
    const limit = Math.min(filter?.limit ?? 100, 200);
    if (filter?.status) {
      const res = await (tx as any).query(
        `SELECT s.*, c.lender_id, c.application_id FROM app.sanction s
         LEFT JOIN app.lender_case c ON c.tenant_id = s.tenant_id AND c.id = s.lender_case_id
          WHERE s.tenant_id = $1 AND s.status = $2 ORDER BY s.created_at DESC LIMIT $3`,
        [tenantId, filter.status, limit],
      );
      return withDateOnly(res.rows);
    }
    const res = await (tx as any).query(
      `SELECT s.*, c.lender_id, c.application_id FROM app.sanction s
         LEFT JOIN app.lender_case c ON c.tenant_id = s.tenant_id AND c.id = s.lender_case_id
        WHERE s.tenant_id = $1 ORDER BY s.created_at DESC LIMIT $2`,
      [tenantId, limit],
    );
    return withDateOnly(res.rows);
  }

  async insertSanction(tx: Tx, row: SanctionRow): Promise<SanctionRow> {
    const res = await (tx as any).query(
      `INSERT INTO app.sanction (
        id, tenant_id, lender_case_id, version, amount, tenure_months, rate_value,
        rate_type, benchmark_text, fees_text, conditions, sanction_date, valid_until,
        letter_document_id, status, source, cancel_reason, lock_version,
        created_at, created_by, updated_at, updated_by
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13,
        $14, $15, $16, $17, $18,
        $19, $20, $21, $22
      ) RETURNING *`,
      [
        row.id,
        row.tenant_id,
        row.lender_case_id,
        row.version,
        row.amount,
        row.tenure_months,
        row.rate_value,
        row.rate_type,
        row.benchmark_text,
        row.fees_text,
        row.conditions,
        row.sanction_date,
        row.valid_until,
        row.letter_document_id,
        row.status,
        row.source,
        row.cancel_reason,
        row.lock_version,
        row.created_at,
        row.created_by,
        row.updated_at,
        row.updated_by,
      ],
    );
    return withDateOnly(res.rows)[0];
  }

  async updateSanction(tx: Tx, row: SanctionRow): Promise<SanctionRow> {
    const res = await (tx as any).query(
      `UPDATE app.sanction SET
        status = $3,
        cancel_reason = $4,
        lock_version = lock_version + 1,
        updated_at = now(),
        updated_by = $5
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [row.tenant_id, row.id, row.status, row.cancel_reason, row.updated_by],
    );
    return withDateOnly(res.rows)[0];
  }

  async findTrancheById(tx: Tx, tenantId: string, id: string): Promise<DisbursementTrancheRow | null> {
    const res = await (tx as any).query(
      `SELECT * FROM app.disbursement_tranche WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
    return withDateOnly(res.rows)[0] ?? null;
  }

  async listTranchesBySanction(
    tx: Tx,
    tenantId: string,
    sanctionId: string,
  ): Promise<DisbursementTrancheRow[]> {
    const res = await (tx as any).query(
      `SELECT * FROM app.disbursement_tranche
       WHERE tenant_id = $1 AND sanction_id = $2
       ORDER BY tranche_no ASC`,
      [tenantId, sanctionId],
    );
    return withDateOnly(res.rows);
  }

  async listAllTranches(
    tx: Tx,
    tenantId: string,
    filter?: { status?: string; limit?: number },
  ): Promise<DisbursementTrancheRow[]> {
    const limit = Math.min(filter?.limit ?? 100, 200);
    if (filter?.status) {
      const res = await (tx as any).query(
        `SELECT d.*, c.lender_id FROM app.disbursement_tranche d
           LEFT JOIN app.sanction s ON s.tenant_id = d.tenant_id AND s.id = d.sanction_id
           LEFT JOIN app.lender_case c ON c.tenant_id = s.tenant_id AND c.id = s.lender_case_id
          WHERE d.tenant_id = $1 AND d.status = $2 ORDER BY d.created_at DESC LIMIT $3`,
        [tenantId, filter.status, limit],
      );
      return withDateOnly(res.rows);
    }
    const res = await (tx as any).query(
      `SELECT d.*, c.lender_id FROM app.disbursement_tranche d
         LEFT JOIN app.sanction s ON s.tenant_id = d.tenant_id AND s.id = d.sanction_id
         LEFT JOIN app.lender_case c ON c.tenant_id = s.tenant_id AND c.id = s.lender_case_id
        WHERE d.tenant_id = $1 ORDER BY d.created_at DESC LIMIT $2`,
      [tenantId, limit],
    );
    return withDateOnly(res.rows);
  }

  async insertTranche(tx: Tx, row: DisbursementTrancheRow): Promise<DisbursementTrancheRow> {
    const res = await (tx as any).query(
      `INSERT INTO app.disbursement_tranche (
        id, tenant_id, sanction_id, tranche_no, amount, currency, disbursed_on,
        utr_ciphertext, utr_masked, loan_account_ciphertext, loan_account_masked,
        evidence_document_id, status, recorded_by, verified_by, verified_at,
        verification_comment, exception_approval_id, voided_by, void_reason,
        replaced_by_tranche_id, lock_version, created_at, created_by, updated_at, updated_by
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11,
        $12, $13, $14, $15, $16,
        $17, $18, $19, $20,
        $21, $22, $23, $24, $25, $26
      ) RETURNING *`,
      [
        row.id,
        row.tenant_id,
        row.sanction_id,
        row.tranche_no,
        row.amount,
        row.currency,
        row.disbursed_on,
        row.utr_ciphertext,
        row.utr_masked,
        row.loan_account_ciphertext,
        row.loan_account_masked,
        row.evidence_document_id,
        row.status,
        row.recorded_by,
        row.verified_by,
        row.verified_at,
        row.verification_comment,
        row.exception_approval_id,
        row.voided_by,
        row.void_reason,
        row.replaced_by_tranche_id,
        row.lock_version,
        row.created_at,
        row.created_by,
        row.updated_at,
        row.updated_by,
      ],
    );
    return withDateOnly(res.rows)[0];
  }

  async updateTranche(tx: Tx, row: DisbursementTrancheRow): Promise<DisbursementTrancheRow> {
    const res = await (tx as any).query(
      `UPDATE app.disbursement_tranche SET
        status = $3,
        verified_by = $4,
        verified_at = $5,
        verification_comment = $6,
        exception_approval_id = $7,
        voided_by = $8,
        void_reason = $9,
        replaced_by_tranche_id = $10,
        lock_version = lock_version + 1,
        updated_at = now(),
        updated_by = $11
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [
        row.tenant_id,
        row.id,
        row.status,
        row.verified_by,
        row.verified_at,
        row.verification_comment,
        row.exception_approval_id,
        row.voided_by,
        row.void_reason,
        row.replaced_by_tranche_id,
        row.updated_by,
      ],
    );
    return withDateOnly(res.rows)[0];
  }

  async updateLenderCaseStatus(
    tx: Tx,
    tenantId: string,
    caseId: string,
    newStatus: string,
    actor: string,
    reasonText?: string | null,
  ): Promise<void> {
    const oldCase = await this.findLenderCase(tx, tenantId, caseId);
    if (!oldCase) return;

    await (tx as any).query(
      `UPDATE app.lender_case SET
        status = $3,
        last_status_at = now(),
        lock_version = lock_version + 1,
        updated_at = now(),
        updated_by = $4
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, caseId, newStatus, actor],
    );

    const histId = `lcsh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await (tx as any).query(
      `INSERT INTO app.lender_case_status_history (
        id, tenant_id, lender_case_id, from_status, to_status, status_source, reason_text, actor, occurred_at
      ) VALUES ($1, $2, $3, $4, $5, 'MANUAL', $6, $7, now())`,
      [histId, tenantId, caseId, oldCase.status, newStatus, reasonText ?? null, actor],
    );
  }

  async findExpiringSanctions(tx: Tx, tenantId: string, currentDate: string): Promise<SanctionRow[]> {
    const res = await (tx as any).query(
      `SELECT * FROM app.sanction
       WHERE tenant_id = $1 AND status = 'ACTIVE' AND valid_until < $2
       ORDER BY valid_until ASC`,
      [tenantId, currentDate],
    );
    return withDateOnly(res.rows);
  }

  async emitOutboxEvent(tx: Tx, event: OutboxEventRecord): Promise<void> {
    const rawType = event.eventName.replace(/:/g, '.').toLowerCase();
    const eventType = /^[a-z_]+\.[a-z_]+$/.test(rawType) ? rawType : 'sanction.updated';
    await (tx as any).query(
      `INSERT INTO app.outbox_event (
        id, tenant_id, event_type, event_version, subject_type, subject_id,
        payload, correlation_id, chain_depth, created_at
      ) VALUES ($1, $2, $3, 1, $4, $5, $6::jsonb, 'system', 0, now())`,
      [
        event.id,
        event.tenantId,
        eventType,
        event.aggregateType,
        event.aggregateId,
        JSON.stringify(event.payload),
      ],
    );
  }

  async lockAndFindIdempotent(
    tx: Tx,
    tenantId: string,
    principalId: string,
    key: string,
  ): Promise<StoredIdempotentResponse | null> {
    // Transaction-scoped advisory lock: a concurrent request with the same key waits here until the first commits,
    // then finds its stored response instead of recording a second tranche.
    await (tx as any).query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
      `idem:${tenantId}:${principalId}:${key}`,
    ]);
    const res = await (tx as any).query(
      `SELECT request_hash, status, response_status, response_body
       FROM app.idempotency_key
       WHERE tenant_id = $1 AND principal_id = $2 AND key = $3 AND expires_at > now()`,
      [tenantId, principalId, key],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      requestHash: String(r.request_hash).trim(),
      status: r.status,
      responseStatus: r.response_status ?? null,
      responseBody: r.response_body ?? null,
    };
  }

  async saveIdempotent(
    tx: Tx,
    row: {
      tenantId: string;
      principalId: string;
      key: string;
      method: string;
      path: string;
      requestHash: string;
      responseStatus: number;
      responseBody: unknown;
      resourceRef: string | null;
    },
  ): Promise<void> {
    await (tx as any).query(
      `INSERT INTO app.idempotency_key (
        tenant_id, principal_id, key, method, path, request_hash, status, response_status, response_body, resource_ref
      ) VALUES ($1, $2, $3, $4, $5, $6, 'COMPLETED', $7, $8::jsonb, $9)
      ON CONFLICT (tenant_id, principal_id, key) DO UPDATE SET
        method = EXCLUDED.method, path = EXCLUDED.path, request_hash = EXCLUDED.request_hash,
        status = 'COMPLETED', response_status = EXCLUDED.response_status,
        response_body = EXCLUDED.response_body, resource_ref = EXCLUDED.resource_ref,
        created_at = now(), expires_at = now() + interval '24 hours'`,
      [
        row.tenantId,
        row.principalId,
        row.key,
        row.method,
        row.path,
        row.requestHash,
        row.responseStatus,
        JSON.stringify(row.responseBody),
        row.resourceRef,
      ],
    );
  }
}

export class InMemorySanctionRepository implements SanctionRepository {
  readonly sanctions = new Map<string, SanctionRow>();
  readonly tranches = new Map<string, DisbursementTrancheRow>();
  readonly lenderCases = new Map<string, LenderCaseSummary>();
  /** `tenantId:documentId` → the application the document was uploaded to. */
  readonly proofDocuments = new Map<string, string>();
  readonly outboxEvents: OutboxEventRecord[] = [];
  readonly idempotency = new Map<string, StoredIdempotentResponse>();

  async lockAndFindIdempotent(
    _tx: Tx,
    tenantId: string,
    principalId: string,
    key: string,
  ): Promise<StoredIdempotentResponse | null> {
    return this.idempotency.get(`${tenantId}:${principalId}:${key}`) ?? null;
  }

  async saveIdempotent(
    _tx: Tx,
    row: {
      tenantId: string;
      principalId: string;
      key: string;
      requestHash: string;
      responseStatus: number;
      responseBody: unknown;
    },
  ): Promise<void> {
    this.idempotency.set(`${row.tenantId}:${row.principalId}:${row.key}`, {
      requestHash: row.requestHash,
      status: 'COMPLETED',
      responseStatus: row.responseStatus,
      responseBody: row.responseBody,
    });
  }

  async isProofDocument(
    _tx: Tx,
    tenantId: string,
    documentId: string,
    applicationId: string,
  ): Promise<boolean> {
    return this.proofDocuments.get(`${tenantId}:${documentId}`) === applicationId;
  }

  async findLenderCase(_tx: Tx, tenantId: string, caseId: string): Promise<LenderCaseSummary | null> {
    const k = `${tenantId}:${caseId}`;
    return this.lenderCases.get(k) ?? null;
  }

  async listLenderCasesByApplication(
    _tx: Tx,
    tenantId: string,
    applicationId: string,
  ): Promise<LenderCaseSummary[]> {
    return Array.from(this.lenderCases.values()).filter(
      (c) => c.tenant_id === tenantId && c.application_id === applicationId,
    );
  }

  async findSanctionById(_tx: Tx, tenantId: string, id: string): Promise<SanctionRow | null> {
    const k = `${tenantId}:${id}`;
    return this.sanctions.get(k) ?? null;
  }

  async listSanctionsByCase(_tx: Tx, tenantId: string, lenderCaseId: string): Promise<SanctionRow[]> {
    return Array.from(this.sanctions.values())
      .filter((s) => s.tenant_id === tenantId && s.lender_case_id === lenderCaseId)
      .sort((a, b) => a.version - b.version);
  }

  async listAllSanctions(
    _tx: Tx,
    tenantId: string,
    filter?: { status?: string; limit?: number },
  ): Promise<SanctionRow[]> {
    const limit = Math.min(filter?.limit ?? 100, 200);
    let list = Array.from(this.sanctions.values()).filter((s) => s.tenant_id === tenantId);
    if (filter?.status) {
      list = list.filter((s) => s.status === filter.status);
    }
    return list.slice(0, limit);
  }

  async insertSanction(_tx: Tx, row: SanctionRow): Promise<SanctionRow> {
    const k = `${row.tenant_id}:${row.id}`;
    this.sanctions.set(k, { ...row });
    return { ...row };
  }

  async updateSanction(_tx: Tx, row: SanctionRow): Promise<SanctionRow> {
    const k = `${row.tenant_id}:${row.id}`;
    const updated = { ...row, lock_version: row.lock_version + 1, updated_at: new Date().toISOString() };
    this.sanctions.set(k, updated);
    return updated;
  }

  async findTrancheById(_tx: Tx, tenantId: string, id: string): Promise<DisbursementTrancheRow | null> {
    const k = `${tenantId}:${id}`;
    return this.tranches.get(k) ?? null;
  }

  async listTranchesBySanction(
    _tx: Tx,
    tenantId: string,
    sanctionId: string,
  ): Promise<DisbursementTrancheRow[]> {
    return Array.from(this.tranches.values())
      .filter((t) => t.tenant_id === tenantId && t.sanction_id === sanctionId)
      .sort((a, b) => a.tranche_no - b.tranche_no);
  }

  async listAllTranches(
    _tx: Tx,
    tenantId: string,
    filter?: { status?: string; limit?: number },
  ): Promise<DisbursementTrancheRow[]> {
    const limit = Math.min(filter?.limit ?? 100, 200);
    let list = Array.from(this.tranches.values()).filter((t) => t.tenant_id === tenantId);
    if (filter?.status) {
      list = list.filter((t) => t.status === filter.status);
    }
    return list.slice(0, limit);
  }

  async insertTranche(_tx: Tx, row: DisbursementTrancheRow): Promise<DisbursementTrancheRow> {
    const k = `${row.tenant_id}:${row.id}`;
    this.tranches.set(k, { ...row });
    return { ...row };
  }

  async updateTranche(_tx: Tx, row: DisbursementTrancheRow): Promise<DisbursementTrancheRow> {
    const k = `${row.tenant_id}:${row.id}`;
    const updated = { ...row, lock_version: row.lock_version + 1, updated_at: new Date().toISOString() };
    this.tranches.set(k, updated);
    return updated;
  }

  async updateLenderCaseStatus(
    _tx: Tx,
    tenantId: string,
    caseId: string,
    newStatus: string,
    _actor: string,
    _reasonText?: string | null,
  ): Promise<void> {
    const k = `${tenantId}:${caseId}`;
    const existing = this.lenderCases.get(k);
    if (existing) {
      existing.status = newStatus;
      existing.lock_version++;
    }
  }

  async findExpiringSanctions(_tx: Tx, tenantId: string, currentDate: string): Promise<SanctionRow[]> {
    return Array.from(this.sanctions.values())
      .filter((s) => s.tenant_id === tenantId && s.status === 'ACTIVE' && s.valid_until < currentDate)
      .sort((a, b) => a.valid_until.localeCompare(b.valid_until));
  }

  async emitOutboxEvent(_tx: Tx, event: OutboxEventRecord): Promise<void> {
    this.outboxEvents.push(event);
  }
}

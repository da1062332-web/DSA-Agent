// apps/api/src/modules/reconciliation/statement-mapping-service.ts — owner: Devyani (MOD-REC, P2-02, migration 0146).
//
// The mapping a person states once per lender, so the statement parser stops guessing which column holds what.
// Repository and service live in one file because this is a two-endpoint upsert; the reconciliation service beside
// it is 879 lines of another lane's work and there is no reason to add to it.
import {
  AppError,
  type LenderStatementMappingResponse,
  type NegativeNotation,
  type RequestContext,
  type SaveLenderStatementMappingInput,
  type StatementColumnMap,
  type StatementDateFormat,
  type Tx,
  type TxRunner,
  type AuditPort,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { ulid } from 'ulid';

export interface LenderStatementMappingRow {
  id: string;
  tenant_id: string;
  lender_id: string;
  column_map: StatementColumnMap;
  date_format: StatementDateFormat;
  negative_notation: NegativeNotation;
  has_header_row: boolean;
  sheet_name: string | null;
  version: number;
  last_import_at: Date | null;
  lock_version: number;
}

export function toMappingResponse(row: LenderStatementMappingRow): LenderStatementMappingResponse {
  return {
    id: row.id as LenderStatementMappingResponse['id'],
    lenderId: row.lender_id as LenderStatementMappingResponse['lenderId'],
    columnMap: row.column_map,
    dateFormat: row.date_format,
    negativeNotation: row.negative_notation,
    hasHeaderRow: row.has_header_row,
    sheetName: row.sheet_name,
    version: row.version,
    lastImportAt: row.last_import_at === null ? null : row.last_import_at.toISOString(),
    lockVersion: row.lock_version,
  };
}

export interface StatementMappingRepository {
  /**
   * Whether this tenant has a lender with this id.
   *
   * Asked before a save, because the absence of a mapping and the absence of the lender are the same thing to
   * `findByLender` and must not be to the caller: naming another tenant's lender would otherwise take the create
   * path, be stopped by the composite foreign key, and come back as a validation error about a column map.
   * CLAUDE.md: an unknown, other-tenant or out-of-scope id is 404.
   */
  lenderExists(tx: Tx, tenantId: string, lenderId: string): Promise<boolean>;
  findByLender(tx: Tx, tenantId: string, lenderId: string): Promise<LenderStatementMappingRow | null>;
  insert(tx: Tx, row: LenderStatementMappingRow, actor: string): Promise<LenderStatementMappingRow>;
  update(
    tx: Tx,
    tenantId: string,
    lenderId: string,
    expectedLockVersion: number,
    patch: Omit<
      LenderStatementMappingRow,
      'id' | 'tenant_id' | 'lender_id' | 'version' | 'last_import_at' | 'lock_version'
    >,
    actor: string,
  ): Promise<LenderStatementMappingRow | null>;
}

export class SqlStatementMappingRepository implements StatementMappingRepository {
  async lenderExists(tx: Tx, tenantId: string, lenderId: string): Promise<boolean> {
    const res = await sql<{ one: number }>`
      SELECT 1 AS one FROM app.lender WHERE tenant_id = ${tenantId} AND id = ${lenderId}
    `.execute(tx);
    return res.rows.length > 0;
  }

  async findByLender(tx: Tx, tenantId: string, lenderId: string): Promise<LenderStatementMappingRow | null> {
    const res = await sql<LenderStatementMappingRow>`
      SELECT * FROM app.lender_statement_mapping
      WHERE tenant_id = ${tenantId} AND lender_id = ${lenderId}
    `.execute(tx);
    return res.rows[0] ?? null;
  }

  async insert(tx: Tx, row: LenderStatementMappingRow, actor: string): Promise<LenderStatementMappingRow> {
    const res = await sql<LenderStatementMappingRow>`
      INSERT INTO app.lender_statement_mapping (
        id, tenant_id, lender_id, column_map, date_format, negative_notation, has_header_row, sheet_name,
        version, lock_version, created_by, updated_by
      ) VALUES (
        ${row.id}, ${row.tenant_id}, ${row.lender_id}, ${JSON.stringify(row.column_map)}::jsonb,
        ${row.date_format}, ${row.negative_notation}, ${row.has_header_row}, ${row.sheet_name},
        1, 0, ${actor}, ${actor}
      )
      RETURNING *
    `.execute(tx);
    return res.rows[0]!;
  }

  async update(
    tx: Tx,
    tenantId: string,
    lenderId: string,
    expectedLockVersion: number,
    patch: Omit<
      LenderStatementMappingRow,
      'id' | 'tenant_id' | 'lender_id' | 'version' | 'last_import_at' | 'lock_version'
    >,
    actor: string,
  ): Promise<LenderStatementMappingRow | null> {
    // version climbs with every save so an imported statement can record which reading of the file produced it;
    // lock_version is the optimistic guard and climbs with it.
    const res = await sql<LenderStatementMappingRow>`
      UPDATE app.lender_statement_mapping SET
        column_map = ${JSON.stringify(patch.column_map)}::jsonb,
        date_format = ${patch.date_format},
        negative_notation = ${patch.negative_notation},
        has_header_row = ${patch.has_header_row},
        sheet_name = ${patch.sheet_name},
        version = version + 1,
        lock_version = lock_version + 1,
        updated_by = ${actor}
      WHERE tenant_id = ${tenantId} AND lender_id = ${lenderId} AND lock_version = ${expectedLockVersion}
      RETURNING *
    `.execute(tx);
    return res.rows[0] ?? null;
  }
}

/** What the unit tests run against. */
export class InMemoryStatementMappingRepository implements StatementMappingRepository {
  readonly rows = new Map<string, LenderStatementMappingRow>();
  /**
   * The lenders this fake knows of, as `tenant:lender`.
   *
   * Left empty it answers yes to every lender, which is what a test about saving a mapping wants. A test about
   * an unknown lender adds the ones that do exist, and every other id is then a 404.
   */
  readonly knownLenders = new Set<string>();
  private key = (t: string, l: string) => `${t}:${l}`;

  async lenderExists(_tx: Tx, tenantId: string, lenderId: string) {
    return this.knownLenders.size === 0 || this.knownLenders.has(this.key(tenantId, lenderId));
  }

  async findByLender(_tx: Tx, tenantId: string, lenderId: string) {
    return this.rows.get(this.key(tenantId, lenderId)) ?? null;
  }

  async insert(_tx: Tx, row: LenderStatementMappingRow) {
    const saved = { ...row, version: 1, lock_version: 0 };
    this.rows.set(this.key(row.tenant_id, row.lender_id), saved);
    return { ...saved };
  }

  async update(
    _tx: Tx,
    tenantId: string,
    lenderId: string,
    expectedLockVersion: number,
    patch: Omit<
      LenderStatementMappingRow,
      'id' | 'tenant_id' | 'lender_id' | 'version' | 'last_import_at' | 'lock_version'
    >,
  ) {
    const current = this.rows.get(this.key(tenantId, lenderId));
    if (!current || current.lock_version !== expectedLockVersion) return null;
    const next: LenderStatementMappingRow = {
      ...current,
      ...patch,
      version: current.version + 1,
      lock_version: current.lock_version + 1,
    };
    this.rows.set(this.key(tenantId, lenderId), next);
    return { ...next };
  }
}

export interface StatementMappingServiceDeps {
  repository: StatementMappingRepository;
  txRunner: TxRunner;
  audit?: AuditPort;
}

export class StatementMappingService {
  constructor(private readonly deps: StatementMappingServiceDeps) {}

  /** The whole of reconciliation rides on one permission; a mapping is part of the same job. */
  private assert(ctx: RequestContext): void {
    if (!ctx.principal.grants.some((g) => g.code === 'finance.reconcile')) {
      throw AppError.of('FORBIDDEN', 'Missing required permission: finance.reconcile');
    }
  }

  /** For the screen: a lender with no mapping yet is null, not an error. Another tenant's lender is still NOT_FOUND. */
  async findMapping(ctx: RequestContext, lenderId: string): Promise<LenderStatementMappingResponse | null> {
    this.assert(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tenantId = ctx.principal.tenantId;
      if (!(await this.deps.repository.lenderExists(tx, tenantId, lenderId))) {
        throw AppError.of('NOT_FOUND', `Banking partner ${lenderId} not found`);
      }
      const row = await this.deps.repository.findByLender(tx, tenantId, lenderId);
      return row ? toMappingResponse(row) : null;
    });
  }

  async getMapping(ctx: RequestContext, lenderId: string): Promise<LenderStatementMappingResponse> {
    this.assert(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const row = await this.deps.repository.findByLender(tx, ctx.principal.tenantId, lenderId);
      if (!row) throw AppError.of('NOT_FOUND', `No statement mapping for banking partner ${lenderId}`);
      return toMappingResponse(row);
    });
  }

  /**
   * Creates the mapping or replaces it.
   *
   * If-Match is required only once one exists: there is no version to match before the first save, and demanding
   * one would make the first save impossible. A stale If-Match on a replace is a conflict, as everywhere else.
   */
  async saveMapping(
    ctx: RequestContext,
    lenderId: string,
    input: SaveLenderStatementMappingInput,
    ifMatch: number | null,
  ): Promise<{ mapping: LenderStatementMappingResponse; created: boolean }> {
    this.assert(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const tenantId = ctx.principal.tenantId;
      // Before anything else: this tenant's own lender, or nothing. A mapping is only ever about a lender it holds.
      if (!(await this.deps.repository.lenderExists(tx, tenantId, lenderId))) {
        throw AppError.of('NOT_FOUND', `Banking partner ${lenderId} not found.`);
      }
      const current = await this.deps.repository.findByLender(tx, tenantId, lenderId);

      const patch = {
        column_map: input.columnMap,
        date_format: input.dateFormat,
        negative_notation: input.negativeNotation,
        has_header_row: input.hasHeaderRow,
        sheet_name: input.sheetName ?? null,
      };

      if (!current) {
        const saved = await this.deps.repository.insert(
          tx,
          {
            id: `lsm_${ulid()}`,
            tenant_id: tenantId,
            lender_id: lenderId,
            ...patch,
            version: 1,
            last_import_at: null,
            lock_version: 0,
          },
          ctx.principal.id,
        );
        await this.audit(tx, ctx, 'statement_mapping.created', saved.id, input);
        return { mapping: toMappingResponse(saved), created: true };
      }

      if (ifMatch === null) {
        // Same code and shape as ifMatchVersion in http/request.ts, so a missing If-Match reads identically
        // wherever a caller meets one.
        throw AppError.of(
          'MALFORMED_REQUEST',
          'This banking partner already has a mapping; If-Match with its ETag is required to replace it.',
          [{ field: 'If-Match', issue: 'REQUIRED' }],
        );
      }

      const saved = await this.deps.repository.update(
        tx,
        tenantId,
        lenderId,
        ifMatch,
        patch,
        ctx.principal.id,
      );
      if (!saved)
        throw AppError.of('VERSION_CONFLICT', `The mapping for banking partner ${lenderId} has changed.`);
      await this.audit(tx, ctx, 'statement_mapping.updated', saved.id, input, {
        dateFormat: current.date_format,
        negativeNotation: current.negative_notation,
      });
      return { mapping: toMappingResponse(saved), created: false };
    });
  }

  /**
   * `audit_event.action` carries a CHECK of `^[a-z_]+\.[a-z_]+$` (migration 0002): one dot, lower case and
   * underscores only. A compound noun takes an underscore, never a second dot.
   */
  private async audit(
    tx: Tx,
    ctx: RequestContext,
    action: string,
    entityId: string,
    after: Record<string, unknown>,
    before?: Record<string, unknown>,
  ): Promise<void> {
    await this.deps.audit?.record(tx, ctx, {
      action,
      entityType: 'LENDER_STATEMENT_MAPPING',
      entityId,
      before,
      after,
    });
  }
}

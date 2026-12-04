// apps/api/src/modules/reporting/mis/definitions.ts — P4-05 standard MIS extracts (owner: Bhushan, guest work in MOD-RPT, folder owner
// Dipanshu). The five report definitions: their columns and the one query each runs. Reporting is the read model, so these read the
// origination and CRM tables directly (as the rest of this module does) and never write to them.
//
// Every query runs in the caller's tenant transaction (RLS is the backstop) and also names the tenant itself. Row extracts page by
// keyset on a ULID primary key, so 50,000 rows are read in fixed-size pages and streamed, never held in memory. Mobile and email are
// masked here, before a row leaves this file; no other identity field is selected.
import { maskEmail, maskMobile, type DeclineReasonCode, type MisReportCode, type Tx } from '@dsa/contracts';
import { sql, type RawBuilder } from 'kysely';

/** What a caller may see: null = no restriction on that axis. Both set = both apply. */
export interface MisScope {
  branchIds: string[] | null;
  ownerIds: string[] | null;
}

/** A query after filters and scope are resolved. Instants are UTC; `from`/`to` are the IST dates they came from. */
export interface MisResolvedQuery {
  tenantId: string;
  from: string | null;
  to: string | null;
  /** IST midnight at the start of `from`, as an ISO instant. */
  fromInstant: string | null;
  /** IST midnight after `to` (exclusive), as an ISO instant. */
  toInstantExclusive: string | null;
  lenderId: string | null;
  scope: MisScope;
  /** The extract's "now": ages and days-to-expiry are counted to it. */
  asOf: string;
  /** `asOf` as an IST calendar date. */
  asOfDate: string;
}

export interface MisColumn {
  key: string;
  header: string;
}

export type MisRow = Record<string, string | number | null>;

export interface MisDefinition {
  code: MisReportCode;
  columns: MisColumn[];
  /** Reads one page after `afterKey` (null = from the start). An aggregate report returns everything in one page. */
  page(
    tx: Tx,
    q: MisResolvedQuery,
    afterKey: string | null,
    limit: number,
  ): Promise<{ rows: MisRow[]; lastKey: string | null }>;
}

export const DECLINE_REASON_LABELS: Record<DeclineReasonCode, string> = {
  POLICY: 'Outside lender policy',
  INCOME: 'Income not sufficient or not verified',
  CREDIT_HISTORY: 'Credit history',
  DOCUMENTATION: 'Documentation',
  LOCATION: 'Location not serviced',
  CUSTOMER_DECLINED: 'Customer declined',
  OTHER: 'Other',
};

const col = (key: string, header: string): MisColumn => ({ key, header });

const iso = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
};

/** A `date` column as YYYY-MM-DD (node-postgres reads it as a local-midnight Date). */
const dateOnly = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
};

/**
 * A masked mobile for a CSV cell: "91 ****** 3210". The leading "+" is dropped because a spreadsheet would read "+91 …" as a formula
 * (and the formula guard would otherwise prefix a visible apostrophe).
 */
const csvMobile = (v: string | null): string | null => maskMobile(v)?.replace(/^\+/, '') ?? null;

const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** `AND <branch> = ANY(...)` / `AND <owner> = ANY(...)` for the caller's scope. */
function scopeSql(scope: MisScope, branchCol: string, ownerCol: string): RawBuilder<unknown> {
  const parts: RawBuilder<unknown>[] = [];
  if (scope.branchIds) parts.push(sql`AND ${sql.ref(branchCol)} = ANY(${scope.branchIds}::text[])`);
  if (scope.ownerIds) parts.push(sql`AND ${sql.ref(ownerCol)} = ANY(${scope.ownerIds}::text[])`);
  return parts.length === 0 ? sql`` : sql.join(parts, sql` `);
}

function instantPeriodSql(q: MisResolvedQuery, column: RawBuilder<unknown>): RawBuilder<unknown> {
  const parts: RawBuilder<unknown>[] = [];
  if (q.fromInstant) parts.push(sql`AND ${column} >= ${q.fromInstant}::timestamptz`);
  if (q.toInstantExclusive) parts.push(sql`AND ${column} < ${q.toInstantExclusive}::timestamptz`);
  return parts.length === 0 ? sql`` : sql.join(parts, sql` `);
}

const afterSql = (column: string, afterKey: string | null) =>
  afterKey === null ? sql`` : sql`AND ${sql.ref(column)} > ${afterKey}`;

/** Days between two instants, two decimals, as text (so a CSV cell and a direct query print the same). */
const daysBetween = (start: RawBuilder<unknown>, end: RawBuilder<unknown>) =>
  sql`round((extract(epoch from (${end} - ${start})) / 86400)::numeric, 2)::text`;

async function keysetPage<R extends { row_key: string }>(
  tx: Tx,
  query: RawBuilder<R>,
  map: (r: R) => MisRow,
): Promise<{ rows: MisRow[]; lastKey: string | null }> {
  const res = await query.execute(tx);
  const last = res.rows[res.rows.length - 1];
  return { rows: res.rows.map(map), lastKey: last ? last.row_key : null };
}

// ── RPT_MIS_RAW: one row per application stage ──────────────────────────────────────────────────────────────────────────────────────
interface RawRow {
  row_key: string;
  application_id: string;
  branch_code: string;
  branch_name: string;
  customer_name: string;
  product_category: string;
  requested_amount: string;
  current_status: string;
  lender_name: string | null;
  from_status: string | null;
  stage: string;
  transition_code: string;
  stage_start: Date;
  stage_end: Date | null;
  stage_actor: string;
  stage_user_name: string | null;
  days_in_stage: string;
}

const misRaw: MisDefinition = {
  code: 'RPT_MIS_RAW',
  columns: [
    col('application_id', 'Application ID'),
    col('branch_code', 'Branch code'),
    col('branch_name', 'Branch'),
    col('customer_name', 'Customer'),
    col('product_category', 'Product'),
    col('requested_amount', 'Requested amount (INR)'),
    col('current_status', 'Current status'),
    col('lender_name', 'Lender (latest case)'),
    col('stage', 'Stage'),
    col('from_status', 'Previous stage'),
    col('transition_code', 'Transition'),
    col('stage_start', 'Stage start (UTC)'),
    col('stage_end', 'Stage end (UTC)'),
    col('stage_user', 'Moved into stage by'),
    col('days_in_stage', 'Days in stage'),
  ],
  page: (tx, q, afterKey, limit) =>
    keysetPage(
      tx,
      sql<RawRow>`
        SELECT h.id AS row_key, h.application_id, b.code AS branch_code, b.name AS branch_name, c.full_name AS customer_name,
               a.product_category, a.requested_amount::text AS requested_amount, a.status AS current_status, lend.name AS lender_name,
               h.from_status, h.to_status AS stage, h.transition_code, h.occurred_at AS stage_start, nx.occurred_at AS stage_end,
               h.actor AS stage_actor, u.display_name AS stage_user_name,
               ${daysBetween(sql`h.occurred_at`, sql`COALESCE(nx.occurred_at, ${q.asOf}::timestamptz)`)} AS days_in_stage
          FROM application_status_history h
          JOIN loan_application a ON a.tenant_id = h.tenant_id AND a.id = h.application_id
          JOIN branch b ON b.tenant_id = a.tenant_id AND b.id = a.branch_id
          JOIN customer c ON c.tenant_id = a.tenant_id AND c.id = a.customer_id
          LEFT JOIN app_user u ON u.tenant_id = h.tenant_id AND u.id = h.actor
          LEFT JOIN LATERAL (
            SELECT n.occurred_at FROM application_status_history n
             WHERE n.tenant_id = h.tenant_id AND n.application_id = h.application_id
               -- The plain bound lets application_status_history_app_idx seek; the row comparison breaks ties on the same instant.
               AND n.occurred_at >= h.occurred_at AND (n.occurred_at, n.id) > (h.occurred_at, h.id)
             ORDER BY n.occurred_at, n.id LIMIT 1
          ) nx ON true
          LEFT JOIN LATERAL (
            SELECT l.name FROM lender_case lc JOIN lender l ON l.tenant_id = lc.tenant_id AND l.id = lc.lender_id
             WHERE lc.tenant_id = a.tenant_id AND lc.application_id = a.id
             ORDER BY lc.attempt_no DESC LIMIT 1
          ) lend ON true
         WHERE h.tenant_id = ${q.tenantId}
           ${afterSql('h.id', afterKey)}
           ${instantPeriodSql(q, sql`h.occurred_at`)}
           ${scopeSql(q.scope, 'a.branch_id', 'a.sales_owner_id')}
           ${
             q.lenderId
               ? sql`AND EXISTS (SELECT 1 FROM lender_case x WHERE x.tenant_id = a.tenant_id AND x.application_id = a.id AND x.lender_id = ${q.lenderId})`
               : sql``
           }
         ORDER BY h.id
         LIMIT ${limit}`,
      (r) => ({
        application_id: r.application_id,
        branch_code: r.branch_code,
        branch_name: r.branch_name,
        customer_name: r.customer_name,
        product_category: r.product_category,
        requested_amount: r.requested_amount,
        current_status: r.current_status,
        lender_name: r.lender_name,
        stage: r.stage,
        from_status: r.from_status,
        transition_code: r.transition_code,
        stage_start: iso(r.stage_start),
        stage_end: iso(r.stage_end),
        stage_user: r.stage_user_name ?? r.stage_actor,
        days_in_stage: r.days_in_stage,
      }),
    ),
};

// ── RPT_WIP: open applications ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const WIP_CLOSED_STATUSES = ['DISBURSED', 'CLOSED', 'REJECTED', 'WITHDRAWN', 'CANCELLED'] as const;

interface WipRow {
  row_key: string;
  branch_code: string;
  branch_name: string;
  customer_name: string;
  mobile: string | null;
  email: string | null;
  product_category: string;
  requested_amount: string;
  status: string;
  sub_status: string | null;
  stage_since: Date;
  days_in_stage: string;
  sales_owner: string | null;
  ops_owner: string | null;
  lender_name: string | null;
  lender_case_status: string | null;
  created_at: Date;
}

const contactLateral = (kind: 'MOBILE' | 'EMAIL', alias: string) => sql`
  LEFT JOIN LATERAL (
    SELECT cp.value FROM customer_contact_point cp
     WHERE cp.tenant_id = c.tenant_id AND cp.customer_id = c.id AND cp.kind = ${kind}
     ORDER BY cp.is_primary DESC, cp.created_at ASC LIMIT 1
  ) ${sql.raw(alias)} ON true`;

const wip: MisDefinition = {
  code: 'RPT_WIP',
  columns: [
    col('application_id', 'Application ID'),
    col('branch_code', 'Branch code'),
    col('branch_name', 'Branch'),
    col('customer_name', 'Customer'),
    col('customer_mobile', 'Mobile (masked)'),
    col('customer_email', 'Email (masked)'),
    col('product_category', 'Product'),
    col('requested_amount', 'Requested amount (INR)'),
    col('status', 'Status'),
    col('sub_status', 'Sub-status'),
    col('stage_since', 'In stage since (UTC)'),
    col('days_in_stage', 'Days in stage'),
    col('sales_owner', 'Sales owner'),
    col('ops_owner', 'Operations owner'),
    col('lender_name', 'Lender (latest case)'),
    col('lender_case_status', 'Lender case status'),
    col('created_at', 'Created (UTC)'),
  ],
  page: (tx, q, afterKey, limit) =>
    keysetPage(
      tx,
      sql<WipRow>`
        SELECT a.id AS row_key, b.code AS branch_code, b.name AS branch_name, c.full_name AS customer_name,
               mob.value AS mobile, em.value AS email, a.product_category, a.requested_amount::text AS requested_amount,
               a.status, a.sub_status, COALESCE(st.occurred_at, a.created_at) AS stage_since,
               ${daysBetween(sql`COALESCE(st.occurred_at, a.created_at)`, sql`${q.asOf}::timestamptz`)} AS days_in_stage,
               so.display_name AS sales_owner, oo.display_name AS ops_owner, lend.name AS lender_name,
               lend.status AS lender_case_status, a.created_at
          FROM loan_application a
          JOIN branch b ON b.tenant_id = a.tenant_id AND b.id = a.branch_id
          JOIN customer c ON c.tenant_id = a.tenant_id AND c.id = a.customer_id
          LEFT JOIN app_user so ON so.tenant_id = a.tenant_id AND so.id = a.sales_owner_id
          LEFT JOIN app_user oo ON oo.tenant_id = a.tenant_id AND oo.id = a.ops_owner_id
          LEFT JOIN LATERAL (
            SELECT max(h.occurred_at) AS occurred_at FROM application_status_history h
             WHERE h.tenant_id = a.tenant_id AND h.application_id = a.id
          ) st ON true
          ${contactLateral('MOBILE', 'mob')}
          ${contactLateral('EMAIL', 'em')}
          LEFT JOIN LATERAL (
            SELECT l.name, lc.status FROM lender_case lc JOIN lender l ON l.tenant_id = lc.tenant_id AND l.id = lc.lender_id
             WHERE lc.tenant_id = a.tenant_id AND lc.application_id = a.id
             ORDER BY lc.attempt_no DESC LIMIT 1
          ) lend ON true
         WHERE a.tenant_id = ${q.tenantId}
           AND a.status <> ALL(${[...WIP_CLOSED_STATUSES]}::text[])
           ${afterSql('a.id', afterKey)}
           ${instantPeriodSql(q, sql`a.created_at`)}
           ${scopeSql(q.scope, 'a.branch_id', 'a.sales_owner_id')}
           ${
             q.lenderId
               ? sql`AND EXISTS (SELECT 1 FROM lender_case x WHERE x.tenant_id = a.tenant_id AND x.application_id = a.id AND x.lender_id = ${q.lenderId})`
               : sql``
           }
         ORDER BY a.id
         LIMIT ${limit}`,
      (r) => ({
        application_id: r.row_key,
        branch_code: r.branch_code,
        branch_name: r.branch_name,
        customer_name: r.customer_name,
        customer_mobile: csvMobile(r.mobile),
        customer_email: maskEmail(r.email),
        product_category: r.product_category,
        requested_amount: r.requested_amount,
        status: r.status,
        sub_status: r.sub_status,
        stage_since: iso(r.stage_since),
        days_in_stage: r.days_in_stage,
        sales_owner: r.sales_owner,
        ops_owner: r.ops_owner,
        lender_name: r.lender_name,
        lender_case_status: r.lender_case_status,
        created_at: iso(r.created_at),
      }),
    ),
};

// ── RPT_SUD: sanctioned but not (fully) disbursed ───────────────────────────────────────────────────────────────────────────────────
/** A tranche counts as disbursed unless it was returned or voided. */
export const SUD_COUNTED_TRANCHES = ['RECORDED', 'VERIFIED'] as const;
export const SUD_CASE_STATUSES = ['SANCTIONED', 'PARTIALLY_DISBURSED'] as const;

interface SudRow {
  row_key: string;
  application_id: string;
  lender_case_id: string;
  lender_name: string;
  branch_code: string;
  branch_name: string;
  customer_name: string;
  mobile: string | null;
  product_category: string;
  sanction_date: Date | string;
  valid_until: Date | string;
  sanctioned_amount: string;
  disbursed_amount: string;
  undisbursed_amount: string;
  days_since_sanction: number;
  days_to_expiry: number;
  lender_case_status: string;
  sales_owner: string | null;
}

const sud: MisDefinition = {
  code: 'RPT_SUD',
  columns: [
    col('sanction_id', 'Sanction ID'),
    col('application_id', 'Application ID'),
    col('lender_case_id', 'Lender case ID'),
    col('lender_name', 'Lender'),
    col('branch_code', 'Branch code'),
    col('branch_name', 'Branch'),
    col('customer_name', 'Customer'),
    col('customer_mobile', 'Mobile (masked)'),
    col('product_category', 'Product'),
    col('sanction_date', 'Sanction date'),
    col('valid_until', 'Valid until'),
    col('sanctioned_amount', 'Sanctioned (INR)'),
    col('disbursed_amount', 'Disbursed (INR)'),
    col('undisbursed_amount', 'Undisbursed (INR)'),
    col('days_since_sanction', 'Days since sanction'),
    col('days_to_expiry', 'Days to expiry'),
    col('lender_case_status', 'Lender case status'),
    col('sales_owner', 'Sales owner'),
  ],
  page: (tx, q, afterKey, limit) =>
    keysetPage(
      tx,
      sql<SudRow>`
        SELECT s.id AS row_key, a.id AS application_id, lc.id AS lender_case_id, l.name AS lender_name,
               b.code AS branch_code, b.name AS branch_name, c.full_name AS customer_name, mob.value AS mobile,
               a.product_category, s.sanction_date::text AS sanction_date, s.valid_until::text AS valid_until,
               s.amount::numeric(18,2)::text AS sanctioned_amount,
               COALESCE(d.disbursed, 0)::numeric(18,2)::text AS disbursed_amount,
               (s.amount - COALESCE(d.disbursed, 0))::numeric(18,2)::text AS undisbursed_amount,
               (${q.asOfDate}::date - s.sanction_date) AS days_since_sanction,
               (s.valid_until - ${q.asOfDate}::date) AS days_to_expiry,
               lc.status AS lender_case_status, so.display_name AS sales_owner
          FROM sanction s
          JOIN lender_case lc ON lc.tenant_id = s.tenant_id AND lc.id = s.lender_case_id
          JOIN lender l ON l.tenant_id = lc.tenant_id AND l.id = lc.lender_id
          JOIN loan_application a ON a.tenant_id = lc.tenant_id AND a.id = lc.application_id
          JOIN branch b ON b.tenant_id = a.tenant_id AND b.id = a.branch_id
          JOIN customer c ON c.tenant_id = a.tenant_id AND c.id = a.customer_id
          LEFT JOIN app_user so ON so.tenant_id = a.tenant_id AND so.id = a.sales_owner_id
          ${contactLateral('MOBILE', 'mob')}
          LEFT JOIN LATERAL (
            SELECT sum(t.amount) AS disbursed FROM disbursement_tranche t
             WHERE t.tenant_id = s.tenant_id AND t.sanction_id = s.id AND t.status = ANY(${[...SUD_COUNTED_TRANCHES]}::text[])
          ) d ON true
         WHERE s.tenant_id = ${q.tenantId}
           AND s.status = 'ACTIVE'
           AND lc.status = ANY(${[...SUD_CASE_STATUSES]}::text[])
           AND s.amount > COALESCE(d.disbursed, 0)
           ${afterSql('s.id', afterKey)}
           ${q.from ? sql`AND s.sanction_date >= ${q.from}::date` : sql``}
           ${q.to ? sql`AND s.sanction_date <= ${q.to}::date` : sql``}
           ${q.lenderId ? sql`AND lc.lender_id = ${q.lenderId}` : sql``}
           ${scopeSql(q.scope, 'a.branch_id', 'a.sales_owner_id')}
         ORDER BY s.id
         LIMIT ${limit}`,
      (r) => ({
        sanction_id: r.row_key,
        application_id: r.application_id,
        lender_case_id: r.lender_case_id,
        lender_name: r.lender_name,
        branch_code: r.branch_code,
        branch_name: r.branch_name,
        customer_name: r.customer_name,
        customer_mobile: csvMobile(r.mobile),
        product_category: r.product_category,
        sanction_date: dateOnly(r.sanction_date),
        valid_until: dateOnly(r.valid_until),
        sanctioned_amount: r.sanctioned_amount,
        disbursed_amount: r.disbursed_amount,
        undisbursed_amount: r.undisbursed_amount,
        days_since_sanction: num(r.days_since_sanction),
        days_to_expiry: num(r.days_to_expiry),
        lender_case_status: r.lender_case_status,
        sales_owner: r.sales_owner,
      }),
    ),
};

// ── RPT_GO_NO_GO: the qualification decision on each lead ───────────────────────────────────────────────────────────────────────────
export const GO_STATES = ['QUALIFIED', 'CONVERTED'] as const;
export const NO_GO_STATES = ['DISQUALIFIED', 'NOT_CONTACTABLE', 'ARCHIVED'] as const;

interface GoRow {
  row_key: string;
  branch_code: string;
  branch_name: string;
  lead_name: string;
  mobile: string | null;
  email: string | null;
  source: string;
  product_category: string;
  owner_name: string | null;
  state: string;
  enquiry_outcome: string | null;
  decision: 'GO' | 'NO_GO' | 'PENDING';
  reason_code: string | null;
  reason_label: string | null;
  application_id: string | null;
  created_at: Date;
  decided_at: Date | null;
}

const goNoGo: MisDefinition = {
  code: 'RPT_GO_NO_GO',
  columns: [
    col('lead_id', 'Lead ID'),
    col('branch_code', 'Branch code'),
    col('branch_name', 'Branch'),
    col('lead_name', 'Lead'),
    col('lead_mobile', 'Mobile (masked)'),
    col('lead_email', 'Email (masked)'),
    col('source', 'Source'),
    col('product_category', 'Product'),
    col('owner_name', 'Owner'),
    col('state', 'Lead state'),
    col('enquiry_outcome', 'Enquiry outcome'),
    col('decision', 'Decision'),
    col('reason_code', 'Reason code'),
    col('reason_label', 'Reason'),
    col('converted', 'Converted'),
    col('application_id', 'Application ID'),
    col('created_at', 'Created (UTC)'),
    col('decided_at', 'Decided (UTC)'),
  ],
  page: (tx, q, afterKey, limit) =>
    keysetPage(
      tx,
      sql<GoRow>`
        SELECT l.id AS row_key, b.code AS branch_code, b.name AS branch_name, l.full_name AS lead_name,
               l.mobile_e164 AS mobile, l.email::text AS email, l.source, l.product_category, ow.display_name AS owner_name,
               l.state, l.enquiry_outcome,
               CASE WHEN l.state = ANY(${[...GO_STATES]}::text[]) THEN 'GO'
                    WHEN l.state = ANY(${[...NO_GO_STATES]}::text[]) OR l.enquiry_outcome = 'NOT_INTERESTED' THEN 'NO_GO'
                    ELSE 'PENDING' END AS decision,
               COALESCE(r.code, l.disqualification_reason) AS reason_code, r.label AS reason_label,
               l.application_id, l.created_at, dec.occurred_at AS decided_at
          FROM lead l
          JOIN branch b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
          LEFT JOIN app_user ow ON ow.tenant_id = l.tenant_id AND ow.id = l.owner_user_id
          LEFT JOIN reason_master r ON r.tenant_id = l.tenant_id AND r.id = l.reason_id
          LEFT JOIN LATERAL (
            SELECT min(h.occurred_at) AS occurred_at FROM lead_status_history h
             WHERE h.tenant_id = l.tenant_id AND h.lead_id = l.id
               AND h.to_state = ANY(${[...GO_STATES, ...NO_GO_STATES]}::text[])
          ) dec ON true
         WHERE l.tenant_id = ${q.tenantId}
           AND l.state <> 'MERGED'
           ${afterSql('l.id', afterKey)}
           ${instantPeriodSql(q, sql`l.created_at`)}
           ${scopeSql(q.scope, 'l.branch_id', 'l.owner_user_id')}
         ORDER BY l.id
         LIMIT ${limit}`,
      (r) => ({
        lead_id: r.row_key,
        branch_code: r.branch_code,
        branch_name: r.branch_name,
        lead_name: r.lead_name,
        lead_mobile: csvMobile(r.mobile),
        lead_email: maskEmail(r.email),
        source: r.source,
        product_category: r.product_category,
        owner_name: r.owner_name,
        state: r.state,
        enquiry_outcome: r.enquiry_outcome,
        decision: r.decision,
        reason_code: r.reason_code,
        reason_label: r.reason_label,
        converted: r.application_id ? 'Y' : 'N',
        application_id: r.application_id,
        created_at: iso(r.created_at),
        decided_at: iso(r.decided_at),
      }),
    ),
};

// ── RPT_REJECT_REASONS: lender rejections by lender and reason (aggregate, one page) ────────────────────────────────────────────────
interface RejectRow {
  lender_id: string;
  lender_name: string;
  reason_code: DeclineReasonCode;
  reason_label: string | null;
  rejected_cases: number;
  share_pct: string;
  requested_amount_total: string;
  first_rejected_at: Date;
  last_rejected_at: Date;
}

const rejectReasons: MisDefinition = {
  code: 'RPT_REJECT_REASONS',
  columns: [
    col('lender_id', 'Lender ID'),
    col('lender_name', 'Lender'),
    col('reason_code', 'Reason code'),
    col('reason_label', 'Reason'),
    col('rejected_cases', 'Rejected cases'),
    col('share_pct', 'Share of lender rejections (%)'),
    col('requested_amount_total', 'Requested amount (INR)'),
    col('first_rejected_at', 'First rejection (UTC)'),
    col('last_rejected_at', 'Last rejection (UTC)'),
  ],
  async page(tx, q, afterKey) {
    if (afterKey !== null) return { rows: [], lastKey: null };
    const rejectedAt = sql`COALESCE(lc.last_status_at, lc.updated_at)`;
    const res = await sql<RejectRow>`
      WITH rej AS (
        SELECT lc.lender_id, lc.decline_reason_code, a.requested_amount, ${rejectedAt} AS rejected_at
          FROM lender_case lc
          JOIN loan_application a ON a.tenant_id = lc.tenant_id AND a.id = lc.application_id
         WHERE lc.tenant_id = ${q.tenantId}
           AND lc.status = 'REJECTED'
           ${instantPeriodSql(q, rejectedAt)}
           ${q.lenderId ? sql`AND lc.lender_id = ${q.lenderId}` : sql``}
           ${scopeSql(q.scope, 'a.branch_id', 'a.sales_owner_id')}
      )
      SELECT r.lender_id, l.name AS lender_name, r.decline_reason_code AS reason_code, rm.label AS reason_label,
             count(*)::int AS rejected_cases,
             round(100.0 * count(*) / sum(count(*)) OVER (PARTITION BY r.lender_id), 1)::text AS share_pct,
             sum(r.requested_amount)::numeric(18,2)::text AS requested_amount_total,
             min(r.rejected_at) AS first_rejected_at, max(r.rejected_at) AS last_rejected_at
        FROM rej r
        JOIN lender l ON l.tenant_id = ${q.tenantId} AND l.id = r.lender_id
        LEFT JOIN reason_master rm
          ON rm.tenant_id = ${q.tenantId} AND rm.reason_type = 'LENDER_REJECT' AND rm.code = r.decline_reason_code
       GROUP BY r.lender_id, l.name, r.decline_reason_code, rm.label
       ORDER BY l.name, r.lender_id, count(*) DESC, r.decline_reason_code`.execute(tx);
    return {
      rows: res.rows.map((r) => ({
        lender_id: r.lender_id,
        lender_name: r.lender_name,
        reason_code: r.reason_code,
        // A tenant's own LENDER_REJECT reason with the same code (P4-01) names it; otherwise the standard label.
        reason_label: r.reason_label ?? DECLINE_REASON_LABELS[r.reason_code] ?? r.reason_code,
        rejected_cases: num(r.rejected_cases),
        share_pct: str(r.share_pct),
        requested_amount_total: r.requested_amount_total,
        first_rejected_at: iso(r.first_rejected_at),
        last_rejected_at: iso(r.last_rejected_at),
      })),
      lastKey: null,
    };
  },
};

export const MIS_DEFINITIONS: Record<MisReportCode, MisDefinition> = {
  RPT_MIS_RAW: misRaw,
  RPT_WIP: wip,
  RPT_SUD: sud,
  RPT_GO_NO_GO: goNoGo,
  RPT_REJECT_REASONS: rejectReasons,
};

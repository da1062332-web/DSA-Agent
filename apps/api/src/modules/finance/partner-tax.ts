// apps/api/src/modules/finance/partner-tax.ts — F-01 tax on partner payouts (TDS under section 194H, GST). Finance lane.
//
// When a payable joins a payout, each line gets a payout_tax_line (migration 0148): gross, GST, TDS rate and amount, net,
// and the financial year and quarter it is reported in. The payout's total is the sum of the nets, so the bank file pays
// the net. The rates and the yearly threshold are tenant settings read through PartnerTaxConfigPort; nothing here is a
// statutory constant. Lifecycle of a line:
//   PENDING   made with the payout
//   PAID      the payout's payment is recorded; moved to the payment date's financial year and quarter
//   VOID      the payout is rejected, cancelled or its payment fails (a retry makes new lines)
//   REVERSED  a paid payable is clawed back; it leaves the yearly total and is shown, but not totalled, in the register
import {
  AppError,
  computeAmountWithBps,
  dateToDateOnly,
  formatPaiseToMoney,
  parseMoneyToPaise,
  type ConnectorTaxPort,
  type ConnectorTaxSubject,
  type PartnerGstInvoicePort,
  type PartnerTaxConfig,
  type PartnerTaxConfigPort,
  type PayoutLineTax,
  type PayoutTaxLineStatus,
  type RequestContext,
  type TdsBasis,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { ulid } from 'ulid';
import { redactSecrets } from '../../http/redact';
import type { ApiDeps } from '../types';

const ROUNDING = 'ROUND_HALF_UP';

// --- pure arithmetic -------------------------------------------------------------------------------------------------

export interface LineTaxInput {
  grossPaise: bigint;
  /** The partner's gross on live (PENDING or PAID) lines of this financial year, before this line. */
  priorYearGrossPaise: bigint;
  config: PartnerTaxConfig;
  subject: Pick<
    ConnectorTaxSubject,
    'hasOperativePan' | 'gstRegistered' | 'ldcRateBps' | 'ldcValidFrom' | 'ldcValidTo'
  >;
  /** The calendar day the tax is worked out on (YYYY-MM-DD, India). A certificate applies only inside its dates. */
  onDate: string;
  /** A GST-registered partner has submitted a FROM_CONNECTOR invoice that covers this commission. */
  hasGstInvoice: boolean;
}

export interface LineTaxResult {
  tdsBasis: TdsBasis;
  tdsRateBps: number;
  tdsPaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
  netPaise: bigint;
}

/**
 * TDS and GST of one line, in whole paise, half up. TDS is on the gross (GST shown separately is not part of the base).
 *
 * Threshold: TDS applies once the partner's commission this financial year, this line included, exceeds the threshold.
 * Exactly at the threshold is not over it. Earlier lines below the threshold are not taxed again (a catch-up deduction is
 * the accountant's call). Rate: no operative PAN, the no-PAN rate; else a lower-deduction certificate valid on the day;
 * else the standard rate.
 */
export function computeLineTax(input: LineTaxInput): LineTaxResult {
  const { config, subject } = input;
  const thresholdPaise = BigInt(config.tdsThresholdRupees) * 100n;
  const yearTotal = input.priorYearGrossPaise + input.grossPaise;

  let tdsBasis: TdsBasis;
  let tdsRateBps: number;
  if (yearTotal <= thresholdPaise) {
    tdsBasis = 'BELOW_THRESHOLD';
    tdsRateBps = 0;
  } else if (!subject.hasOperativePan) {
    tdsBasis = 'NO_PAN';
    tdsRateBps = config.tdsNoPanRateBps;
  } else if (
    subject.ldcRateBps !== null &&
    subject.ldcValidFrom !== null &&
    subject.ldcValidTo !== null &&
    subject.ldcValidFrom <= input.onDate &&
    input.onDate <= subject.ldcValidTo
  ) {
    tdsBasis = 'LOWER_DEDUCTION';
    tdsRateBps = subject.ldcRateBps;
  } else {
    tdsBasis = 'STANDARD';
    tdsRateBps = config.tdsRateBps;
  }

  const gstRateBps = subject.gstRegistered && input.hasGstInvoice ? config.gstRateBps : 0;
  const tdsPaise = computeAmountWithBps(input.grossPaise, tdsRateBps, ROUNDING);
  const gstPaise = computeAmountWithBps(input.grossPaise, gstRateBps, ROUNDING);
  return {
    tdsBasis,
    tdsRateBps,
    tdsPaise,
    gstRateBps,
    gstPaise,
    netPaise: input.grossPaise + gstPaise - tdsPaise,
  };
}

/** The calendar day an instant falls on in India (no daylight saving, so a fixed +05:30). */
export function indiaDate(at: Date): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Indian financial year ('2026-27') and quarter (1 = April to June) of a calendar day. */
export function financialPeriod(day: string): { financialYear: string; quarter: 1 | 2 | 3 | 4 } {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const startYear = month >= 4 ? year : year - 1;
  const quarter = (month >= 4 ? Math.floor((month - 4) / 3) + 1 : 4) as 1 | 2 | 3 | 4;
  return { financialYear: `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`, quarter };
}

/** `2026-Q3` → financial year 2026-27, quarter 3 (October to December 2026). */
export function parseRegisterQuarter(value: string): {
  financialYear: string;
  quarter: number;
  label: string;
} {
  const startYear = Number(value.slice(0, 4));
  const quarter = Number(value.slice(6));
  return {
    financialYear: `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`,
    quarter,
    label: value,
  };
}

// --- storage -----------------------------------------------------------------------------------------------------------

export interface PayoutTaxLineRow {
  id: string;
  tenant_id: string;
  payable_id: string;
  payout_id: string;
  payout_line_id: string;
  connector_id: string;
  gross: string;
  gst_rate_bps: number;
  gst_amount: string;
  tds_rate_bps: number;
  tds_basis: TdsBasis;
  tds_amount: string;
  net: string;
  financial_year: string;
  quarter: number;
  pan_masked: string | null;
  party_name: string | null;
  status: PayoutTaxLineStatus;
  paid_on: string | null;
  reversed_at: Date | null;
  created_by: string;
}

export interface PartnerTaxStore {
  /** Serialises tax work for one partner and financial year, so two payouts cannot both see the total below the threshold. */
  lockPartnerYear(tx: Tx, tenantId: string, connectorId: string, financialYear: string): Promise<void>;
  liveYearGrossPaise(tx: Tx, tenantId: string, connectorId: string, financialYear: string): Promise<bigint>;
  insert(tx: Tx, row: PayoutTaxLineRow): Promise<void>;
  listForPayout(tx: Tx, tenantId: string, payoutId: string): Promise<PayoutTaxLineRow[]>;
  voidForPayout(tx: Tx, tenantId: string, payoutId: string, by: string): Promise<number>;
  markPaidForPayout(
    tx: Tx,
    tenantId: string,
    payoutId: string,
    paidOn: string,
    period: { financialYear: string; quarter: number },
    by: string,
  ): Promise<number>;
  /** A paid line becomes REVERSED; a line still pending becomes VOID. Returns the lines changed. */
  reverseForPayable(
    tx: Tx,
    tenantId: string,
    payableId: string,
    at: Date,
    by: string,
  ): Promise<PayoutTaxLineRow[]>;
  register(tx: Tx, tenantId: string, financialYear: string, quarter: number): Promise<PayoutTaxLineRow[]>;
}

type DbRow = Omit<PayoutTaxLineRow, 'paid_on'> & { paid_on: Date | string | null };

function fromDb(r: DbRow): PayoutTaxLineRow {
  return {
    ...r,
    gross: String(r.gross),
    gst_amount: String(r.gst_amount),
    tds_amount: String(r.tds_amount),
    net: String(r.net),
    quarter: Number(r.quarter),
    gst_rate_bps: Number(r.gst_rate_bps),
    tds_rate_bps: Number(r.tds_rate_bps),
    paid_on:
      r.paid_on === null ? null : r.paid_on instanceof Date ? dateToDateOnly(r.paid_on) : String(r.paid_on),
  };
}

const COLUMNS = sql`id, tenant_id, payable_id, payout_id, payout_line_id, connector_id, gross, gst_rate_bps, gst_amount,
  tds_rate_bps, tds_basis, tds_amount, net, financial_year, quarter, pan_masked, party_name, status, paid_on,
  reversed_at, created_by`;

export class SqlPartnerTaxStore implements PartnerTaxStore {
  async lockPartnerYear(tx: Tx, tenantId: string, connectorId: string, financialYear: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`ptl:${tenantId}:${connectorId}:${financialYear}`}, 0))`.execute(
      tx,
    );
  }

  async liveYearGrossPaise(
    tx: Tx,
    tenantId: string,
    connectorId: string,
    financialYear: string,
  ): Promise<bigint> {
    const res = await sql<{ total: string | null }>`
      select coalesce(sum(gross), 0)::text as total from payout_tax_line
       where tenant_id = ${tenantId} and connector_id = ${connectorId} and financial_year = ${financialYear}
         and status in ('PENDING', 'PAID')`.execute(tx);
    return parseMoneyToPaise(Number(res.rows[0]?.total ?? 0).toFixed(2));
  }

  async insert(tx: Tx, r: PayoutTaxLineRow): Promise<void> {
    await sql`
      insert into payout_tax_line (id, tenant_id, payable_id, payout_id, payout_line_id, connector_id, gross, gst_rate_bps,
        gst_amount, tds_rate_bps, tds_basis, tds_amount, net, financial_year, quarter, pan_masked, party_name, status,
        created_by, updated_by)
      values (${r.id}, ${r.tenant_id}, ${r.payable_id}, ${r.payout_id}, ${r.payout_line_id}, ${r.connector_id}, ${r.gross},
        ${r.gst_rate_bps}, ${r.gst_amount}, ${r.tds_rate_bps}, ${r.tds_basis}, ${r.tds_amount}, ${r.net}, ${r.financial_year},
        ${r.quarter}, ${r.pan_masked}, ${r.party_name}, ${r.status}, ${r.created_by}, ${r.created_by})`.execute(
      tx,
    );
  }

  async listForPayout(tx: Tx, tenantId: string, payoutId: string): Promise<PayoutTaxLineRow[]> {
    const res = await sql<DbRow>`
      select ${COLUMNS} from payout_tax_line where tenant_id = ${tenantId} and payout_id = ${payoutId}`.execute(
      tx,
    );
    return res.rows.map(fromDb);
  }

  async voidForPayout(tx: Tx, tenantId: string, payoutId: string, by: string): Promise<number> {
    const res = await sql`
      update payout_tax_line set status = 'VOID', updated_by = ${by}
       where tenant_id = ${tenantId} and payout_id = ${payoutId} and status = 'PENDING'`.execute(tx);
    return Number(res.numAffectedRows ?? 0n);
  }

  async markPaidForPayout(
    tx: Tx,
    tenantId: string,
    payoutId: string,
    paidOn: string,
    period: { financialYear: string; quarter: number },
    by: string,
  ): Promise<number> {
    const res = await sql`
      update payout_tax_line
         set status = 'PAID', paid_on = ${paidOn}::date, financial_year = ${period.financialYear},
             quarter = ${period.quarter}, updated_by = ${by}
       where tenant_id = ${tenantId} and payout_id = ${payoutId} and status = 'PENDING'`.execute(tx);
    return Number(res.numAffectedRows ?? 0n);
  }

  async reverseForPayable(
    tx: Tx,
    tenantId: string,
    payableId: string,
    at: Date,
    by: string,
  ): Promise<PayoutTaxLineRow[]> {
    const res = await sql<DbRow>`
      update payout_tax_line
         set status = case when status = 'PAID' then 'REVERSED' else 'VOID' end,
             reversed_at = case when status = 'PAID' then ${at}::timestamptz else null end,
             updated_by = ${by}
       where tenant_id = ${tenantId} and payable_id = ${payableId} and status in ('PENDING', 'PAID')
      returning ${COLUMNS}`.execute(tx);
    return res.rows.map(fromDb);
  }

  async register(
    tx: Tx,
    tenantId: string,
    financialYear: string,
    quarter: number,
  ): Promise<PayoutTaxLineRow[]> {
    const res = await sql<DbRow>`
      select ${COLUMNS} from payout_tax_line
       where tenant_id = ${tenantId} and financial_year = ${financialYear} and quarter = ${quarter}
         and status in ('PAID', 'REVERSED')
       order by paid_on, party_name, id`.execute(tx);
    return res.rows.map(fromDb);
  }
}

// --- the engine the payout routes call ---------------------------------------------------------------------------------

export interface PartnerTaxEngineDeps {
  store: PartnerTaxStore;
  connectorTax: ConnectorTaxPort;
  config: PartnerTaxConfigPort;
  /** Without it no line gets GST: a partner's invoice cannot be confirmed. */
  gstInvoice?: PartnerGstInvoicePort;
}

export interface TaxableLine {
  payoutLineId: string;
  payableId: string;
  calculationId: string;
  /** The payable's amount, rupees with two decimals. */
  gross: string;
}

export interface PreparedPayoutTax {
  rows: PayoutTaxLineRow[];
  grossPaise: bigint;
  gstPaise: bigint;
  tdsPaise: bigint;
  netPaise: bigint;
}

export function toLineTax(r: PayoutTaxLineRow): PayoutLineTax {
  return {
    gross: Number(r.gross).toFixed(2),
    gstRateBps: r.gst_rate_bps,
    gstAmount: Number(r.gst_amount).toFixed(2),
    tdsRateBps: r.tds_rate_bps,
    tdsBasis: r.tds_basis,
    tdsAmount: Number(r.tds_amount).toFixed(2),
    net: Number(r.net).toFixed(2),
    financialYear: r.financial_year,
    quarter: r.quarter,
    status: r.status,
  };
}

/** Sums of the live (not VOID) lines of one payout. */
export function payoutTaxTotals(rows: PayoutTaxLineRow[]): {
  gross: string;
  gst: string;
  tds: string;
  net: string;
} {
  const live = rows.filter((r) => r.status !== 'VOID');
  const sum = (pick: (r: PayoutTaxLineRow) => string) =>
    formatPaiseToMoney(live.reduce((a, r) => a + parseMoneyToPaise(Number(pick(r)).toFixed(2)), 0n));
  return {
    gross: sum((r) => r.gross),
    gst: sum((r) => r.gst_amount),
    tds: sum((r) => r.tds_amount),
    net: sum((r) => r.net),
  };
}

export class PartnerTaxEngine {
  constructor(private readonly deps: PartnerTaxEngineDeps) {}

  get store(): PartnerTaxStore {
    return this.deps.store;
  }

  /**
   * Works out the tax of every line of one payout, in order, so each line sees the ones before it in the yearly total.
   * Takes the partner-year lock, so it must run in the transaction that will insert the rows (persist below).
   * Refuses when a setting is missing: a payout is never taxed at a guessed rate.
   */
  async prepare(
    tx: Tx,
    ctx: RequestContext,
    input: { payoutId: string; connectorId: string; lines: TaxableLine[] },
  ): Promise<PreparedPayoutTax> {
    const tenantId = ctx.principal.tenantId;
    const config = await this.deps.config.getPartnerTaxConfig(tx, ctx);
    if (!config) {
      throw AppError.of(
        'INVALID_STATE',
        'Partner tax settings are not complete. Set the TDS rate, the yearly TDS threshold, the no-PAN TDS rate and the partner GST rate under Configuration, Partner tax, before creating a payout. An administrator can set them.',
        [{ issue: 'PARTNER_TAX_SETTINGS_MISSING' }],
      );
    }
    const subject = await this.deps.connectorTax.getTaxSubject(tx, ctx, input.connectorId);
    if (!subject) throw AppError.of('NOT_FOUND', `Connector ${input.connectorId} not found.`);

    const onDate = indiaDate(ctx.now);
    const period = financialPeriod(onDate);
    await this.deps.store.lockPartnerYear(tx, tenantId, input.connectorId, period.financialYear);
    let prior = await this.deps.store.liveYearGrossPaise(
      tx,
      tenantId,
      input.connectorId,
      period.financialYear,
    );

    const rows: PayoutTaxLineRow[] = [];
    let grossPaise = 0n;
    let gstPaise = 0n;
    let tdsPaise = 0n;
    for (const line of input.lines) {
      const gross = parseMoneyToPaise(Number(line.gross).toFixed(2));
      const hasGstInvoice =
        subject.gstRegistered && this.deps.gstInvoice
          ? await this.deps.gstInvoice.hasGstInvoice(tx, ctx, input.connectorId, line.calculationId)
          : false;
      const tax = computeLineTax({
        grossPaise: gross,
        priorYearGrossPaise: prior,
        config,
        subject,
        onDate,
        hasGstInvoice,
      });
      prior += gross;
      grossPaise += gross;
      gstPaise += tax.gstPaise;
      tdsPaise += tax.tdsPaise;
      rows.push({
        id: `ptl_${ulid()}`,
        tenant_id: tenantId,
        payable_id: line.payableId,
        payout_id: input.payoutId,
        payout_line_id: line.payoutLineId,
        connector_id: input.connectorId,
        gross: formatPaiseToMoney(gross),
        gst_rate_bps: tax.gstRateBps,
        gst_amount: formatPaiseToMoney(tax.gstPaise),
        tds_rate_bps: tax.tdsRateBps,
        tds_basis: tax.tdsBasis,
        tds_amount: formatPaiseToMoney(tax.tdsPaise),
        net: formatPaiseToMoney(tax.netPaise),
        financial_year: period.financialYear,
        quarter: period.quarter,
        pan_masked: subject.panMasked,
        party_name: subject.legalName,
        status: 'PENDING',
        paid_on: null,
        reversed_at: null,
        created_by: ctx.principal.id,
      });
    }
    return { rows, grossPaise, gstPaise, tdsPaise, netPaise: grossPaise + gstPaise - tdsPaise };
  }

  /** Inserts the prepared rows. Their payout lines must already exist (foreign key). */
  async persist(tx: Tx, prepared: PreparedPayoutTax): Promise<void> {
    for (const row of prepared.rows) await this.deps.store.insert(tx, row);
  }
}

// --- the register --------------------------------------------------------------------------------------------------------

export const TDS_REGISTER_HEADER = [
  'Partner',
  'PAN (masked)',
  'Payment date',
  'Payout',
  'Payable',
  'Gross',
  'TDS basis',
  'TDS rate %',
  'TDS',
  'GST',
  'Net paid',
  'Status',
] as const;

const csvCell = (value: string): string => {
  // A cell starting with = + - @ is read as a formula by a spreadsheet; a leading quote keeps it text. Amounts are never
  // negative here, so no number is affected.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/**
 * RFC 4180 CSV of one quarter's paid lines, for the accountant's TDS return. A reversed line is listed with its status and
 * left out of the total, which is the TDS on the lines still PAID. Every text cell goes through the shared redactor.
 */
export function tdsRegisterToCsv(rows: PayoutTaxLineRow[]): string {
  const out = [TDS_REGISTER_HEADER.join(',')];
  let gross = 0n;
  let tds = 0n;
  let gst = 0n;
  let net = 0n;
  for (const r of rows) {
    if (r.status === 'PAID') {
      gross += parseMoneyToPaise(Number(r.gross).toFixed(2));
      tds += parseMoneyToPaise(Number(r.tds_amount).toFixed(2));
      gst += parseMoneyToPaise(Number(r.gst_amount).toFixed(2));
      net += parseMoneyToPaise(Number(r.net).toFixed(2));
    }
    out.push(
      [
        r.party_name ?? '',
        r.pan_masked ?? '',
        r.paid_on ?? '',
        r.payout_id,
        r.payable_id,
        Number(r.gross).toFixed(2),
        r.tds_basis,
        (r.tds_rate_bps / 100).toFixed(2),
        Number(r.tds_amount).toFixed(2),
        Number(r.gst_amount).toFixed(2),
        Number(r.net).toFixed(2),
        r.status,
      ]
        .map((cell) => csvCell(redactSecrets(String(cell))))
        .join(','),
    );
  }
  out.push(
    [
      'TOTAL (paid lines)',
      '',
      '',
      '',
      '',
      formatPaiseToMoney(gross),
      '',
      '',
      formatPaiseToMoney(tds),
      formatPaiseToMoney(gst),
      formatPaiseToMoney(net),
      '',
    ]
      .map(csvCell)
      .join(','),
  );
  return `${out.join('\r\n')}\r\n`;
}

/** The engine as every payout route uses it, or null while the ports are not wired (unit tests that build a bare app). */
export function createPartnerTaxEngine(
  deps: Pick<ApiDeps, 'connectorTaxPort' | 'partnerTaxConfigPort' | 'partnerGstInvoicePort'>,
): PartnerTaxEngine | null {
  if (!deps.connectorTaxPort || !deps.partnerTaxConfigPort) return null;
  return new PartnerTaxEngine({
    store: new SqlPartnerTaxStore(),
    connectorTax: deps.connectorTaxPort,
    config: deps.partnerTaxConfigPort,
    gstInvoice: deps.partnerGstInvoicePort,
  });
}

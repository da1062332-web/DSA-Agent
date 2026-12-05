// packages/contracts/src/ports/partner-tax-ports.ts — F-01 (tax on partner payouts), added 2026-12-05 (additive, Contracts §15).
//
// Consumer: the finance module, which works out TDS and GST when a payable joins a payout. It never reads the connector,
// setting or invoice tables; the three modules that own them answer through these ports.
import type { RequestContext, Tx } from '../kernel';
import type { PartnerTaxConfig } from '../partner-tax';

/** What finance needs to know about a partner to tax its commission. Nothing else about the connector belongs here. */
export interface ConnectorTaxSubject {
  legalName: string;
  /** Masked as stored (ABCDE****F). Never the PAN itself. */
  panMasked: string | null;
  /** False when there is no PAN or the PAN is inoperative: the no-PAN rate applies. */
  hasOperativePan: boolean;
  gstRegistered: boolean;
  gstin: string | null;
  ldcRateBps: number | null;
  ldcValidFrom: string | null;
  ldcValidTo: string | null;
}

/** Implemented by origination/connectors. */
export interface ConnectorTaxPort {
  /** Inside the caller's transaction. Null when the connector is unknown in the caller's tenant. */
  getTaxSubject(tx: Tx, ctx: RequestContext, connectorId: string): Promise<ConnectorTaxSubject | null>;
}

/** Implemented by platform (tenant settings). */
export interface PartnerTaxConfigPort {
  /**
   * The tenant's TDS rate, threshold, no-PAN rate and GST rate, or null when any of them is not set. The caller refuses to tax a
   * payout on a guessed rate: a missing setting stops the payout with a message naming the setting.
   */
  getPartnerTaxConfig(tx: Tx, ctx: RequestContext): Promise<PartnerTaxConfig | null>;
}

/** Implemented by invoices. */
export interface PartnerGstInvoicePort {
  /**
   * Whether the partner has submitted a FROM_CONNECTOR invoice (not VOID) that covers this commission calculation. GST is added to a
   * line only when it has: a GST-registered partner who has not invoiced is paid without GST until it does.
   */
  hasGstInvoice(tx: Tx, ctx: RequestContext, connectorId: string, calculationId: string): Promise<boolean>;
}

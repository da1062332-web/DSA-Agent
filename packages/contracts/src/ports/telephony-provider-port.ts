// packages/contracts/src/ports/telephony-provider-port.ts — owner: Bhushan (task P4-14). Added 2026-12-04 (Contracts section 15),
// additive. The telephony code in crm/activities reaches the tenant's TELEPHONY.CALL provider only through this port; the integrations
// module implements it through its adapter registry, so the production guard (no simulated provider, no development vault) applies to
// every call. Numbers leave in the request only; no outcome carries one back, and nothing here is logged.
import type { Tx } from '../kernel';
import type { TelephonyCallStatus } from '../telephony';

export interface TelephonyConnectionRef {
  tenantId: string;
  connectionId: string;
  provider: string;
}

export interface BridgeCallRequest {
  /** Our call id; the provider echoes it back in the callback. */
  callId: string;
  agentNumber: string;
  customerNumber: string;
  /** Record only with the customer's CALL_RECORDING consent. */
  record: boolean;
  correlationId: string;
}

export type BridgeCallOutcome =
  | { kind: 'PLACED'; provider: string; connectionId: string; providerCallId: string }
  | { kind: 'NOT_CONFIGURED' }
  | {
      kind: 'ERROR';
      provider: string;
      reason: 'CONNECTION_UNUSABLE' | 'REJECTED_BY_PROVIDER' | 'UNAVAILABLE';
      retryable: boolean;
    };

/** One provider event, in the CRM's words. A number is present only on an inbound or missed call (to create a lead). */
export interface TelephonyCallbackEvent {
  /** Unique per event at the provider; the same event twice is applied once. */
  eventId: string;
  kind: 'CALL_STATUS' | 'MISSED_CALL' | 'IVR';
  providerCallId: string;
  /** Our call id, when the provider echoed it (calls we placed). */
  callId: string | null;
  status: TelephonyCallStatus;
  startedAt: Date | null;
  answeredAt: Date | null;
  endedAt: Date | null;
  durationSeconds: number | null;
  /** The provider's reference to the recording, never shown to anyone; opened through the port. */
  recordingRef: string | null;
  /** The caller's number, E.164, for a missed call or an IVR event only. */
  fromNumber: string | null;
  /** An IVR choice (the menu key the caller pressed), plain digits. */
  ivrChoice: string | null;
}

export interface TelephonyCallbackInput {
  connectionId: string;
  /** The query string of the callback URL (Exotel cannot sign, so the URL carries our signature). */
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
  body: unknown;
  nowSeconds: number;
}

/** A callback whose signature verified, with where the connection sends a missed-call or IVR lead (null: log the call, create no lead). */
export interface VerifiedTelephonyCallback {
  event: TelephonyCallbackEvent;
  lead: { branchId: string; productCategory: string } | null;
}

export interface TelephonyProviderPort {
  /** Places a bridged call: the provider rings the agent, then the customer. */
  bridge(tx: Tx, tenantId: string, request: BridgeCallRequest): Promise<BridgeCallOutcome>;
  /** The connection a callback is for (no tenant is known yet), or null when it is unknown, inactive or not a telephony connection. */
  resolveCallbackConnection(tx: Tx, connectionId: string): Promise<TelephonyConnectionRef | null>;
  /**
   * Verifies the callback's signature with the connection's secret and turns it into an event. Null when the signature does not
   * verify or the provider is refused (a simulated provider in production); a caller answers every null the same way (401).
   */
  verifyCallback(
    tx: Tx,
    connection: TelephonyConnectionRef,
    input: TelephonyCallbackInput,
  ): Promise<VerifiedTelephonyCallback | null>;
  /** The recording's bytes, or null when the provider has none or cannot be reached. */
  fetchRecording(
    tx: Tx,
    tenantId: string,
    connectionId: string,
    recordingRef: string,
    correlationId: string,
  ): Promise<{ contentType: string; body: Buffer } | null>;
}

// Fake ConsentPort (Contracts §4.5): in-memory map seeded by the test; direct map access for overrides.
import { AppError, type RequestContext, type Tx } from '../kernel';
import type {
  ConnectorConsentPort,
  ConnectorKycConsentRecord,
  ConsentPort,
  ConsentPurpose,
} from '../ports/crm-ports';

export interface FakeConsent {
  consentId: string;
  customerId: string;
  /** A lead whose consent counts for the customer, when the consent was captured before the lead converted. */
  leadId?: string;
  purpose: ConsentPurpose;
  purposeTarget?: string;
  status: 'ACTIVE' | 'WITHDRAWN';
}

export class FakeConsentPort implements ConsentPort {
  /** Keyed by consentId. */
  readonly consents = new Map<string, FakeConsent>();

  async findActive(
    _tx: Tx,
    q: { customerId: string; purpose: ConsentPurpose; purposeTarget?: string },
  ): Promise<{ consentId: string } | null> {
    for (const c of this.consents.values()) {
      if (
        c.status === 'ACTIVE' &&
        c.customerId === q.customerId &&
        c.purpose === q.purpose &&
        (q.purposeTarget === undefined || c.purposeTarget === q.purposeTarget)
      ) {
        return { consentId: c.consentId };
      }
    }
    return null;
  }

  async withdrawActive(
    _tx: Tx,
    _ctx: RequestContext,
    q: { customerId?: string; leadId?: string; purposes: readonly ConsentPurpose[]; reason: string },
  ): Promise<{ consentIds: string[] }> {
    const withdrawn: string[] = [];
    for (const c of this.consents.values()) {
      const held =
        (q.customerId !== undefined && c.customerId === q.customerId) ||
        (q.leadId !== undefined && c.leadId === q.leadId);
      if (c.status === 'ACTIVE' && held && q.purposes.includes(c.purpose)) {
        c.status = 'WITHDRAWN';
        withdrawn.push(c.consentId);
      }
    }
    return { consentIds: withdrawn };
  }
}

/** Fake ConnectorConsentPort (2026-12-07, additive): connector KYC consents in memory, keyed by consentId. */
export class FakeConnectorConsentPort implements ConnectorConsentPort {
  readonly consents = new Map<string, ConnectorKycConsentRecord & { status: 'ACTIVE' | 'WITHDRAWN' }>();
  private seq = 0;

  async findActive(
    _tx: Tx,
    ctx: RequestContext,
    connectorId: string,
  ): Promise<ConnectorKycConsentRecord | null> {
    for (const c of this.consents.values()) {
      const live = c.expiresAt === null || new Date(c.expiresAt).getTime() > ctx.now.getTime();
      if (c.status === 'ACTIVE' && c.connectorId === connectorId && live) {
        const { status: _status, ...consent } = c;
        return consent;
      }
    }
    return null;
  }

  async record(
    tx: Tx,
    ctx: RequestContext,
    input: Parameters<ConnectorConsentPort['record']>[2],
  ): Promise<ConnectorKycConsentRecord> {
    if (await this.findActive(tx, ctx, input.connectorId)) {
      throw AppError.of('INVALID_STATE', 'This connector already has an active KYC consent.');
    }
    for (const c of this.consents.values()) {
      if (c.status === 'ACTIVE' && c.connectorId === input.connectorId) c.status = 'WITHDRAWN';
    }
    this.seq += 1;
    const consent: ConnectorKycConsentRecord = {
      consentId: `cnst_01FAKECONNECTORCONSENT${String(this.seq).padStart(4, '0')}`,
      connectorId: input.connectorId,
      noticeVersion: input.noticeVersion,
      channel: input.channel,
      evidenceRef: input.evidenceRef,
      capturedBy: ctx.principal.id,
      capturedAt: ctx.now.toISOString(),
      expiresAt: input.expiresAt ?? null,
    };
    this.consents.set(consent.consentId, { ...consent, status: 'ACTIVE' });
    return consent;
  }
}

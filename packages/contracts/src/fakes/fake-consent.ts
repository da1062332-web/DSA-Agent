// Fake ConsentPort (Contracts §4.5): in-memory map seeded by the test; direct map access for overrides.
import type { RequestContext, Tx } from '../kernel';
import type { ConsentPort, ConsentPurpose } from '../ports/crm-ports';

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

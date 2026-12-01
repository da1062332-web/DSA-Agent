// P3-03: ConsentPort.withdrawActive, implemented by the customers module for the messaging module (a customer replied STOP on WhatsApp).
// The in-memory repository stands in for the database; the real SQL is exercised by whatsapp-messaging.int.spec.ts. Synthetic data only.
import { FakeConsentPort } from '@dsa/contracts/fakes';
import type { ConsentPurpose, RequestContext, Tx } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { CustomerService } from '../src/modules/crm/customers/customer-service';
import { InMemoryCustomerRepository, type ConsentRecordRow } from '../src/modules/crm/customers/repository';

const TENANT = 'ten_wd_a';
const OTHER = 'ten_wd_b';

const ctxFor = (tenantId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:whatsapp-webhook',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: 'corr_wd_0001',
  now: new Date('2026-11-30T10:00:00.000Z'),
});

let n = 0;
function consent(over: Partial<ConsentRecordRow>): ConsentRecordRow {
  n += 1;
  return {
    id: `cnst_wd_${n}`,
    tenant_id: TENANT,
    subject_type: 'CUSTOMER',
    subject_id: 'cust_1',
    purpose: 'CONTACT',
    purpose_target: null,
    notice_version: 'V1',
    channel: 'IN_PERSON',
    evidence_ref: null,
    captured_by: 'usr_1',
    captured_at: new Date('2026-11-01T00:00:00.000Z'),
    status: 'ACTIVE',
    ...over,
  };
}

async function setup(rows: ConsentRecordRow[]) {
  const repository = new InMemoryCustomerRepository();
  for (const row of rows) await repository.insertConsentRecord({} as Tx, row);
  return { repository, service: new CustomerService({ repository }) };
}
const statusOf = (repo: InMemoryCustomerRepository, tenant: string, id: string) =>
  repo.consentRecords.get(`${tenant}:${id}`)?.status;
const PURPOSES: readonly ConsentPurpose[] = ['CONTACT', 'MARKETING'];

describe('P3-03 ConsentPort.withdrawActive', () => {
  it('TEST-MSG-WA-050 withdraws the active consents of the asked purposes for the customer, and nothing else', async () => {
    const contact = consent({ purpose: 'CONTACT' });
    const marketing = consent({ purpose: 'MARKETING' });
    const loan = consent({ purpose: 'LOAN_PROCESSING' });
    const otherCustomer = consent({ subject_id: 'cust_2' });
    const otherTenant = consent({ tenant_id: OTHER, subject_id: 'cust_1' });
    const alreadyGone = consent({ purpose: 'CONTACT', status: 'WITHDRAWN' });
    const { repository, service } = await setup([
      contact,
      marketing,
      loan,
      otherCustomer,
      otherTenant,
      alreadyGone,
    ]);

    const result = await service.withdrawActive({} as Tx, ctxFor(TENANT), {
      customerId: 'cust_1',
      purposes: PURPOSES,
      reason: 'Customer replied STOP on WhatsApp',
    });

    expect(result.consentIds.sort()).toEqual([contact.id, marketing.id].sort());
    expect(statusOf(repository, TENANT, contact.id)).toBe('WITHDRAWN');
    expect(statusOf(repository, TENANT, marketing.id)).toBe('WITHDRAWN');
    expect(statusOf(repository, TENANT, loan.id)).toBe('ACTIVE');
    expect(statusOf(repository, TENANT, otherCustomer.id)).toBe('ACTIVE');
    expect(statusOf(repository, OTHER, otherTenant.id)).toBe('ACTIVE'); // the tenant is the caller's, never a parameter
    const withdrawn = repository.consentRecords.get(`${TENANT}:${contact.id}`)!;
    expect(withdrawn).toMatchObject({
      withdrawn_by: 'SYSTEM:whatsapp-webhook',
      withdrawal_reason: 'Customer replied STOP on WhatsApp',
    });
    expect(withdrawn.withdrawn_at).toEqual(new Date('2026-11-30T10:00:00.000Z'));
  });

  it('TEST-MSG-WA-051 each withdrawal is audited and announced in the same call, and a second call withdraws nothing', async () => {
    const a = consent({ purpose: 'CONTACT' });
    const b = consent({ purpose: 'MARKETING' });
    const { repository, service } = await setup([a, b]);
    const q = { customerId: 'cust_1', purposes: PURPOSES, reason: 'Customer replied STOP on WhatsApp' };

    await service.withdrawActive({} as Tx, ctxFor(TENANT), q);
    expect(repository.auditEvents.map((e) => e.action)).toEqual(['consent.withdrawn', 'consent.withdrawn']);
    expect(repository.auditEvents.map((e) => e.entity_id).sort()).toEqual([a.id, b.id].sort());
    expect(repository.outboxEvents.map((e) => e.event_type)).toEqual([
      'consent.withdrawn',
      'consent.withdrawn',
    ]);
    expect(JSON.stringify(repository.outboxEvents)).not.toMatch(/\+91|mobile/);

    const again = await service.withdrawActive({} as Tx, ctxFor(TENANT), q);
    expect(again.consentIds).toEqual([]);
    expect(repository.auditEvents).toHaveLength(2);
  });

  it("TEST-MSG-WA-052 a lead's consent is withdrawn by lead id, and with neither id (or no tenant) nothing is touched", async () => {
    const lead = consent({ subject_type: 'LEAD', subject_id: 'lead_1', purpose: 'CONTACT' });
    const { repository, service } = await setup([lead]);
    const none = await service.withdrawActive({} as Tx, ctxFor(TENANT), { purposes: PURPOSES, reason: 'x' });
    expect(none.consentIds).toEqual([]);
    const noTenant = await service.withdrawActive({} as Tx, ctxFor(''), {
      leadId: 'lead_1',
      purposes: PURPOSES,
      reason: 'x',
    });
    expect(noTenant.consentIds).toEqual([]);
    expect(statusOf(repository, TENANT, lead.id)).toBe('ACTIVE');

    const done = await service.withdrawActive({} as Tx, ctxFor(TENANT), {
      leadId: 'lead_1',
      purposes: PURPOSES,
      reason: 'x',
    });
    expect(done.consentIds).toEqual([lead.id]);
    expect(statusOf(repository, TENANT, lead.id)).toBe('WITHDRAWN');
  });

  it('TEST-MSG-WA-053 the fake port used by other specs behaves the same way', async () => {
    const fake = new FakeConsentPort();
    fake.consents.set('c1', { consentId: 'c1', customerId: 'cust_1', purpose: 'CONTACT', status: 'ACTIVE' });
    fake.consents.set('c2', {
      consentId: 'c2',
      customerId: 'cust_1',
      purpose: 'LOAN_PROCESSING',
      status: 'ACTIVE',
    });
    fake.consents.set('c3', {
      consentId: 'c3',
      customerId: 'cust_9',
      leadId: 'lead_7',
      purpose: 'MARKETING',
      status: 'ACTIVE',
    });
    const res = await fake.withdrawActive({} as Tx, ctxFor(TENANT), {
      customerId: 'cust_1',
      leadId: 'lead_7',
      purposes: PURPOSES,
      reason: 'x',
    });
    expect(res.consentIds.sort()).toEqual(['c1', 'c3']);
    expect(fake.consents.get('c2')?.status).toBe('ACTIVE');
  });
});

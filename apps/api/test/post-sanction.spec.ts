// apps/api/test/post-sanction.spec.ts — owner: Devyani — P4-10 post-sanction tracking (migration 0144).
// The rules worth pinning here are the ones a screen cannot show you: what a stale If-Match does, what a lender
// feed is allowed to overwrite, and which day an item counts as overdue on.
import type { AuditEventInput, PermissionCode, RequestContext, Tx, TxRunner } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  InMemoryPostSanctionRepository,
  type SanctionStateRow,
} from '../src/modules/origination/sanctions/post-sanction-repository';
import { PostSanctionService } from '../src/modules/origination/sanctions/post-sanction-service';
import { testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01J00000000000000000000001';
const OTHER_TENANT = 'ten_01J00000000000000000000002';
const SANCTION = 'snc_01J00000000000000000000001';
const tx = {} as Tx;
const fakeTxRunner: TxRunner = { withTenantTx: async (_ctx, fn) => fn(tx) };

/** Fixed, so "overdue" means the same thing on every run. */
const NOW = new Date('2026-12-10T09:00:00.000Z');

const ctx = (over: { grants?: PermissionCode[]; tenantId?: string; now?: Date } = {}): RequestContext => ({
  principal: testPrincipal({
    tenantId: over.tenantId ?? TENANT,
    grants: (over.grants ?? ['sanction.record']).map((code) => ({
      code,
      scope: 'TENANT' as const,
      branchIds: [],
    })),
  }),
  correlationId: 'corr-post-sanction',
  now: over.now ?? NOW,
});

const state = (over: Partial<SanctionStateRow> = {}): SanctionStateRow => ({
  id: SANCTION,
  tenant_id: TENANT,
  mandate_status: 'NOT_STARTED',
  mandate_reference: null,
  esign_status: 'NOT_STARTED',
  esign_completed_at: null,
  lock_version: 0,
  ...over,
});

function build(over: { scheduled?: string[] } = {}) {
  const repo = new InMemoryPostSanctionRepository();
  repo.states.push(state());
  const scheduled = over.scheduled ?? [];
  // Captures what would have been written to audit_event, so a test can hold the action names to the column's
  // CHECK. The service treats the port as optional, so without this every audit call is silently a no-op.
  const audited: AuditEventInput[] = [];
  const service = new PostSanctionService({
    repository: repo,
    txRunner: fakeTxRunner,
    audit: {
      record: async (_tx, _ctx, e) => {
        audited.push(e);
        return 'aud_01J00000000000000000000001';
      },
    },
    scheduleSweep: async (_tx, tenantId) => {
      scheduled.push(tenantId);
      return true;
    },
  });
  return { repo, service, scheduled, audited };
}

describe('P4-10 post-sanction tracking', () => {
  it('TEST-SND-001 a new condition starts open, unmet, and books the overdue sweep when it is dated', async () => {
    const { service, repo, scheduled } = build();

    const created = await service.createCondition(ctx(), SANCTION, {
      text: '  PDC cheques within 15 days  ',
      dueDate: '2026-12-25',
      source: 'MANUAL',
    });

    expect(created.status).toBe('OPEN');
    expect(created.metAt).toBeNull();
    expect(created.text).toBe('PDC cheques within 15 days');
    expect(created.dueDate).toBe('2026-12-25');
    expect(created.overdue).toBe(false);
    expect(scheduled).toEqual([TENANT]);
    expect(repo.conditions).toHaveLength(1);
  });

  it('TEST-SND-002 an undated condition books no sweep: a tenant that dates nothing gets no job', async () => {
    const { service, scheduled } = build();
    await service.createCondition(ctx(), SANCTION, { text: 'Property papers', source: 'MANUAL' });
    expect(scheduled).toEqual([]);
  });

  it('TEST-SND-003 marking a condition met records who cleared it and when', async () => {
    const { service } = build();
    const created = await service.createCondition(ctx(), SANCTION, {
      text: 'NOC from builder',
      source: 'MANUAL',
    });

    const met = await service.updateCondition(ctx(), created.id, { status: 'MET' }, created.lockVersion);

    expect(met.status).toBe('MET');
    expect(met.metAt).toBe(NOW.toISOString());
    expect(met.metBy).not.toBeNull();
    expect(met.lockVersion).toBe(created.lockVersion + 1);
  });

  it('TEST-SND-004 re-opening a closed condition clears who cleared it, rather than keeping a stale name', async () => {
    const { service } = build();
    const created = await service.createCondition(ctx(), SANCTION, {
      text: 'NOC from builder',
      source: 'MANUAL',
    });
    const met = await service.updateCondition(ctx(), created.id, { status: 'MET' }, created.lockVersion);

    const reopened = await service.updateCondition(ctx(), created.id, { status: 'OPEN' }, met.lockVersion);

    expect(reopened.status).toBe('OPEN');
    expect(reopened.metAt).toBeNull();
    expect(reopened.metBy).toBeNull();
  });

  it('TEST-SND-005 a waived condition is closed too, and says when it was waived', async () => {
    const { service } = build();
    const created = await service.createCondition(ctx(), SANCTION, {
      text: 'Second guarantor',
      source: 'MANUAL',
    });

    const waived = await service.updateCondition(
      ctx(),
      created.id,
      { status: 'WAIVED' },
      created.lockVersion,
    );

    expect(waived.status).toBe('WAIVED');
    expect(waived.metAt).toBe(NOW.toISOString());
  });

  it('TEST-SND-006 a stale If-Match is a conflict, and changes nothing', async () => {
    const { service, repo } = build();
    const created = await service.createCondition(ctx(), SANCTION, { text: 'NOC', source: 'MANUAL' });
    await service.updateCondition(ctx(), created.id, { status: 'MET' }, created.lockVersion);

    await expect(
      service.updateCondition(ctx(), created.id, { text: 'Something else' }, created.lockVersion),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(repo.conditions[0]!.text).toBe('NOC');
  });

  it('TEST-SND-007 an item is overdue the day after it was due, never on the day itself', async () => {
    const { service } = build();
    await service.createItem(ctx(), SANCTION, {
      kind: 'PDD',
      description: 'Registered sale deed',
      dueDate: '2026-12-10',
    });
    await service.createItem(ctx(), SANCTION, {
      kind: 'OTC',
      description: 'Original title papers',
      dueDate: '2026-12-09',
    });

    const { items } = await service.getPostSanction(ctx({ grants: ['sanction.read'] }), SANCTION);
    const dueToday = items.find((i) => i.dueDate === '2026-12-10')!;
    const dueYesterday = items.find((i) => i.dueDate === '2026-12-09')!;

    expect(dueToday.overdue).toBe(false);
    expect(dueYesterday.overdue).toBe(true);
  });

  it('TEST-SND-008 receiving an item stamps it; waiving one does not pretend it arrived', async () => {
    const { service } = build();
    const item = await service.createItem(ctx(), SANCTION, { kind: 'OTC', description: 'Insurance policy' });

    const received = await service.updateItem(ctx(), item.id, { status: 'RECEIVED' }, item.lockVersion);
    expect(received.receivedAt).toBe(NOW.toISOString());

    const waived = await service.updateItem(ctx(), item.id, { status: 'WAIVED' }, received.lockVersion);
    expect(waived.status).toBe('WAIVED');
    expect(waived.receivedAt).toBeNull();
    expect(waived.receivedBy).toBeNull();
  });

  it('TEST-SND-009 a second offer is refused; the first is updated under If-Match', async () => {
    const { service } = build();
    const offer = await service.createOffer(ctx(), SANCTION, {
      finalAmount: { amount: '2500000.00', currency: 'INR' },
      finalTenureMonths: 180,
    });
    expect(offer.finalAmount).toEqual({ amount: '2500000.00', currency: 'INR' });

    await expect(service.createOffer(ctx(), SANCTION, { finalTenureMonths: 120 })).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });

    const updated = await service.updateOffer(
      ctx(),
      SANCTION,
      { finalTenureMonths: 120, acceptedOn: '2026-12-08' },
      offer.lockVersion,
    );
    expect(updated.finalTenureMonths).toBe(120);
    expect(updated.acceptedOn).toBe('2026-12-08');
    // Every term is replaced on save: an offer is a set of terms, not a bag of independent fields.
    expect(updated.finalAmount).toBeNull();
  });

  it('TEST-SND-010 an amount in another currency is refused, because the table has no currency column', async () => {
    const { service } = build();
    await expect(
      service.createOffer(ctx(), SANCTION, { finalAmount: { amount: '30000.00', currency: 'USD' } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('TEST-SND-011 signing stamps the completion time once and keeps it', async () => {
    const { service } = build();
    const signed = await service.updateState(ctx(), SANCTION, { esignStatus: 'SIGNED' }, 0);
    expect(signed.esignCompletedAt).toBe(NOW.toISOString());

    const later = ctx({ now: new Date('2026-12-11T09:00:00.000Z') });
    const resaved = await service.updateState(later, SANCTION, { esignStatus: 'SIGNED' }, signed.lockVersion);
    expect(resaved.esignCompletedAt).toBe(NOW.toISOString());
  });

  it('TEST-SND-012 declining an agreement clears the completion time', async () => {
    const { service } = build();
    const signed = await service.updateState(ctx(), SANCTION, { esignStatus: 'SIGNED' }, 0);
    const declined = await service.updateState(
      ctx(),
      SANCTION,
      { esignStatus: 'DECLINED' },
      signed.lockVersion,
    );
    expect(declined.esignCompletedAt).toBeNull();
  });

  it('TEST-SND-013 a feed closes a matching open condition, whatever the bank capitalised', async () => {
    const { service } = build();
    await service.createCondition(ctx(), SANCTION, { text: 'PDC cheques within 15 days', source: 'LETTER' });

    const hit = await service.markConditionMetByText(tx, ctx(), SANCTION, '  pdc CHEQUES within 15 days ');

    expect(hit).not.toBeNull();
    const { conditions } = await service.getPostSanction(ctx(), SANCTION);
    expect(conditions[0]!.status).toBe('MET');
  });

  it('TEST-SND-014 a feed cannot re-close a condition somebody already cleared', async () => {
    const { service } = build();
    const created = await service.createCondition(ctx(), SANCTION, {
      text: 'NOC from builder',
      source: 'LETTER',
    });
    const met = await service.updateCondition(ctx(), created.id, { status: 'MET' }, created.lockVersion);

    const second = await service.markConditionMetByText(tx, ctx(), SANCTION, 'NOC from builder');

    // Null, not an error: an unmatched line is an exception row for a person to read, not a failed import.
    expect(second).toBeNull();
    const { conditions } = await service.getPostSanction(ctx(), SANCTION);
    expect(conditions[0]!.metAt).toBe(met.metAt);
  });

  it('TEST-SND-015 an unknown sanction is 404 even for a caller who holds the permission', async () => {
    const { service } = build();
    await expect(
      service.createCondition(ctx(), 'snc_01J0000000000000000000000X', { text: 'x', source: 'MANUAL' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it("TEST-SND-016 another tenant's sanction is 404, never 403: an id must not be probeable", async () => {
    const { service } = build();
    await expect(
      service.getPostSanction(ctx({ tenantId: OTHER_TENANT, grants: ['sanction.read'] }), SANCTION),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('TEST-SND-017 a caller without sanction.record is refused before anything is looked up', async () => {
    const { service } = build();
    await expect(
      service.createCondition(ctx({ grants: ['sanction.read'] }), SANCTION, { text: 'x', source: 'MANUAL' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  // The bug this pins: every action here first read `sanction.condition.created`, `sanction.pdd.created` and so
  // on. The port fake takes any string, so all seventeen tests above passed and the whole tab 422'd in the
  // browser, because `audit_event.action` carries a CHECK of `^[a-z_]+\.[a-z_]+$` (migration 0002) and three
  // segments break it. Driving every write once and holding the names to the column's own pattern is the only
  // place that catches it without a database.
  it('TEST-SND-018 every audit action matches the audit_event.action CHECK: one dot, lower case, underscores', async () => {
    const { service, audited } = build();
    const c = await service.createCondition(ctx(), SANCTION, { text: 'NOC from builder', source: 'MANUAL' });
    await service.updateCondition(ctx(), c.id, { status: 'MET' }, c.lockVersion);
    const i = await service.createItem(ctx(), SANCTION, {
      kind: 'PDD',
      description: 'Registered sale deed',
      dueDate: '2026-12-25',
    });
    await service.updateItem(ctx(), i.id, { status: 'RECEIVED' }, i.lockVersion);
    const o = await service.createOffer(ctx(), SANCTION, { finalTenureMonths: 180 });
    await service.updateOffer(ctx(), SANCTION, { finalTenureMonths: 240 }, o.lockVersion);
    const st = await service.updateState(ctx(), SANCTION, { mandateStatus: 'REGISTERED' }, 0);
    await service.setEsignState(tx, ctx(), SANCTION, 'SENT');
    const fed = await service.createCondition(ctx(), SANCTION, {
      text: 'Form 16 of co-applicant',
      source: 'FEED',
    });
    await service.markConditionMetByText(tx, ctx(), SANCTION, 'Form 16 of co-applicant');

    expect(st.mandateStatus).toBe('REGISTERED');
    expect(fed.status).toBe('OPEN');
    // Every write path above is represented, so a new action cannot be added without appearing here.
    expect(audited.length).toBeGreaterThanOrEqual(10);
    const bad = audited.map((e) => e.action).filter((a) => !/^[a-z_]+\.[a-z_]+$/.test(a));
    expect(bad).toEqual([]);
  });
});

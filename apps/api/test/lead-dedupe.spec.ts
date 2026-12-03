// TEST-DDP: P4-03 dedupe depth at lead capture (owner: Bhushan; migration 0115), with the in-memory lead repository.
// A second lead with another mobile but the same name, birth year and pincode is flagged POSSIBLE and queued for review with that
// reason; the same e-mail flags EMAIL; nothing is ever merged; a future year of birth is refused. Synthetic data only.
import type { RequestContext, Tx, TxRunner } from '@dsa/contracts';
import {
  FakeApplicationPort,
  FakeDecisionPort,
  FakeTaskPort,
  FakeUserDirectoryPort,
} from '@dsa/contracts/fakes';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryLeadRepository } from '../src/modules/crm/leads/repository';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const txRunner: TxRunner = {
  async withTenantTx<T>(_ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return fn({} as Tx);
  },
};
const TENANT = 'ten_01JTESTTENANTA0000000000000';
const principal = testPrincipal({
  tenantId: TENANT,
  grants: ['lead.create', 'lead.read', 'lead.update'].map((code) => ({
    code,
    scope: 'TENANT',
    branchIds: [],
  })) as never,
});

let repo: InMemoryLeadRepository;
const app = () =>
  createTestApp({
    auth: fakeAuth(principal),
    deps: {
      txRunner,
      leadRepository: repo,
      applicationPort: new FakeApplicationPort(),
      decisionPort: new FakeDecisionPort(),
      taskPort: new FakeTaskPort(),
      userDirectoryPort: new FakeUserDirectoryPort(),
    },
  });

let seq = 0;
const create = (over: Record<string, unknown>) =>
  request(app())
    .post('/v1/leads')
    .set('Idempotency-Key', `p403_${++seq}_${Math.random().toString(36).slice(2, 8)}`)
    .send({
      fullName: 'Amit Kumar',
      mobile: `98765${String(20000 + seq).slice(-5)}`,
      productCategory: 'PL',
      branchId: 'br_pune_01',
      source: 'WEBSITE',
      pincode: '411001',
      consent: { purpose: 'CONTACT', noticeVersion: 'v1.0', channel: 'WEB_FORM' },
      ...over,
    });

beforeEach(() => {
  repo = new InMemoryLeadRepository();
});

describe('TEST-DDP P4-03 dedupe at lead capture', () => {
  it('TEST-DDP-001 another mobile, same name, birth year and pincode: POSSIBLE, one review with that reason, never merged', async () => {
    const first = await create({ birthYear: 1990 });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.duplicateFlag).toBe('NONE');
    expect(first.body.birthYear).toBe(1990);

    const second = await create({ fullName: 'Kumar, Amit', birthYear: 1990 });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.duplicateFlag).toBe('POSSIBLE');
    expect(second.body.duplicateCandidateIds).toEqual([first.body.id]);
    expect(repo.duplicateReviews).toEqual([
      expect.objectContaining({
        left_id: first.body.id,
        right_id: second.body.id,
        classification: 'POSSIBLE',
        match_reasons: ['NAME_BIRTH_YEAR_PINCODE'],
      }),
    ]);
    expect(repo.dedupeResults).toEqual([
      expect.objectContaining({
        subject_type: 'LEAD',
        subject_id: second.body.id,
        match_reasons: ['NAME_BIRTH_YEAR_PINCODE'],
        matched_ids: [first.body.id],
      }),
    ]);
    // Flags only: both leads stay as they were created.
    expect([...repo.leads.values()].map((l) => l.state)).toEqual(['NEW', 'NEW']);
    expect([...repo.leads.values()].every((l) => !l.merged_into_id)).toBe(true);
    const event = repo.outboxEvents.find((e) => e.event_type === 'lead.duplicate_flagged');
    expect(event?.payload).toEqual(expect.objectContaining({ matchReasons: ['NAME_BIRTH_YEAR_PINCODE'] }));
    expect(JSON.stringify(event?.payload)).not.toContain('Amit');
  });

  it('TEST-DDP-002 another birth year, or no birth year, is no match', async () => {
    await create({ birthYear: 1990 });
    expect((await create({ birthYear: 1991 })).body.duplicateFlag).toBe('NONE');
    expect((await create({})).body.duplicateFlag).toBe('NONE');
    expect(repo.duplicateReviews).toEqual([]);
    expect(repo.dedupeResults).toEqual([]);
  });

  it('TEST-DDP-003 the same e-mail with another mobile is flagged with reason EMAIL', async () => {
    const first = await create({ email: 'amit.k@example.test', fullName: 'Amit K' });
    const second = await create({
      email: 'Amit.K@Example.test',
      fullName: 'Someone Else',
      pincode: '560001',
    });
    expect(second.body.duplicateFlag).toBe('POSSIBLE');
    expect(repo.duplicateReviews).toEqual([
      expect.objectContaining({ left_id: first.body.id, match_reasons: ['EMAIL'] }),
    ]);
  });

  it('TEST-DDP-004 a year of birth in the future is refused (422); the year can be added later by an edit', async () => {
    const future = await create({ birthYear: new Date().getUTCFullYear() + 1 });
    expect(future.status).toBe(422);
    expect(future.body.error.details).toEqual([{ field: 'birthYear', issue: 'IN_FUTURE' }]);
    const lead = await create({});
    const edited = await request(app())
      .patch(`/v1/leads/${lead.body.id}`)
      .set('If-Match', lead.headers.etag as string)
      .send({ birthYear: 1988 });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.birthYear).toBe(1988);
  });
});

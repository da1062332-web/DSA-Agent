// MOD-NTF in-app notification for a lead assigned with the Assign action (API-LEAD-006), against a real database with the
// production wiring: the API writes the outbox event, the relay hands it to the subscribers. Synthetic data only.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import type { PermissionCode } from '@dsa/contracts';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { OutboxRelay } from '../src/modules/platform/outbox-relay';
import { createOutboxSubscribers } from '../src/wiring';

let env: IsolationEnv;
const STAFF: PermissionCode[] = ['lead.create', 'lead.read', 'lead.assign'];

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-NTF-ASG-INT lead assignment notifications', () => {
  it('TEST-NTF-ASG-INT-01 each Assign to a person notifies that person once; a queue assignment notifies nobody', async () => {
    const app = env.appAs(env.A, STAFF);
    const relay = new OutboxRelay({
      txRunner: createTxRunner(env.db),
      subscribers: createOutboxSubscribers(env.deps),
    });
    const publish = async () => {
      const outcomes = await relay.drain(500);
      expect(outcomes.filter((o) => o.outcome !== 'PUBLISHED')).toEqual([]);
    };

    const created = await request(app)
      .post('/v1/leads')
      .set('Idempotency-Key', 'ntf_asg_create_0001')
      .send({
        fullName: 'Synthetic Lead',
        mobile: '+919876500401',
        productCategory: 'PL',
        branchId: env.A.branchId,
        source: 'PHONE',
        consent: { purpose: 'CONTACT', noticeVersion: 'v1', channel: 'PHONE' },
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const leadId: string = created.body.id;
    await publish();

    // Who has been told about this lead, one entry per notification.
    const told = async () =>
      (
        await env.admin.query<{ user_id: string }>(
          `select user_id from app.notification
            where tenant_id = $1 and category = 'LEAD' and deep_link = $2 order by user_id`,
          [env.A.tenantId, `/leads/${leadId}`],
        )
      ).rows.map((r) => r.user_id);
    expect(await told()).toEqual([]);

    let version: number = created.body.lockVersion;
    const assign = async (n: number, to: { toUserId: string } | { toQueueId: string }) => {
      const res = await request(app)
        .post(`/v1/leads/${leadId}/assignments`)
        .set('Idempotency-Key', `ntf_asg_assign_000${n}`)
        .set('If-Match', `"${version}"`)
        .send({ ...to, reasonCode: 'MANUAL' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      version = res.body.lockVersion;
      await publish();
    };
    const [first, second] = env.A.userIds;

    await assign(1, { toUserId: second });
    expect(await told()).toEqual([second]);

    await assign(2, { toUserId: first }); // person to person: written as lead.reassigned
    expect(await told()).toEqual([first, second]);

    await assign(3, { toQueueId: env.A.queueId });
    expect(await told()).toEqual([first, second]);

    // An open lead always has an owner or a queue (BR-DOM-003), so Assign on it writes lead.reassigned, even when it
    // takes the lead out of the intake queue for the first time.
    const written = await env.admin.query<{ event_type: string }>(
      `select event_type from app.outbox_event
        where subject_id = $1 and payload ?| array['toUserId', 'toQueueId'] order by created_at, id`,
      [leadId],
    );
    expect(written.rows.map((r) => r.event_type)).toEqual([
      'lead.reassigned',
      'lead.reassigned',
      'lead.reassigned',
    ]);
  });
});

// MOD-NTF in-app notifications for work waiting on a permission holder (payout approval, document review) and for a lead routed to
// another person, against a real database with the production wiring: the outbox relay hands each event to the subscribers.
// Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { OutboxRelay } from '../src/modules/platform/outbox-relay';
import { createOutboxSubscribers } from '../src/wiring';

let env: IsolationEnv;
const REVIEWER = 'usr_nth_reviewer_01';
const APPROVER_A = 'usr_nth_approver_a1';
const APPROVER_B = 'usr_nth_approver_b1';
const ON_LEAVE = 'usr_nth_on_leave_01';
let seq = 0;

const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  await q(
    `insert into app.role (id, tenant_id, code, name, created_by) values ('role_nth_ap', $1, 'ROLE-NTH-APPROVER', 'Approver', 'iso')`,
    [a.tenantId],
  );
  await q(
    `insert into app.role (id, tenant_id, code, name, created_by) values ('role_nth_rv', $1, 'ROLE-NTH-REVIEWER', 'Reviewer', 'iso')`,
    [a.tenantId],
  );
  for (const [role, permission] of [
    ['role_nth_ap', 'payout.approve'],
    ['role_nth_ap', 'payout.record_payment'],
    ['role_nth_rv', 'document.review'],
  ]) {
    await q(`insert into app.role_permission (tenant_id, role_id, permission_code) values ($1, $2, $3)`, [
      a.tenantId,
      role,
      permission,
    ]);
  }
  const users: [string, string, string, string][] = [
    [REVIEWER, 'Reviewer', 'role_nth_rv', 'AVAILABLE'],
    [APPROVER_A, 'Approver A', 'role_nth_ap', 'AVAILABLE'],
    [APPROVER_B, 'Approver B', 'role_nth_ap', 'AVAILABLE'],
    [ON_LEAVE, 'Approver on leave', 'role_nth_ap', 'ON_LEAVE'],
  ];
  for (const [id, name, role, availability] of users) {
    await q(
      `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, status, availability, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, 'iso', 'iso')`,
      [id, a.tenantId, `sub-${id}`, `${id}@iso-a.example.com`, name, a.branchId, availability],
    );
    await q(
      `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, created_by)
       values ($1, $2, $3, $4, 'TENANT', 'iso')`,
      [`ura_${id}`, a.tenantId, id, role],
    );
  }
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

/** Writes an event as a service does and lets the relay publish it to the subscribers. */
async function publish(
  type: string,
  subjectType: string,
  subjectId: string,
  payload: Record<string, unknown>,
) {
  seq += 1;
  await q(
    `insert into app.outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload, correlation_id, chain_depth, created_at)
     values ($1, $2, $3, 1, $4, $5, $6::jsonb, $7, 0, now())`,
    [
      `evt_nth_${seq}`,
      env.A.tenantId,
      type,
      subjectType,
      subjectId,
      JSON.stringify(payload),
      `corr_nth_${seq}`,
    ],
  );
  const relay = new OutboxRelay({
    txRunner: createTxRunner(env.db),
    subscribers: createOutboxSubscribers(env.deps),
  });
  const outcomes = await relay.drain(500);
  expect(outcomes.filter((o) => o.outcome !== 'PUBLISHED')).toEqual([]);
}

const told = async (deepLink: string, title?: string) =>
  (
    await q(
      `select user_id from app.notification where tenant_id = $1 and deep_link = $2 and ($3::text is null or title = $3) order by user_id`,
      [env.A.tenantId, deepLink, title ?? null],
    )
  ).rows.map((r) => r.user_id as string);

describe('TEST-NTF-HLD-INT notifications for permission holders', () => {
  it('TEST-NTF-HLD-INT-01 a new payout request tells every approver who is not on leave, and not the person who asked', async () => {
    const requester = APPROVER_A; // holds the permission too, but cannot approve their own request (SOD-03)
    await publish('payout.created', 'payout_request', 'prq_nth_1', {
      payoutId: 'prq_nth_1',
      createdByUserId: requester,
      total: '2500.00',
    });
    expect(await told('/payouts', 'A payout is waiting for your approval')).toEqual([APPROVER_B]);
  });

  it('TEST-NTF-HLD-INT-02 an approved payout tells the people who record payment, except the approver', async () => {
    await publish('payout.approved', 'payout_request', 'prq_nth_1', {
      payoutId: 'prq_nth_1',
      decision: 'APPROVED',
      approverId: APPROVER_B,
      createdByUserId: APPROVER_A,
    });
    expect(await told('/payouts', 'A payout has been approved and is ready for payment')).toEqual([
      APPROVER_A,
    ]);
  });

  it('TEST-NTF-HLD-INT-03 a rejected payout tells its requester only', async () => {
    await publish('payout.rejected', 'payout_request', 'prq_nth_2', {
      payoutId: 'prq_nth_2',
      decision: 'REJECTED',
      approverId: APPROVER_B,
      createdByUserId: APPROVER_A,
    });
    expect(await told('/payouts', 'Your payout request was rejected')).toEqual([APPROVER_A]);
  });

  it('TEST-NTF-HLD-INT-04 a clean document waiting for review tells the reviewers, not the uploader; an accepted one nobody', async () => {
    await publish('document.scanned', 'DOCUMENT', 'doc_nth_1', {
      documentId: 'doc_nth_1',
      scanStatus: 'CLEAN',
      reviewStatus: 'PENDING',
      uploadedByUserId: env.A.userIds[0],
    });
    expect(await told('/documents')).toEqual([REVIEWER]);

    await publish('document.scanned', 'DOCUMENT', 'doc_nth_2', {
      documentId: 'doc_nth_2',
      scanStatus: 'CLEAN',
      reviewStatus: 'ACCEPTED',
      uploadedByUserId: env.A.userIds[0],
    });
    expect(await told('/documents')).toEqual([REVIEWER]); // still the one from the first document
  });

  it('TEST-NTF-HLD-INT-05 a lead created by one person and routed to another tells the owner; one the creator owns tells nobody', async () => {
    const [creator, owner] = env.A.userIds;
    await publish('lead.created', 'LEAD', 'led_nth_1', {
      leadId: 'led_nth_1',
      ownerUserId: owner,
      ownerQueueId: null,
      createdByUserId: creator,
    });
    expect(await told('/leads/led_nth_1')).toEqual([owner]);

    await publish('lead.created', 'LEAD', 'led_nth_2', {
      leadId: 'led_nth_2',
      ownerUserId: creator,
      ownerQueueId: null,
      createdByUserId: creator,
    });
    expect(await told('/leads/led_nth_2')).toEqual([]);
  });
});

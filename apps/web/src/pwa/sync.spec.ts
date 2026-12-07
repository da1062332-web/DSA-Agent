// P3-02 offline queue and sync (owner: Dipanshu). A fake API that honours Idempotency-Key like the real one: the same key replays the
// first answer and creates nothing. Checks the acceptance rules: an offline entry is sent exactly once, a retry creates no duplicate,
// a refusal lands in the failure list, and one user's drafts are never sent with another user's session.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import { canChange, enqueue, itemsFor, memoryStore, type QueueOwner } from './offline-queue';
import { prepareItem } from './runtime';
import { discardItem, editItem, holdItem, removeItem, retryItem, syncQueue, type SyncDeps } from './sync';

const RM: QueueOwner = { userId: 'usr_rm', tenantId: 'ten_a' };
const OTHER: QueueOwner = { userId: 'usr_other', tenantId: 'ten_a' };
const lead = { fullName: 'Sunita Synthetic', mobile: '9800000001', productCategory: 'PL', branchId: 'br_1' };

/** Idempotent like the API: one record per key, whatever the number of attempts. */
function fakeApi() {
  const byKey = new Map<string, { id: string }>();
  const created: { path: string; body: Record<string, unknown>; key: string }[] = [];
  const calls: string[] = [];
  let offline = false;
  let loseNextResponse = false;
  let refuse: ApiError | null = null;
  const send: SyncDeps['send'] = async (path, body, key) => {
    calls.push(key);
    if (offline) throw new ApiError('DEPENDENCY_UNAVAILABLE', 0, 'Cannot reach the API.');
    if (refuse) throw refuse;
    let res = byKey.get(key);
    if (!res) {
      res = {
        id: `${path.includes('leads') ? 'lead' : 'act'}_${String(created.length + 1).padStart(6, '0')}`,
      };
      byKey.set(key, res);
      created.push({ path, body, key });
    }
    if (loseNextResponse) {
      loseNextResponse = false;
      throw new ApiError('DEPENDENCY_UNAVAILABLE', 0, 'Connection dropped before the answer arrived.');
    }
    return res;
  };
  return {
    send,
    created,
    calls,
    setOffline: (v: boolean) => (offline = v),
    loseNext: () => (loseNextResponse = true),
    refuseWith: (e: ApiError | null) => (refuse = e),
  };
}

const deps = (store = memoryStore(), api = fakeApi(), owner: QueueOwner | null = RM) => ({
  store,
  api,
  d: { store, owner: () => owner, send: api.send } satisfies SyncDeps,
});

describe('P3-02 offline queue and sync', () => {
  it('TEST-PWA-SYNC-001 a lead saved offline waits, then is sent exactly once when the signal returns', async () => {
    const { store, api, d } = deps();
    api.setOffline(true);
    await enqueue(store, RM, { kind: 'LEAD', path: '/v1/leads', body: lead, label: 'Lead: Sunita' });
    expect(await syncQueue(d)).toEqual({ sent: 0, failed: 0, waiting: 1 });
    expect(api.created).toEqual([]);
    api.setOffline(false);
    // Two triggers at once (the online event and the 30-second timer) still send it once.
    const [a, b] = await Promise.all([syncQueue(d), syncQueue(d)]);
    expect(a).toEqual({ sent: 1, failed: 0, waiting: 0 });
    expect(b).toBe(a);
    expect(api.created.length).toBe(1);
    expect(await syncQueue(d)).toEqual({ sent: 0, failed: 0, waiting: 0 });
    expect(api.created.length).toBe(1);
  });

  it('TEST-PWA-SYNC-002 a response lost on the way back is retried with the same key and creates no duplicate', async () => {
    const { store, api, d } = deps();
    const item = await enqueue(store, RM, {
      kind: 'LEAD',
      path: '/v1/leads',
      body: lead,
      label: 'Lead: Sunita',
    });
    api.loseNext();
    expect((await syncQueue(d)).waiting).toBe(1);
    expect(await syncQueue(d)).toEqual({ sent: 1, failed: 0, waiting: 0 });
    expect(api.calls).toEqual([item.idempotencyKey, item.idempotencyKey]);
    expect(api.created.length).toBe(1);
  });

  it('TEST-PWA-SYNC-003 a refusal goes to the failure list with the API message; retry keeps the key; discard removes it', async () => {
    const { store, api, d } = deps();
    const item = await enqueue(store, RM, {
      kind: 'LEAD',
      path: '/v1/leads',
      body: lead,
      label: 'Lead: Sunita',
    });
    api.refuseWith(new ApiError('VALIDATION_ERROR', 422, 'mobile is not valid'));
    expect(await syncQueue(d)).toEqual({ sent: 0, failed: 1, waiting: 0 });
    const [failed] = await itemsFor(store, RM);
    expect(failed).toMatchObject({
      status: 'FAILED',
      lastError: expect.stringContaining('mobile is not valid'),
    });
    api.refuseWith(null);
    await retryItem(store, failed!);
    expect(await syncQueue(d)).toEqual({ sent: 1, failed: 0, waiting: 0 });
    expect(api.calls.at(-1)).toBe(item.idempotencyKey);

    const other = await enqueue(store, RM, { kind: 'LEAD', path: '/v1/leads', body: lead, label: 'Lead: B' });
    await discardItem(store, RM, other);
    expect(await itemsFor(store, RM)).toEqual([]);
  });

  it('TEST-PWA-SYNC-004 a server error or an expired session keeps the item waiting instead of failing it', async () => {
    const { store, api, d } = deps();
    await enqueue(store, RM, { kind: 'LEAD', path: '/v1/leads', body: lead, label: 'Lead: Sunita' });
    for (const e of [
      new ApiError('INTERNAL_ERROR', 500, 'boom'),
      new ApiError('UNAUTHENTICATED', 401, 'expired'),
      new ApiError('RATE_LIMITED', 429, 'slow down'),
      new ApiError('IDEMPOTENCY_IN_PROGRESS', 409, 'still working'),
    ]) {
      api.refuseWith(e);
      expect(await syncQueue(d), e.code).toEqual({ sent: 0, failed: 0, waiting: 1 });
    }
  });

  it("TEST-PWA-SYNC-005 another user's drafts on the same phone are neither listed nor sent", async () => {
    const store = memoryStore();
    await enqueue(store, OTHER, { kind: 'LEAD', path: '/v1/leads', body: lead, label: 'Lead: theirs' });
    const { api, d } = deps(store);
    expect(await syncQueue(d)).toEqual({ sent: 0, failed: 0, waiting: 0 });
    expect(api.calls).toEqual([]);
    expect(await itemsFor(store, RM)).toEqual([]);
    expect(await itemsFor(store, null)).toEqual([]);
    expect((await itemsFor(store, OTHER)).length).toBe(1);
  });

  it('TEST-PWA-SYNC-006 an activity about a lead saved offline is sent after the lead, with the new lead id', async () => {
    const { store, api, d } = deps();
    const l = await enqueue(store, RM, {
      kind: 'LEAD',
      path: '/v1/leads',
      body: lead,
      label: 'Lead: Sunita',
    });
    await enqueue(store, RM, {
      kind: 'ACTIVITY',
      path: '/v1/activities',
      body: { kind: 'VISIT', occurredAt: '2026-11-30T05:00:00.000Z' },
      label: 'Visit: Sunita',
      dependsOn: l.id,
    });
    // One pass: the lead is created first, and the activity, unblocked by it, goes out right after with the new id.
    expect(await syncQueue(d)).toEqual({ sent: 2, failed: 0, waiting: 0 });
    expect(api.created.map((c) => c.path)).toEqual(['/v1/leads', '/v1/activities']);
    expect(api.created[1]!.body).toMatchObject({ subjectType: 'LEAD', subjectId: 'lead_000001' });
  });

  it('TEST-PWA-SYNC-007 when that lead is refused, its activity fails with it', async () => {
    const { store, api, d } = deps();
    const l = await enqueue(store, RM, {
      kind: 'LEAD',
      path: '/v1/leads',
      body: lead,
      label: 'Lead: Sunita',
    });
    await enqueue(store, RM, {
      kind: 'ACTIVITY',
      path: '/v1/activities',
      body: {},
      label: 'Visit',
      dependsOn: l.id,
    });
    api.refuseWith(new ApiError('FORBIDDEN', 403, 'no lead.create'));
    expect(await syncQueue(d)).toEqual({ sent: 0, failed: 2, waiting: 0 });
    const items = await itemsFor(store, RM);
    expect(items.map((i) => i.status)).toEqual(['FAILED', 'FAILED']);
    expect(items.find((i) => i.kind === 'ACTIVITY')!.lastError).toMatch(/lead this activity belongs to/);
  });

  it("TEST-PWA-SYNC-008 a lead saved offline gets the user's home branch at send time, and keeps it for retries", async () => {
    const { store, api } = deps();
    const { branchId: _omit, ...noBranch } = lead;
    await enqueue(store, RM, { kind: 'LEAD', path: '/v1/leads', body: noBranch, label: 'Lead: Sunita' });
    const loadMe = async () => ({ primaryBranchId: 'br_home' });
    api.loseNext();
    const d: SyncDeps = { store, owner: () => RM, send: api.send, prepare: (i) => prepareItem(i, loadMe) };
    await syncQueue(d);
    const [kept] = await itemsFor(store, RM);
    expect(kept!.body.branchId).toBe('br_home');
    await syncQueue(d);
    expect(api.created[0]!.body.branchId).toBe('br_home');
    await expect(
      prepareItem({ ...kept!, body: noBranch }, async () => ({ primaryBranchId: null })),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', httpStatus: 422 });
  });
});

describe('P3-02 correcting what is saved on the phone', () => {
  const refused = () => new ApiError('VALIDATION_ERROR', 422, 'The mobile number is not accepted.');
  const queueLead = (store: ReturnType<typeof memoryStore>) =>
    enqueue(store, RM, { kind: 'LEAD', path: '/v1/leads', body: lead, label: 'Lead: Sunita' });
  const only = async (store: ReturnType<typeof memoryStore>, id: string) =>
    (await itemsFor(store, RM)).find((i) => i.id === id)!;

  it('TEST-PWA-SYNC-020 with the device offline nothing is attempted, so a saved lead stays editable', async () => {
    const { store, api, d } = deps();
    const item = await queueLead(store);
    expect(await syncQueue({ ...d, isOffline: () => true })).toEqual({ sent: 0, failed: 0, waiting: 1 });
    expect(api.calls).toEqual([]);
    expect(canChange(await only(store, item.id))).toBe(true);
  });

  it('TEST-PWA-SYNC-021 a send that got no answer locks the lead: it can be neither edited nor deleted', async () => {
    const { store, api, d } = deps();
    const item = await queueLead(store);
    api.loseNext();
    await syncQueue(d);
    expect(canChange(await only(store, item.id))).toBe(false);
    expect(
      await editItem(store, RM, item.id, { body: { ...lead, mobile: '9800000009' }, label: 'Lead: Sunita' }),
    ).toBe(false);
    expect(await removeItem(store, RM, item.id)).toBe(false);
    expect(await syncQueue(d)).toEqual({ sent: 1, failed: 0, waiting: 0 });
    expect(api.created.map((c) => c.body)).toEqual([lead]);
  });

  it('TEST-PWA-SYNC-022 a sign-in or rate-limit answer, or a failure before sending, does not lock the lead', async () => {
    for (const err of [
      new ApiError('UNAUTHENTICATED', 401, 'Sign in again.'),
      new ApiError('RATE_LIMITED', 429, 'Slow down.'),
    ]) {
      const { store, api, d } = deps();
      const item = await queueLead(store);
      api.refuseWith(err);
      await syncQueue(d);
      expect(canChange(await only(store, item.id)), err.code).toBe(true);
    }
    const { store, d } = deps();
    const item = await queueLead(store);
    await syncQueue({
      ...d,
      prepare: async () => {
        throw new ApiError('DEPENDENCY_UNAVAILABLE', 0, 'Cannot reach the API.');
      },
    });
    expect(canChange(await only(store, item.id))).toBe(true);
  });

  it('TEST-PWA-SYNC-023 a refused lead, corrected, goes out with a new key and takes its activity with it', async () => {
    const { store, api, d } = deps();
    const item = await queueLead(store);
    await enqueue(store, RM, {
      kind: 'ACTIVITY',
      path: '/v1/activities',
      body: { kind: 'VISIT' },
      label: 'Visit: Sunita',
      dependsOn: item.id,
    });
    api.refuseWith(refused());
    await syncQueue(d);
    expect((await itemsFor(store, RM)).map((i) => i.status)).toEqual(['FAILED', 'FAILED']);

    const corrected = { ...lead, mobile: '9800000009' };
    expect(await editItem(store, RM, item.id, { body: corrected, label: 'Lead: Sunita' })).toBe(true);
    const after = await only(store, item.id);
    expect(after).toMatchObject({ status: 'WAITING', attempts: 0, body: corrected, lastError: null });
    expect(after.idempotencyKey).not.toBe(item.idempotencyKey);

    api.refuseWith(null);
    expect(await syncQueue(d)).toEqual({ sent: 2, failed: 0, waiting: 0 });
    expect(api.created.map((c) => c.path)).toEqual(['/v1/leads', '/v1/activities']);
    expect(api.created[0]!.body).toEqual(corrected);
    expect(api.created[1]!.body).toMatchObject({ subjectType: 'LEAD', subjectId: 'lead_000001' });
  });

  it('TEST-PWA-SYNC-024 a lead being edited is held back until the editing ends; retrying a refused lead brings its activity back', async () => {
    const { store, api, d } = deps();
    const item = await queueLead(store);
    const release = holdItem(item.id);
    expect(await syncQueue(d)).toEqual({ sent: 0, failed: 0, waiting: 1 });
    release();

    await enqueue(store, RM, {
      kind: 'ACTIVITY',
      path: '/v1/activities',
      body: {},
      label: 'Visit',
      dependsOn: item.id,
    });
    api.refuseWith(refused());
    await syncQueue(d);
    api.refuseWith(null);
    await retryItem(store, await only(store, item.id));
    expect(await syncQueue(d)).toEqual({ sent: 2, failed: 0, waiting: 0 });
  });
});

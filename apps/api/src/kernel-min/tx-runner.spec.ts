// Manual test report 2026-12-02 (DEF-02, DEF-03): a lost pooled connection is retried once, and only when nothing of the caller has run.
import type { Database, RequestContext } from '@dsa/contracts';
import type { Kysely } from 'kysely';
import { describe, expect, it, vi } from 'vitest';
import { createTxRunner, isDroppedConnection } from './tx-runner';

const ctx = {
  principal: { tenantId: 'ten_a' },
  correlationId: 'c',
  now: new Date(),
} as unknown as RequestContext;
const dropped = Object.assign(new Error('Connection terminated unexpectedly'), {});

/** A stand-in for db.transaction().execute(cb): each call runs `script[i]`, which may fail before or after calling the callback. */
function fakeDb(script: Array<'drop-before' | 'drop-inside' | 'ok'>) {
  let call = 0;
  const tx = { executeQuery: vi.fn(async () => ({ rows: [] })), getExecutor: () => undefined };
  return {
    calls: () => call,
    db: {
      transaction: () => ({
        execute: async (cb: (t: unknown) => Promise<unknown>) => {
          const step = script[call++] ?? 'ok';
          if (step === 'drop-before') throw dropped;
          if (step === 'drop-inside') {
            await cb(tx).catch(() => undefined);
            throw dropped;
          }
          return cb(tx);
        },
      }),
    } as unknown as Kysely<Database>,
  };
}

vi.mock('kysely', async (orig) => {
  const real = (await orig()) as { sql: object } & Record<string, unknown>;
  // set_config is not under test: make every `sql` template a no-op statement.
  const fake = Object.assign(() => ({ execute: async () => ({ rows: [] }) }), real.sql);
  return { ...real, sql: fake };
});

describe('TxRunner retries a lost connection once, before any work (DEF-02, DEF-03)', () => {
  it('TEST-KERNEL-TX-01 a connection lost before the transaction started is retried, and the work runs once', async () => {
    const { db, calls } = fakeDb(['drop-before', 'ok']);
    const work = vi.fn(async () => 'done');
    await expect(createTxRunner(db).withTenantTx(ctx, work)).resolves.toBe('done');
    expect(calls()).toBe(2);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('TEST-KERNEL-TX-02 a connection lost after the work started is not retried', async () => {
    const { db, calls } = fakeDb(['drop-inside', 'ok']);
    const work = vi.fn(async () => 'done');
    await expect(createTxRunner(db).withTenantTx(ctx, work)).rejects.toThrow(/Connection terminated/);
    expect(calls()).toBe(1);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('TEST-KERNEL-TX-03 a second loss in a row is raised, not retried again', async () => {
    const { db, calls } = fakeDb(['drop-before', 'drop-before', 'ok']);
    await expect(createTxRunner(db).withTenantTx(ctx, async () => 'x')).rejects.toThrow(
      /Connection terminated/,
    );
    expect(calls()).toBe(2);
  });

  it('TEST-KERNEL-TX-04 only connection failures count: a statement error or a business error is not a dropped connection', () => {
    expect(isDroppedConnection(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isDroppedConnection(Object.assign(new Error('x'), { code: '57P01' }))).toBe(true);
    expect(
      isDroppedConnection(new Error('Client has encountered a connection error and is not queryable')),
    ).toBe(true);
    expect(isDroppedConnection(Object.assign(new Error('duplicate key'), { code: '23505' }))).toBe(false);
    expect(
      isDroppedConnection(Object.assign(new Error('permission denied for table tenant'), { code: '42501' })),
    ).toBe(false);
    expect(isDroppedConnection(undefined)).toBe(false);
  });
});

// Minimal but real TxRunner (TASK-001 Gate 1 requirement). TASK-101 moves it into packages/kernel/src/db.
import { AppError, type Database, type RequestContext, type Tx, type TxRunner } from '@dsa/contracts';
import { sql, type Kysely } from 'kysely';

/** Postgres SQLSTATE classes and Node socket codes that mean the connection itself went away (not a statement error). */
const DROPPED_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'ECONNREFUSED',
  '57P01', // admin_shutdown: the pooler or server ended the session
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
]);
const DROPPED_MESSAGE =
  /connection terminated|connection is closed|client has encountered a connection error|terminating connection|server closed the connection/i;

/** True when an error means the database connection was lost, as opposed to a statement that failed on a live connection. */
export function isDroppedConnection(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && DROPPED_CODES.has(code)) return true;
  const message = (err as { message?: unknown }).message;
  return typeof message === 'string' && DROPPED_MESSAGE.test(message);
}

export function createTxRunner(db: Kysely<Database>): TxRunner {
  return {
    async withTenantTx<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
      const tenantId = ctx.principal.tenantId;
      if (!tenantId) throw AppError.of('TENANT_CONTEXT_MISSING', 'No tenant context.');
      // Manual test report 2026-12-02 (DEF-02, DEF-03): against the hosted database, /v1/me and other reads failed now and then with a 500
      // that a fresh request did not repeat. The usual cause is a pooled connection that the hosted pooler has already closed: the first
      // statement on it fails. Such a failure is retried once on a new connection, but ONLY when it happens before `fn` runs (BEGIN and the
      // two set_config calls), so no work of the caller is ever done twice. A failure inside `fn`, or any other error, is raised as it is.
      for (let attempt = 1; ; attempt++) {
        let started = false;
        try {
          return await db.transaction().execute(async (tx) => {
            (tx as any).tenantId = tenantId;
            (tx as any).query = async (queryText: string, params: any[] = []) => {
              const res = await (tx as any).executeQuery({
                sql: queryText,
                parameters: params,
                query: { kind: 'RawBuilder' },
              });
              return { rows: res.rows ?? [] };
            };
            // set_config(name, value, true) is the parameter-safe form of SET LOCAL (RB-03.03, RB-03.17).
            // Session-level SET is forbidden: it would leak across pooled connections (Migration Plan §0).
            await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(tx);
            await sql`select set_config('search_path', 'app, extensions, public', true)`.execute(tx);
            started = true;
            return fn(tx);
          });
        } catch (err) {
          if (!started && attempt < 2 && isDroppedConnection(err)) {
            console.warn(
              '[tx-runner] the database connection was lost before the transaction started; retrying once on a new one.',
            );
            continue;
          }
          throw err;
        }
      }
    },
  };
}

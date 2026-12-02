// 9.1.2 security gate, AUD-005 and AUD-033 (owner Prathamesh): the customer upload code (API-DSH-004) against a real PostgreSQL.
// Before: a wrong code's attempt was counted in the same transaction that then threw, so the count rolled back and the link never locked;
// the code was a plain SHA-256 of six digits compared with ===, and its 10-minute expiry was never read. Synthetic data only.
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, type Kysely } from 'kysely';
import { monotonicFactory } from 'ulid';
import type { Database, RequestContext } from '@dsa/contracts';
import { createAuditPort, createAuthz, createIdGenerator } from '@dsa/kernel';
import { createDb } from '../src/kernel-min/db';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import {
  DocumentSharingService,
  hashUploadOtp,
} from '../src/modules/origination/document-sharing/document-sharing-service';
import { requireLocalTestDatabaseUrl } from './support/test-db-url';

const nextUlid = monotonicFactory();
const TENANT = 'ten_01JTESTTENANT00000000000000';
const USER = 'usr_01JTESTUSER0000000000000000';
const RIGHT = '482913';
const WRONG = '000000';

let db: Kysely<Database>;
let txRunner: ReturnType<typeof createTxRunner>;
let service: DocumentSharingService;

const ctx = (): RequestContext => ({
  principal: {
    kind: 'USER',
    id: USER,
    tenantId: TENANT,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [{ code: 'document.upload', scope: 'TENANT', branchIds: [] }],
    authTime: null,
  },
  correlationId: `corr_otp_${nextUlid()}`,
  now: new Date(),
});

/** A link with the code RIGHT, stored the way the service stores it. Returns the raw token the customer holds and the link id. */
async function makeLink(options: { otpExpiresInMinutes?: number; failedAttempts?: number } = {}) {
  const id = `upl_${nextUlid()}`;
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const otpMinutes = options.otpExpiresInMinutes ?? 10;
  await txRunner.withTenantTx(ctx(), async (tx) => {
    await sql`
      INSERT INTO app.upload_link (
        id, tenant_id, application_id, token_hash, items, expires_at, otp_required, otp_hash, otp_expires_at,
        failed_attempts, max_uses, uses, created_by, updated_by
      ) VALUES (
        ${id}, ${TENANT}, ${`app_${nextUlid()}`}, ${tokenHash}, ARRAY['chk_otp_1'], now() + interval '2 days', true,
        ${hashUploadOtp(id, RIGHT)}, now() + make_interval(mins => ${otpMinutes}), ${options.failedAttempts ?? 0}, 5, 0, ${USER}, ${USER}
      )
    `.execute(tx);
  });
  return { id, rawToken };
}

async function row(id: string) {
  return txRunner.withTenantTx(ctx(), async (tx) => {
    const r = await sql<{ failed_attempts: number; locked_at: Date | null; otp_hash: string | null }>`
      SELECT failed_attempts, locked_at, otp_hash FROM app.upload_link WHERE tenant_id = ${TENANT} AND id = ${id}
    `.execute(tx);
    return r.rows[0]!;
  });
}

/** The error code a verification attempt ends with, or OK. */
async function attempt(rawToken: string, otp: string): Promise<string> {
  try {
    await service.verifyUploadOtp(rawToken, otp);
    return 'OK';
  } catch (err) {
    return (err as { code?: string }).code ?? 'UNKNOWN';
  }
}

describe('9.1.2 AUD-005 and AUD-033: the upload code locks after five wrong tries, on a real database', () => {
  beforeAll(async () => {
    db = createDb(requireLocalTestDatabaseUrl('DATABASE_URL'), { poolMax: 12 });
    txRunner = createTxRunner(db);
    const ids = createIdGenerator();
    service = new DocumentSharingService({
      txRunner,
      authz: createAuthz(),
      audit: createAuditPort(ids),
      ids,
      userDirectory: {} as never,
    } as never);
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it('TEST-DSH-OTP-001 each wrong code is counted and kept; the fifth locks the link; after that even the right code is refused', async () => {
    const { id, rawToken } = await makeLink();
    for (let n = 1; n <= 4; n += 1) {
      expect(await attempt(rawToken, WRONG)).toBe('VALIDATION_ERROR');
      const r = await row(id);
      expect(r.failed_attempts).toBe(n);
      expect(r.locked_at).toBeNull();
    }
    expect(await attempt(rawToken, WRONG)).toBe('LINK_LOCKED');
    const locked = await row(id);
    expect(locked.failed_attempts).toBe(5);
    expect(locked.locked_at).not.toBeNull();

    expect(await attempt(rawToken, RIGHT)).toBe('LINK_LOCKED');
    expect(await attempt(rawToken, WRONG)).toBe('LINK_LOCKED');
    expect((await row(id)).failed_attempts).toBe(5);
  });

  it('TEST-DSH-OTP-002 twelve wrong codes sent at once lose no count: the link locks at exactly five and the right code is then refused', async () => {
    const { id, rawToken } = await makeLink();
    const results = await Promise.all(Array.from({ length: 12 }, () => attempt(rawToken, WRONG)));
    expect(results.filter((r) => r === 'VALIDATION_ERROR')).toHaveLength(4);
    expect(results.filter((r) => r === 'LINK_LOCKED')).toHaveLength(8);
    const r = await row(id);
    expect(r.failed_attempts).toBe(5);
    expect(r.locked_at).not.toBeNull();
    expect(await attempt(rawToken, RIGHT)).toBe('LINK_LOCKED');
  });

  it('TEST-DSH-OTP-003 the right code before the fifth try opens an upload session and clears the count', async () => {
    const { id, rawToken } = await makeLink({ failedAttempts: 3 });
    const result = await service.verifyUploadOtp(rawToken, RIGHT);
    expect(result.uploadSessionToken).toEqual(expect.any(String));
    const r = await row(id);
    expect(r.failed_attempts).toBe(0);
    expect(r.locked_at).toBeNull();
  });

  it('TEST-DSH-OTP-004 a code past its 10-minute expiry is refused even when right, and the refusal is not counted', async () => {
    const { id, rawToken } = await makeLink({ otpExpiresInMinutes: -1 });
    expect(await attempt(rawToken, RIGHT)).toBe('LINK_EXPIRED');
    expect(await attempt(rawToken, WRONG)).toBe('LINK_EXPIRED');
    expect((await row(id)).failed_attempts).toBe(0);
  });

  it('TEST-DSH-OTP-005 the stored code is a keyed hash bound to the link, not a plain SHA-256 of the six digits', async () => {
    const { id } = await makeLink();
    const stored = (await row(id)).otp_hash;
    expect(stored).toBe(hashUploadOtp(id, RIGHT));
    expect(stored).not.toBe(crypto.createHash('sha256').update(RIGHT).digest('hex'));
    expect(hashUploadOtp(`${id}X`, RIGHT)).not.toBe(stored);
  });

  it('TEST-DSH-OTP-006 the wrong-code answer never carries the code or its hash', async () => {
    const { id, rawToken } = await makeLink();
    try {
      await service.verifyUploadOtp(rawToken, WRONG);
      throw new Error('expected a refusal');
    } catch (err) {
      const text = JSON.stringify(err) + String((err as Error).message);
      expect(text).not.toContain(RIGHT);
      expect(text).not.toContain(WRONG);
      expect(text).not.toContain(hashUploadOtp(id, RIGHT));
    }
  });
});

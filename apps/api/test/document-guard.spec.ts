// P4-07: in production the API refuses to start without a bucket for document files and a malware scanner that answers. The rule is in
// src/document-guard.ts; config.ts and server.ts call it. Messages name settings and never print a value. Synthetic values only.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config';
import { documentBackendProblems, documentScannerBootProblem } from '../src/document-guard';

const SECRET = 'synthetic-secret-value-0123456789abcdef';
const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://dsa_api:dbpassword-synthetic@db.internal:5432/postgres',
  SUPABASE_URL: 'https://synthetic-project.supabase.co',
  SUPABASE_JWT_SECRET: SECRET,
  APP_SIGNING_SECRET: SECRET,
  ENCRYPTION_KEY: SECRET,
  HMAC_SECRET: SECRET,
  MOBILE_HMAC_SECRET: SECRET,
  REC_HMAC_SALT: SECRET,
  DOCUMENT_UPLOAD_SESSION_SECRET: SECRET,
  DOCUMENT_STORE: 's3',
  DOCUMENT_S3_ENDPOINT: 'https://s3.example.test',
  DOCUMENT_S3_BUCKET: 'documents-synthetic',
  DOCUMENT_S3_ACCESS_KEY_ID: 'access-synthetic',
  DOCUMENT_S3_SECRET_ACCESS_KEY: 'secret-access-synthetic-value',
  CLAMAV_ADDRESS: 'clamd.internal:3310',
} as Record<string, string>;

const message = (env: Record<string, string | undefined>) => {
  const merged = { ...production, ...env } as Record<string, string>;
  for (const [k, v] of Object.entries(merged)) if (v === undefined) delete merged[k];
  try {
    loadConfig(merged as NodeJS.ProcessEnv);
    return '';
  } catch (e) {
    return (e as Error).message;
  }
};

describe('P4-07 production document guard', () => {
  it('TEST-DOC-010 a production setup with a bucket and a scanner starts', () => {
    expect(message({})).toBe('');
  });

  it('TEST-DOC-011 production refuses local disk, a missing scanner address and the insecure-upload switch, each by name', () => {
    expect(message({ DOCUMENT_STORE: 'local' })).toMatch(/DOCUMENT_STORE[\s\S]*must be s3 in production/);
    expect(message({ DOCUMENT_STORE: undefined })).toMatch(/DOCUMENT_STORE/); // the default is local
    expect(message({ CLAMAV_ADDRESS: undefined })).toMatch(/CLAMAV_ADDRESS[\s\S]*required in production/);
    expect(message({ CLAMAV_ADDRESS: '' })).toMatch(/CLAMAV_ADDRESS/);
    expect(message({ ALLOW_INSECURE_UPLOADS: 'true' })).toMatch(
      /ALLOW_INSECURE_UPLOADS[\s\S]*must not be set in production/,
    );
    // All of them at once are all named.
    const all = message({
      DOCUMENT_STORE: 'local',
      CLAMAV_ADDRESS: undefined,
      ALLOW_INSECURE_UPLOADS: 'true',
    });
    for (const name of ['DOCUMENT_STORE', 'CLAMAV_ADDRESS', 'ALLOW_INSECURE_UPLOADS'])
      expect(all).toContain(name);
  });

  it('TEST-DOC-012 a bucket with missing settings is still refused (the earlier rule), and a refusal never prints a value', () => {
    expect(message({ DOCUMENT_S3_BUCKET: undefined })).toMatch(/DOCUMENT_S3_BUCKET/);
    const text = message({
      DOCUMENT_STORE: 'local',
      CLAMAV_ADDRESS: undefined,
      ALLOW_INSECURE_UPLOADS: 'true',
    });
    for (const value of [SECRET, 'dbpassword-synthetic', 'secret-access-synthetic-value', 'clamd.internal'])
      expect(text).not.toContain(value);
  });

  it('TEST-DOC-013 outside production nothing changes: local disk, no scanner address and the insecure switch all start', () => {
    for (const NODE_ENV of ['development', 'test']) {
      const env = {
        NODE_ENV,
        DOCUMENT_STORE: 'local',
        CLAMAV_ADDRESS: undefined,
        ALLOW_INSECURE_UPLOADS: 'true',
      };
      expect(message(env), NODE_ENV).toBe('');
    }
    expect(
      documentBackendProblems({
        NODE_ENV: 'development',
        DOCUMENT_STORE: 'local',
        ALLOW_INSECURE_UPLOADS: true,
      }),
    ).toEqual([]);
    expect(
      documentBackendProblems({
        NODE_ENV: 'production',
        DOCUMENT_STORE: 's3',
        CLAMAV_ADDRESS: 'h:3310',
        ALLOW_INSECURE_UPLOADS: false,
      }),
    ).toEqual([]);
  });
});

describe('P4-07 the scanner must answer at boot', () => {
  const env = { NODE_ENV: 'production' as const, CLAMAV_ADDRESS: 'clamd.internal:3310' };

  it('TEST-DOC-014 a scanner that answers PONG lets the API start; the address and port it was asked at are the configured ones', async () => {
    const ping = vi.fn(async () => 'PONG');
    expect(await documentScannerBootProblem(env, ping)).toBeNull();
    expect(ping).toHaveBeenCalledWith('clamd.internal', 3310, 5000);
    await documentScannerBootProblem({ ...env, CLAMAV_ADDRESS: 'clamd.internal' }, ping);
    expect(ping).toHaveBeenLastCalledWith('clamd.internal', 3310, 5000);
  });

  it('TEST-DOC-015 a scanner that is down, silent or answers something else stops the API, and the message holds no address', async () => {
    for (const ping of [
      async () => {
        throw new Error('connect ECONNREFUSED 10.0.0.5:3310');
      },
      async () => 'ERROR',
      async () => '',
    ]) {
      const problem = await documentScannerBootProblem(env, ping);
      expect(problem).toMatch(/malware scanner named by CLAMAV_ADDRESS did not answer PING/);
      expect(problem).not.toContain('10.0.0.5');
      expect(problem).not.toContain('clamd.internal');
    }
  });

  it('TEST-DOC-016 outside production, or with no address, the scanner is not asked', async () => {
    const ping = vi.fn(async () => {
      throw new Error('should not be called');
    });
    expect(
      await documentScannerBootProblem({ NODE_ENV: 'development', CLAMAV_ADDRESS: 'x:1' }, ping),
    ).toBeNull();
    expect(await documentScannerBootProblem({ NODE_ENV: 'production' }, ping)).toBeNull();
    expect(ping).not.toHaveBeenCalled();
  });

  it('TEST-DOC-017 server.ts asks before it builds anything, and render.yaml sets the bucket and the scanner address', () => {
    const server = readFileSync(path.resolve(import.meta.dirname, '../src/server.ts'), 'utf8');
    expect(server).toMatch(/const scannerProblem = await documentScannerBootProblem\(config\);/);
    expect(server.indexOf('documentScannerBootProblem(config)')).toBeLessThan(
      server.indexOf('createProductionDeps('),
    );
    expect(server).toMatch(/if \(scannerProblem\) \{[\s\S]*process\.exit\(1\)/);
    const render = readFileSync(path.resolve(import.meta.dirname, '../../../render.yaml'), 'utf8');
    expect(render).toMatch(/key: DOCUMENT_STORE\s+value: s3/);
    expect(render).toMatch(/key: CLAMAV_ADDRESS/);
    expect(render).not.toMatch(/ALLOW_INSECURE_UPLOADS/);
  });
});

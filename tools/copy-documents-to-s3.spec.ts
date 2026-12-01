// P4-07: the local-to-S3 copy of document files. Temporary folders stand in for the API's local store and a small local HTTP server stands in for the
// bucket (path style, like S3 and MinIO), so the real S3 client of the API is what writes and reads. Synthetic bytes only.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  EncryptedDocumentObjectStore,
  S3DocumentObjectStore,
} from '../apps/api/src/modules/origination/applications/document-backends';
import { LocalDocumentObjectStore } from '../apps/api/src/modules/origination/applications/document-store';
import { copyDocuments, formatReport, targetFromEnv } from './copy-documents-to-s3';

const BUCKET = 'bucket-synthetic-0001';
const ACCESS = 'AKIASYNTHETICACCESS0001';
const SECRET_KEY = 'synthetic-s3-secret-key-0001-not-real';
const SIGNING_SECRET = 's'.repeat(40);
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

interface FakeS3 {
  url: string;
  objects: Map<string, Buffer>;
  puts: string[];
  gets: string[];
  /** Keys whose stored bytes are altered on the way in (a bucket that corrupts). */
  corrupt: Set<string>;
  /** When set, every request answers with this status. */
  status: number | null;
  stop(): Promise<void>;
}

async function startFakeS3(): Promise<FakeS3> {
  const state = {
    objects: new Map<string, Buffer>(),
    puts: [] as string[],
    gets: [] as string[],
    corrupt: new Set<string>(),
    status: null as number | null,
  };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const key = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname).replace(`/${BUCKET}/`, '');
      const body = Buffer.concat(chunks);
      if (state.status !== null) {
        res.writeHead(state.status).end();
        return;
      }
      // The client must sign: an Authorization header and the payload hash of what it sends.
      const signed = String(req.headers.authorization ?? '').startsWith('AWS4-HMAC-SHA256 ');
      if (!signed || (req.method === 'PUT' && req.headers['x-amz-content-sha256'] !== sha(body))) {
        res.writeHead(403).end();
        return;
      }
      if (req.method === 'PUT') {
        state.puts.push(key);
        state.objects.set(key, state.corrupt.has(key) ? Buffer.concat([body, Buffer.from('x')]) : body);
        res.writeHead(200).end();
      } else if (req.method === 'GET') {
        state.gets.push(key);
        const found = state.objects.get(key);
        if (!found) res.writeHead(404).end();
        else res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(found);
      } else {
        res.writeHead(405).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return Object.assign(state, {
    url: `http://127.0.0.1:${port}`,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

let s3: FakeS3;
let work: string;
beforeAll(async () => {
  s3 = await startFakeS3();
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'copy-docs-'));
});
afterAll(async () => {
  await s3.stop();
  await fs.rm(work, { recursive: true, force: true });
});
beforeEach(() => {
  s3.objects.clear();
  s3.puts.length = 0;
  s3.gets.length = 0;
  s3.corrupt.clear();
  s3.status = null;
});

const target = () =>
  new S3DocumentObjectStore({
    endpoint: s3.url,
    region: 'us-east-1',
    bucket: BUCKET,
    accessKeyId: ACCESS,
    secretAccessKey: SECRET_KEY,
  });

let counter = 0;
/** A fresh local store folder holding plain files and one sealed file, laid out as the API's local store does. */
async function makeLocal(): Promise<{
  root: string;
  plain: Map<string, Buffer>;
  sealed: Map<string, Buffer>;
}> {
  counter += 1;
  const root = path.join(work, `local-${counter}`);
  const local = new LocalDocumentObjectStore(root);
  const sealedStore = new EncryptedDocumentObjectStore(local, SIGNING_SECRET);
  const plain = new Map<string, Buffer>();
  const sealed = new Map<string, Buffer>();
  for (const [tenant, name, text] of [
    ['ten_AAA', 'upi_1-aaaa', 'synthetic file one'],
    ['ten_AAA', 'upi_2-bbbb', 'synthetic file two, a little longer'],
    ['ten_BBB', 'doc_3.pdf', '%PDF-1.4 synthetic file three'],
  ] as const) {
    const bytes = Buffer.from(text);
    plain.set(await local.put(tenant, name, bytes), bytes);
  }
  const secretBytes = Buffer.from('synthetic sealed file four');
  sealed.set(await sealedStore.put('ten_AAA', 'upi_4-cccc', secretBytes), secretBytes);
  return { root, plain, sealed };
}

/** Every file under a folder with its sha256: what "never changed" means. */
async function snapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (dir: string) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out[path.relative(root, full)] = sha(await fs.readFile(full));
    }
  };
  await walk(root);
  return out;
}

describe('P4-07 copying local document files to S3', () => {
  it('TEST-DOC-130 the default is a dry run: it counts what a copy would write, asks S3 only what is already there, and writes nothing', async () => {
    const { root } = await makeLocal();
    const before = await snapshot(root);
    const report = await copyDocuments({ roots: [root], target: target(), confirm: false });
    expect(report).toMatchObject({
      mode: 'DRY_RUN',
      checkedS3: true,
      found: 4,
      invalid: 0,
      alreadyThere: 0,
      wouldCopy: 4,
      copied: 0,
      sealed: 1,
    });
    expect(report.failed).toEqual([]);
    expect(s3.puts).toEqual([]);
    expect(s3.objects.size).toBe(0);
    expect(await snapshot(root)).toEqual(before);
    // Without S3 settings a dry run still counts the local objects, and says it did not check S3.
    const offline = await copyDocuments({ roots: [root], target: null, confirm: false });
    expect(offline).toMatchObject({ checkedS3: false, found: 4, wouldCopy: 4 });
    expect(formatReport(offline)).toContain('not checked');
  });

  it('TEST-DOC-131 a confirmed copy writes every object under the same key with the same bytes (a sealed file stays sealed), verifies each, and never changes or deletes an original', async () => {
    const { root, plain, sealed } = await makeLocal();
    const before = await snapshot(root);
    const report = await copyDocuments({
      roots: [root],
      target: target(),
      confirm: true,
      secret: SIGNING_SECRET,
    });
    expect(report).toMatchObject({
      mode: 'COPY',
      found: 4,
      copied: 4,
      alreadyThere: 0,
      sealed: 1,
      aborted: false,
    });
    expect(report.failed).toEqual([]);
    expect(report.sealedUnreadable).toEqual([]);
    expect([...s3.objects.keys()].sort()).toEqual([...plain.keys(), ...sealed.keys()].sort());
    // Byte for byte what is on disk, sealed or not.
    for (const [key, bytes] of plain) expect(s3.objects.get(key)!.equals(bytes)).toBe(true);
    for (const key of sealed.keys()) {
      const onDisk = await fs.readFile(path.join(root, key));
      expect(s3.objects.get(key)!.equals(onDisk)).toBe(true);
      expect(onDisk.subarray(0, 7).toString('latin1')).toBe('DSAENC1');
    }
    // The API reads them from S3 exactly as it read them from disk: through its own sealing layer.
    const asApi = new EncryptedDocumentObjectStore(target(), SIGNING_SECRET);
    for (const [key, bytes] of [...plain, ...sealed]) {
      const [tenant] = key.split('/');
      expect((await asApi.get(tenant!, key))!.equals(bytes), key).toBe(true);
    }
    expect(await snapshot(root)).toEqual(before);
  });

  it('TEST-DOC-132 running it again copies nothing: every object is already there with the same content', async () => {
    const { root } = await makeLocal();
    await copyDocuments({ roots: [root], target: target(), confirm: true });
    s3.puts.length = 0;
    const again = await copyDocuments({ roots: [root], target: target(), confirm: true });
    expect(again).toMatchObject({ found: 4, alreadyThere: 4, copied: 0 });
    expect(again.failed).toEqual([]);
    expect(s3.puts).toEqual([]);
  });

  it('TEST-DOC-133 an object already in S3 with different content is never overwritten: it is reported by key and left as it is, and the others are copied', async () => {
    const { root, plain } = await makeLocal();
    const [clash] = [...plain.keys()];
    const theirs = Buffer.from('someone else wrote this');
    s3.objects.set(clash!, theirs);
    const report = await copyDocuments({ roots: [root], target: target(), confirm: true });
    expect(report.failed).toEqual([{ key: clash, reason: 'EXISTS_WITH_DIFFERENT_CONTENT' }]);
    expect(report.copied).toBe(3);
    expect(s3.objects.get(clash!)!.equals(theirs)).toBe(true);
    expect(s3.puts).not.toContain(clash);
  });

  it('TEST-DOC-134 a bucket that stores something else than it was sent is caught by the read-back: the key is reported, nothing else is said about the content', async () => {
    const { root, plain } = await makeLocal();
    const [bad] = [...plain.keys()];
    s3.corrupt.add(bad!);
    const report = await copyDocuments({ roots: [root], target: target(), confirm: true });
    expect(report.failed).toEqual([{ key: bad, reason: 'VERIFY_MISMATCH' }]);
    expect(report.copied).toBe(3);
    const text = formatReport(report);
    expect(text).toContain(`${bad}  VERIFY_MISMATCH`);
    expect(text).toContain('failed: 1');
  });

  it('TEST-DOC-135 a bucket that cannot be reached stops the run after repeated errors, with the rest counted as not attempted; a copy without S3 settings does not start', async () => {
    const { root } = await makeLocal();
    s3.status = 503;
    const report = await copyDocuments({
      roots: [root],
      target: target(),
      confirm: true,
      maxConsecutiveErrors: 2,
    });
    expect(report.aborted).toBe(true);
    expect(report.copied).toBe(0);
    expect(report.failed.map((f) => f.reason)).toEqual(['S3_ERROR', 'S3_ERROR']);
    expect(report.notAttempted).toBe(2);
    expect(formatReport(report)).toContain('stopped early');
    await expect(copyDocuments({ roots: [root], target: null, confirm: true })).rejects.toThrow(
      'S3 settings',
    );
  });

  it('TEST-DOC-136 only <tenant folder>/<file> is an object: other names and layouts are counted and left alone, and a key in two folders is one object, or a failure when the content differs', async () => {
    const { root } = await makeLocal();
    // Things that are not objects.
    await fs.writeFile(path.join(root, 'stray-file-at-root.txt'), 'x');
    await fs.mkdir(path.join(root, 'not a tenant!'), { recursive: true });
    await fs.mkdir(path.join(root, 'ten_AAA', 'nested'), { recursive: true });
    await fs.writeFile(path.join(root, 'ten_AAA', 'name with spaces.pdf'), 'x');
    // The same key in a second folder: same content (one object) and different content (a failure, nothing written for that key).
    const second = path.join(work, `second-${counter}`);
    await fs.mkdir(path.join(second, 'ten_AAA'), { recursive: true });
    await fs.writeFile(path.join(second, 'ten_AAA', 'upi_1-aaaa'), 'synthetic file one');
    await fs.writeFile(path.join(second, 'ten_AAA', 'upi_2-bbbb'), 'a different second file');
    const report = await copyDocuments({ roots: [root, second], target: target(), confirm: true });
    expect(report.invalid).toBe(4);
    expect(report.failed).toEqual([{ key: 'ten_AAA/upi_2-bbbb', reason: 'DUPLICATE_KEY_DIFFERENT_CONTENT' }]);
    expect(report.found).toBe(4);
    expect(report.copied).toBe(3);
    expect(s3.puts).not.toContain('ten_AAA/upi_2-bbbb');
    expect(
      [...s3.objects.keys()].some((k) => k.includes('stray') || k.includes('spaces') || k.includes('nested')),
    ).toBe(false);
  });

  it('TEST-DOC-137 with the signing secret, a sealed file that does not open is listed as a warning (it is still copied as it is); with the right secret none is', async () => {
    const { root, sealed } = await makeLocal();
    const [sealedKey] = [...sealed.keys()];
    const wrong = await copyDocuments({
      roots: [root],
      target: null,
      confirm: false,
      secret: 'another-secret-another-secret-0000000',
    });
    expect(wrong.sealedUnreadable).toEqual([sealedKey]);
    expect(formatReport(wrong)).toContain('do NOT open');
    const right = await copyDocuments({
      roots: [root],
      target: null,
      confirm: false,
      secret: SIGNING_SECRET,
    });
    expect(right.sealedUnreadable).toEqual([]);
    const copied = await copyDocuments({
      roots: [root],
      target: target(),
      confirm: true,
      secret: 'another-secret-another-secret-0000000',
    });
    expect(copied.copied).toBe(4);
    expect(copied.sealedUnreadable).toEqual([sealedKey]);
  });

  it('TEST-DOC-138 what it prints holds counts and keys only: no content, no secret, no endpoint, bucket or access key', async () => {
    const { root, plain } = await makeLocal();
    s3.corrupt.add([...plain.keys()][0]!);
    const report = await copyDocuments({
      roots: [root],
      target: target(),
      confirm: true,
      secret: SIGNING_SECRET,
    });
    const text = formatReport(report);
    for (const forbidden of [
      s3.url,
      BUCKET,
      ACCESS,
      SECRET_KEY,
      SIGNING_SECRET,
      'synthetic file',
      'synthetic sealed',
    ]) {
      expect(text, forbidden).not.toContain(forbidden);
    }
    expect(text).toContain('originals: never deleted, moved or changed');
  });

  it('TEST-DOC-139 the settings come from the API names; a missing one is named and no value is ever echoed', () => {
    const missing = targetFromEnv({ DOCUMENT_S3_ENDPOINT: s3.url, DOCUMENT_S3_BUCKET: BUCKET });
    expect(missing).toEqual({ missing: ['DOCUMENT_S3_ACCESS_KEY_ID', 'DOCUMENT_S3_SECRET_ACCESS_KEY'] });
    expect(JSON.stringify(missing)).not.toContain(s3.url);
    const ok = targetFromEnv({
      DOCUMENT_S3_ENDPOINT: s3.url,
      DOCUMENT_S3_BUCKET: BUCKET,
      DOCUMENT_S3_ACCESS_KEY_ID: ACCESS,
      DOCUMENT_S3_SECRET_ACCESS_KEY: SECRET_KEY,
    });
    expect('target' in ok).toBe(true);
  });

  afterEach(() => {
    s3.status = null;
  });

  it('TEST-DOC-140 the tool has no way to delete, move, rename or rewrite a local file: it only reads the folders it is given', () => {
    const source = readFileSync(path.resolve(import.meta.dirname, 'copy-documents-to-s3.ts'), 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(source).not.toMatch(
      /unlink|rmSync|\bfs\.rm\b|rmdir|rename|writeFile|appendFile|truncate|copyFile|createWriteStream|\bmkdir/,
    );
  });
});

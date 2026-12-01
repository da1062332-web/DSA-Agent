// tools/copy-documents-to-s3.ts — owner: Prathamesh (P4-07, documents lane).
// Copies the document files kept on local disk to the S3 bucket the API will use in production, key for key, and checks every copy.
//
//   npm run copy:documents-to-s3 -w @dsa/tools -- --from <folder> [--from <another folder>]            dry run (the default): nothing is written
//   npm run copy:documents-to-s3 -w @dsa/tools -- --from <folder> --confirm                           copies, then verifies each copy
//
// What it does, and what it never does:
//   * Each folder is read as the API's local store lays it out: <folder>/<tenant id>/<file>. The S3 key is the same `<tenant id>/<file>`, so the
//     object_key in every document_version row keeps working and no database change is needed. A file whose name the store would not keep
//     as it is, or a folder that is not a tenant folder, is counted as invalid and left alone.
//   * The bytes are copied exactly as they are on disk. A file sealed at rest (the DSAENC1 header: AES-256-GCM, one key per tenant derived from
//     APP_SIGNING_SECRET) stays sealed, so it is read in S3 by the same API code with the same secret. A file written before sealing was turned on
//     stays as it is: the API reads both.
//   * Each copy is read back from S3 and its sha256 is compared with the sha256 of the file on disk. A copy that does not match is a failure.
//   * It never deletes, moves, renames or changes an original. It never overwrites an object that is already in S3 with different content: that
//     is reported as a failure and left alone. An object already in S3 with the same content is counted as "already there".
//   * It prints counts, and the object keys of the failures with a fixed reason (a key is `<tenant id>/<document id>`, never a name or a content).
//     It never prints a file's content, a secret or an S3 setting's value.
//   * The dry run reads S3 only to see what is already there (when the S3 settings are given) and writes nothing.
//
// S3 settings (the same names as the API): DOCUMENT_S3_ENDPOINT, DOCUMENT_S3_BUCKET, DOCUMENT_S3_ACCESS_KEY_ID, DOCUMENT_S3_SECRET_ACCESS_KEY,
// and optionally DOCUMENT_S3_REGION (default us-east-1). APP_SIGNING_SECRET is optional: when it is given, sealed files are also checked to open
// with it, and the keys of those that do not are listed (a warning; the copy itself is of the sealed bytes either way).
//
// Not done here: it does not read the database, so it does not know which files the rows point at; a file nobody points at is copied too.
// Run it once the bucket exists and the production settings in docs/DOCUMENT_INTELLIGENCE_SETUP.md are in place.
import crypto from 'node:crypto';
import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  EncryptedDocumentObjectStore,
  S3DocumentObjectStore,
} from '../apps/api/src/modules/origination/applications/document-backends';

/** The part of an object store this tool uses; the API's S3DocumentObjectStore is one. */
export interface CopyTarget {
  put(tenantId: string, name: string, bytes: Buffer): Promise<string>;
  get(tenantId: string, objectKey: string): Promise<Buffer | null>;
}

export interface CopyOptions {
  /** Local folders laid out as <folder>/<tenant id>/<file>. */
  roots: string[];
  /** The bucket. Required to copy; optional for a dry run (without it the dry run does not check what is already there). */
  target: CopyTarget | null;
  /** false (the default) writes nothing. */
  confirm: boolean;
  /** APP_SIGNING_SECRET, to check that sealed files open. Optional. */
  secret?: string | undefined;
  /** After this many S3 errors in a row the run stops (the bucket is not reachable). */
  maxConsecutiveErrors?: number;
}

export type FailureReason =
  | 'EXISTS_WITH_DIFFERENT_CONTENT'
  | 'DUPLICATE_KEY_DIFFERENT_CONTENT'
  | 'KEY_NOT_PRESERVED'
  | 'VERIFY_MISMATCH'
  | 'READBACK_MISSING'
  | 'S3_ERROR'
  | 'UNREADABLE_LOCAL_FILE';

export interface CopyReport {
  mode: 'DRY_RUN' | 'COPY';
  /** Whether S3 was read to see what is already there. */
  checkedS3: boolean;
  /** Objects found in the folders, each key once. */
  found: number;
  bytes: number;
  /** Files and folders that are not <tenant id>/<file> with a name the store keeps as it is. */
  invalid: number;
  alreadyThere: number;
  /** Dry run: objects that a copy run would write. */
  wouldCopy: number;
  copied: number;
  failed: Array<{ key: string; reason: FailureReason }>;
  /** Objects that were never tried because the run stopped after repeated S3 errors. */
  notAttempted: number;
  aborted: boolean;
  sealed: number;
  /** Sealed objects that do not open with the given secret (only when a secret was given). */
  sealedUnreadable: string[];
}

const TENANT_ID = /^[A-Za-z0-9_-]+$/;
const SAFE_NAME = /^[A-Za-z0-9_.-]+$/;
const SEALED_HEADER = Buffer.from('DSAENC1\0', 'latin1');
const sha256 = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex');

interface LocalObject {
  tenantId: string;
  name: string;
  key: string;
  file: string;
}

/** Lists the objects of the folders. Nothing is read from the files here. */
async function listObjects(roots: string[], report: CopyReport): Promise<LocalObject[]> {
  const found: LocalObject[] = [];
  for (const root of roots) {
    let tenants: Dirent[];
    try {
      tenants = await fs.readdir(root, { withFileTypes: true });
    } catch {
      throw new Error(`The folder ${JSON.stringify(path.basename(root))} cannot be read.`);
    }
    for (const entry of tenants) {
      if (!entry.isDirectory() || !TENANT_ID.test(entry.name)) {
        report.invalid += 1;
        continue;
      }
      const dir = path.join(root, entry.name);
      for (const file of await fs.readdir(dir, { withFileTypes: true })) {
        // The store keeps a name as it is only when it holds nothing but these characters; and only plain files are objects.
        if (!file.isFile() || !SAFE_NAME.test(file.name)) {
          report.invalid += 1;
          continue;
        }
        found.push({
          tenantId: entry.name,
          name: file.name,
          key: `${entry.name}/${file.name}`,
          file: path.join(dir, file.name),
        });
      }
    }
  }
  return found;
}

/** Whether a sealed file opens with the secret: the API's own code is used, on a store that holds just this file. */
async function sealedOpens(secret: string, o: LocalObject, bytes: Buffer): Promise<boolean> {
  const inner = { put: async () => o.key, get: async () => bytes };
  return (await new EncryptedDocumentObjectStore(inner, secret).get(o.tenantId, o.key)) !== null;
}

export async function copyDocuments(options: CopyOptions): Promise<CopyReport> {
  const { target, confirm } = options;
  const limit = options.maxConsecutiveErrors ?? 5;
  if (confirm && !target) throw new Error('A copy needs the S3 settings.');
  const report: CopyReport = {
    mode: confirm ? 'COPY' : 'DRY_RUN',
    checkedS3: target !== null,
    found: 0,
    bytes: 0,
    invalid: 0,
    alreadyThere: 0,
    wouldCopy: 0,
    copied: 0,
    failed: [],
    notAttempted: 0,
    aborted: false,
    sealed: 0,
    sealedUnreadable: [],
  };
  const failedKeys = new Set<string>();
  const fail = (key: string, reason: FailureReason) => {
    failedKeys.add(key);
    report.failed.push({ key, reason });
  };

  const objects = await listObjects(options.roots, report);
  // The same key in two folders is one object when the content is the same, and a failure when it is not (nothing is guessed, and neither copy
  // is written).
  const seen = new Map<string, string>();
  const todo: Array<LocalObject & { bytes: Buffer; sha: string }> = [];
  for (const o of objects) {
    let bytes: Buffer;
    try {
      bytes = await fs.readFile(o.file);
    } catch {
      fail(o.key, 'UNREADABLE_LOCAL_FILE');
      continue;
    }
    const sha = sha256(bytes);
    const earlier = seen.get(o.key);
    if (earlier !== undefined) {
      if (earlier !== sha) fail(o.key, 'DUPLICATE_KEY_DIFFERENT_CONTENT');
      continue;
    }
    seen.set(o.key, sha);
    report.found += 1;
    report.bytes += bytes.length;
    if (
      bytes.length >= SEALED_HEADER.length &&
      bytes.subarray(0, SEALED_HEADER.length).equals(SEALED_HEADER)
    ) {
      report.sealed += 1;
      if (options.secret && !(await sealedOpens(options.secret, o, bytes)))
        report.sealedUnreadable.push(o.key);
    }
    todo.push({ ...o, bytes, sha });
  }

  let errorsInARow = 0;
  for (const o of todo) {
    if (failedKeys.has(o.key)) continue;
    if (report.aborted) {
      report.notAttempted += 1;
      continue;
    }
    try {
      const existing = target ? await target.get(o.tenantId, o.key) : null;
      if (existing) {
        if (sha256(existing) === o.sha) report.alreadyThere += 1;
        else fail(o.key, 'EXISTS_WITH_DIFFERENT_CONTENT');
      } else if (!confirm) {
        report.wouldCopy += 1;
      } else {
        const written = await target!.put(o.tenantId, o.name, o.bytes);
        if (written !== o.key) {
          fail(o.key, 'KEY_NOT_PRESERVED');
        } else {
          const back = await target!.get(o.tenantId, o.key);
          if (!back) fail(o.key, 'READBACK_MISSING');
          else if (sha256(back) !== o.sha) fail(o.key, 'VERIFY_MISMATCH');
          else report.copied += 1;
        }
      }
      errorsInARow = 0;
    } catch {
      // Whatever the store said is not printed: a message could carry a setting.
      fail(o.key, 'S3_ERROR');
      errorsInARow += 1;
      if (errorsInARow >= limit) report.aborted = true;
    }
  }
  return report;
}

export function formatReport(report: CopyReport): string {
  const lines: string[] = [];
  lines.push(
    report.mode === 'COPY'
      ? 'COPY (each copy was read back and its sha256 compared)'
      : 'DRY RUN (nothing was written)',
  );
  lines.push(`objects found: ${report.found} (${report.bytes} bytes)`);
  lines.push(`not objects (invalid folder or file name, left alone): ${report.invalid}`);
  lines.push(
    report.checkedS3
      ? `already in S3 with the same content: ${report.alreadyThere}`
      : 'already in S3: not checked (no S3 settings were given)',
  );
  lines.push(
    report.mode === 'COPY'
      ? `copied and verified: ${report.copied}`
      : `a copy run would write: ${report.wouldCopy}`,
  );
  lines.push(`sealed at rest (DSAENC1), copied as they are: ${report.sealed}`);
  if (report.sealedUnreadable.length > 0) {
    lines.push(
      `sealed files that do NOT open with the given APP_SIGNING_SECRET: ${report.sealedUnreadable.length}`,
    );
    for (const key of report.sealedUnreadable) lines.push(`  ${key}`);
  }
  lines.push(`failed: ${report.failed.length}`);
  for (const f of report.failed) lines.push(`  ${f.key}  ${f.reason}`);
  if (report.aborted)
    lines.push(`stopped early after repeated S3 errors; not attempted: ${report.notAttempted}`);
  lines.push('originals: never deleted, moved or changed');
  return lines.join('\n');
}

/** The S3 store from the API's setting names, or the names of the settings that are missing (never their values). */
export function targetFromEnv(env: NodeJS.ProcessEnv): { target: CopyTarget } | { missing: string[] } {
  const names = [
    'DOCUMENT_S3_ENDPOINT',
    'DOCUMENT_S3_BUCKET',
    'DOCUMENT_S3_ACCESS_KEY_ID',
    'DOCUMENT_S3_SECRET_ACCESS_KEY',
  ] as const;
  const missing = names.filter((n) => !env[n]);
  if (missing.length > 0) return { missing };
  return {
    target: new S3DocumentObjectStore({
      endpoint: env.DOCUMENT_S3_ENDPOINT!,
      region: env.DOCUMENT_S3_REGION || 'us-east-1',
      bucket: env.DOCUMENT_S3_BUCKET!,
      accessKeyId: env.DOCUMENT_S3_ACCESS_KEY_ID!,
      secretAccessKey: env.DOCUMENT_S3_SECRET_ACCESS_KEY!,
    }),
  };
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      from: { type: 'string', multiple: true },
      confirm: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help || !values.from || values.from.length === 0) {
    console.log(
      'Usage: copy-documents-to-s3 --from <folder> [--from <folder> ...] [--confirm]\nThe default is a dry run. See the header of this file.',
    );
    return values.help ? 0 : 2;
  }
  const configured = targetFromEnv(process.env);
  if ('missing' in configured && values.confirm) {
    console.error(`A copy needs these settings: ${configured.missing.join(', ')}.`);
    return 2;
  }
  try {
    const report = await copyDocuments({
      roots: values.from.map((f) => path.resolve(f)),
      target: 'target' in configured ? configured.target : null,
      confirm: values.confirm ?? false,
      secret: process.env.APP_SIGNING_SECRET || undefined,
    });
    console.log(formatReport(report));
    return values.confirm && (report.failed.length > 0 || report.aborted) ? 1 : 0;
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'The copy could not run.');
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().then((code) => process.exit(code));
}

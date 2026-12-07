// No browser-side Supabase Storage (TEST-SECRETS-08, P4-15 P0). The browser uses supabase-js for auth only; every document goes through
// the API, where it is scanned, encrypted at rest, permission-checked and audited. A file under apps/web/src that calls Storage fails.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname);
const SELF = path.resolve(__filename);

/** Storage access as it is written: the storage API on a client, the old helper names, or a bucket call. */
const STORAGE_USE =
  /\.storage\s*\.\s*from\s*\(|\bgetSupabaseStorageClient\b|\bSupabaseStorageCard\b|\b(uploadDirectToSupabase|listSupabaseStorageFiles|getSupabaseSignedUrl|deleteSupabaseStorageFile)\b/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : sources(full);
    return /\.(ts|tsx)$/.test(name) && full !== SELF ? [full] : [];
  });
}

export function storageUses(text: string): boolean {
  return STORAGE_USE.test(text);
}

describe('TEST-SECRETS-08 no browser-side Supabase Storage', () => {
  it('TEST-SECRETS-08 no web source file reads or writes Supabase Storage', () => {
    const offenders = sources(SRC)
      .filter((file) => storageUses(readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file).replace(/\\/g, '/'));
    expect(offenders).toEqual([]);
  });

  it('TEST-SECRETS-08 the scan catches a storage call and the old helpers, and ignores ordinary storage words', () => {
    expect(storageUses(`await supabase.storage.from('Media').upload(path, file)`)).toBe(true);
    expect(storageUses(`client.storage\n  .from('Media')`)).toBe(true);
    expect(storageUses(`const c = getSupabaseStorageClient();`)).toBe(true);
    expect(storageUses(`await uploadDirectToSupabase(file)`)).toBe(true);
    expect(storageUses(`localStorage.getItem('k'); sessionStorage.clear();`)).toBe(false);
    expect(storageUses(`const key = getStorageKey();`)).toBe(false);
  });
});

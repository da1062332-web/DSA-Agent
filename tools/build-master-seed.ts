// P4-06 business masters (owner: Vaibhav). Turns the official pincode and IFSC files into an idempotent SQL file for master_data_item.
// It never connects to a database and never downloads anything: the operator downloads the files and applies the output with the
// usual hosted wrapper (snapshot, verify).
//
//   npx tsx tools/build-master-seed.ts --pincodes <india-post.csv> --ifsc <ifsc.csv> --out <seed.sql>
//
// Sources (public data; check the licence page before each refresh):
//   pincodes: India Post "All India Pincode Directory" CSV from data.gov.in. Needed columns: officename, pincode, district, statename.
//   ifsc:     RBI's list of IFSC codes (bank-wise xlsx saved as CSV), or a CSV with the same columns. Needed columns: bank, ifsc,
//             branch; optional: city or centre, district, state, micr.
// Output: one row per pincode (label "District, State"; post offices in metadata) and one per IFSC (label "Bank, Branch").
// Re-running with the same files updates no row; a value no longer in the file is left as it is (retire it from the console).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type Rec = Record<string, string>;

/** RFC 4180 CSV with a header row; header names are lower-cased with spaces and underscores removed. */
export function parseCsv(text: string): Rec[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.some((f) => f.trim() !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endRow();
    } else field += c;
  }
  endRow();
  const [header, ...body] = rows;
  if (!header) return [];
  const keys = header.map((h) => h.toLowerCase().replace(/[\s_]/g, ''));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

const pick = (r: Rec, ...names: string[]) =>
  names.map((n) => r[n]).find((v) => v && v.toUpperCase() !== 'NA') ?? '';
const title = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export type MasterRow = { dataset: string; code: string; label: string; metadata: Record<string, unknown> };

/** Values by how many post offices name them, most first (ties by name), so the list order is stable. */
const ranked = (m: Map<string, number>) =>
  [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);

/**
 * One value per pincode. Some pincodes span several districts or states in the official file; then every one is kept (districts,
 * states), the label names them all, and district or state is set only when there is exactly one, so a form never fills a guessed
 * place. A missing district (NA) is left empty, never filled in.
 */
export function pincodeRows(records: Rec[], tally?: Tally): MasterRow[] {
  const by = new Map<
    string,
    { districts: Map<string, number>; states: Map<string, number>; offices: Set<string> }
  >();
  for (const r of records) {
    const pin = pick(r, 'pincode');
    if (!/^[1-9][0-9]{5}$/.test(pin)) {
      count(tally, 'rejected: malformed pincode');
      continue;
    }
    const e = by.get(pin) ?? { districts: new Map(), states: new Map(), offices: new Set<string>() };
    const district = title(pick(r, 'district', 'districtname'));
    const state = title(pick(r, 'statename', 'state'));
    if (district) e.districts.set(district, (e.districts.get(district) ?? 0) + 1);
    else count(tally, 'note: post office without a district (left empty)');
    if (state) e.states.set(state, (e.states.get(state) ?? 0) + 1);
    const office = pick(r, 'officename').replace(/\s+(B\.?O|S\.?O|H\.?O|G\.?P\.?O)\.?$/i, '');
    if (office) e.offices.add(title(office));
    by.set(pin, e);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, e]) => {
      const districts = ranked(e.districts);
      const states = ranked(e.states);
      if (districts.length > 1) count(tally, 'note: pincode spans several districts (all kept)');
      if (states.length > 1) count(tally, 'note: pincode spans several states (all kept)');
      const metadata: Record<string, unknown> = { districts, states, offices: [...e.offices].sort() };
      if (districts.length === 1) metadata.district = districts[0];
      if (states.length === 1) metadata.state = states[0];
      const label = [districts.join(' / '), states.join(' / ')].filter(Boolean).join(', ') || code;
      return { dataset: 'pincodes', code, label: label.slice(0, 160), metadata };
    });
}

/** Why rows were left out, by reason; filled by pincodeRows and ifscRows when a tally is passed. */
export type Tally = Record<string, number>;
const count = (t: Tally | undefined, reason: string) => {
  if (t) t[reason] = (t[reason] ?? 0) + 1;
};

export const BANK_NAME_MISSING = 'Bank name not published';

export function ifscRows(records: Rec[], tally?: Tally): MasterRow[] {
  const out = new Map<string, MasterRow>();
  for (const r of records) {
    const code = pick(r, 'ifsc', 'ifsccode').toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) {
      count(tally, 'rejected: malformed IFSC');
      continue;
    }
    const bank = pick(r, 'bank', 'bankname');
    const branch = pick(r, 'branch', 'branchname');
    if (!branch) {
      count(tally, 'rejected: no branch');
      continue;
    }
    if (out.has(code)) count(tally, 'note: duplicate IFSC, last row kept');
    // A missing bank name is flagged, never guessed from the code.
    if (!bank) count(tally, 'note: bank name missing (flagged)');
    const metadata: Record<string, unknown> = { bank: bank || null, branch };
    if (!bank) metadata.bankNameMissing = true;
    const city = pick(r, 'city', 'centre', 'city1');
    const district = pick(r, 'district', 'city2');
    const state = pick(r, 'state');
    const micr = pick(r, 'micr', 'micrcode');
    const address = pick(r, 'address');
    if (city) metadata.city = city;
    if (district) metadata.district = district;
    if (state) metadata.state = state;
    if (address) metadata.address = address.slice(0, 300);
    if (/^[0-9]{9}$/.test(micr)) metadata.micr = micr;
    out.set(code, {
      dataset: 'ifsc',
      code,
      label: `${bank || BANK_NAME_MISSING}, ${branch}`.slice(0, 160),
      metadata,
    });
  }
  return [...out.values()].sort((a, b) => a.code.localeCompare(b.code));
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

export interface SourceFile {
  dataset: string;
  file: string;
  sha256: string;
}

/**
 * INSERT ... ON CONFLICT DO UPDATE only where something differs, so a second run updates no row and raises no version.
 * Before writing, the SQL refuses a load that would shrink a list: if the list already has rows and this file has fewer than
 * minShare of them, the transaction stops (a truncated or wrong download never reaches the forms).
 */
export function toSql(
  rows: MasterRow[],
  opts: { sources?: SourceFile[]; minShare?: number; chunk?: number } = {},
): string {
  const { sources = [], minShare = 0.9, chunk = 1000 } = opts;
  const parts = [
    '-- Generated by tools/build-master-seed.ts (P4-06). Idempotent.',
    `-- Generated at ${new Date().toISOString()}`,
    ...sources.map((s) => `-- Source ${s.dataset}: ${s.file} sha256 ${s.sha256}`),
    'BEGIN;',
  ];
  const sizes = new Map<string, number>();
  for (const r of rows) sizes.set(r.dataset, (sizes.get(r.dataset) ?? 0) + 1);
  for (const [dataset, n] of sizes) {
    parts.push(`DO $guard$
DECLARE v_now bigint;
BEGIN
  SELECT count(*) INTO v_now FROM app.master_data_item WHERE dataset = ${lit(dataset)} AND created_by = 'SYSTEM:import';
  IF v_now > 0 AND ${n} < v_now * ${minShare} THEN
    RAISE EXCEPTION 'Master load refused: ${dataset} would go from % imported rows to ${n}', v_now;
  END IF;
END $guard$;`);
  }
  for (let i = 0; i < rows.length; i += chunk) {
    const values = rows
      .slice(i, i + chunk)
      .map(
        (r) =>
          `(${lit(r.dataset)}, ${lit(r.code)}, ${lit(r.label)}, true, ${lit(JSON.stringify(r.metadata))}::jsonb, 'SYSTEM:import')`,
      )
      .join(',\n  ');
    parts.push(`INSERT INTO app.master_data_item (dataset, code, label, is_active, metadata, created_by) VALUES
  ${values}
ON CONFLICT (dataset, code) DO UPDATE SET label = EXCLUDED.label, metadata = EXCLUDED.metadata
 WHERE app.master_data_item.label IS DISTINCT FROM EXCLUDED.label
    OR app.master_data_item.metadata IS DISTINCT FROM EXCLUDED.metadata;`);
  }
  parts.push('COMMIT;');
  return parts.join('\n') + '\n';
}

function main(argv: string[]) {
  const arg = (n: string) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const out = arg('--out');
  const p = arg('--pincodes');
  const f = arg('--ifsc');
  if (!out || (!p && !f)) {
    console.error('usage: build-master-seed --pincodes <csv> --ifsc <csv> --out <sql>');
    process.exit(2);
  }
  const rows: MasterRow[] = [];
  const sources: SourceFile[] = [];
  const report: string[] = [];
  const load = (dataset: string, file: string, build: (recs: Rec[], t: Tally) => MasterRow[]) => {
    const buf = readFileSync(file);
    const recs = parseCsv(buf.toString('utf8'));
    const tally: Tally = {};
    const built = build(recs, tally);
    for (const r of built) rows.push(r);
    sources.push({
      dataset,
      file: path.basename(file),
      sha256: createHash('sha256').update(buf).digest('hex'),
    });
    report.push(`${dataset}: ${recs.length} rows read, ${built.length} values written`);
    for (const [reason, n] of Object.entries(tally).sort()) report.push(`  ${reason}: ${n}`);
  };
  if (p) load('pincodes', p, pincodeRows);
  if (f) load('ifsc', f, ifscRows);
  writeFileSync(out, toSql(rows, { sources }));
  for (const s of sources) report.push(`source ${s.dataset}: ${s.file} sha256 ${s.sha256}`);
  console.log([`wrote ${out}`, ...report].join('\n'));
}

if (process.argv[1] && /build-master-seed\.ts$/.test(process.argv[1])) main(process.argv.slice(2));

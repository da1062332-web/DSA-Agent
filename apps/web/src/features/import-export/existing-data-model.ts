// F-02 import of a DSA's existing data: the pure parts of the "Existing data" tab (template file, labels, the undo window).
import { IMPORT_TEMPLATES, type MigrationImportTarget } from '@dsa/contracts';

/** In the order they should be imported: each later file refers to records the earlier ones created. */
export const EXISTING_DATA_TARGETS: { target: MigrationImportTarget; label: string; hint: string }[] = [
  {
    target: 'CONNECTOR',
    label: '1. Partners',
    hint: 'Your partners (connectors), each with your own partner code.',
  },
  {
    target: 'APPLICATION',
    label: '2. Applications',
    hint: 'Files for customers already in the CRM, found by mobile. Import customers first.',
  },
  {
    target: 'LENDER_CASE',
    label: '3. Banking partner cases',
    hint: 'Cases on the applications above, in the status they are in today.',
  },
  {
    target: 'OPENING_PAYABLE',
    label: '4. Opening payout balances',
    hint: 'What you owe each partner today, not yet paid.',
  },
];

const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The template: the headings and one synthetic example row. */
export function templateCsv(target: MigrationImportTarget): string {
  const cols = IMPORT_TEMPLATES[target];
  return `${cols.map((c) => quote(c.name)).join(',')}\n${cols.map((c) => quote(c.example)).join(',')}\n`;
}

export function templateFilename(target: MigrationImportTarget): string {
  return `import-template-${target.toLowerCase().replace(/_/g, '-')}.csv`;
}

/** Undo is offered for 24 hours after the commit, as the server allows. */
export function undoOpen(committedAt: string | null | undefined, now: Date): boolean {
  if (!committedAt) return false;
  return now.getTime() - new Date(committedAt).getTime() < 24 * 60 * 60 * 1000;
}

export function undoSummary(r: { deleted: number; changed: number; inUse: number; gone: number }): string {
  const kept = r.changed + r.inUse;
  const parts = [`${r.deleted} removed`];
  if (kept > 0) parts.push(`${kept} kept (${r.changed} changed since, ${r.inUse} in use)`);
  if (r.gone > 0) parts.push(`${r.gone} already gone`);
  return parts.join(', ');
}

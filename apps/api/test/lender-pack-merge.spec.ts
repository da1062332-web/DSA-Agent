// P2-04 the pack as one merged PDF (owner: Dipanshu): page order follows the pack profile, images get a page each, nothing is ever
// left out silently, and the same pack gives the same bytes. Synthetic files only.
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { mergePack } from '../src/modules/origination/applications/lender-pack-merge';

const FROZEN = new Date('2026-12-01T11:08:36.000Z');
/** A one-colour 1x1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMJyQAAAABJRU5ErkJggg==',
  'base64',
);

async function pdf(width: number, pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([width, 400]);
  return doc.save();
}
const file = (documentTypeCode: string, bytes: Uint8Array) => ({ documentTypeCode, bytes });
const widths = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => Math.round(p.getWidth()));

describe('P2-04 merged PDF pack', () => {
  it('TEST-PACK-MRG-001 the pages follow the profile order; an image becomes an A4 page', async () => {
    const files = [
      file('BANK_STATEMENT', await pdf(300, 2)),
      file('PHOTO', PNG),
      file('PAN', await pdf(200, 1)),
    ];
    const merged = await mergePack(files, ['PAN', 'BANK_STATEMENT'], FROZEN);
    expect(merged.unmergeable).toEqual([]);
    expect(await widths(merged.pdf)).toEqual([200, 300, 300, 595]);
  });

  it('TEST-PACK-MRG-002 the same pack gives the same bytes, dated at the freeze', async () => {
    const files = [file('PAN', await pdf(200, 1))];
    const a = await mergePack(files, [], FROZEN);
    const b = await mergePack(files, [], FROZEN);
    expect(Buffer.from(a.pdf).equals(Buffer.from(b.pdf))).toBe(true);
    const loaded = await PDFDocument.load(a.pdf, { updateMetadata: false });
    expect(loaded.getCreationDate()).toEqual(FROZEN);
  });

  it('TEST-PACK-MRG-003 a damaged PDF or another file type is named, and no partial PDF comes out', async () => {
    const merged = await mergePack(
      [
        file('PAN', await pdf(200, 1)),
        file('BANK_STATEMENT', new TextEncoder().encode('%PDF-1.4 not really a pdf')),
        file('PHOTO', new TextEncoder().encode('ftypheic synthetic')),
      ],
      [],
      FROZEN,
    );
    expect(merged.unmergeable.map((f) => f.documentTypeCode)).toEqual(['BANK_STATEMENT', 'PHOTO']);
    expect(merged.pdf.length).toBe(0);
  });
});

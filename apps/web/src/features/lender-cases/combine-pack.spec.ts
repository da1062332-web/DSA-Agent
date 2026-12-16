// TEST-PKG-COMBINE: the application goes in front of the documents the API bundled. Synthetic data only.
import { unzipSync, zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { combineApplicationAndPack } from './combine-pack';

async function pdf(width: number, pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([width, 300]);
  return doc.save();
}
const text = (s: string) => new TextEncoder().encode(s);

describe('TEST-PKG-COMBINE combineApplicationAndPack', () => {
  it('TEST-PKG-COMBINE-01 a ZIP pack gets the application as its first file, and every document is kept byte for byte', async () => {
    const application = await pdf(595, 1);
    const pack = zipSync({ '01-pan.pdf': text('pan scan'), '02-bank.pdf': text('bank scan') });
    const out = await combineApplicationAndPack(
      application,
      { bytes: pack, contentType: 'application/zip' },
      '00-APP-1-application.pdf',
    );
    expect(out.extension).toBe('zip');
    const files = unzipSync(out.bytes);
    expect(Object.keys(files)).toEqual(['00-APP-1-application.pdf', '01-pan.pdf', '02-bank.pdf']);
    expect(files['00-APP-1-application.pdf']).toEqual(application);
    expect(new TextDecoder().decode(files['01-pan.pdf'])).toBe('pan scan');
    expect(new TextDecoder().decode(files['02-bank.pdf'])).toBe('bank scan');
  });

  it('TEST-PKG-COMBINE-02 a document that already has the application name is not replaced', async () => {
    const application = await pdf(595, 1);
    const pack = zipSync({ '00-APP-1-application.pdf': text('a document') });
    const out = await combineApplicationAndPack(
      application,
      { bytes: pack, contentType: 'application/zip' },
      '00-APP-1-application.pdf',
    );
    const files = unzipSync(out.bytes);
    expect(Object.keys(files).sort()).toEqual(['00-APP-1-application.pdf', '_00-APP-1-application.pdf']);
    expect(new TextDecoder().decode(files['00-APP-1-application.pdf'])).toBe('a document');
    expect(files['_00-APP-1-application.pdf']).toEqual(application);
  });

  it('TEST-PKG-COMBINE-03 a merged PDF pack gets the application as its first pages', async () => {
    const application = await pdf(595, 1);
    const pack = await pdf(200, 2);
    const out = await combineApplicationAndPack(
      application,
      { bytes: pack, contentType: 'application/pdf' },
      '00-APP-1-application.pdf',
    );
    expect(out.extension).toBe('pdf');
    const doc = await PDFDocument.load(out.bytes);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getPages().map((p) => Math.round(p.getWidth()))).toEqual([595, 200, 200]);
  });
});

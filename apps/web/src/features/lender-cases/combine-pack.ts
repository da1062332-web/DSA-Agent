// Puts the application in front of the documents the API bundled for a banking partner case (owner: Bhushan; 2026-12-15).
// The API sends the frozen package's documents either as one ZIP or, when the banking partner's pack profile asks for it, as one
// merged PDF. The application PDF goes first in both: as the first file of the ZIP, or as the first pages of the merged PDF, so the
// one file that is printed, emailed or uploaded holds the whole application.
import { unzipSync, zipSync } from 'fflate';

export interface PackFileBytes {
  bytes: Uint8Array;
  contentType: string;
}

export interface CombinedPackage {
  bytes: Uint8Array;
  extension: 'zip' | 'pdf';
}

/** A name not yet used in the ZIP, so the application never replaces a document that happens to share its name. */
function freeName(taken: ReadonlySet<string>, wanted: string): string {
  let name = wanted;
  while (taken.has(name)) name = `_${name}`;
  return name;
}

export async function combineApplicationAndPack(
  applicationPdf: Uint8Array,
  pack: PackFileBytes,
  applicationFileName: string,
): Promise<CombinedPackage> {
  if (/pdf/i.test(pack.contentType)) {
    const { PDFDocument } = await import('pdf-lib');
    const out = await PDFDocument.create();
    for (const bytes of [applicationPdf, pack.bytes]) {
      const src = await PDFDocument.load(bytes);
      for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
    }
    return { bytes: await out.save(), extension: 'pdf' };
  }

  const documents = unzipSync(pack.bytes);
  const name = freeName(new Set(Object.keys(documents)), applicationFileName);
  // The documents are already compressed scans and PDFs, so the ZIP stores them as they are.
  return { bytes: zipSync({ [name]: applicationPdf, ...documents }, { level: 0 }), extension: 'zip' };
}

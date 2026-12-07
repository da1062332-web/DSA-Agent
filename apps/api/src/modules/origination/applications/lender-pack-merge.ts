// P2-04 the pack as one merged PDF (owner: Dipanshu), for a lender whose pack profile asks for it. Pages are the frozen package's
// files in the lender's order: a PDF's pages as they are, a JPEG or PNG on an A4 page. Anything that cannot go into a PDF without
// changing or dropping it (a password-protected or damaged PDF, HEIC, TIFF) is reported, never left out. No I/O and no clock: the
// document dates are the freeze time, so the same pack gives the same bytes.
import { orderPackDocuments } from '@dsa/contracts';
import { PDFDocument } from 'pdf-lib';

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 20;

const startsWith = (bytes: Uint8Array, magic: readonly number[]) => magic.every((b, i) => bytes[i] === b);
const isPdf = (b: Uint8Array) => startsWith(b, [0x25, 0x50, 0x44, 0x46]); // %PDF
const isJpeg = (b: Uint8Array) => startsWith(b, [0xff, 0xd8, 0xff]);
const isPng = (b: Uint8Array) => startsWith(b, [0x89, 0x50, 0x4e, 0x47]);

/** Adds one file's pages to the document; false when it cannot be merged. Nothing is added then. */
async function append(doc: PDFDocument, bytes: Uint8Array): Promise<boolean> {
  try {
    if (isPdf(bytes)) {
      const source = await PDFDocument.load(bytes, { updateMetadata: false });
      const pages = await doc.copyPages(source, source.getPageIndices());
      if (pages.length === 0) return false;
      for (const page of pages) doc.addPage(page);
      return true;
    }
    if (!isJpeg(bytes) && !isPng(bytes)) return false;
    const image = isJpeg(bytes) ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
    const scale = Math.min(1, (A4.width - 2 * MARGIN) / image.width, (A4.height - 2 * MARGIN) / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    doc.addPage([A4.width, A4.height]).drawImage(image, {
      x: (A4.width - width) / 2,
      y: (A4.height - height) / 2,
      width,
      height,
    });
    return true;
  } catch {
    return false; // encrypted or damaged
  }
}

export async function mergePack<F extends { documentTypeCode: string; bytes: Uint8Array }>(
  files: readonly F[],
  documentOrder: readonly string[],
  frozenAt: Date,
): Promise<{ pdf: Uint8Array; unmergeable: F[] }> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setCreationDate(frozenAt);
  doc.setModificationDate(frozenAt);
  const unmergeable: F[] = [];
  for (const file of orderPackDocuments(files, documentOrder)) {
    if (!(await append(doc, file.bytes))) unmergeable.push(file);
  }
  return { pdf: unmergeable.length ? new Uint8Array() : await doc.save(), unmergeable };
}

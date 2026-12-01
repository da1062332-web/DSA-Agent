// apps/api/src/modules/origination/applications/aadhaar-mask.ts — owner: Prathamesh (P4-07, documents lane).
// Paints out an Aadhaar number in an image BEFORE the image is stored. The rules, in order of importance:
//   1. The picture never leaves this process: the digits are found by a LOCAL OCR engine (tesseract.js with its English data packaged in
//      @tesseract.js-data/eng), never by a cloud vendor.
//   2. Every run of 10 or more digits on a line is covered except its last 4 digits (a 12-digit number loses its first 8; a 16-digit virtual ID
//      its first 12). Digits are matched by LAYOUT, not by value, so a digit the engine misreads is still covered. Over-covering is safe.
//   3. Every QR code is covered (an Aadhaar QR can carry the number).
//   4. The result is READ AGAIN by the same engine. If a run of 10 or more digits is still readable, or a word with 2 or more digits still sits
//      where a box was painted, or a QR code is still found, the image is refused. A mask position is never guessed.
//   5. A card whose number the engine cannot find (a blurred photo, a rotated one, no number at all) is refused, with one exception: a card that
//      already shows XXXX XXXX followed by four digits, read exactly, is accepted (it is what UIDAI's own masked Aadhaar looks like).
//   6. Only JPEG and PNG, decoded in pure JavaScript with a size limit. The output is re-encoded, so EXIF (which can hold a location) is dropped.
// A failure is an AadhaarMaskingError; the port turns it into a 422 VALIDATION_ERROR with the issue AADHAAR_MASKING_FAILED and the reason in meta.
import { AppError, type AadhaarImageMimeType, type AadhaarMaskingPort } from '@dsa/contracts';
import jpeg from 'jpeg-js';
import jsQR from 'jsqr';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PNG } from 'pngjs';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface OcrWord {
  text: string;
  box: Box;
}
/** Finds the words in an image and where they are. The image is a PNG or JPEG; the boxes are in its own pixel coordinates. */
export interface LocalOcrEngine {
  words(image: Buffer): Promise<OcrWord[]>;
}

export type MaskFailure =
  | 'NOT_AN_IMAGE'
  | 'TOO_LARGE'
  | 'NUMBER_NOT_FOUND'
  | 'MASK_NOT_VERIFIED'
  | 'QR_NOT_MASKED'
  | 'ENGINE_UNAVAILABLE';

export class AadhaarMaskingError extends Error {
  constructor(readonly reason: MaskFailure) {
    super(`Aadhaar masking failed: ${reason}`);
    this.name = 'AadhaarMaskingError';
  }
}

const MESSAGES: Record<MaskFailure, string> = {
  NOT_AN_IMAGE: 'The Aadhaar file could not be read as a JPEG or PNG picture.',
  TOO_LARGE: 'The Aadhaar picture is too large to process. Upload a smaller photo.',
  NUMBER_NOT_FOUND:
    'The Aadhaar number could not be found in the picture, so it could not be covered. Upload a clear, straight photo of the whole card; its first 8 digits are covered automatically.',
  MASK_NOT_VERIFIED: 'The Aadhaar number could not be covered with confidence. Upload a clearer photo.',
  QR_NOT_MASKED: 'The QR code on the card could not be covered. Upload a clearer photo.',
  ENGINE_UNAVAILABLE: 'Aadhaar pictures cannot be processed right now. Try again later.',
};

interface Raster {
  width: number;
  height: number;
  /** RGBA, row by row. */
  data: Uint8Array;
}

const MAX_PIXELS = 20_000_000;
/** A run of this many digits (or more) is a number to cover; all but its last 4 are painted out. */
const MIN_NUMBER_DIGITS = 10;
const KEEP_DIGITS = 4;

// ── pictures ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function decode(bytes: Buffer, mime: AadhaarImageMimeType): Raster {
  try {
    if (mime === 'image/png') {
      const png = PNG.sync.read(bytes);
      if (png.width * png.height > MAX_PIXELS) throw new AadhaarMaskingError('TOO_LARGE');
      return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
    }
    const img = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: true,
      maxResolutionInMP: 25,
      maxMemoryUsageInMB: 384,
    });
    if (img.width * img.height > MAX_PIXELS) throw new AadhaarMaskingError('TOO_LARGE');
    return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
  } catch (err) {
    if (err instanceof AadhaarMaskingError) throw err;
    throw new AadhaarMaskingError('NOT_AN_IMAGE');
  }
}

function encode(r: Raster, mime: AadhaarImageMimeType): Buffer {
  if (mime === 'image/png') {
    const png = new PNG({ width: r.width, height: r.height });
    png.data = Buffer.from(r.data);
    return PNG.sync.write(png);
  }
  return Buffer.from(jpeg.encode({ width: r.width, height: r.height, data: Buffer.from(r.data) }, 92).data);
}

/** The picture as a lossless PNG: what the engine reads, so its boxes are in the pixels this module paints. */
const asPng = (r: Raster): Buffer => encode(r, 'image/png');

function paint(r: Raster, box: Box): void {
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(r.width, Math.ceil(box.x1));
  const y1 = Math.min(r.height, Math.ceil(box.y1));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * r.width + x) * 4;
      r.data[i] = 0;
      r.data[i + 1] = 0;
      r.data[i + 2] = 0;
      r.data[i + 3] = 255;
    }
  }
}

// ── finding numbers by layout ─────────────────────────────────────────────────────────────────────────────────────────────────────
const digitsIn = (text: string): number => (text.match(/\d/g) ?? []).length;
/** A word that is mostly digits, tolerating a misread character: at least 3 digits and at least 60% of its characters. */
const isDigitLike = (text: string): boolean => {
  const d = digitsIn(text);
  return d >= 3 && d / text.length >= 0.6;
};
const height = (b: Box): number => Math.max(1, b.y1 - b.y0);
const centreY = (b: Box): number => (b.y0 + b.y1) / 2;

/** Groups words into lines (by vertical position), each line left to right. */
function lines(words: OcrWord[]): OcrWord[][] {
  const sorted = [...words].sort((a, b) => centreY(a.box) - centreY(b.box));
  const out: OcrWord[][] = [];
  for (const w of sorted) {
    const line = out[out.length - 1];
    if (
      line &&
      Math.abs(centreY(w.box) - centreY(line[0]!.box)) <= 0.6 * Math.max(height(w.box), height(line[0]!.box))
    )
      line.push(w);
    else out.push([w]);
  }
  return out.map((l) => l.sort((a, b) => a.box.x0 - b.box.x0));
}

export interface NumberRun {
  tokens: OcrWord[];
  digits: number;
}

/** Every run of adjacent digit-like words on a line whose digits total 10 or more. */
export function findNumberRuns(words: OcrWord[]): NumberRun[] {
  const runs: NumberRun[] = [];
  for (const line of lines(words)) {
    let current: OcrWord[] = [];
    const close = () => {
      const digits = current.reduce((n, w) => n + digitsIn(w.text), 0);
      if (digits >= MIN_NUMBER_DIGITS) runs.push({ tokens: current, digits });
      current = [];
    };
    for (const w of line) {
      if (!isDigitLike(w.text)) {
        close();
        continue;
      }
      const last = current[current.length - 1];
      // Words of one number sit close together; a far-away number on the same line starts a new run.
      if (last && w.box.x0 - last.box.x1 > 3 * Math.max(height(w.box), height(last.box))) close();
      current.push(w);
    }
    close();
  }
  return runs;
}

/** True when a line shows the masked form UIDAI prints: two groups of four X (or * or a bullet) then four digits, each read exactly. */
export function showsMaskedForm(words: OcrWord[]): boolean {
  for (const line of lines(words)) {
    for (let i = 0; i + 2 < line.length; i++) {
      if (
        /^[Xx*•●]{4}$/.test(line[i]!.text) &&
        /^[Xx*•●]{4}$/.test(line[i + 1]!.text) &&
        /^\d{4}$/.test(line[i + 2]!.text)
      )
        return true;
    }
  }
  return false;
}

/** The boxes to paint for one run: every digit except the last four. A word that holds the boundary is covered by proportion, rounded up. */
export function boxesToCover(run: NumberRun): Box[] {
  let toCover = run.digits - KEEP_DIGITS;
  const out: Box[] = [];
  for (const w of run.tokens) {
    if (toCover <= 0) break;
    const d = Math.max(1, digitsIn(w.text));
    const h = height(w.box);
    const padY = Math.max(4, Math.round(0.2 * h));
    const padX = Math.max(8, Math.round(0.25 * h));
    if (d <= toCover) {
      out.push({ x0: w.box.x0 - padX, y0: w.box.y0 - padY, x1: w.box.x1 + padX, y1: w.box.y1 + padY });
      toCover -= d;
    } else {
      const share = Math.min(1, toCover / d);
      const width = w.box.x1 - w.box.x0;
      // The characters of a word are not all as wide as the average, so one more glyph is covered.
      const glyph = width / Math.max(1, w.text.length);
      out.push({
        x0: w.box.x0 - padX,
        y0: w.box.y0 - padY,
        x1: Math.min(w.box.x1, w.box.x0 + width * share + glyph) + padX / 2,
        y1: w.box.y1 + padY,
      });
      toCover = 0;
    }
  }
  return out;
}

const centreInside = (b: Box, outer: Box): boolean => {
  const cx = (b.x0 + b.x1) / 2;
  return cx >= outer.x0 && cx <= outer.x1 && centreY(b) >= outer.y0 && centreY(b) <= outer.y1;
};

// ── QR codes ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function findQr(r: Raster): Box | null {
  const code = jsQR(new Uint8ClampedArray(r.data), r.width, r.height, { inversionAttempts: 'attemptBoth' });
  if (!code) return null;
  const xs = [
    code.location.topLeftCorner,
    code.location.topRightCorner,
    code.location.bottomLeftCorner,
    code.location.bottomRightCorner,
  ].map((p) => p.x);
  const ys = [
    code.location.topLeftCorner,
    code.location.topRightCorner,
    code.location.bottomLeftCorner,
    code.location.bottomRightCorner,
  ].map((p) => p.y);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const margin = 0.12 * Math.max(w, h);
  return {
    x0: Math.min(...xs) - margin,
    y0: Math.min(...ys) - margin,
    x1: Math.max(...xs) + margin,
    y1: Math.max(...ys) + margin,
  };
}

// ── the masking ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function maskAadhaarImage(
  bytes: Buffer,
  mime: AadhaarImageMimeType,
  engine: LocalOcrEngine,
): Promise<Buffer> {
  const raster = decode(bytes, mime);
  const readOnce = async (r: Raster): Promise<OcrWord[]> => {
    try {
      return await engine.words(asPng(r));
    } catch (err) {
      if (err instanceof AadhaarMaskingError) throw err;
      throw new AadhaarMaskingError('ENGINE_UNAVAILABLE');
    }
  };

  const words = await readOnce(raster);
  const runs = findNumberRuns(words);
  if (runs.length === 0 && !showsMaskedForm(words)) throw new AadhaarMaskingError('NUMBER_NOT_FOUND');

  const covered: Box[] = runs.flatMap(boxesToCover);
  for (const box of covered) paint(raster, box);
  for (let i = 0; i < 4; i++) {
    const qr = findQr(raster);
    if (!qr) break;
    paint(raster, qr);
    covered.push(qr);
  }

  // The result is what is stored, so the result is what is checked: encode, decode, read again.
  const output = encode(raster, mime);
  const check = decode(output, mime);
  if (findQr(check)) throw new AadhaarMaskingError('QR_NOT_MASKED');
  const again = await readOnce(check);
  if (findNumberRuns(again).length > 0) throw new AadhaarMaskingError('MASK_NOT_VERIFIED');
  for (const w of again) {
    if (digitsIn(w.text) >= 2 && covered.some((box) => centreInside(w.box, box)))
      throw new AadhaarMaskingError('MASK_NOT_VERIFIED');
  }
  return output;
}

/** The port the documents module uses. A refusal is a 422 whose first detail is AADHAAR_MASKING_FAILED. */
export function createAadhaarMaskingPort(engine: LocalOcrEngine): AadhaarMaskingPort {
  return {
    async mask(bytes, mimeType) {
      try {
        return await maskAadhaarImage(Buffer.from(bytes), mimeType, engine);
      } catch (err) {
        const reason: MaskFailure = err instanceof AadhaarMaskingError ? err.reason : 'NOT_AN_IMAGE';
        throw AppError.of('VALIDATION_ERROR', MESSAGES[reason], [
          { field: 'file', issue: 'AADHAAR_MASKING_FAILED', meta: { reason } },
        ]);
      }
    },
  };
}

// ── the real engine ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface TesseractEngine extends LocalOcrEngine {
  close(): Promise<void>;
}

/**
 * tesseract.js with its English data read from the installed package (no network). One worker, started on first use and kept; jobs run one at a
 * time. A worker that cannot start is ENGINE_UNAVAILABLE, and the next call tries again.
 */
export function createTesseractEngine(): TesseractEngine {
  type Worker = {
    recognize(
      image: Buffer,
      options: object,
      output: object,
    ): Promise<{
      data: {
        blocks?: Array<{
          paragraphs: Array<{ lines: Array<{ words: Array<{ text: string; bbox: Box }> }> }>;
        }> | null;
      };
    }>;
    terminate(): Promise<unknown>;
  };
  let starting: Promise<Worker> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const start = async (): Promise<Worker> => {
    const { createWorker } = await import('tesseract.js');
    const require = createRequire(import.meta.url);
    const langPath = path.join(
      path.dirname(require.resolve('@tesseract.js-data/eng/package.json')),
      '4.0.0_best_int',
    );
    return (await createWorker('eng', 1, {
      langPath,
      gzip: true,
      cacheMethod: 'none',
      logger: () => undefined,
    })) as unknown as Worker;
  };

  return {
    async words(image) {
      const run = queue.then(async () => {
        starting ??= start().catch((err) => {
          starting = null;
          throw err;
        });
        let worker: Worker;
        try {
          worker = await starting;
        } catch {
          throw new AadhaarMaskingError('ENGINE_UNAVAILABLE');
        }
        const result = await worker.recognize(image, {}, { blocks: true });
        const out: OcrWord[] = [];
        for (const block of result.data.blocks ?? []) {
          for (const paragraph of block.paragraphs) {
            for (const line of paragraph.lines) {
              for (const w of line.words)
                out.push({
                  text: w.text,
                  box: { x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 },
                });
            }
          }
        }
        return out;
      });
      queue = run.catch(() => undefined);
      return run;
    },
    async close() {
      const worker = starting ? await starting.catch(() => null) : null;
      starting = null;
      await worker?.terminate();
    },
  };
}

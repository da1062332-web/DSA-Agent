// Synthetic card images for tests of the Aadhaar masking (P4-07): digits and letters drawn from a 5x7 bitmap font onto a white card, as a PNG or
// a JPEG, with the box of every word known exactly. Nothing here is a real document: the numbers are invented, and no real person is shown.
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { LocalOcrEngine, OcrWord } from '../../src/modules/origination/applications/aadhaar-mask';

const FONT: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
};

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface DrawnWord {
  text: string;
  box: Box;
}
export interface Raster {
  width: number;
  height: number;
  /** RGBA, row by row. */
  data: Uint8Array;
}

const SCALE = 9;
const GLYPH_W = 5 * SCALE;
const GLYPH_H = 7 * SCALE;
const GAP = 2 * SCALE;
const WORD_GAP = 5 * SCALE;
const MARGIN = 60;

export function blank(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4).fill(255);
  return { width, height, data };
}

function fill(r: Raster, box: Box, value: number): void {
  for (let y = Math.max(0, box.y0); y < Math.min(r.height, box.y1); y++) {
    for (let x = Math.max(0, box.x0); x < Math.min(r.width, box.x1); x++) {
      const i = (y * r.width + x) * 4;
      r.data[i] = value;
      r.data[i + 1] = value;
      r.data[i + 2] = value;
      r.data[i + 3] = 255;
    }
  }
}

/** Draws each word of `lines` (an array of lines, each an array of words) on a white card. Returns the raster and the exact box of every word. */
export function drawLines(
  lines: string[][],
  opts: { width?: number } = {},
): { raster: Raster; words: DrawnWord[] } {
  const lineHeight = GLYPH_H + 4 * SCALE;
  const widest = Math.max(
    ...lines.map((words) => words.reduce((sum, w) => sum + w.length * (GLYPH_W + GAP) + WORD_GAP, 0)),
  );
  const raster = blank(opts.width ?? widest + 2 * MARGIN, lines.length * lineHeight + 2 * MARGIN);
  const words: DrawnWord[] = [];
  lines.forEach((line, row) => {
    let x = MARGIN;
    const y = MARGIN + row * lineHeight;
    for (const text of line) {
      const x0 = x;
      for (const ch of text) {
        const glyph = FONT[ch];
        if (glyph) {
          glyph.forEach((bits, gy) =>
            [...bits].forEach((bit, gx) => {
              if (bit === '1')
                fill(
                  raster,
                  {
                    x0: x + gx * SCALE,
                    y0: y + gy * SCALE,
                    x1: x + (gx + 1) * SCALE,
                    y1: y + (gy + 1) * SCALE,
                  },
                  0,
                );
            }),
          );
        }
        x += GLYPH_W + GAP;
      }
      words.push({ text, box: { x0, y0: y, x1: x - GAP, y1: y + GLYPH_H } });
      x += WORD_GAP;
    }
  });
  return { raster, words };
}

export function encodePng(r: Raster): Buffer {
  const png = new PNG({ width: r.width, height: r.height });
  png.data = Buffer.from(r.data);
  return PNG.sync.write(png);
}

export function encodeJpeg(r: Raster, quality = 95): Buffer {
  return Buffer.from(
    jpeg.encode({ width: r.width, height: r.height, data: Buffer.from(r.data) }, quality).data,
  );
}

export function decodeImage(bytes: Buffer): Raster {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const png = PNG.sync.read(bytes);
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  }
  const img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
  return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
}

/** True when every pixel of the box in this raster is black (or nearly: a JPEG is lossy). */
export function boxIsBlack(r: Raster, box: Box, threshold = 40): boolean {
  let dark = 0;
  let total = 0;
  for (let y = Math.max(0, box.y0); y < Math.min(r.height, box.y1); y++) {
    for (let x = Math.max(0, box.x0); x < Math.min(r.width, box.x1); x++) {
      total += 1;
      if (r.data[(y * r.width + x) * 4]! < threshold) dark += 1;
    }
  }
  return total > 0 && dark / total > 0.97;
}

/** True when the box still has the white of the card and the black of its glyphs (it was not painted over). */
export function boxHasWhite(r: Raster, box: Box): boolean {
  for (let y = Math.max(0, box.y0); y < Math.min(r.height, box.y1); y++) {
    for (let x = Math.max(0, box.x0); x < Math.min(r.width, box.x1); x++) {
      if (r.data[(y * r.width + x) * 4]! > 200) return true;
    }
  }
  return false;
}

/** The box of the k-th character (1-based) of a drawn word: every character is drawn on the same pitch. */
export const glyphBox = (word: DrawnWord, k: number): Box => ({
  x0: word.box.x0 + (k - 1) * (GLYPH_W + GAP),
  y0: word.box.y0,
  x1: word.box.x0 + (k - 1) * (GLYPH_W + GAP) + GLYPH_W,
  y1: word.box.y1,
});

/**
 * An engine that reads only what is not painted over, character by character: what painting does to a real engine. A word whose characters are
 * all painted is not read at all; a word that is partly painted is read as the characters still visible. `textOf` lets a test misread a word.
 */
export function readsWhatIsNotPainted(
  words: DrawnWord[],
  textOf: (w: DrawnWord) => string = (w) => w.text,
): LocalOcrEngine {
  return {
    async words(image) {
      const raster = decodeImage(image);
      const out: OcrWord[] = [];
      for (const w of words) {
        const text = textOf(w);
        const seen = [...text].map((_, i) => i + 1).filter((k) => boxHasWhite(raster, glyphBox(w, k)));
        if (seen.length === 0) continue;
        // A real engine reports the box of what it read, so a partly painted word is the box of its visible part.
        const first = glyphBox(w, seen[0]!);
        const last = glyphBox(w, seen[seen.length - 1]!);
        out.push({
          text: seen.map((k) => text[k - 1]).join(''),
          box: { x0: first.x0, y0: w.box.y0, x1: last.x1, y1: w.box.y1 },
        });
      }
      return out;
    },
  };
}

/** An engine that never stops reading what it saw first, whatever was painted: a mask that cannot be proved. */
export const stubborn = (words: DrawnWord[]): LocalOcrEngine => ({
  words: async () => words.map((w) => ({ text: w.text, box: w.box })),
});

/** An engine that finds nothing at all. */
export const blind: LocalOcrEngine = { words: async () => [] };

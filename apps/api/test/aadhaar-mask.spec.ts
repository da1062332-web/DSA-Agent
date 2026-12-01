// P4-07: the Aadhaar masking. An image is read by a LOCAL OCR engine, every digit but the last four of a long number is painted out, QR codes are
// painted out, and the result is read again. The logic is tested with a scripted engine that "reads" exactly the words that are not painted over
// (deterministic), and the real tesseract.js engine is tested on a synthetic card. The cards are drawn from a bitmap font with invented numbers.
import { AppError } from '@dsa/contracts';
import QRCode from 'qrcode';
import { afterAll, describe, expect, it } from 'vitest';
import {
  AadhaarMaskingError,
  boxesToCover,
  createAadhaarMaskingPort,
  createTesseractEngine,
  findNumberRuns,
  maskAadhaarImage,
  showsMaskedForm,
  type LocalOcrEngine,
  type OcrWord,
} from '../src/modules/origination/applications/aadhaar-mask';
import {
  blank,
  boxHasWhite,
  boxIsBlack,
  decodeImage,
  drawLines,
  encodeJpeg,
  encodePng,
  glyphBox as glyph,
  readsWhatIsNotPainted,
  stubborn,
  type DrawnWord,
  type Raster,
} from './support/synthetic-card';

const refusal = async (promise: Promise<unknown>): Promise<AadhaarMaskingError> => {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(AadhaarMaskingError);
    return err as AadhaarMaskingError;
  }
  throw new Error('expected the masking to be refused');
};

describe('P4-07 Aadhaar masking: finding the number by layout', () => {
  const w = (text: string, x0: number, y0 = 100): OcrWord => ({
    text,
    box: { x0, y0, x1: x0 + 200, y1: y0 + 60 },
  });

  it('TEST-DOC-020 a 12-digit number in three groups is one run, a misread group is still part of it, and short numbers are not runs', () => {
    expect(findNumberRuns([w('1234', 0), w('5678', 260), w('9012', 520)])).toHaveLength(1);
    // A misread character (a colon, a letter) does not hide the group: matching is by layout, not by value.
    const misread = findNumberRuns([w('1234', 0), w('3675', 260), w('981:', 520)]);
    expect(misread).toHaveLength(1);
    expect(misread[0]!.digits).toBe(11);
    // A different line, a far-away number, a four-digit year and ordinary words are not part of it.
    expect(findNumberRuns([w('1234', 0), w('5678', 260, 400), w('9012', 520, 700)])).toEqual([]);
    expect(findNumberRuns([w('2026', 0), w('Government', 260), w('of', 520)])).toEqual([]);
    expect(findNumberRuns([w('1234', 0), w('5678', 3000)])).toEqual([]);
    // A 16-digit virtual ID is one run of 16.
    expect(findNumberRuns([w('1234', 0), w('5678', 260), w('9012', 520), w('3456', 780)])[0]!.digits).toBe(
      16,
    );
  });

  it('TEST-DOC-021 every digit but the last four is covered: 8 of 12, 12 of 16, and a word on the boundary by proportion rounded up', () => {
    const run = (texts: string[]) => findNumberRuns(texts.map((t, i) => w(t, i * 260)))[0]!;
    expect(boxesToCover(run(['1234', '5678', '9012']))).toHaveLength(2);
    expect(boxesToCover(run(['1234', '5678', '9012', '3456']))).toHaveLength(3);
    // 12 digits in one word: the left two thirds and one glyph more; the right end stays outside.
    const single = run(['123456789012']);
    const [box] = boxesToCover(single);
    expect(box!.x0).toBeLessThan(0);
    expect(box!.x1).toBeGreaterThan(200 * (8 / 12));
    expect(box!.x1).toBeLessThan(200);
    // 4 + 8: the first word whole and half of the second.
    const mixed = boxesToCover(run(['1234', '56789012']));
    expect(mixed).toHaveLength(2);
    expect(mixed[1]!.x1).toBeLessThan(260 + 200);
  });

  it('TEST-DOC-022 the already-masked form is recognised only when it is read exactly', () => {
    expect(showsMaskedForm([w('XXXX', 0), w('XXXX', 260), w('3456', 520)])).toBe(true);
    expect(showsMaskedForm([w('xxxx', 0), w('****', 260), w('3456', 520)])).toBe(true);
    expect(showsMaskedForm([w('XXXX', 0), w('XXX', 260), w('3456', 520)])).toBe(false);
    expect(showsMaskedForm([w('XXXX', 0), w('XXXX', 260), w('34', 520)])).toBe(false);
    expect(showsMaskedForm([w('XXXX', 0), w('XXXX', 260), w('3456', 520, 400)])).toBe(false);
  });
});

describe('P4-07 Aadhaar masking: painting and proving', () => {
  it('TEST-DOC-023 a PNG card comes back with the first 8 digits black and the last 4 and the other lines untouched', async () => {
    const { raster, words } = drawLines([['ABCDEF'], ['1234', '5678', '9012'], ['ABC', 'DEF']]);
    const input = encodePng(raster);
    const out = await maskAadhaarImage(input, 'image/png', readsWhatIsNotPainted(words));
    const result = decodeImage(out);
    const [title, g1, g2, g3, a, b] = words as [
      DrawnWord,
      DrawnWord,
      DrawnWord,
      DrawnWord,
      DrawnWord,
      DrawnWord,
    ];
    expect(boxIsBlack(result, g1.box)).toBe(true);
    expect(boxIsBlack(result, g2.box)).toBe(true);
    expect(boxHasWhite(result, g3.box)).toBe(true);
    for (const other of [title, a, b]) expect(boxHasWhite(result, other.box), other.text).toBe(true);
    expect(out.equals(input)).toBe(false);
  });

  it('TEST-DOC-024 a JPEG card is masked the same way, and its embedded metadata is dropped', async () => {
    const { raster, words } = drawLines([['1234', '5678', '9012']]);
    const jpeg = encodeJpeg(raster);
    // An EXIF segment with a made-up marker, as a camera would write a location.
    const marker = Buffer.from('Exif\0\0SYNTHETIC-LOCATION-MARKER');
    const segment = Buffer.concat([
      Buffer.from([0xff, 0xe1]),
      Buffer.from([(marker.length + 2) >> 8, (marker.length + 2) & 255]),
      marker,
    ]);
    const withExif = Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
    expect(withExif.includes('SYNTHETIC-LOCATION-MARKER')).toBe(true);
    const out = await maskAadhaarImage(withExif, 'image/jpeg', readsWhatIsNotPainted(words));
    const result = decodeImage(out);
    expect(boxIsBlack(result, words[0]!.box)).toBe(true);
    expect(boxIsBlack(result, words[1]!.box)).toBe(true);
    expect(boxHasWhite(result, words[2]!.box)).toBe(true);
    expect(out.includes('SYNTHETIC-LOCATION-MARKER')).toBe(false);
    expect(out[0]).toBe(0xff);
    expect(out[1]).toBe(0xd8);
  });

  it('TEST-DOC-025 a 16-digit virtual ID loses its first 12 digits, and a 12-digit number in one word loses its first 8 and keeps its end', async () => {
    const vid = drawLines([['1234', '5678', '9012', '3456']]);
    const outVid = decodeImage(
      await maskAadhaarImage(encodePng(vid.raster), 'image/png', readsWhatIsNotPainted(vid.words)),
    );
    for (const g of vid.words.slice(0, 3)) expect(boxIsBlack(outVid, g.box), g.text).toBe(true);
    expect(boxHasWhite(outVid, vid.words[3]!.box)).toBe(true);

    const one = drawLines([['123456789012']]);
    const outOne = decodeImage(
      await maskAadhaarImage(encodePng(one.raster), 'image/png', readsWhatIsNotPainted(one.words)),
    );
    for (let k = 1; k <= 8; k++) expect(boxIsBlack(outOne, glyph(one.words[0]!, k)), `digit ${k}`).toBe(true);
    for (let k = 11; k <= 12; k++)
      expect(boxHasWhite(outOne, glyph(one.words[0]!, k)), `digit ${k}`).toBe(true);
  });

  it('TEST-DOC-026 a digit the engine misreads is still covered, because digits are found by layout and not by value', async () => {
    const { raster, words } = drawLines([['1234', '5678', '9012']]);
    const misread = ['1234', '3675', '981:'];
    const engine = readsWhatIsNotPainted(words, (word) => misread[words.indexOf(word)]!);
    const result = decodeImage(await maskAadhaarImage(encodePng(raster), 'image/png', engine));
    expect(boxIsBlack(result, words[0]!.box)).toBe(true);
    expect(boxIsBlack(result, words[1]!.box)).toBe(true);
  });

  it('TEST-DOC-027 a QR code is painted out too, and nothing is stored when it cannot be', async () => {
    const { raster: card, words } = drawLines([['1234', '5678', '9012']]);
    const sheet = blank(card.width, card.height + 380);
    sheet.data.set(card.data);
    const qrPng = await QRCode.toBuffer('SYNTHETIC-QR-PAYLOAD-0001', { type: 'png', width: 320, margin: 3 });
    const qr = decodeImage(qrPng);
    const at = { x: 80, y: card.height + 30 };
    for (let y = 0; y < qr.height; y++) {
      for (let x = 0; x < qr.width; x++) {
        const from = (y * qr.width + x) * 4;
        const to = ((at.y + y) * sheet.width + at.x + x) * 4;
        sheet.data.set(qr.data.subarray(from, from + 4), to);
      }
    }
    const input = encodePng(sheet);
    const out = await maskAadhaarImage(input, 'image/png', readsWhatIsNotPainted(words));
    const result = decodeImage(out);
    expect(boxIsBlack(result, { x0: at.x + 40, y0: at.y + 40, x1: at.x + 280, y1: at.y + 280 })).toBe(true);
    expect(boxIsBlack(result, words[0]!.box)).toBe(true);
  });

  it('TEST-DOC-028 a number that is still readable after painting is refused, and so is a card with no number at all', async () => {
    const { raster, words } = drawLines([['1234', '5678', '9012']]);
    const stuck = await refusal(maskAadhaarImage(encodePng(raster), 'image/png', stubborn(words)));
    expect(stuck.reason).toBe('MASK_NOT_VERIFIED');
    const none = drawLines([['ABC', 'DEF', 'ABC']]);
    const missing = await refusal(
      maskAadhaarImage(encodePng(none.raster), 'image/png', readsWhatIsNotPainted(none.words)),
    );
    expect(missing.reason).toBe('NUMBER_NOT_FOUND');
  });

  it('TEST-DOC-029 a card that already shows XXXX XXXX and four digits is accepted, and nothing but the QR code is changed', async () => {
    const { raster, words } = drawLines([['XXXX', 'XXXX', '3456']]);
    const out = await maskAadhaarImage(encodePng(raster), 'image/png', readsWhatIsNotPainted(words));
    const result = decodeImage(out);
    for (const word of words) expect(boxHasWhite(result, word.box), word.text).toBe(true);
    expect(result.width).toBe(raster.width);
  });

  it('TEST-DOC-030 bytes that are not a picture, an unavailable engine and a failing engine are refused with a reason', async () => {
    const engine = readsWhatIsNotPainted([]);
    expect((await refusal(maskAadhaarImage(Buffer.from('not a picture'), 'image/png', engine))).reason).toBe(
      'NOT_AN_IMAGE',
    );
    expect(
      (await refusal(maskAadhaarImage(Buffer.from([0xff, 0xd8, 0x00, 0x01]), 'image/jpeg', engine))).reason,
    ).toBe('NOT_AN_IMAGE');
    const png = encodePng(drawLines([['1234', '5678', '9012']]).raster);
    const broken: LocalOcrEngine = {
      async words() {
        throw new Error('worker crashed: 123456789012');
      },
    };
    expect((await refusal(maskAadhaarImage(png, 'image/png', broken))).reason).toBe('ENGINE_UNAVAILABLE');
    const down: LocalOcrEngine = {
      async words() {
        throw new AadhaarMaskingError('ENGINE_UNAVAILABLE');
      },
    };
    expect((await refusal(maskAadhaarImage(png, 'image/png', down))).reason).toBe('ENGINE_UNAVAILABLE');
  });

  it('TEST-DOC-031 the port turns a refusal into a 422 AADHAAR_MASKING_FAILED that holds no digits, and hands back only the masked bytes on success', async () => {
    const { raster, words } = drawLines([['1234', '5678', '9012']]);
    const port = createAadhaarMaskingPort(readsWhatIsNotPainted(words));
    const bytes = await port.mask(encodePng(raster), 'image/png');
    expect(boxIsBlack(decodeImage(Buffer.from(bytes)), words[0]!.box)).toBe(true);
    const failing = createAadhaarMaskingPort({
      async words() {
        throw new Error('boom 123456789012');
      },
    });
    const err = await failing.mask(encodePng(raster), 'image/png').then(
      () => null,
      (e: unknown) => e as AppError,
    );
    expect(err).toBeInstanceOf(AppError);
    expect(err!.code).toBe('VALIDATION_ERROR');
    expect(err!.httpStatus).toBe(422);
    expect(err!.details[0]).toMatchObject({
      field: 'file',
      issue: 'AADHAAR_MASKING_FAILED',
      meta: { reason: 'ENGINE_UNAVAILABLE' },
    });
    expect(JSON.stringify(err!.details) + err!.message).not.toMatch(/\d{4}/);
  });
});

describe('P4-07 Aadhaar masking with the real local engine (tesseract.js, English data packaged, no network)', () => {
  const engine = createTesseractEngine();
  afterAll(async () => {
    await engine.close();
  });

  it('TEST-DOC-032 a synthetic card read by the real engine comes back with its first two groups painted out, as a PNG and as a JPEG', async () => {
    const { raster, words } = drawLines([['ABCDE'], ['1234', '5678', '9012'], ['XXXX', 'XXXX', '3456']]);
    for (const [mime, bytes] of [
      ['image/png', encodePng(raster)],
      ['image/jpeg', encodeJpeg(raster)],
    ] as const) {
      const out = await maskAadhaarImage(bytes, mime, engine);
      const result: Raster = decodeImage(out);
      expect(boxIsBlack(result, words[1]!.box), `${mime} group 1`).toBe(true);
      expect(boxIsBlack(result, words[2]!.box), `${mime} group 2`).toBe(true);
      expect(boxHasWhite(result, words[3]!.box), `${mime} group 3`).toBe(true);
      // The card the engine is given again has no number left to read.
      const again = await engine.words(Buffer.from(out));
      expect(findNumberRuns(again)).toEqual([]);
    }
  }, 120_000);

  it('TEST-DOC-033 a card with no number the engine can read is refused by the real engine, and nothing comes back', async () => {
    const { raster } = drawLines([['ABCDEF'], ['ABC', 'DEF']]);
    const port = createAadhaarMaskingPort(engine);
    const err = await port.mask(encodePng(raster), 'image/png').then(
      () => null,
      (e: unknown) => e as AppError,
    );
    expect(err?.details[0]).toMatchObject({
      issue: 'AADHAAR_MASKING_FAILED',
      meta: { reason: 'NUMBER_NOT_FOUND' },
    });
  }, 120_000);
});

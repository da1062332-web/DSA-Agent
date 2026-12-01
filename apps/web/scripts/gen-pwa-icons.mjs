// P3-02 PWA icons (owner: Dipanshu). Draws the favicon.svg bank mark (32×32 units) as PNGs at the sizes an installable web app needs,
// with no image library: each pixel is 4×4 supersampled against the same shapes. Run from the repo root after changing the mark:
//   node apps/web/scripts/gen-pwa-icons.mjs
// Writes apps/web/public/icons/{icon-192,icon-512,icon-maskable-512,apple-touch-icon}.png.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/icons');
const BLUE = [0x19, 0x76, 0xd2];
const WHITE = [0xff, 0xff, 0xff];

// favicon.svg, in its 32-unit space: the roof, three columns and the base.
const roof = [
  [16, 6],
  [6, 11],
  [6, 14],
  [26, 14],
  [26, 11],
];
const rects = [
  [8, 16, 3, 7],
  [14.5, 16, 3, 7],
  [21, 16, 3, 7],
  [5, 25, 22, 2],
];

function inPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inRect = (x, y, [rx, ry, w, h]) => x >= rx && x <= rx + w && y >= ry && y <= ry + h;
function inRoundRect(x, y, size, r) {
  const cx = Math.min(Math.max(x, r), size - r);
  const cy = Math.min(Math.max(y, r), size - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
const isMark = (u, v) => inPolygon(u, v, roof) || rects.some((r) => inRect(u, v, r));

/** RGBA pixels. `rounded`: the favicon's rounded square on a transparent field. Otherwise full bleed, mark scaled by `markScale`. */
function draw(size, { rounded, markScale }) {
  const px = Buffer.alloc(size * size * 4);
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0;
      let mark = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const fx = x + (sx + 0.5) / S;
          const fy = y + (sy + 0.5) / S;
          if (rounded ? inRoundRect(fx, fy, size, size / 4) : true) bg++;
          // Map to the 32-unit space, scaled about the centre.
          const u = 16 + ((fx / size) * 32 - 16) / markScale;
          const v = 16 + ((fy / size) * 32 - 16) / markScale;
          if (isMark(u, v)) mark++;
        }
      }
      const a = bg / (S * S);
      const m = Math.min(mark, bg) / Math.max(bg, 1);
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(BLUE[c] * (1 - m) + WHITE[c] * m);
      px[i + 3] = Math.round(a * 255);
    }
  }
  return px;
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
const icons = [
  ['icon-192.png', 192, { rounded: true, markScale: 1 }],
  ['icon-512.png', 512, { rounded: true, markScale: 1 }],
  // Maskable: full bleed, the mark inside the central 80% safe zone.
  ['icon-maskable-512.png', 512, { rounded: false, markScale: 0.75 }],
  // iOS rounds the corners itself and shows transparency as black, so full bleed.
  ['apple-touch-icon.png', 180, { rounded: false, markScale: 0.85 }],
];
for (const [name, size, opts] of icons) {
  writeFileSync(path.join(OUT, name), png(size, draw(size, opts)));
  console.log(`wrote public/icons/${name} (${size}×${size})`);
}

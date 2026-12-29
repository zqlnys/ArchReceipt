'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { crc32 } = require('../src/archives.js');
const root = path.resolve(__dirname, '..'),
  dest = path.join(root, 'dist/extension');
fs.mkdirSync(dest, { recursive: true });
fs.cpSync(path.join(root, 'extension'), dest, { recursive: true });
fs.cpSync(path.join(root, 'src'), path.join(dest, 'src'), { recursive: true });
fs.copyFileSync(path.join(root, 'index.html'), path.join(dest, 'index.html'));
// Rasterize the project's blue receipt mark for Chrome's PNG-only icon slots.
function uint(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(key, value) {
  const bytes = Buffer.concat([Buffer.from(key), value]);
  return Buffer.concat([uint(value.length), bytes, uint(crc32(bytes))]);
}
function draw(w) {
  const pixels = Buffer.alloc(w * (1 + w * 4));
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const i = y * (w * 4 + 1) + 1 + x * 4,
        u = ((x + 0.5) * 32) / w,
        v = ((y + 0.5) * 32) / w;
      const paper = u > 7 && u < 25 && v >= 5 && v < 27 - Math.abs(4.5 - ((u - 7) % 9)) * 0.62;
      const mark =
        (u >= 9.7 && u <= 15.8 && Math.abs(v - u - 3.5) < 1.9) ||
        (u >= 14.4 && u <= 22.3 && Math.abs(v + u - 33.5) < 2.1);
      const alpha =
        Math.hypot(Math.max(0, Math.abs(u - 16) - 9), Math.max(0, Math.abs(v - 16) - 9)) <= 7 ? 255 : 0;
      pixels.set(paper && !mark ? [255, 255, 255, alpha] : [22, 67, 230, alpha], i);
    }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', Buffer.concat([uint(w), uint(w), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', zlib.deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
for (const w of [16, 32, 48, 128]) fs.writeFileSync(path.join(dest, 'icon-' + w + '.png'), draw(w));
console.log('Built dist/extension');

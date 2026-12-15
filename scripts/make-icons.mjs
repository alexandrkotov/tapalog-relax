// Temporary "Moon and wave" app icon (agreed concept, no approved artwork yet).
// Draws the same geometry as public/icon.svg into PNGs without dependencies.
// Replace public/icon*.png, apple-touch-icon.png and icon.svg when the final
// artwork arrives; nothing else references the drawing.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG_TOP = [0x15, 0x2c, 0x45], BG_BOTTOM = [0x07, 0x12, 0x1c];
const MOON = [0xff, 0xe6, 0xbb], WATER = [0x2d, 0x60, 0x72], CREST = [0xa2, 0xe0, 0xd8];

// Geometry in a 0…100 box (same numbers as icon.svg).
const wave = x => 66 + 5 * Math.sin((x - 10) / 100 * 2 * Math.PI * 1.25);
function color(x, y) {
  let c = BG_TOP.map((v, i) => v + (BG_BOTTOM[i] - v) * (y / 100));
  // Crescent: disc at (58,36) r=20 minus disc at (66,30) r=17.
  const inMoon = (x - 58) ** 2 + (y - 36) ** 2 <= 400 && (x - 66) ** 2 + (y - 30) ** 2 > 289;
  if (inMoon) c = MOON;
  const w = wave(x);
  if (y >= w) c = WATER;
  if (Math.abs(y - w) <= 1.8) c = CREST;
  const w2 = 80 + 3.5 * Math.sin((x + 15) / 100 * 2 * Math.PI * 1.5);
  if (Math.abs(y - w2) <= 1.3 && x > 18 && x < 82) c = CREST;
  return c;
}

function png(size) {
  const ss = 4, row = size * 4 + 1, raw = Buffer.alloc(row * size);
  for (let py = 0; py < size; py++) {
    raw[py * row] = 0;
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = color((px + (sx + 0.5) / ss) / size * 100, (py + (sy + 0.5) / ss) / size * 100);
        for (let i = 0; i < 3; i++) acc[i] += c[i];
      }
      const o = py * row + 1 + px * 4;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(acc[i] / (ss * ss));
      raw[o + 3] = 255;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

let path = 'M0 100';
for (let x = 0; x <= 100; x += 2) path += ` L${x} ${wave(x).toFixed(2)}`;
path += ' L100 100Z';
let crest = '';
for (let x = 0; x <= 100; x += 2) crest += (x ? ' L' : 'M') + `${x} ${wave(x).toFixed(2)}`;
let crest2 = '';
for (let x = 20; x <= 80; x += 2) crest2 += (x > 20 ? ' L' : 'M') + `${x} ${(80 + 3.5 * Math.sin((x + 15) / 100 * 2 * Math.PI * 1.5)).toFixed(2)}`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<!-- Temporary "Moon and wave" icon. Replace with approved artwork. -->
<defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="#152c45"/><stop offset="1" stop-color="#07121c"/></linearGradient>
<mask id="crescent"><circle cx="58" cy="36" r="20" fill="#fff"/><circle cx="66" cy="30" r="17" fill="#000"/></mask></defs>
<rect width="100" height="100" fill="url(#bg)"/>
<rect width="100" height="100" fill="#ffe6bb" mask="url(#crescent)"/>
<path d="${path}" fill="#2d6072"/>
<path d="${crest}" fill="none" stroke="#a2e0d8" stroke-width="3.6"/>
<path d="${crest2}" fill="none" stroke="#a2e0d8" stroke-width="2.6"/>
</svg>
`;

writeFileSync('public/icon.svg', svg);
for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) writeFileSync('public/' + name, png(size));
console.log('icons written');

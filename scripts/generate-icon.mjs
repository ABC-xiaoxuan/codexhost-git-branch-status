import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const outPath = join(rootDir, "assets", "icon.png");

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToRoundedRect(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const size = 128;
const raw = Buffer.alloc(size * (1 + size * 4));

for (let y = 0; y < size; y++) {
  const rowOffset = y * (1 + size * 4);
  raw[rowOffset] = 0;
  for (let x = 0; x < size; x++) {
    const px = x + 0.5;
    const py = y + 0.5;
    const bgDist = distToRoundedRect(px, py, 64, 64, 58, 58, 24);
    const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist));

    // Warm charcoal-slate badge background with subtle vertical gradient.
    const grad = y / size;
    let r = Math.round(30 + grad * 12);
    let g = Math.round(41 + grad * 14);
    let b = Math.round(59 + grad * 18);
    let a = bgAlpha;

    // Git branch glyph: vertical trunk (42, 34 -> 42, 94), fork curve/branch (86, 40 -> 86, 56 -> 42, 72)
    // plus 3 crisp node circles.
    const trunk = distToSegment(px, py, 42, 36, 42, 92) - 4.5;
    const rightStem = distToSegment(px, py, 86, 38, 86, 54) - 4.5;
    const mergeDiag = distToSegment(px, py, 86, 54, 42, 74) - 4.5;
    const strokeDist = Math.min(trunk, rightStem, mergeDiag);

    const c1 = Math.hypot(px - 42, py - 34);
    const c2 = Math.hypot(px - 42, py - 94);
    const c3 = Math.hypot(px - 86, py - 38);
    const ringDist = Math.min(Math.abs(c1 - 9.5), Math.abs(c2 - 9.5), Math.abs(c3 - 9.5)) - 4.0;
    const holeDist = Math.min(c1 - 5.5, c2 - 5.5, c3 - 5.5);

    const glyphDist = Math.min(ringDist, Math.max(strokeDist, -holeDist));
    const glyphAlpha = Math.max(0, Math.min(1, 0.5 - glyphDist));

    if (glyphAlpha > 0 && bgAlpha > 0) {
      // Crisp coral-orange Git accent on the branch node & white trunk.
      const accentWeight = c3 < 15 ? 1 : 0;
      const fgR = accentWeight ? 249 : 248;
      const fgG = accentWeight ? 115 : 250;
      const fgB = accentWeight ? 22 : 252;
      r = Math.round(r * (1 - glyphAlpha) + fgR * glyphAlpha);
      g = Math.round(g * (1 - glyphAlpha) + fgG * glyphAlpha);
      b = Math.round(b * (1 - glyphAlpha) + fgB * glyphAlpha);
    }

    const idx = rowOffset + 1 + x * 4;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = Math.round(a * 255);
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk("IHDR", ihdr),
  pngChunk("IDAT", deflateSync(raw, { level: 9 })),
  pngChunk("IEND", Buffer.alloc(0)),
]);

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, png);
console.log(`Wrote ${outPath} (${png.length} bytes)`);

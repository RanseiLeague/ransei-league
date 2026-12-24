// Test helpers: ROM discovery and an independent PNG decoder (Node's zlib, not our deflate).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The *.nds in _rom/ (or the project root, for older checkouts) with this header revision byte; null when absent. With several (dump forms of one revision), the first by name. */
export function findRomRevision(revision: number): string | null {
  for (const dir of [path.join(ROOT, '_rom'), ROOT]) {
    if (!fs.existsSync(dir)) continue;
    const found = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.nds')).map((f) => path.join(dir, f)).filter((p) => {
      const b = Buffer.alloc(1), fd = fs.openSync(p, 'r');
      try { return fs.readSync(fd, b, 0, 1, 0x1e) === 1 && b[0] === revision; } finally { fs.closeSync(fd); }
    });
    if (found.length) return found.sort()[0];
  }
  return null;
}

/** All *.nds in _rom/ with this header revision byte. */
export function romsOfRevision(revision: number): string[] {
  const dir = path.join(ROOT, '_rom');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.nds')).map((f) => path.join(dir, f)).filter((p) => fs.readFileSync(p)[0x1e] === revision).sort();
}

/** CONQUEST_ROM, else the Rev 1 ROM (the reference for the golden tests), else Rev 0; null when absent. */
export function findRom(): string | null {
  const env = process.env.CONQUEST_ROM;
  if (env) return fs.existsSync(env) ? env : null;
  return findRomRevision(1) ?? findRomRevision(0);
}

export interface Decoded { w: number; h: number; rgba: Uint8Array }

export function decodePng(buf: Uint8Array): Decoded {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let o = 8, w = 0, h = 0, depth = 0, ct = 0;
  const idat: Buffer[] = [];
  let plte: Buffer | null = null, trns: Buffer | null = null;
  while (o < b.length) {
    const len = b.readUInt32BE(o), type = b.toString('latin1', o + 4, o + 8), data = b.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ct = data[9]; if (data[12] !== 0) throw new Error('interlaced'); }
    else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  if (depth !== 8) throw new Error('unsupported bit depth ' + depth);
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : ct === 3 ? 1 : 0;
  if (!bpp) throw new Error('unsupported colour type ' + ct);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const up = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let r: number;
      if (f === 0) r = v;
      else if (f === 1) r = v + a;
      else if (f === 2) r = v + up;
      else if (f === 3) r = v + ((a + up) >> 1);
      else { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c); }
      px[y * stride + x] = r & 255;
    }
  }
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (ct === 6) { for (let k = 0; k < 4; k++) rgba[i * 4 + k] = px[i * 4 + k]; }
    else if (ct === 2) { for (let k = 0; k < 3; k++) rgba[i * 4 + k] = px[i * 3 + k]; rgba[i * 4 + 3] = 255; }
    else { const p = px[i]; for (let k = 0; k < 3; k++) rgba[i * 4 + k] = plte![p * 3 + k]; rgba[i * 4 + 3] = trns && p < trns.length ? trns[p] : 255; }
  }
  return { w, h, rgba };
}

export function walkDir(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...walkDir(path.join(dir, e.name), prefix + e.name + '/'));
    else out.push(prefix + e.name);
  }
  return out;
}

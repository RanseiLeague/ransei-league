// Deterministic PNG encoder. Browsers and Node ship different zlib builds whose output differs, so
// we implement our own small deflate (LZ77 hash chains + fixed Huffman codes). The same pixels
// therefore always give the same bytes on every platform, which the data pack hash relies on.
import { adler32, crc32 } from './crc.ts';

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

class BitWriter {
  buf: Uint8Array;
  n = 0;
  acc = 0;
  nb = 0;
  constructor(cap: number) { this.buf = new Uint8Array(cap); }
  private ensure(extra: number): void {
    if (this.n + extra > this.buf.length) {
      const nb = new Uint8Array(Math.max(this.buf.length * 2, this.n + extra));
      nb.set(this.buf.subarray(0, this.n));
      this.buf = nb;
    }
  }
  /** Write `count` (<=16) bits, LSB first. */
  bits(v: number, count: number): void {
    this.acc |= v << this.nb;
    this.nb += count;
    this.ensure(4);
    while (this.nb >= 8) { this.buf[this.n++] = this.acc & 0xff; this.acc >>>= 8; this.nb -= 8; }
  }
  /** Huffman codes go MSB first. */
  huff(code: number, len: number): void {
    let r = 0;
    for (let i = 0; i < len; i++) r |= ((code >> i) & 1) << (len - 1 - i);
    this.bits(r, len);
  }
  finish(): Uint8Array {
    if (this.nb > 0) { this.ensure(1); this.buf[this.n++] = this.acc & 0xff; this.acc = 0; this.nb = 0; }
    return this.buf.subarray(0, this.n);
  }
}

function fixedLit(w: BitWriter, sym: number): void {
  if (sym < 144) w.huff(0x30 + sym, 8);
  else if (sym < 256) w.huff(0x190 + sym - 144, 9);
  else if (sym < 280) w.huff(sym - 256, 7);
  else w.huff(0xc0 + sym - 280, 8);
}

/** Raw deflate, one fixed-Huffman block. */
export function deflateRaw(data: Uint8Array): Uint8Array {
  const w = new BitWriter(Math.max(64, data.length >> 1));
  w.bits(1, 1); // BFINAL
  w.bits(1, 2); // BTYPE = 01 fixed
  const n = data.length;
  const HBITS = 15;
  const head = new Int32Array(1 << HBITS).fill(-1);
  const prev = new Int32Array(Math.max(n, 1));
  const MAX_CHAIN = 48, WINDOW = 32768;
  const hash = (i: number): number => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & ((1 << HBITS) - 1);
  const insert = (i: number): void => {
    if (i + 2 < n) { const h = hash(i); prev[i] = head[h]; head[h] = i; }
  };
  let i = 0;
  while (i < n) {
    let bestLen = 0, bestDist = 0;
    if (i + 2 < n) {
      let cand = head[hash(i)];
      let chain = MAX_CHAIN;
      const maxLen = Math.min(258, n - i);
      while (cand >= 0 && i - cand <= WINDOW && chain-- > 0) {
        let l = 0;
        while (l < maxLen && data[cand + l] === data[i + l]) l++;
        if (l > bestLen) { bestLen = l; bestDist = i - cand; if (l === maxLen) break; }
        cand = prev[cand];
      }
    }
    if (bestLen >= 3) {
      let lc = 28;
      while (LEN_BASE[lc] > bestLen) lc--;
      fixedLit(w, 257 + lc);
      if (LEN_EXTRA[lc]) w.bits(bestLen - LEN_BASE[lc], LEN_EXTRA[lc]);
      let dc = 29;
      while (DIST_BASE[dc] > bestDist) dc--;
      w.huff(dc, 5);
      if (DIST_EXTRA[dc]) w.bits(bestDist - DIST_BASE[dc], DIST_EXTRA[dc]);
      for (let k = 0; k < bestLen; k++) insert(i + k);
      i += bestLen;
    } else {
      fixedLit(w, data[i]);
      insert(i);
      i++;
    }
  }
  fixedLit(w, 256);
  return w.finish();
}

export function zlibDeflate(data: Uint8Array): Uint8Array {
  const raw = deflateRaw(data);
  const out = new Uint8Array(raw.length + 6);
  out[0] = 0x78; out[1] = 0x9c;
  out.set(raw, 2);
  const a = adler32(data);
  out[out.length - 4] = a >>> 24; out[out.length - 3] = (a >>> 16) & 255; out[out.length - 2] = (a >>> 8) & 255; out[out.length - 1] = a & 255;
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Heuristic per-row filter choice among None / Sub / Up (lowest sum of absolute signed values). */
function filterRows(px: Uint8Array, w: number, h: number, bpp: number, tryFilters: boolean): Uint8Array {
  const rowLen = w * bpp;
  const out = new Uint8Array((rowLen + 1) * h);
  const sub = new Uint8Array(rowLen), up = new Uint8Array(rowLen);
  const cost = (r: Uint8Array): number => {
    let s = 0;
    for (let i = 0; i < r.length; i++) s += r[i] < 128 ? r[i] : 256 - r[i];
    return s;
  };
  for (let y = 0; y < h; y++) {
    const row = px.subarray(y * rowLen, (y + 1) * rowLen);
    let best = 0, bestCost = tryFilters ? cost(row) : 0, chosen = row;
    if (tryFilters) {
      for (let i = 0; i < rowLen; i++) sub[i] = (row[i] - (i >= bpp ? row[i - bpp] : 0)) & 255;
      const cs = cost(sub);
      if (cs < bestCost) { best = 1; bestCost = cs; chosen = sub; }
      if (y > 0) {
        const prevRow = px.subarray((y - 1) * rowLen, y * rowLen);
        for (let i = 0; i < rowLen; i++) up[i] = (row[i] - prevRow[i]) & 255;
        const cu = cost(up);
        if (cu < bestCost) { best = 2; bestCost = cu; chosen = up; }
      }
    }
    out[y * (rowLen + 1)] = best;
    out.set(chosen, y * (rowLen + 1) + 1);
  }
  return out;
}

const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

/** Encode RGBA (w*h*4 bytes). Uses an 8-bit palette when there are <= 256 distinct RGBA values. */
export function encodePng(rgba: Uint8Array, w: number, h: number): Uint8Array {
  if (rgba.length !== w * h * 4) throw new Error('encodePng: size mismatch');
  const map = new Map<number, number>();
  const palette: number[] = [];
  const idx = new Uint8Array(w * h);
  let indexed = true;
  for (let i = 0; i < w * h; i++) {
    const k = ((rgba[i * 4] << 24) | (rgba[i * 4 + 1] << 16) | (rgba[i * 4 + 2] << 8) | rgba[i * 4 + 3]) >>> 0;
    let v = map.get(k);
    if (v === undefined) {
      if (palette.length >= 256) { indexed = false; break; }
      v = palette.length;
      map.set(k, v);
      palette.push(k);
    }
    idx[i] = v;
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = indexed ? 3 : 6;
  const parts: Uint8Array[] = [SIGNATURE, chunk('IHDR', ihdr)];
  let filtered: Uint8Array;
  if (indexed) {
    const plte = new Uint8Array(palette.length * 3);
    const trns = new Uint8Array(palette.length);
    let lastNonOpaque = -1;
    palette.forEach((k, i) => {
      plte[i * 3] = k >>> 24; plte[i * 3 + 1] = (k >>> 16) & 255; plte[i * 3 + 2] = (k >>> 8) & 255;
      trns[i] = k & 255;
      if ((k & 255) !== 255) lastNonOpaque = i;
    });
    parts.push(chunk('PLTE', plte));
    if (lastNonOpaque >= 0) parts.push(chunk('tRNS', trns.subarray(0, lastNonOpaque + 1)));
    filtered = filterRows(idx, w, h, 1, false);
  } else {
    filtered = filterRows(rgba, w, h, 4, true);
  }
  parts.push(chunk('IDAT', zlibDeflate(filtered)));
  parts.push(chunk('IEND', new Uint8Array(0)));
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

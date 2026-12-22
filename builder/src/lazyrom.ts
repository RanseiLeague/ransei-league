// Lazy ROM reading for low-memory browsers (phones). The page never holds the 268 MB file: it reads from a `File` in chunks.
//   1. identifyRomSource: header check + streamed SHA-1 (a few MB in memory at a time).
//   2. compactRom: copies the header area, the file tables, the overlays and every NitroFS file except the big ones the
//      builder never reads (sound archive `snd/`, `movie/`) into one small image whose FAT is rewritten to the new offsets.
//      The builder (buildPack with { skipValidation, info }) runs on that image; its output is byte-identical (test: lazyrom.test.ts).
// Peak memory = the compact image (about 95 MB, was 268 MB) + one chunk, instead of the whole file.
import { u32 } from './bytes.ts';
import { listFiles } from './nitrofs.ts';
import { identifyWith } from './rom.ts';
import { sdatKeepLength } from './sound.ts';
import type { RomInfo } from './rom.ts';

/** Random-access byte source: a File in the browser (File.slice), a Uint8Array in tests. */
export interface RomSource { size: number; read(offset: number, length: number): Promise<Uint8Array> }

export function sourceFromFile(file: Blob): RomSource {
  return { size: file.size, async read(o, n) { return new Uint8Array(await file.slice(o, o + n).arrayBuffer()); } };
}
export function sourceFromBytes(b: Uint8Array): RomSource {
  return { size: b.length, async read(o, n) { return b.subarray(o, o + n); } };
}

/** Directories of the NitroFS the builder never reads (measured: builder/test/lazyrom.test.ts checks the output stays identical). */
export const SKIP_DIRS: readonly string[] = ['movie/'];
/** The sound archive is kept but cut after its last non-stream file (the 3 streams, 33.9 MB, are at its end and are not used by the sound pack). */
const TRIM_SDAT = 'snd/PSL.sdat';

const CHUNK = 4 << 20;

// ---- streaming SHA-1 (WebCrypto digest() cannot take chunks) ---------------------------------------------------------------------------
class Sha1 {
  private h = new Int32Array([0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476, 0xc3d2e1f0 | 0]);
  private w = new Int32Array(80);
  private buf = new Uint8Array(64);
  private fill = 0;
  private total = 0;
  private block(b: Uint8Array, o: number): void {
    const w = this.w, h = this.h;
    for (let i = 0; i < 16; i++, o += 4) w[i] = (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let a = h[0], bb = h[1], c = h[2], d = h[3], e = h[4];
    for (let i = 0; i < 80; i++) {
      let f: number, k: number;
      if (i < 20) { f = (bb & c) | (~bb & d); k = 0x5a827999; }
      else if (i < 40) { f = bb ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (bb & c) | (bb & d) | (c & d); k = 0x8f1bbcdc | 0; }
      else { f = bb ^ c ^ d; k = 0xca62c1d6 | 0; }
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) | 0;
      e = d; d = c; c = (bb << 30) | (bb >>> 2); bb = a; a = t;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + bb) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0; h[4] = (h[4] + e) | 0;
  }
  update(d: Uint8Array): void {
    this.total += d.length;
    let i = 0;
    if (this.fill) {
      while (i < d.length && this.fill < 64) this.buf[this.fill++] = d[i++];
      if (this.fill < 64) return;
      this.block(this.buf, 0); this.fill = 0;
    }
    for (; i + 64 <= d.length; i += 64) this.block(d, i);
    while (i < d.length) this.buf[this.fill++] = d[i++];
  }
  hex(): string {
    const bits = this.total * 8, pad = new Uint8Array(1 + ((55 - this.total % 64) + 64) % 64 + 8);
    pad[0] = 0x80;
    const hi = Math.floor(bits / 4294967296), lo = bits >>> 0;
    const n = pad.length;
    pad[n - 8] = hi >>> 24; pad[n - 7] = hi >>> 16; pad[n - 6] = hi >>> 8; pad[n - 5] = hi; pad[n - 4] = lo >>> 24; pad[n - 3] = lo >>> 16; pad[n - 2] = lo >>> 8; pad[n - 1] = lo;
    this.update(pad);
    return [...this.h].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
}

/** SHA-1 (hex) of the first `len` bytes of a source, streamed in 4 MB chunks. */
export async function sha1Stream(src: RomSource, len: number, onChunk?: (done: number) => void): Promise<string> {
  const s = new Sha1();
  for (let o = 0; o < len; o += CHUNK) {
    s.update(await src.read(o, Math.min(CHUNK, len - o)));
    onChunk?.(Math.min(len, o + CHUNK));
  }
  return s.hex();
}

/** identifyRom for a source: same checks and messages, never holds the file. */
export async function identifyRomSource(src: RomSource, onHash?: (done: number, total: number) => void): Promise<RomInfo> {
  const head = await src.read(0, Math.min(src.size, 0x400));
  return identifyWith(head, src.size, (len) => sha1Stream(src, len, (d) => onHash?.(d, len)));
}

/** The compact image: a valid NDS layout (header, ARM9/ARM7, overlays, FNT, FAT) with the skipped files turned into empty FAT entries. */
export async function compactRom(src: RomSource, skipDirs: readonly string[] = SKIP_DIRS, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
  const headLen = 0x200;
  const head = await src.read(0, headLen);
  const fatOff = u32(head, 0x48), fatSize = u32(head, 0x4c), fntOff = u32(head, 0x40), fntSize = u32(head, 0x44);
  const fatEnd = fatOff + fatSize, fntEnd = fntOff + fntSize;
  if (fatSize % 8 || fatEnd > src.size || fntEnd > src.size || fatSize > 1 << 20 || fntSize > 4 << 20) throw new Error('This file has a damaged file table.');
  const tablesEnd = Math.max(fatEnd, fntEnd, headLen);
  // the low area (header, ARM9, overlays, ARM7, FNT, FAT, banner) is copied as it is; it ends where the first later FAT file starts
  const tab = new Uint8Array(tablesEnd);
  for (let o = 0; o < tablesEnd; o += CHUNK) tab.set(await src.read(o, Math.min(CHUNK, tablesEnd - o)), o);
  let lowEnd = Math.min(src.size, tablesEnd + (4 << 20));
  for (let i = 0; i < fatSize / 8; i++) { const s = u32(tab, fatOff + i * 8), e = u32(tab, fatOff + i * 8 + 4); if (e > s && s >= tablesEnd && s < lowEnd) lowEnd = s; }
  const lo = new Uint8Array(lowEnd);
  lo.set(tab, 0);
  if (lowEnd > tablesEnd) lo.set(await src.read(tablesEnd, lowEnd - tablesEnd), tablesEnd);
  const named = listFiles(lo, src.size);
  const skipIds = new Set<number>();
  let sdatId = -1;
  for (const [path, f] of named) { if (skipDirs.some((d) => path.startsWith(d))) skipIds.add(f.id); if (path === TRIM_SDAT && skipDirs === SKIP_DIRS) sdatId = f.id; }
  const n = fatSize / 8;
  type Ent = { id: number; s: number; e: number };
  const ents: Ent[] = [];
  for (let i = 0; i < n; i++) {
    const s = u32(lo, fatOff + i * 8), e = u32(lo, fatOff + i * 8 + 4);
    if (e < s || e > src.size) throw new Error('This file has a damaged file table.');
    if (!skipIds.has(i) && e > s) ents.push({ id: i, s, e });
  }
  const trimmed = new Map<number, number>();   // file id -> kept length
  if (sdatId >= 0) {
    const x = ents.find((q) => q.id === sdatId);
    if (x) {
      const k = sdatKeepLength(await src.read(x.s, Math.min(x.e - x.s, 0x10000)), x.e - x.s);
      trimmed.set(sdatId, k); x.e = x.s + k;
    }
  }
  ents.sort((a, b) => a.s - b.s || a.e - b.e);
  // Layout of the compact image: everything below the first kept file that is not in the FAT keeps its place only if it is below
  // `lowEnd`; kept files are appended in order (4-byte aligned) after the tables, offsets rewritten.
  const place = new Map<number, number>();
  let cursor = (lowEnd + 3) & ~3;
  let total = cursor;
  for (const x of ents) {
    if (x.e <= lowEnd) { place.set(x.id, x.s); continue; }   // lies inside the already copied low area (ARM9 / ARM7 / small overlays)
    if (x.s < lowEnd) throw new Error('This file has an unexpected layout (a file crosses the file tables).');
    cursor = (cursor + 3) & ~3; place.set(x.id, cursor); cursor += x.e - x.s;
  }
  total = cursor;
  const out = new Uint8Array(total);
  out.set(lo, 0);
  let done = 0;
  const todo = ents.filter((x) => x.e > lowEnd);
  // read adjacent ROM ranges in one go (fewer slice() calls), at most one chunk at a time
  for (let i = 0; i < todo.length;) {
    let j = i, end = todo[i].e;
    while (j + 1 < todo.length && todo[j + 1].s <= end + 0x200 && todo[j + 1].e - todo[i].s <= CHUNK) { j++; end = Math.max(end, todo[j].e); }
    const base = todo[i].s, blob = await src.read(base, end - base);
    for (let k = i; k <= j; k++) out.set(blob.subarray(todo[k].s - base, todo[k].e - base), place.get(todo[k].id)!);
    done += end - base; onProgress?.(done, total);
    i = j + 1;
  }
  // rewrite the FAT (skipped files become empty entries at the end of the image)
  for (let i = 0; i < n; i++) {
    const p = place.get(i);
    const s = p === undefined ? total : p;
    const e = p === undefined ? total : p + (trimmed.get(i) ?? (u32(lo, fatOff + i * 8 + 4) - u32(lo, fatOff + i * 8)));
    const o = fatOff + i * 8;
    out[o] = s; out[o + 1] = s >>> 8; out[o + 2] = s >>> 16; out[o + 3] = s >>> 24;
    out[o + 4] = e; out[o + 5] = e >>> 8; out[o + 6] = e >>> 16; out[o + 7] = e >>> 24;
  }
  return out;
}

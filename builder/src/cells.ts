// G2DR cell assembly: LINK archive of RGCN (tiles) / RLCN (palette) / RECN (cells = OAM lists) / RNAN (animations),
// rendered to RGBA and packed into atlases. Follows the NITRO NCGR / NCLR / NCER / NANR layouts; no ROM data here.
import { link } from './nitrofs.ts';
import { u16, u32 } from './bytes.ts';
import { encodePng } from './png.ts';

// OAM (attr0 bits 14-15, attr1 bits 14-15) -> width, height. DS OBJ shape / size table.
const SHAPES: Record<string, [number, number]> = {
  '0,0': [8, 8], '0,1': [16, 16], '0,2': [32, 32], '0,3': [64, 64],
  '1,0': [16, 8], '1,1': [32, 8], '1,2': [32, 16], '1,3': [64, 32],
  '2,0': [8, 16], '2,1': [8, 32], '2,2': [16, 32], '2,3': [32, 64],
};

export interface Oam { x: number; y: number; w: number; h: number; tile: number; pal: number; hf: number; vf: number }
export interface Archive { ncgr?: Uint8Array; nclr?: Uint8Array; ncer?: Uint8Array; nanr?: Uint8Array }
export interface Gfx { bpp: 4 | 8; data: Uint8Array; linear: boolean }
export interface Rendered { w: number; h: number; rgba: Uint8Array; ox: number; oy: number }
export interface Seq { frames: [number, number][]; loop: number; mode: number }

const tag = (b: Uint8Array, o: number): string => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** Nitro file section by magic (render.chunk): sections follow the header (size at +0xC), each = magic, u32 size. */
export function chunk(b: Uint8Array, magic: string): Uint8Array {
  let o = u16(b, 0xc);
  while (o < b.length) {
    const sz = u32(b, o + 4);
    if (tag(b, o) === magic) return b.subarray(o, o + sz);
    o += sz;
  }
  throw new Error('section ' + magic + ' not found');
}

export function loadArchive(b: Uint8Array): Archive {
  const r: Archive = {};
  for (const s of link(b)) {
    const m = tag(s, 0);
    if (m === 'RGCN') r.ncgr = s; else if (m === 'RLCN') r.nclr = s; else if (m === 'RECN') r.ncer = s; else if (m === 'RNAN') r.nanr = s;
  }
  return r;
}

export function parseNcgr(s: Uint8Array): Gfx {
  const c = chunk(s, 'RAHC');
  // RAHC +0x14: 0 = 8x8 tiles, 1 = linear (each OBJ's pixels stored row by row across its full width)
  return { bpp: u32(c, 0xc) === 3 ? 4 : 8, data: c.subarray(0x20), linear: u32(c, 0x14) === 1 };
}

export function parseNcer(s: Uint8Array): { cells: Oam[][]; shift: number } {
  const c = chunk(s, 'KBEC');
  const n = u16(c, 8), attr = u16(c, 10), off = u32(c, 12), shift = u32(c, 16);
  const ext = attr & 1 ? 8 : 0, base = 8 + off, oamBase = base + n * (8 + ext);
  const cells: Oam[][] = [];
  for (let i = 0; i < n; i++) {
    const e = base + i * (8 + ext), no = u16(c, e), oo = u32(c, e + 4);
    const oams: Oam[] = [];
    for (let k = 0; k < no; k++) {
      const p = oamBase + oo + 6 * k;
      const a0 = u16(c, p), a1 = u16(c, p + 2), a2 = u16(c, p + 4);
      let y = a0 & 255, x = a1 & 511;
      if (y >= 128) y -= 256;
      if (x >= 256) x -= 512;
      const [w, h] = SHAPES[`${a0 >> 14},${a1 >> 14}`];
      let hf = (a1 >> 12) & 1, vf = (a1 >> 13) & 1;
      if ((a0 >> 8) & 1) { // affine OBJ: a1 bits 9-13 are the matrix index, not flips; double-size (bit 9) x, y is the top-left of a 2w x 2h box (0f74110)
        hf = vf = 0;
        if ((a0 >> 9) & 1) { x += w >> 1; y += h >> 1; }
      }
      oams.push({ x, y, w, h, tile: a2 & 1023, pal: a2 >> 12, hf, vf });
    }
    cells.push(oams);
  }
  return { cells, shift };
}

export function parseNclr(s: Uint8Array): number[] {
  const p = chunk(s, 'TTLP');
  const n = (p.length - 0x18) >> 1;
  return Array.from({ length: n }, (_, i) => u16(p, 0x18 + i * 2));
}

/** Animation sequences and label names (LBAL). */
export function parseNanr(s: Uint8Array): { seqs: Seq[]; names: string[] } {
  const c = chunk(s, 'KNBA');
  const nseq = u16(c, 8), so = u32(c, 12), fo = u32(c, 16), dOff = u32(c, 20);
  const seqs: Seq[] = [];
  for (let q = 0; q < nseq; q++) {
    const e = 8 + so + q * 16;
    const cnt = u16(c, e), loop = u16(c, e + 2), mode = u32(c, e + 8), fs = u32(c, e + 12);
    const frames: [number, number][] = [];
    for (let k = 0; k < cnt; k++) {
      const fe = 8 + fo + fs + k * 8;
      frames.push([u16(c, 8 + dOff + u32(c, fe)), u16(c, fe + 4)]);
    }
    seqs.push({ frames, loop, mode });
  }
  const names: string[] = [];
  let i = -1;
  for (let k = 0; k + 4 <= s.length; k++) if (tag(s, k) === 'LBAL') { i = k; break; }
  if (i >= 0) {
    const sz = u32(s, i + 4), body = s.subarray(i + 8, i + sz), offs: number[] = [];
    let o = 0;
    while (o + 4 <= body.length && offs.length < nseq) { offs.push(u32(body, o)); o += 4; }
    const strs = body.subarray(o);
    for (const of of offs) {
      let e = of;
      while (strs[e] !== 0) e++;
      let t = '';
      for (let k = of; k < e; k++) t += strs[k] < 128 ? String.fromCharCode(strs[k]) : '�';
      names.push(t);
    }
  }
  return { seqs, names };
}

/** RGB555 (stored as u16) -> 8-bit RGB. */
export function bgr(c: number): [number, number, number] {
  return [Math.floor(((c & 31) * 255) / 31), Math.floor((((c >> 5) & 31) * 255) / 31), Math.floor((((c >> 10) & 31) * 255) / 31)];
}

const CW = 512, CH = 256;
const canvas = new Uint8Array(CW * CH * 4);

/** Render one cell (OAMs drawn back to front: the first OAM is on top), cropped to its content; null when empty. */
export function renderCell(g: Gfx, oams: Oam[], pal: number[], shift: number, palmap?: Record<number, number>): Rendered | null {
  const data = g.data, bpp8 = g.bpp === 8;
  let x0 = CW, y0 = CH, x1 = -1, y1 = -1;
  const put = (X: number, Y: number, c: number): void => {
    if (X < 0 || X >= CW || Y < 0 || Y >= CH) return;
    const [r, gg, b] = bgr(c), p = (Y * CW + X) * 4;
    canvas[p] = r; canvas[p + 1] = gg; canvas[p + 2] = b; canvas[p + 3] = 255;
    if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
  };
  for (let n = oams.length - 1; n >= 0; n--) {
    const o = oams[n];
    const tw = o.w >> 3, th = o.h >> 3, t0 = o.tile << shift;
    const bank = palmap && o.pal in palmap ? palmap[o.pal] : o.pal;
    if (g.linear) {
      const base = t0 * 32;
      for (let Y0 = 0; Y0 < o.h; Y0++) {
        for (let X0 = 0; X0 < o.w; X0++) {
          let v: number, idx: number;
          if (bpp8) {
            const i = base * 2 + Y0 * o.w + X0;
            if (i >= data.length) continue;
            v = idx = data[i];
          } else {
            const i = base + ((Y0 * o.w + X0) >> 1);
            if (i >= data.length) continue;
            v = (data[i] >> (4 * (X0 & 1))) & 15;
            idx = bank * 16 + v;
          }
          if (!v || idx >= pal.length) continue;
          const X = (o.hf ? o.w - 1 - X0 : X0) + o.x + 256, Y = (o.vf ? o.h - 1 - Y0 : Y0) + o.y + 128;
          put(X, Y, pal[idx]);
        }
      }
      continue;
    }
    for (let ty = 0; ty < th; ty++) {
      for (let tx = 0; tx < tw; tx++) {
        const t = t0 + ty * tw + tx;
        if ((t + 1) * (bpp8 ? 64 : 32) > data.length) continue;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            let v: number, idx: number;
            if (bpp8) v = idx = data[t * 64 + y * 8 + x];
            else { v = (data[t * 32 + y * 4 + (x >> 1)] >> (4 * (x & 1))) & 15; idx = bank * 16 + v; }
            if (!v || idx >= pal.length) continue;
            let X = tx * 8 + x, Y = ty * 8 + y;
            if (o.hf) X = o.w - 1 - X;
            if (o.vf) Y = o.h - 1 - Y;
            put(X + o.x + 256, Y + o.y + 128, pal[idx]);
          }
        }
      }
    }
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1, rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const s = ((y0 + y) * CW + x0) * 4;
    rgba.set(canvas.subarray(s, s + w * 4), y * w * 4);
    canvas.fill(0, s, s + w * 4);
  }
  return { w, h, rgba, ox: x0 - 256, oy: y0 - 128 };
}

export interface AtlasOut { png: Uint8Array; w: number; h: number; rects: (number[] | 0)[] }

/** Pack rendered cells into a 1024-wide atlas, tallest first (ties by index), 1 px gaps; rects[i] = [x, y, w, h, ox, oy] or 0. */
export function packAtlas(rend: (Rendered | null)[]): AtlasOut {
  const order = rend.map((_, i) => i).filter((i) => rend[i]).sort((a, b) => rend[b]!.h - rend[a]!.h || a - b);
  const W = 1024;
  let x = 0, y = 0, rowh = 0;
  const place = new Map<number, [number, number]>();
  for (const i of order) {
    const im = rend[i]!;
    if (x + im.w > W) { x = 0; y += rowh + 1; rowh = 0; }
    place.set(i, [x, y]);
    x += im.w + 1;
    rowh = Math.max(rowh, im.h);
  }
  const H = y + rowh;
  const atlas = new Uint8Array(W * H * 4);
  for (const [i, [px, py]] of place) {
    const im = rend[i]!;
    for (let r = 0; r < im.h; r++) atlas.set(im.rgba.subarray(r * im.w * 4, (r + 1) * im.w * 4), ((py + r) * W + px) * 4);
  }
  const rects = rend.map((im, i) => (place.has(i) ? [place.get(i)![0], place.get(i)![1], im!.w, im!.h, im!.ox, im!.oy] : 0));
  return { png: encodePng(atlas, W, H), w: W, h: H, rects };
}

export function animsOf(a: Archive, withLoop: boolean): Record<string, unknown> {
  const { seqs, names } = a.nanr ? parseNanr(a.nanr) : { seqs: [] as Seq[], names: [] as string[] };
  const out: Record<string, unknown> = {};
  seqs.forEach((s, q) => {
    const k = q < names.length ? names[q] : 'seq' + q;
    out[k] = { cells: s.frames.map((f) => f[0]), dur: s.frames.map((f) => f[1]), mode: s.mode, ...(withLoop ? { loop: s.loop } : {}) };
  });
  return out;
}

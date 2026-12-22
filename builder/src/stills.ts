// Still images: portraits, big Pokemon art, event art, stage objects from graphics/still/**.
// Records are 'wwww' (u32 size, 'wwww', w, h, ...; BGR555 palette at +0x20, 8bpp pixels at +0x220 = the OBJ tile stream of one NCER cell) or 'GBCS' backgrounds.
// The set's .G2DR holds an NCER whose cell 0 lists the OAM objects in stream order; sets without a usable cell fall back to a smoothness-based block layout.
// Generator: yields one pack file per image so the caller can store them as they are produced. No ROM data in this file.
import { u16, u32, s16 } from './bytes.ts';
import { jsonBytes } from './json.ts';
import { link } from './nitrofs.ts';
import { encodePng } from './png.ts';
import { loadArm } from './rules.ts';
import { maybeYield } from './tick.ts';
import type { BuildContext, PackFile } from './types.ts';

type Kind = 'www' | 'gbcs';
// set name -> [directory, data file, kind]
const SETS: Record<string, [string, string, Kind]> = {
  stl_busho_b: ['stl_busho_b', 'StlBushouBTex.dat', 'www'], stl_busho_ci: ['stl_busho_ci', 'StlBushouCITex.dat', 'www'],
  stl_busho_f: ['stl_busho_f', 'StlBushouF.dat', 'www'], stl_busho_ll: ['stl_busho_ll', 'StlBushouLL.dat', 'www'],
  stl_busho_m: ['stl_busho_m', 'StlBushouM.dat', 'www'], stl_busho_s: ['stl_busho_s', 'StlBushouS.dat', 'www'],
  stl_busho_wu: ['stl_busho_wu', 'StlBushouWu.dat', 'www'], stl_pokemon_b: ['stl_pokemon_b', 'StlPokemonB.dat', 'www'],
  stl_pokemon_ci: ['stl_pokemon_ci', 'StlPokemonCITex.dat', 'www'], stl_pokemon_l: ['stl_pokemon_l', 'StlPokemonL.dat', 'www'],
  stl_pokemon_m: ['stl_pokemon_m', 'StlPokemonM.dat', 'www'], stl_pokemon_s: ['stl_pokemon_s', 'StlPokemonS.dat', 'www'],
  stl_pokemon_sr: ['stl_pokemon_sr', 'StlPokemonSR.dat', 'www'], stl_pokemon_wu: ['stl_pokemon_wu', 'StlPokemonWuTex.dat', 'www'],
  stl_castleicon: ['stl_castleicon', 'StlCastleIconTex.dat', 'www'], stl_chikei: ['stl_chikei', 'StlChikei.dat', 'www'],
  stl_event: ['stl_event', 'StlCommonTex.dat', 'www'], stl_stageobje: ['stl_stageobje', 'StlStageObje.dat', 'www'],
  stl_event_bg: ['stl_event', 'StlEventBg.dat', 'gbcs'], stl_staffroll: ['stl_staffroll', 'StlStaffRoll.dat', 'gbcs'],
};
const SPECIES_SETS = ['stl_pokemon_b', 'stl_pokemon_ci', 'stl_pokemon_l', 'stl_pokemon_m', 'stl_pokemon_s', 'stl_pokemon_sr'];
const BUSHO_SETS = ['stl_busho_b', 'stl_busho_ci', 'stl_busho_m', 'stl_busho_s'];

const OBJ_SIZES: [number, number][][] = [
  [[8, 8], [16, 16], [32, 32], [64, 64]],
  [[16, 8], [32, 8], [32, 16], [64, 32]],
  [[8, 16], [8, 32], [16, 32], [32, 64]],
];

type Obj = [number, number, number, number];   // x, y, w, h

/** Copy one block's pixels (stream position n) into img; returns the new stream position. Out-of-range rows are dropped. */
function place(img: Uint8Array, w: number, px: Uint8Array, n: number, bx: number, by: number, bw: number, bh: number, tiled: boolean): number {
  const row = (o: number, len: number): void => {
    for (let k = 0; k < len; k++) { const d = o + k; if (d >= 0 && d < img.length) img[d] = n + k < px.length ? px[n + k] : 0; }
    n += len;
  };
  if (tiled) {
    for (let ty = 0; ty < bh; ty += 8) for (let tx = 0; tx < bw; tx += 8) for (let y = 0; y < 8; y++) row((by + ty + y) * w + bx + tx, 8);
  } else {
    for (let y = 0; y < bh; y++) row((by + y) * w + bx, bw);
  }
  return n;
}

function smooth(img: Uint8Array, w: number, y0: number, y1: number, lum: number[]): number {
  let s = 0;
  for (let y = y0; y < y1; y++) {
    const r = y * w;
    for (let x = 0; x < w - 1; x++) s += Math.abs(lum[img[r + x]] - lum[img[r + x + 1]]);
    if (y > y0) { const q = (y - 1) * w; for (let x = 0; x < w; x++) s += Math.abs(lum[img[r + x]] - lum[img[q + x]]); }
  }
  return s;
}

/** OAM objects of cell 0 of the set's .G2DR in pixel-stream order, or null. NCER 'RECN' header (0x10), 'KBEC' block. */
function cellObjects(ctx: BuildContext, d: string): Obj[] | null {
  const pre = `graphics/still/${d}/`;
  const g = [...ctx.fs.keys()].filter((p) => p.startsWith(pre) && !p.slice(pre.length).includes('/') && p.endsWith('.G2DR')).sort()[0];
  if (!g) return null;
  for (const sec of link(ctx.get(g))) {
    if (String.fromCharCode(sec[0], sec[1], sec[2], sec[3]) !== 'RECN') continue;
    const o = 0x10;
    if (String.fromCharCode(sec[o], sec[o + 1], sec[o + 2], sec[o + 3]) !== 'KBEC') return null;
    const ncell = u16(sec, o + 8), fmt = u16(sec, o + 10), cofs = u32(sec, o + 12);
    const blk = o + 8, stride = fmt & 1 ? 0x10 : 8;
    const nobj = u16(sec, blk + cofs), ooff = u32(sec, blk + cofs + 4);
    const odata = blk + cofs + ncell * stride;
    const objs: Obj[] = [];
    for (let k = 0; k < nobj; k++) {
      const p = odata + ooff + 6 * k, a0 = u16(sec, p), a1 = u16(sec, p + 2);
      const [w, h] = OBJ_SIZES[a0 >> 14][a1 >> 14];
      let x = a1 & 0x1ff; if (x >= 256) x -= 512;
      let y = a0 & 0xff; if (y >= 128) y -= 256;
      objs.push([x, y, w, h]);
    }
    return objs;
  }
  return null;
}

function layout(px: Uint8Array, w: number, h: number, objs: Obj[], tiled: boolean): Uint8Array {
  const mx = Math.min(...objs.map((o) => o[0])), my = Math.min(...objs.map((o) => o[1]));
  const img = new Uint8Array(w * h);
  let n = 0;
  for (const [x, y, ow, oh] of objs) n = place(img, w, px, n, x - mx, y - my, ow, oh, tiled);
  return img;
}

function cellOk(objs: Obj[] | null, w: number, h: number): boolean {
  if (!objs || !objs.length) return false;
  const mx = Math.min(...objs.map((o) => o[0])), my = Math.min(...objs.map((o) => o[1]));
  return objs.reduce((a, o) => a + o[2] * o[3], 0) === w * h
    && Math.max(...objs.map((o) => o[0] - mx + o[2])) === w && Math.max(...objs.map((o) => o[1] - my + o[3])) === h;
}

/** Block columns [(x, width)]: sw wide, the leftover width split greedily into 32/16/8 wide blocks. */
function cols(w: number, sw: number): [number, number][] {
  const out: [number, number][] = [];
  let x = 0;
  while (x < w) {
    const bw = w - x >= sw ? sw : [32, 16, 8].find((c) => c <= w - x)!;
    out.push([x, bw]); x += bw;
  }
  return out;
}

/** Fallback layout for sets without a usable cell: 64-high block rows, tiled or raster (autodetected), short last row cut into sub-rows by smoothness. */
function paint(px: Uint8Array, w: number, h: number, lum: number[]): { img: Uint8Array; tiled: boolean } {
  const build = (tiled: boolean): Uint8Array => {
    let img = new Uint8Array(w * h), n = 0;
    let by = 0;
    while (by < h) {
      const rows = h - by;
      const bh = rows >= 64 ? 64 : rows >= 32 ? 32 : rows >= 16 ? 16 : 8;
      if (bh === 64) {
        for (const [bx, bw] of cols(w, 64)) n = place(img, w, px, n, bx, by, bw, 64, tiled);
      } else {
        let best: { sc: number; m: number; t: Uint8Array } | null = null;
        for (const sw of [8, 16, 32, 64]) {
          if (sw > w) continue;
          const t = img.slice();
          let m = n;
          for (let bx = 0; bx < w; bx += sw) m = place(t, w, px, m, bx, by, Math.min(sw, w - bx), bh, tiled);
          const sc = smooth(t, w, by, by + bh, lum);
          if (!best || sc < best.sc) best = { sc, m, t };
        }
        n = best!.m; img = best!.t;
      }
      by += bh;
    }
    return img;
  };
  const sc = (t: boolean): [number, boolean] => [smooth(build(t), w, 0, Math.min(h, 64), lum), t];
  const a = sc(true), b = sc(false);
  const tiled = (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? a : b)[1];   // Python min() over (score, tiled) tuples: False sorts first
  return { img: build(tiled), tiled };
}

const palette = (rec: Uint8Array, off = 0x20): number[] => Array.from({ length: 256 }, (_, k) => u16(rec, off + 2 * k));
const lumOf = (pal: number[]): number[] => pal.map((c, i) => (i ? (c & 31) * 3 + ((c >> 5) & 31) * 6 + ((c >> 10) & 31) : -999));

function toRgba(img: Uint8Array, pal: number[], transparent0: boolean): Uint8Array {
  const lut = new Uint8Array(256 * 4);
  pal.forEach((c, i) => {
    lut[i * 4] = Math.floor(((c & 31) * 255) / 31); lut[i * 4 + 1] = Math.floor((((c >> 5) & 31) * 255) / 31);
    lut[i * 4 + 2] = Math.floor((((c >> 10) & 31) * 255) / 31); lut[i * 4 + 3] = 255;
  });
  if (transparent0) lut.fill(0, 0, 4);
  const out = new Uint8Array(img.length * 4);
  for (let i = 0; i < img.length; i++) out.set(lut.subarray(img[i] * 4, img[i] * 4 + 4), i * 4);
  return out;
}

const dims = (rec: Uint8Array): [number, number] => [u32(rec, 8), u32(rec, 12)];
const pixels = (rec: Uint8Array, w: number, h: number): Uint8Array => rec.subarray(0x220, 0x220 + w * h);

/** Tiled (8x8 tiles inside each object) or raster rows: the layout with the smoother image over the given records. */
function pickMode(recs: Uint8Array[], objs: Obj[]): boolean {
  const score = { t: 0, f: 0 };
  for (const rec of recs) {
    const [w, h] = dims(rec), lum = lumOf(palette(rec)), px = pixels(rec, w, h);
    if (!px.some((v) => v)) continue;
    score.t += smooth(layout(px, w, h, objs, true), w, 0, h, lum);
    score.f += smooth(layout(px, w, h, objs, false), w, 0, h, lum);
  }
  return score.t < score.f;
}

function decode(rec: Uint8Array, objs: Obj[] | null, tiled: boolean | null): { w: number; h: number; rgba: Uint8Array; tiled: boolean; how: string } {
  const [w, h] = dims(rec), pal = palette(rec), px = pixels(rec, w, h);
  if (objs && cellOk(objs, w, h)) {
    const t = tiled ?? pickMode([rec], objs);
    return { w, h, rgba: toRgba(layout(px, w, h, objs, t), pal, true), tiled: t, how: 'cell' };
  }
  const p = paint(px, w, h, lumOf(pal));
  return { w, h, rgba: toRgba(p.img, pal, true), tiled: p.tiled, how: 'blocks' };
}

/** 'GBCS' background record: 8x8 tiles in row-major order over the full width, palette index 0 stays opaque. */
function decodeGbcs(rec: Uint8Array): { w: number; h: number; rgba: Uint8Array } {
  const w = u16(rec, 4), h = u16(rec, 6);
  const pal = Array.from({ length: 256 }, (_, k) => u16(rec, 8 + 2 * k)), px = rec.subarray(8 + 512, 8 + 512 + w * h);
  const img = new Uint8Array(w * h), tw = w >> 3;
  for (let t = 0; t < (w * h) >> 6; t++) {
    const tx = (t % tw) * 8, ty = Math.floor(t / tw) * 8;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) img[(ty + y) * w + tx + x] = px[t * 64 + y * 8 + x];
  }
  return { w, h, rgba: toRgba(img, pal, false) };
}

// ---- record -> species / warlord mapping, from the game's own tables ----
const latin1 = (b: Uint8Array): string => { let s = ''; for (const c of b) s += String.fromCharCode(c); return s; };

/** Exported record the ROM's still loader shows for each portrait id (busho_records): image at offset(p),
 *  tested against the NEXT slot's size (ROM off-by-one; 0 or no next slot -> record 0); the image is the first live record starting at that offset. */
function bushoRecords(ctx: BuildContext, ids: number[]): number[] {
  let out: number[] | null = null;
  for (const name of BUSHO_SETS) {
    const [d, f] = SETS[name];
    const base = `graphics/still/${d}/`;
    if (!ctx.has(base + f)) continue;
    const info = ctx.get(base + (f.endsWith('Tex.dat') ? f.replace('Tex.dat', 'TexInfo.dat') : f.replace('.dat', 'Info.dat')));
    const cnt = Math.min(u32(info, 0), (info.length - 4) >> 3);
    const size = (i: number): number => u32(info, 4 + 8 * i), off = (i: number): number => u32(info, 8 + 8 * i);
    const first = new Map<number, number>();
    for (let i = 0; i < cnt; i++) if (size(i) && !first.has(off(i))) first.set(off(i), i);
    const got = ids.map((p) => (p >= cnt - 1 || !size(p + 1) ? 0 : first.get(off(p)) ?? 0));
    if (out && got.some((v, i) => v !== out![i])) throw new Error(`busho_record differs between busho sets (${name})`);
    out = got;
  }
  return out ?? [];
}

function mapping(ctx: BuildContext): Record<string, unknown> {
  const m: Record<string, unknown> = { doc: 'still image tables', species_sets: SPECIES_SETS, species_names: [] as string[], busho_sets: BUSHO_SETS, busho_portrait: [] as number[] };
  if (ctx.has('data/Pokemon.dat')) {
    const d = ctx.get('data/Pokemon.dat');
    m.species_names = Array.from({ length: 200 }, (_, i) => { const r = d.subarray(i * 48, i * 48 + 11); const z = r.indexOf(0); return latin1(z < 0 ? r : r.subarray(0, z)); });
  }
  if (ctx.has('data/BaseBushou.dat')) {
    const d = ctx.get('data/BaseBushou.dat');
    m.busho_portrait = Array.from({ length: 252 }, (_, i) => d[i * 20]);
    m.busho_record = bushoRecords(ctx, m.busho_portrait as number[]);   // warlord id -> exported record of busho_b/ci/m/s (the loader's off-by-one included)
  }
  try {
    // overlay 10 pose tables: busho (100 rows x 6 s16), pokemon (83 rows x {u16 species, 5 x u16 record})
    const ov = loadArm(ctx.rom).overlays.get(10);
    if (!ov) throw new Error('overlay 10 not found');
    const d = ov.bytes, base = ov.ram;
    const bw = new Map<number, unknown[]>();
    const add = (mp: Map<number, unknown[]>, k: number, v: unknown): void => { const a = mp.get(k); if (a) a.push(v); else mp.set(k, [v]); };
    for (let p = 0; p < 100; p++) for (let e = 0; e < 6; e++) {
      const r = s16(d, 0x2231b6c + 12 * p + 2 * e - base);
      if (r >= 0) add(bw, r, { portrait: p, expr: e < 5 ? e : 'alt3' });
    }
    for (let p = 100; p < 131; p++) { if (!bw.has(p + 0xe1)) bw.set(p + 0xe1, []); bw.get(p + 0xe1)!.push({ portrait: p, expr: 'any' }); }
    const pw = new Map<number, unknown[]>();
    for (let r = 0; r < 0x53; r++) {
      const row = Array.from({ length: 6 }, (_, k) => u16(d, 0x2231f20 + 12 * r + 2 * k - base));
      row.slice(1).forEach((rec, e) => add(pw, rec, { species: row[0], expr: e }));
    }
    const obj = (mp: Map<number, unknown[]>): Record<string, unknown[]> => Object.fromEntries([...mp.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v]));
    m.busho_wu = obj(bw);
    m.pokemon_wu = obj(pw);
  } catch { /* overlays unavailable: leave the wu tables out */ }
  return m;
}

/** Build every still. Yields stills/<set>/NNN.png as they are produced and stills/stills.json last. */
export async function* buildStills(ctx: BuildContext, only?: string[]): AsyncGenerator<PackFile> {
  const doc: { version: number; sets: Record<string, unknown[]>; cell: Record<string, unknown>; mapping?: unknown } = { version: 2, sets: {}, cell: {} };
  const names = Object.keys(SETS).filter((n) => !only || only.includes(n));
  let total = 0;
  const infos = new Map<string, { data: Uint8Array; live: [number, number, number][] }>();
  for (const name of names) {
    const [d, f, kind] = SETS[name];
    const base = `graphics/still/${d}/`;
    if (!ctx.has(base + f)) continue;
    const data = ctx.get(base + f);
    const info = ctx.get(base + (f.endsWith('Tex.dat') ? f.replace('Tex.dat', 'TexInfo.dat') : f.replace('.dat', 'Info.dat')));
    const n = u32(info, 0), cnt = Math.min(n, (info.length - 4) >> 3);
    const live: [number, number, number][] = [];
    for (let i = 0; i < cnt; i++) {
      const size = u32(info, 4 + 8 * i), off = u32(info, 8 + 8 * i);
      const ok = kind === 'www' ? String.fromCharCode(data[off + 4], data[off + 5], data[off + 6], data[off + 7]) === 'wwww'
        : String.fromCharCode(data[off], data[off + 1], data[off + 2], data[off + 3]) === 'GBCS';
      if (size && ok) live.push([i, size, off]);
    }
    infos.set(name, { data, live });
    total += live.length;
  }
  let done = 0;
  for (const name of names) {
    const it = infos.get(name);
    if (!it) continue;
    const [d, , kind] = SETS[name];
    const { data, live } = it;
    const items: unknown[] = [];
    let objs: Obj[] | null = null, tiled: boolean | null = null;
    if (kind === 'www') {
      objs = cellObjects(ctx, d);
      const sample = live.slice(0, 12).map(([, size, off]) => data.subarray(off, off + size));
      if (objs && sample.length && cellOk(objs, ...dims(sample[0]))) tiled = pickMode(sample, objs);
      if (objs && tiled !== null) {
        const mx = Math.min(...objs.map((o) => o[0])), my = Math.min(...objs.map((o) => o[1]));
        doc.cell[name] = { x: mx, y: my, objs: objs.length, tiled };
      }
    }
    for (const [i, size, off] of live) {
      let w: number, h: number, rgba: Uint8Array;
      if (kind === 'gbcs') {
        // the Info sizes of entries 0/23/24 are off (swapped): trust the header
        const r = decodeGbcs(data.subarray(off, off + 8 + 512 + u16(data, off + 4) * u16(data, off + 6)));
        ({ w, h, rgba } = r);
        items.push({ i, w, h });
      } else {
        const r = decode(data.subarray(off, off + size), objs, tiled);
        ({ w, h, rgba } = r);
        items.push({ i, w, h, tiled: r.tiled, layout: r.how });
      }
      yield { path: `stills/${name}/${String(i).padStart(3, '0')}.png`, bytes: encodePng(rgba, w, h) };
      ctx.report(++done, total);
      await maybeYield();
    }
    doc.sets[name] = items;
  }
  doc.mapping = mapping(ctx);
  ctx.counts.stills = done;
  ctx.sections.stills = { status: 'complete', images: done, sets: Object.keys(doc.sets).length };
  yield { path: 'stills/stills.json', bytes: jsonBytes(doc) };
}

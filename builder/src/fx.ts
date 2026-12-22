// Battle FX data: effect sprites + emitters, attacker / defender motion, move-range stripes
// and the super-effective cut-in. Tables are read from the player's ROM (graphics/effect, overlay 2 and 10,
// ARM9, Pokemon.dat, Waza.dat, MSG.DAT); the code-knowledge constants live in fxconsts.ts.
import { s16, s32, u16, u32, u8 } from './bytes.ts';
import { jsonBytes } from './json.ts';
import { encodePng } from './png.ts';
import { messagesFromMsgDat } from './text.ts';
import type { Arm } from './rules.ts';
import type { BuildContext, PackFile } from './types.ts';
import {
  AM_PRELUDE, AM_PROGRAMS, AM_STATE5, AM_STATIC, CUTIN_CONSTS, EFFECT_PALETTES, EFFECT_SPRITES, EMITTER_FIELDS,
} from './fxconsts.ts';

const TEX_W = 128;   // TEXIMAGE_PARAM size S = 128; the 256-wide atlas_NN.png interleaves two rows per line

/** BGR555 -> RGB with the effects tool's rounding: channel * 255 // 31. */
const bgr = (c: number): [number, number, number] => [Math.floor((c & 31) * 255 / 31), Math.floor(((c >> 5) & 31) * 255 / 31), Math.floor(((c >> 10) & 31) * 255 / 31)];

function atlasPng(img: Uint8Array, pal: Uint8Array, pi: number, w: number): Uint8Array {
  const h = Math.floor((img.length * 2) / w);
  const rgba = new Uint8Array(w * h * 4);
  const cols = Array.from({ length: 16 }, (_, k) => bgr(u16(pal, pi * 32 + 2 * k)));
  for (let o = 0; o < w * h; o++) {
    const v = (img[o >> 1] >> (4 * (o & 1))) & 15;
    if (v) { const c = cols[v]; rgba[o * 4] = c[0]; rgba[o * 4 + 1] = c[1]; rgba[o * 4 + 2] = c[2]; rgba[o * 4 + 3] = 255; }
  }
  return encodePng(rgba, w, h);
}

/** Rect table 1's texture: the last 0x4000 bytes are a 128 x 128 A5I3 image (bits 0-2 colour index, 3-7 alpha), palette 16. */
function a5i3Png(img: Uint8Array, pal: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(128 * 128 * 4);
  const cols = Array.from({ length: 8 }, (_, k) => bgr(u16(pal, 16 * 32 + 2 * k)));
  for (let o = 0; o < 128 * 128; o++) {
    const v = img[0x4000 + o], c = cols[v & 7];
    rgba[o * 4] = c[0]; rgba[o * 4 + 1] = c[1]; rgba[o * 4 + 2] = c[2]; rgba[o * 4 + 3] = Math.floor(((v >> 3) * 255) / 31);
  }
  return encodePng(rgba, 128, 128);
}

const readField = (b: Uint8Array, o: number, fmt: string): number => {
  switch (fmt) {
    case 'h': return s16(b, o);
    case 'H': return u16(b, o);
    case 'i': return s32(b, o);
    case 'I': return u32(b, o);
    case 'b': return (u8(b, o) << 24) >> 24;
    case 'B': return u8(b, o);
    default: throw new Error('field format ' + fmt);
  }
};

/** viewer/effects/*: effects.json, emitters.json, atlas_NN.png (256 wide), tex_NN.png (128 wide, the GPU's view). */
export function buildEffects(ctx: BuildContext): PackFile[] {
  const eb = ctx.get('graphics/effect/effect.bin'), img = ctx.get('graphics/effect/effect_image_base.dat'), pal = ctx.get('graphics/effect/effect_pal_base.dat');
  const recStart = u32(eb, 0), nEff = u16(eb, 4), ntab = u16(eb, 6);
  const rects: number[][][] = [];
  for (let t = 0; t < ntab; t++) {
    const cnt = u32(eb, 8 + 8 * t), off = u32(eb, 12 + 8 * t);
    rects.push(Array.from({ length: cnt }, (_, k) => [0, 1, 2, 3].map((i) => u16(eb, off + 8 * k + 2 * i))));
  }
  const npal = Math.floor(pal.length / 32);
  const out: PackFile[] = [];
  for (let pi = 0; pi < npal; pi++) {
    const n = String(pi).padStart(2, '0');
    out.push({ path: `effects/atlas_${n}.png`, bytes: atlasPng(img, pal, pi, 256) });
    out.push({ path: `effects/tex_${n}.png`, bytes: atlasPng(img, pal, pi, TEX_W) });
  }
  out.push({ path: 'effects/tex_a5i3.png', bytes: a5i3Png(img, pal) });
  const we = ctx.get('data/WazaEffect.dat');
  const nn = Array.from({ length: npal }, (_, p) => String(p).padStart(2, '0'));
  const doc = {
    rec_start: recStart, num_effects: nEff, rects, sprites: EFFECT_SPRITES, palette_names: EFFECT_PALETTES,
    atlas_w: 256, atlas_h: Math.floor((img.length * 2) / 256), palettes: npal, atlas: nn.map((n) => `atlas_${n}.png`),
    tex_w: TEX_W, tex_h: Math.floor((img.length * 2) / TEX_W), tex: nn.map((n) => `tex_${n}.png`),
    tex0_h: 256, tex1: 'tex_a5i3.png', tex1_w: 128, tex1_h: 128,
    // record[key] = (effect id, low 9 bits; byte 2 = sound); the game maps a key to the effect.bin id with
    wazaEffect: Array.from({ length: Math.floor(we.length / 4) }, (_, k) => [u16(we, 4 * k) & 0x1ff, we[4 * k + 2]]),
  };
  out.push({ path: 'effects/effects.json', bytes: jsonBytes(doc) });
  // every effect = u32 count + count x 0x78-byte emitter records; the walk ends exactly at the end of effect.bin
  const effs: Record<string, number>[][] = [];
  let off = recStart;
  for (let e = 0; e < nEff; e++) {
    const n = u32(eb, off); off += 4;
    const ems: Record<string, number>[] = [];
    for (let k = 0; k < n; k++) {
      const o = off + 0x78 * k;
      const rec: Record<string, number> = {};
      for (const [name, fo, fmt] of EMITTER_FIELDS) rec[name] = readField(eb, o + fo, fmt);
      ems.push(rec);
    }
    off += 0x78 * n;
    effs.push(ems);
  }
  if (off !== eb.length) throw new Error('effect.bin: emitter walk ended at ' + off + ' of ' + eb.length);
  out.push({ path: 'effects/emitters.json', bytes: jsonBytes({ fields: EMITTER_FIELDS.map((f) => f[0]), effects: effs }) });
  return out;
}

// ------------------------------------------------------------------ attackmotion
const OV2_BASE = 0x020F5860;
const A_STEPS = 0x0215FF18, A_TOTAL = 0x0215FF58, A_PSTEPS = 0x0216002C, A_PTOTAL = 0x0215FFD8, A_SUBCELL = 0x0215F98C, A9_SIN = 0x020B7754;
const TICK_FRAMES = 2;

function ov2Of(arm: Arm): { d: Uint8Array; base: number } {
  const ov = arm.overlays.get(2);
  if (!ov) throw new Error('overlay 2 missing');
  if (ov.ram !== OV2_BASE) throw new Error('overlay 2 base ' + ov.ram.toString(16));
  return { d: ov.bytes, base: ov.ram };
}

/** viewer/attackmotion.json ("Attack scene"). */
export function buildAttackMotion(arm: Arm): Uint8Array {
  const { d, base } = ov2Of(arm);
  const u32s = (a: number, n: number): number[] => Array.from({ length: n }, (_, i) => u32(d, a - base + 4 * i));
  const n = u32s(A_STEPS, 11), t = u32s(A_TOTAL, 11), ps = u32s(A_PSTEPS, 21), pt = u32s(A_PTOTAL, 21);
  const sub = Array.from({ length: 9 }, (_, i) => [s32(d, A_SUBCELL - base + 8 * i), s32(d, A_SUBCELL - base + 8 * i + 4)]);
  if (!n.every((x) => x >= 1 && x <= 5) || !t.every((x) => x >= 4)) throw new Error('attackmotion: step tables out of range');
  if (sub[0][0] !== 0 || sub[0][1] !== 0 || sub[1][0] !== 0 || sub[1][1] !== -0x2000 || sub[2][0] !== 0x2000 || sub[2][1] !== 0) throw new Error('attackmotion: sub-cell table');
  for (let k = 0; k < 11; k++) if (AM_PROGRAMS[String(k)].length !== n[k]) throw new Error('program lengths differ from the step table');
  const sine = Array.from({ length: 72 }, (_, i) => s32(arm.arm9, A9_SIN - arm.base + 4 * i));
  if (sine[0] !== 0 || sine[18] !== 10000 || sine[54] !== -10000) throw new Error('attackmotion: sine table');
  const dur = (tot: number, st: number): number => Math.max(Math.floor(tot / st), 2);
  const kinds = Array.from({ length: 11 }, (_, k) => ({ kind: k, steps: n[k], total: t[k], dur: dur(t[k], n[k]), prog: AM_PROGRAMS[String(k)] }));
  const pre = { ...AM_PRELUDE, steps: ps[10], total: pt[10], dur: dur(pt[10], ps[10]) };
  const st5 = [];
  for (let k = 0; k < 21; k++) {
    const own = pt[k] !== 0xffffffff;
    st5.push({ kind: k, steps: ps[k], total: own ? pt[k] : -1, dur: own ? dur(pt[k], ps[k]) : null, ...(AM_STATE5[String(k)] ?? {}) });
  }
  const defender = { ...(AM_STATIC.defender as Record<string, unknown>) };
  defender.knockback = { ...(defender.knockback as Record<string, unknown>), dur_ticks: dur(pt[13], ps[13]) };
  const out = {
    ...AM_STATIC, kinds, prelude: pre, st5, defender,
    // first tick of a kind's program relative to the scene's stage 1 start ()
    start: { '2': { plain: 2 * TICK_FRAMES, prelude: (pre.dur + 3) * TICK_FRAMES }, '1': 0, '0': { obs_frames: -48 }, '4': { obs_frames: 44 } },
    sin: sine, subcell: sub.map(([a, b]) => [a / 0x4000, b / 0x4000]),
    source: `overlay 2: tables 0x${hex8(A_STEPS)} 0x${hex8(A_TOTAL)} 0x${hex8(A_PSTEPS)} 0x${hex8(A_PTOTAL)}; ARM9 sine 0x${hex8(A9_SIN)}`,
  };
  return jsonBytes(out);
}
const hex8 = (v: number): string => v.toString(16).toUpperCase().padStart(8, '0');

// ------------------------------------------------------------------ reach
const A_RECT = 0x0215F9D4, A_PAL = 0x0215F880, I_ALPHA = 0x0210AC58, I_CYCLE = 0x0210AF34;

/** viewer/reach.json: the move-range stripe tiles. */
export function buildReach(ctx: BuildContext, arm: Arm): Uint8Array {
  const { d, base } = ov2Of(arm);
  const w = (a: number): number => u32(d, a - base);
  if (w(I_ALPHA) !== 0xE3A04014) throw new Error('reach: alpha instruction');   // mov r4, #0x14
  if (w(I_CYCLE) !== 0xE3A0203C) throw new Error('reach: cycle instruction');    // mov r2, #0x3c
  const img = ctx.get('graphics/effect/effect_image_base.dat'), pal = ctx.get('graphics/effect/effect_pal_base.dat');
  const texel = (x: number, y: number): number => (img[(y * TEX_W + x) >> 1] >> (4 * (x & 1))) & 15;
  const kinds = [];
  for (let k = 0; k < 4; k++) {
    const [u0, v0, u1, v1] = [0, 1, 2, 3].map((i) => w(A_RECT + 16 * k + 4 * i));
    const pi = w(A_PAL + 4 * k) & 0xff;
    const rows: number[] = [];
    for (let v = v0; v < v1; v++) {   // one palette index per row; the tile has no horizontal detail
      const set = new Set<number>();
      for (let u = u0; u <= u1; u++) set.add(texel(u, v));
      if (set.size !== 1) throw new Error(`reach: tile ${k} row ${v} is not uniform`);
      rows.push([...set][0]);
    }
    const colors = Array.from({ length: 16 }, (_, i) => { const c = u16(pal, pi * 32 + 2 * i); return [bgr(c)[0], bgr(c)[1], bgr(c)[2]]; });
    kinds.push({ kind: k, pal_index: pi, rect: [u0, v0, u1, v1], rows, colors });
  }
  return jsonBytes({
    cycle: 60, alpha: 20, alpha_max: 31, polygon_id: 10, lift: 0x51E / 0x1000, cell: 4.0, kinds,
    source: `overlay 2 0x0210AC28 (tile 0x${hex8(A_RECT)}, palette index 0x${hex8(A_PAL)}); graphics/effect effect_image_base.dat / effect_pal_base.dat`,
  });
}

// ------------------------------------------------------------------ cutin
const TABLE_ADDR = 0x22336dc, WARLORD_PAIR = 3, WARLORD_PAIR_ELSE = 0, WARLORD_MAX_ID = 0xfb;

type Pair = number[];
function slideIn(pw: Pair, pp: Pair): { n: number; w: number[]; p: number[]; rest: { w: number; p: number } } {
  let xw = -pw[1], xp = pp[1], step = 1, n = 0;
  while (!(xw >= -pw[0] && xp <= pp[0])) { xw += step; xp -= step; step++; n++; }
  const w: number[] = [], p: number[] = [];
  step = n;
  for (let i = 0; i < n; i++) { w.push(xw); p.push(xp); xw -= step; xp += step; step--; }
  return { n, w, p, rest: { w: xw, p: xp } };
}
function slideOut(xw: number, xp: number): { n: number; w: number[]; p: number[] } {
  let k = 0, step = 1, a = xw, b = xp;
  while (!(a <= -256 && b >= 256)) { a -= step; b += step; step += 2; k++; }
  const w: number[] = [], p: number[] = [];
  step = 1;
  for (let i = 0; i < k; i++) { w.push(xw); p.push(xp); xw -= step; xp += step; step += 2; }
  return { n: k, w, p };
}

/** Mode-3 warlord slide. */
function slideMode3(pw: Pair, side: number): { in: { n: number; w: number[] }; out: { n: number; w: number[] }; rest: number } {
  const sgn = side ? 1 : -1, rest = sgn * pw[1];
  let x = rest, step = 1, n = 0;
  while (!(side ? x <= pw[0] : x >= -pw[0])) { x -= sgn * step; step++; n++; }
  const w: number[] = [];
  step = n;
  for (let i = 0; i < n; i++) { w.push(x); x += sgn * step; step--; }
  let xo = rest, d = 0, k = 0;
  step = 1;
  while (!((side ? xo >= 256 : xo <= -256) && (side ? d <= -256 : d >= 256))) { xo += sgn * step; d -= sgn * step; step += 2; k++; }
  const wo: number[] = [];
  xo = rest; step = 1;
  for (let i = 0; i < k; i++) { wo.push(xo); xo += sgn * step; step += 2; }
  return { in: { n, w }, out: { n: k, w: wo }, rest };
}

/** The mode-3 cut-in text: one record per speaker. */
function skillQuotes(msgs: string[][]): Record<number, { face: number; text: string }> {
  let sum = 0;
  for (let b = 0; b < 21; b++) sum += msgs[b].length;
  if (sum !== 0x1179 - 12) return {};
  const out: Record<number, { face: number; text: string }> = {};
  for (const m of (msgs[21][12] ?? '').matchAll(/%(\d+)\{01\}"\{ESC\}s\d\{ESC\}f(\d)(.*?)\{05\}/g)) out[Number(m[1])] = { face: Number(m[2]), text: m[3].trim() };
  return out;
}

/** viewer/cutin/cutin.json. */
export function buildCutin(ctx: BuildContext, arm: Arm): Uint8Array {
  const ov = arm.overlays.get(10);
  if (!ov) throw new Error('overlay 10 missing');
  const table = Array.from({ length: 5 }, (_, k) => [0, 1].map((j) => s32(ov.bytes, TABLE_ADDR - ov.ram + 8 * k + 4 * j)));
  const slides: Record<string, unknown> = {};
  for (const w of [WARLORD_PAIR, WARLORD_PAIR_ELSE]) {
    for (let p = 0; p < 5; p++) {
      const si = slideIn(table[w], table[p]);
      slides[`${w},${p}`] = { in: si, out: slideOut(si.rest.w, si.rest.p) };
    }
  }
  const slidesMode3: Record<string, unknown> = {};
  for (const w of [WARLORD_PAIR, WARLORD_PAIR_ELSE]) for (const sd of [0, 1]) slidesMode3[`${w},${sd}`] = slideMode3(table[w], sd);
  const pk = ctx.get('data/Pokemon.dat'), wz = ctx.get('data/Waza.dat');
  const mp: number[] = [], mt: number[] = [];
  for (let i = 0; i < 200; i++) {
    mp.push((u32(pk, i * 48 + 0xc) >>> 23) & 7);
    const mv = (u32(pk, i * 48 + 0x14) >>> 10) & 0x1ff;
    mt.push((mv + 1) * 0x24 <= wz.length ? u32(wz, mv * 0x24 + 0x10) & 31 : 31);
  }
  return jsonBytes({
    version: 1, doc: 'cut-in table', table, warlord_pair: WARLORD_PAIR, warlord_pair_else: WARLORD_PAIR_ELSE,
    warlord_max_id: WARLORD_MAX_ID, consts: CUTIN_CONSTS, slides, slides_mode3: slidesMode3, model_param: mp, move_type: mt,
    skill_quotes: skillQuotes(messagesFromMsgDat(ctx.get('data/MSG.DAT'))),
  });
}


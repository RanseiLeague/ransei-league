// Pokemon sprite animation extras: attack frames (POKEMON_ATX.ALL), alternate idle frames (type-6 blob of the PAC) and the
// anim.json document. 
import { bgr555, parsePac } from './nitro.ts';
import type { PatAnim, TexSet } from './nitro.ts';

export const FPS = 60;
/** BTX0 textures base_fix_00..23 fill the first 24 sheet frames. */
export const BASE_FRAMES = 24;

export interface Frame32 { rgba: Uint8Array }

/** 32x32 4bpp frames (512 bytes each) from `d` at `start`, palette index 0 transparent; palette = first BTX0 palette. */
function frames4bpp(d: Uint8Array, start: number, count: number, palette: number[]): Frame32[] {
  const pal = palette.map(bgr555);
  const out: Frame32[] = [];
  for (let f = 0; f < count; f++) {
    const rgba = new Uint8Array(32 * 32 * 4);
    for (let k = 0; k < 1024; k++) {
      const v = (d[start + f * 512 + (k >> 1)] >> (4 * (k & 1))) & 15;
      if (v) { const c = pal[v] ?? [0, 0, 0]; rgba[k * 4] = c[0]; rgba[k * 4 + 1] = c[1]; rgba[k * 4 + 2] = c[2]; rgba[k * 4 + 3] = 255; }
    }
    out.push({ rgba });
  }
  return out;
}

const firstPalette = (btx: TexSet): number[] => { const f = btx.palettes.values().next(); return f.done ? [] : f.value; };

/** Attack frames from POKEMON_ATX.ALL[i]; the engine uploads them over texture slots 12.. in animation mode B.
 *  File order FN, BN, FR, BR with `per` frames each (symmetric species store only FN, BN). */
export function atkFrames(atx: Uint8Array, btx: TexSet, anims: Map<string, PatAnim>): { imgs: Frame32[]; per: number; nviews: number } {
  if (!atx.length) return { imgs: [], per: 0, nviews: 0 };
  const n = Math.floor(atx.length / 512);
  const hasR = [...anims.keys()].some((k) => k.includes('_FR_'));
  const nviews = hasR ? 4 : 2;
  return { imgs: frames4bpp(atx, 0, n, firstPalette(btx)), per: Math.floor(n / nviews), nviews };
}

/** Mode C ("status idle") frames: second half of the last PAC subfile when it is a raw type-6 blob (table). */
export function altFrames(pac: Uint8Array, btx: TexSet): Frame32[] {
  const subs = parsePac(pac);
  const last = subs[subs.length - 1];
  if (['BMD0', 'BTX0', 'BTP0', 'BTA0'].includes(last.magic) || last.size < 1024) return [];
  const blob = pac.subarray(last.offset, last.offset + last.size);
  const half = Math.floor(last.size / 2);
  return frames4bpp(blob, half, Math.floor(half / 512), firstPalette(btx));
}

type Seq = { frames: { tex: number; pal: number; dur: number }[]; loop: boolean };

/** The per-Pokemon anim.json document (null if there is no BTP0). `texNames` = sorted texture names (sheet frame order). */
export function buildAnimDoc(anims: Map<string, PatAnim>, texNames: string[], atk: { imgs: Frame32[]; per: number; nviews: number }, alt: Frame32[]): Record<string, unknown> {
  const tmap = new Map(texNames.map((n, k) => [n, k]));
  const seqs: Record<string, Seq> = {};
  for (const [full, a] of anims) {
    const keys = [...a.materials[0].keys].sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
    const frames = keys.map(([f, t, p], k) => {
      const end = k + 1 < keys.length ? keys[k + 1][0] : a.frames;
      return { tex: tmap.get(a.textures[t])!, pal: p, dur: end - f };
    });
    seqs[full.replace(/^POKEMON\d+_/, '')] = { frames, loop: true };
  }
  const doc: Record<string, unknown> = { fps: FPS, mirrorBase: 'left', sequences: seqs };
  for (const [key, name] of [['idleFront', 'FN_A'], ['idleBack', 'BN_A'], ['idleFrontRight', 'FR_A'], ['idleBackRight', 'BR_A']]) if (name in seqs) doc[key] = name;
  // attack (mode B): the BTP0 B sequence indexes slots 12.. which the engine fills with ATX frames of the unit's view
  const { per, nviews } = atk;
  if (per && 'FN_B' in seqs) {
    const base = seqs.FN_B.frames;
    (['FN', 'BN', 'FR', 'BR'] as const).forEach((k, view) => {
      if (view >= nviews) return;
      seqs[k + '_B'] = { frames: base.map((f) => ({ tex: BASE_FRAMES + view * per + Math.min(per - 1, Math.max(0, f.tex - 12)), pal: 0, dur: f.dur })), loop: false };
    });
    // Python max(range(n), key=(tex, -q)): highest tex, earliest on ties
    let peak = 0;
    for (let q = 1; q < base.length; q++) if (base[q].tex > base[peak].tex) peak = q;
    doc.hitAt = base.slice(0, peak).reduce((s, f) => s + f.dur, 0);
    doc.attack = { front: 'FN_B', back: 'BN_B', frontRight: nviews > 2 ? 'FR_B' : null, backRight: nviews > 2 ? 'BR_B' : null };
  }
  // alternate idle (mode C): slots 0.. are filled from the type-6 blob; the sheet keeps those frames after the ATX frames
  if (alt.length) {
    const abase = BASE_FRAMES + atk.imgs.length;
    for (const k of ['FN_C', 'BN_C', 'FR_C', 'BR_C']) {
      if (k in seqs) seqs[k].frames = seqs[k].frames.map((f) => ({ tex: abase + Math.min(alt.length - 1, f.tex), pal: f.pal, dur: f.dur }));
    }
    if ('FN_C' in seqs) doc.alt = { front: 'FN_C', back: 'BN_C', frontRight: 'FR_C' in seqs ? 'FR_C' : null, backRight: 'BR_C' in seqs ? 'BR_C' : null };
  }
  // hit reaction (mode D): DTX frames are already in texture slots 12..23 of the BTX0
  for (const k of ['FN_D', 'BN_D', 'FR_D', 'BR_D']) if (k in seqs) seqs[k].loop = false;
  if ('FN_D' in seqs) doc.hit = { front: 'FN_D', back: 'BN_D', frontRight: 'FR_D' in seqs ? 'FR_D' : null, backRight: 'BR_D' in seqs ? 'BR_D' : null };
  return doc;
}

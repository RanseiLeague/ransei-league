// NITRO BCA0 (JNT0 joint animation) decoder + joint.json for battle props and MAP34_02. (which cites the ROM's own
// evaluator per rule); the Python tool stays the reference.
import { magic, s16, s32, u16, u32 } from './bytes.ts';
import { ident, mmul, nodeWorld, parsePac, readDict } from './nitro.ts';
import type { Acc, Mat, Model, Srt, Tag } from './nitro.ts';
import { pyRound } from './objexport.ts';

type V3 = [number, number, number];
type Axis = ['c', number, number?] | ['t', number, number];
interface Rec {
  flags: number; identity: boolean;
  T: null | 'base' | Axis[]; R: null | 'base' | ['c', number] | ['t', number, number]; S: null | 'base' | Axis[];
}
export interface Bca0Anim { name: string; frames: number; flags: number; pivot: number; basis: number; nodes: Map<number, Rec>; b: Uint8Array; a: number }

export function parseBca0(b: Uint8Array, base = 0): Bca0Anim[] {
  if (magic(b, base) !== 'BCA0') throw new Error('BCA0: bad magic');
  const jnt = base + u32(b, base + 0x10);
  if (magic(b, jnt) !== 'JNT0') throw new Error('BCA0: no JNT0');
  const out: Bca0Anim[] = [];
  for (const e of readDict(b, jnt + 8)) {
    const a = jnt + u32(e.data, 0);
    if (b[a] !== 0x4a || b[a + 1] !== 0 || b[a + 2] !== 0x41 || b[a + 3] !== 0x43) throw new Error('JNT0: bad animation block');
    const frames = u16(b, a + 4), nn = u16(b, a + 6);
    const anim: Bca0Anim = { name: e.name, frames, flags: u32(b, a + 8), pivot: a + u32(b, a + 0x0c), basis: a + u32(b, a + 0x10), nodes: new Map(), b, a };
    for (let i = 0; i < nn; i++) {
      let p = a + u16(b, a + 0x14 + 2 * i);
      const w = u32(b, p), f = w & 0xffff, node = w >>> 24;
      p += 4;
      const rec: Rec = { flags: f, T: null, R: null, S: null, identity: !!(f & 1) };
      if (f & 1) { anim.nodes.set(node, rec); continue; }
      if (!(f & 6)) {
        const ax: Axis[] = [];
        for (let k = 0; k < 3; k++) {
          if (f & (8 << k)) { ax.push(['c', s32(b, p)]); p += 4; } else { ax.push(['t', u32(b, p), u32(b, p + 4)]); p += 8; }
        }
        rec.T = ax;
      } else if (f & 4 && !(f & 2)) rec.T = 'base';
      if (!(f & 0xc0)) {
        if (f & 0x100) { rec.R = ['c', u32(b, p)]; p += 4; } else { rec.R = ['t', u32(b, p), u32(b, p + 4)]; p += 8; }
      } else if (f & 0x80 && !(f & 0x40)) rec.R = 'base';
      if (!(f & 0x600)) {
        const ax: Axis[] = [];
        for (let k = 0; k < 3; k++) {
          if (f & (0x800 << k)) ax.push(['c', s32(b, p), s32(b, p + 4)]); else ax.push(['t', u32(b, p), u32(b, p + 4)]);
          p += 8;
        }
        rec.S = ax;
      } else if (f & 0x400 && !(f & 0x200)) rec.S = 'base';
      anim.nodes.set(node, rec);
    }
    out.push(anim);
  }
  return out;
}

/** The BCA0 animations of a PAC, or null. */
export function loadBca0(pac: Uint8Array): Bca0Anim[] | null {
  const e = parsePac(pac).find((x) => x.magic === 'BCA0');
  return e ? parseBca0(pac, e.offset) : null;
}

type Pick = { one: number } | { i: number; j: number; wi: number; wj: number };
function pick(info: number, f: number): Pick {
  const last = (info >>> 16) & 0x1fff;
  if (info & 0x40000000) {
    if (!(f & 1)) return { one: f >> 1 };
    if (f > last) return { one: (last >> 1) + 1 };
    return { i: f >> 1, j: (f >> 1) + 1, wi: 1, wj: 1 };
  }
  if (info & 0x80000000) {
    const r = f & 3;
    if (!r) return { one: f >> 2 };
    if (f > last) return { one: r + (last >> 2) };
    const i = f >> 2;
    if (r === 2) return { i, j: i + 1, wi: 1, wj: 1 };
    return r === 1 ? { i, j: i + 1, wi: 3, wj: 1 } : { i: i + 1, j: i, wi: 3, wj: 1 };
  }
  return { one: f };
}
const fdiv = (x: number, d: number): number => Math.floor(x / d);   // Python's arithmetic >> on values that may leave 32 bits

function trans(an: Bca0Anim, info: number, off: number, f: number): number {
  const b = an.b, d = an.a + off, narrow = info & 0x20000000;
  const get = (i: number): number => (narrow ? s16(b, d + 2 * i) : s32(b, d + 4 * i));
  const k = pick(info, f);
  if ('one' in k) return get(k.one);
  if (k.wi === 1) return narrow ? (get(k.i) + get(k.j)) >> 1 : (get(k.j) >> 1) + (get(k.i) >> 1);
  return fdiv(3 * get(k.i) + get(k.j), 4);
}

function scale(an: Bca0Anim, info: number, off: number, f: number): [number, number] {
  const b = an.b, d = an.a + off, narrow = info & 0x20000000;
  const get = (i: number): [number, number] => (narrow ? [s16(b, d + 4 * i), s16(b, d + 4 * i + 2)] : [s32(b, d + 8 * i), s32(b, d + 8 * i + 4)]);
  const k = pick(info, f);
  if ('one' in k) return get(k.one);
  const a = get(k.i), c = get(k.j);
  if (k.wi === 1) return [fdiv(a[0] + c[0], 2), fdiv(a[1] + c[1], 2)];
  return [fdiv(3 * a[0] + c[0], 4), fdiv(3 * a[1] + c[1], 4)];
}

/** ARM9 table: per pivot 0..8 the four matrix slots of A, B, +-B, +-A. */
const PIVOT_SLOTS: number[][] = (() => {
  const t: number[][] = [];
  for (let p = 0; p < 9; p++) {
    const r = Math.floor(p / 3), c = p % 3, sl: number[] = [];
    for (let i = 0; i < 3; i++) if (i !== r) for (let j = 0; j < 3; j++) if (j !== c) sl.push(3 * i + j);
    t.push(sl);
  }
  return t;
})();

/** Rotation index -> row-vector 3x3 (bit 15 = pivot entry, else basis entry). */
function rotMatrix(an: Bca0Anim, v: number): number[][] {
  const b = an.b, idx = v & 0x7fff;
  if (v & 0x8000) {
    const m = new Array<number>(9).fill(0);
    const e = an.pivot + 6 * idx;
    const info = s16(b, e), A = s16(b, e + 2), B = s16(b, e + 4);
    const p = info & 0xf;
    m[p] = info & 0x10 ? -4096 : 4096;
    const sl = PIVOT_SLOTS[p];
    m[sl[0]] = A; m[sl[1]] = B;
    m[sl[2]] = info & 0x20 ? -B : B;
    m[sl[3]] = info & 0x40 ? -A : A;
    return [0, 1, 2].map((i) => [0, 1, 2].map((j) => m[3 * i + j] / 4096));
  }
  const e = an.basis + 10 * idx;
  const w = [0, 1, 2, 3, 4].map((k) => s16(b, e + 2 * k));
  let low = ((w[4] & 7) << 12) | ((w[0] & 7) << 9) | ((w[1] & 7) << 6) | ((w[2] & 7) << 3) | (w[3] & 7);
  low = (((low & 0x1fff) ^ 0x1000) - 0x1000);
  const r0 = [w[0] >> 3, w[1] >> 3, w[2] >> 3], r1 = [w[3] >> 3, w[4] >> 3, low];
  const r2 = [fdiv(r0[1] * r1[2] - r0[2] * r1[1], 4096), fdiv(r0[2] * r1[0] - r0[0] * r1[2], 4096), fdiv(r0[0] * r1[1] - r0[1] * r1[0], 4096)];
  return [r0, r1, r2].map((r) => r.map((x) => x / 4096));
}

function norm(v: number[]): number[] {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1.0;
  return v.map((x) => x / n);
}

function rot(an: Bca0Anim, info: number, off: number, f: number): number[][] {
  const b = an.b, d = an.a + off, k = pick(info, f);
  if ('one' in k) return rotMatrix(an, u16(b, d + 2 * k.one));
  const A = rotMatrix(an, u16(b, d + 2 * k.i)), B = rotMatrix(an, u16(b, d + 2 * k.j));
  return [0, 1, 2].map((r) => norm([0, 1, 2].map((c) => k.wi * A[r][c] + k.wj * B[r][c])));
}

type Srt4 = Srt;
export function nodeSrt(an: Bca0Anim, model: Model, node: number, f0: number): Srt4 {
  const f = Math.max(0, Math.min(f0, an.frames - 1));
  const s0 = model.srt[node];
  const rec = an.nodes.get(node);
  if (!rec) return s0;
  const one: V3 = [1, 1, 1];
  if (rec.identity) return { T: [0, 0, 0], R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], S: one, Si: one };
  const T: V3 = rec.T === null ? [0, 0, 0] : rec.T === 'base' ? s0.T
    : rec.T.map((x) => (x[0] === 'c' ? x[1] : trans(an, x[1], x[2], f)) / 4096) as V3;
  const R = rec.R === null ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : rec.R === 'base' ? s0.R
    : rec.R[0] === 'c' ? rotMatrix(an, rec.R[1] & 0xffff) : rot(an, rec.R[1], rec.R[2]!, f);
  let S: V3, Si: V3;
  if (rec.S === null) { S = one; Si = one; } else if (rec.S === 'base') { S = s0.S; Si = s0.Si; } else {
    const pr = rec.S.map((x) => (x[0] === 'c' ? [x[1], x[2]!] : scale(an, x[1], x[2]!, f)));
    S = pr.map((q) => q[0] / 4096) as V3; Si = pr.map((q) => q[1] / 4096) as V3;
  }
  return { T, R, S, Si };
}

/** node -> animated world matrix at frame f. */
export function worldAt(an: Bca0Anim, model: Model, f: number): Map<number, Mat> {
  const W = new Map<number, Mat>(), A = new Map<number, Acc | undefined>();
  const w = (n: number): Mat => {
    if (!W.has(n)) {
      const p = model.parent.get(n) ?? null;
      if (p !== null) w(p);
      const [m, acc] = nodeWorld(p !== null ? W.get(p)! : ident(), p !== null ? A.get(p) : undefined, nodeSrt(an, model, n, f), model.scaling);
      W.set(n, m); A.set(n, acc);
    }
    return W.get(n)!;
  };
  for (const n of model.parent.keys()) w(n);
  return W;
}

function tagMatrix(tag: Tag, W: Map<number, Mat>, model: Model): Mat {
  if (tag.terms === undefined) return W.get(tag.node)!;
  const m: Mat = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (const [src, nd, w] of tag.terms) {
    const t = mmul(W.get(src!)!, model.invBind(nd));
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) m[i][j] += w * t[i][j];
  }
  return m;
}
const tagJson = (t: Tag): unknown => (t.terms === undefined ? t.node : t.terms.map((x) => [...x]));
const row12 = (d: Mat): number[] => { const r: number[] = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) r.push(pyRound(d[i][j], 5)); return r; };

export interface JointDoc { fps: number; delta?: boolean; shapes: Record<string, number | number[]>; tags: unknown[]; anims: { name: string; frames: number; m: number[][] }[] }

/** joint.json of a prop (null without BCA0): per-shape tag indices and, per animation and frame, each tag's matrix. */
export function buildJoint(pac: Uint8Array, model: Model): JointDoc | null {
  const anims = loadBca0(pac);
  if (!anims || !anims.length) return null;
  const tags: Tag[] = [], keys = new Map<string, number>();
  const shapes: Record<string, number | number[]> = {};
  for (const me of model.meshes) {
    const vt: number[] = [];
    for (const tri of me.tris) for (const v of tri) {
      const t = v.tag!;
      if (t.terms && t.terms.some((x) => x[0] === null)) throw new Error('joint: unresolved NODEMIX source');
      let i = keys.get(t.key);
      if (i === undefined) { i = tags.length; keys.set(t.key, i); tags.push(t); }
      vt.push(i);
    }
    const nm = 'shape' + me.shape;
    const v = vt.length && new Set(vt).size === 1 ? vt[0] : vt;
    if (nm in shapes && JSON.stringify(shapes[nm]) !== JSON.stringify(v)) throw new Error('joint: shape drawn with different matrices ' + nm);
    shapes[nm] = v;
  }
  const doc: JointDoc = { fps: 60, shapes, tags: tags.map(tagJson), anims: [] };
  for (const a of anims) {
    const fr: number[][] = [];
    for (let f = 0; f < a.frames; f++) {
      const W = worldAt(a, model, f);
      const row: number[] = [];
      for (const t of tags) row.push(...row12(tagMatrix(t, W, model)));
      fr.push(row);
    }
    doc.anims.push({ name: a.name, frames: a.frames, m: fr });
  }
  return doc;
}

function affineInv(m: Mat): Mat | null {
  const a = [0, 1, 2].map((i) => m[i].slice(0, 3));
  const det = a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
    + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  if (Math.abs(det) < 1e-12) return null;
  const c = [0, 1, 2].map((i) => [0, 1, 2].map((j) =>
    (a[(j + 1) % 3][(i + 1) % 3] * a[(j + 2) % 3][(i + 2) % 3] - a[(j + 1) % 3][(i + 2) % 3] * a[(j + 2) % 3][(i + 1) % 3]) / det));
  const t = [0, 1, 2].map((i) => -(c[i][0] * m[0][3] + c[i][1] * m[1][3] + c[i][2] * m[2][3]));
  return [[...c[0], t[0]], [...c[1], t[1]], [...c[2], t[2]], [0, 0, 0, 1]];
}

/** joint.json of a battle MAP with a BCA0 (MAP34_02): per-tag DELTA animated(f) x bind^-1; only the shapes the animation moves are listed. */
export function buildMapJoint(pac: Uint8Array, model: Model): JointDoc | null {
  const anims = loadBca0(pac);
  if (!anims || !anims.length) return null;
  const bind = new Map<string, Mat>();
  const delta = (t: Tag, W: Map<number, Mat>): Mat => {
    let k = bind.get(t.key);
    if (!k) { k = affineInv(tagMatrix(t, model.world, model))!; bind.set(t.key, k); }
    return mmul(tagMatrix(t, W, model), k);
  };
  const shapeTags = new Map<string, Tag[]>();
  for (const me of model.meshes) {
    const nm = 'shape' + me.shape;
    if (!shapeTags.has(nm)) shapeTags.set(nm, []);
    for (const tri of me.tris) for (const v of tri) shapeTags.get(nm)!.push(v.tag!);
  }
  const worlds = anims.map((a) => Array.from({ length: a.frames }, (_, f) => worldAt(a, model, f)));
  const moved = new Set<string>();
  for (const ts of shapeTags.values()) {
    for (const t of ts) {
      if (moved.has(t.key)) continue;
      outer: for (const Ws of worlds) for (const W of Ws) {
        const d = delta(t, W);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) if (Math.abs(d[i][j] - (i === j ? 1 : 0)) > 1e-5) { moved.add(t.key); break outer; }
      }
    }
  }
  const tags: Tag[] = [], keys: string[] = [];
  const shapes: Record<string, number | number[]> = {};
  for (const [nm, ts] of shapeTags) {
    if (!ts.some((t) => moved.has(t.key))) continue;
    const vt: number[] = [];
    for (const t of ts) {
      if (!keys.includes(t.key)) { tags.push(t); keys.push(t.key); }
      vt.push(keys.indexOf(t.key));
    }
    shapes[nm] = new Set(vt).size === 1 ? vt[0] : vt;
  }
  const doc: JointDoc = { fps: 60, delta: true, shapes, tags: tags.map(tagJson), anims: [] };
  anims.forEach((a, ai) => {
    doc.anims.push({ name: a.name, frames: a.frames, m: worlds[ai].map((W) => { const row: number[] = []; for (const t of tags) row.push(...row12(delta(t, W))); return row; }) });
  });
  return doc;
}

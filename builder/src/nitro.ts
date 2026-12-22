// Nitro 3D formats: PAC container, BTX0/TEX0 textures, BMD0/MDL0 models (GX display lists).
// Kept numerically identical to the Python
// reference (same operation order in double precision) so the golden tests can compare bounding boxes.
import { magic, s16, s32, sext, u16, u32 } from './bytes.ts';

// ------------------------------------------------------------------ PAC
const PAC_MAGICS = [0x0040e3c4, 0x0040e3bc];

export interface PacEntry { offset: number; size: number; magic: string }

export function parsePac(b: Uint8Array): PacEntry[] {
  if (!PAC_MAGICS.includes(u32(b, 0))) throw new Error('PAC: bad magic');
  const n = u32(b, 8);
  if (n > 64) throw new Error('PAC: implausible subfile count');
  const offs: number[] = [];
  for (let i = 0; i < n; i++) offs.push(u32(b, 12 + 4 * i));
  const out: PacEntry[] = [];
  for (let i = 0; i < n; i++) {
    const end = i + 1 < n ? offs[i + 1] : b.length;
    out.push({ offset: offs[i], size: end - offs[i], magic: magic(b, offs[i]) });
  }
  return out;
}

// ------------------------------------------------------------------ dictionary
export interface DictEntry { name: string; data: Uint8Array }

export function readDict(b: Uint8Array, d: number): DictEntry[] {
  const n = b[d + 1];
  const size = u16(b, d + 2);
  const namesOff = d + size - 16 * n;
  const entStart = d + 8 + 4 * (n + 1) + 4;
  const unit = n ? Math.floor((namesOff - entStart) / n) : 0;
  const res: DictEntry[] = [];
  for (let i = 0; i < n; i++) {
    let name = '';
    for (let k = 0; k < 16; k++) {
      const c = b[namesOff + 16 * i + k];
      if (!c) break;
      name += String.fromCharCode(c);
    }
    res.push({ name, data: b.subarray(entStart + unit * i, entStart + unit * (i + 1)) });
  }
  return res;
}

// ------------------------------------------------------------------ textures
export interface Texture {
  name: string; w: number; h: number; fmt: number; c0t: number;
  data: Uint8Array; info: Uint8Array | null; repeat: [number, number]; flip: [number, number];
}
export interface TexSet { textures: Texture[]; palettes: Map<string, number[]> }

export function bgr555(c: number): [number, number, number] {
  const r = c & 31, g = (c >> 5) & 31, bl = (c >> 10) & 31;
  return [(r << 3) | (r >> 2), (g << 3) | (g >> 2), (bl << 3) | (bl >> 2)];
}

/** Decode to RGBA bytes, row-major. Transparent indices keep their colour (alpha 0), like the reference. */
export function decodeTexture(t: Texture, pal: number[]): Uint8Array {
  const { w, h, fmt, c0t: color0Transp, data } = t;
  const px = new Uint8Array(w * h * 4);
  const P = pal.map(bgr555);
  const put = (i: number, c: readonly number[], a: number): void => {
    px[i * 4] = c[0]; px[i * 4 + 1] = c[1]; px[i * 4 + 2] = c[2]; px[i * 4 + 3] = a;
  };
  const pc = (i: number, idx: number, a: number): void => put(i, idx < P.length ? P[idx] : [255, 0, 255], a);
  const n = w * h;
  if (fmt === 1) {
    for (let i = 0; i < n; i++) { const v = data[i]; pc(i, v & 31, Math.floor(((v >> 5) * 255) / 7)); }
  } else if (fmt === 2) {
    for (let i = 0; i < n; i++) {
      const idx = (data[i >> 2] >> ((i & 3) * 2)) & 3;
      pc(i, idx, idx === 0 && color0Transp ? 0 : 255);
    }
  } else if (fmt === 3) {
    for (let i = 0; i < n; i++) {
      const idx = (data[i >> 1] >> ((i & 1) * 4)) & 15;
      pc(i, idx, idx === 0 && color0Transp ? 0 : 255);
    }
  } else if (fmt === 4) {
    for (let i = 0; i < n; i++) pc(i, data[i], data[i] === 0 && color0Transp ? 0 : 255);
  } else if (fmt === 6) {
    for (let i = 0; i < n; i++) { const v = data[i]; pc(i, v & 7, Math.floor(((v >> 3) * 255) / 31)); }
  } else if (fmt === 7) {
    for (let i = 0; i < n; i++) {
      const c = u16(data, i * 2);
      put(i, bgr555(c), c & 0x8000 ? 255 : 0);
    }
  } else if (fmt === 5) {
    const info = t.info;
    if (!info) throw new Error('4x4 texture without palette-index data');
    const bw = w >> 2;
    for (let by = 0; by < h >> 2; by++) {
      for (let bx = 0; bx < bw; bx++) {
        const bi = by * bw + bx;
        const tex = u32(data, bi * 4);
        const inf = u16(info, bi * 2);
        const base = (inf & 0x3fff) * 2;
        const mode = inf >> 14;
        const col = (k: number): [number, number, number] => (base + k < P.length ? P[base + k] : [255, 0, 255]);
        const c0 = col(0), c1 = col(1);
        let pal4: number[][];
        if (mode === 0) pal4 = [[...c0, 255], [...c1, 255], [...col(2), 255], [0, 0, 0, 0]];
        else if (mode === 1) {
          const avg = [Math.floor((c0[0] + c1[0]) / 2), Math.floor((c0[1] + c1[1]) / 2), Math.floor((c0[2] + c1[2]) / 2)];
          pal4 = [[...c0, 255], [...c1, 255], [...avg, 255], [0, 0, 0, 0]];
        } else if (mode === 2) pal4 = [0, 1, 2, 3].map((k) => [...col(k), 255]);
        else {
          const m1 = [0, 1, 2].map((q) => Math.floor((5 * c0[q] + 3 * c1[q]) / 8));
          const m2 = [0, 1, 2].map((q) => Math.floor((3 * c0[q] + 5 * c1[q]) / 8));
          pal4 = [[...c0, 255], [...c1, 255], [...m1, 255], [...m2, 255]];
        }
        for (let k = 0; k < 16; k++) {
          const x = bx * 4 + (k & 3), y = by * 4 + (k >> 2);
          const c = pal4[(tex >>> (2 * k)) & 3];
          put(y * w + x, c, c[3]);
        }
      }
    }
  }
  return px;
}

/** Parse a BTX0 file (or BTX0 inside a PAC at `base`). */
export function parseBtx0(b: Uint8Array, base = 0): TexSet {
  if (magic(b, base) !== 'BTX0') throw new Error('BTX0: bad magic');
  const nblk = u16(b, base + 0x0e);
  let t = -1;
  for (let i = 0; i < nblk; i++) {
    const o = base + u32(b, base + 0x10 + 4 * i);
    if (magic(b, o) === 'TEX0') t = o;
  }
  if (t < 0) throw new Error('BTX0: no TEX0 block');
  return parseTex0(b, t);
}

export function parseTex0(b: Uint8Array, t: number): TexSet {
  if (magic(b, t) !== 'TEX0') throw new Error('TEX0: bad magic');
  const texInfo = t + u16(b, t + 0x0e);
  const texData = t + u32(b, t + 0x14);
  const compData = t + u32(b, t + 0x24);
  const compInfo = t + u32(b, t + 0x28);
  const palInfo = t + u32(b, t + 0x34);
  const palData = t + u32(b, t + 0x38);
  const tsize = u32(b, t + 4);
  const palettes = new Map<string, number[]>();
  const pents = readDict(b, palInfo);
  const offs = pents.map((e) => u16(e.data, 0) * 8).sort((x, y) => x - y);
  const palEnd = t + tsize;
  for (const e of pents) {
    const o = u16(e.data, 0) * 8;
    const nxt = offs.find((x) => x > o);
    const end = nxt !== undefined ? nxt : palEnd - palData;
    const pal: number[] = [];
    for (let i = 0; i < Math.max(0, (end - o) >> 1); i++) pal.push(u16(b, palData + o + 2 * i));
    palettes.set(e.name, pal);
  }
  const textures: Texture[] = [];
  for (const e of readDict(b, texInfo)) {
    const off = u16(e.data, 0) * 8;
    const prm = u16(e.data, 2);
    const w = 8 << ((prm >> 4) & 7), h = 8 << ((prm >> 7) & 7);
    const fmt = (prm >> 10) & 7, c0t = (prm >> 13) & 1;
    if (fmt === 0) continue;
    const bits = [0, 8, 2, 4, 8, 2, 8, 16][fmt];
    const n = (w * h * bits) >> 3;
    let d: Uint8Array;
    let info: Uint8Array | null = null;
    if (fmt === 5) {
      d = b.subarray(compData + off, compData + off + n);
      info = b.subarray(compInfo + (off >> 1), compInfo + (off >> 1) + (n >> 1));
    } else {
      d = b.subarray(texData + off, texData + off + n);
    }
    if (d.length < n) throw new Error('texture data runs past the end of the file');
    textures.push({
      name: e.name, w, h, fmt, c0t, data: d, info,
      repeat: [prm & 1, (prm >> 1) & 1], flip: [(prm >> 2) & 1, (prm >> 3) & 1],
    });
  }
  return { textures, palettes };
}

/** Palette for a texture: explicit name, else same name, else name prefix, else name+'_pl', else the first. */
export function pickPalette(set: TexSet, tex: Texture, palName?: string | null): number[] {
  const p = set.palettes;
  if (palName && p.has(palName)) return p.get(palName)!;
  if (p.has(tex.name)) return p.get(tex.name)!;
  for (const [n, v] of p) if (n.startsWith(tex.name)) return v;
  if (p.has(tex.name + '_pl')) return p.get(tex.name + '_pl')!;
  const first = p.values().next();
  return first.done ? [] : first.value;
}

// ------------------------------------------------------------------ matrices (4x4, column-vector convention)
export type Mat = number[][];
export const ident = (): Mat => [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
export function mmul(a: Mat, b: Mat): Mat {
  const r: Mat = [];
  for (let i = 0; i < 4; i++) {
    const row: number[] = [];
    for (let j = 0; j < 4; j++) row.push(a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j] + a[i][3] * b[3][j]);
    r.push(row);
  }
  return r;
}
type V3 = [number, number, number];
const mapply = (m: Mat, v: readonly number[]): V3 => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2] + m[0][3],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2] + m[1][3],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2] + m[2][3],
];

// ------------------------------------------------------------------ models
/** Which matrix a vertex is drawn with: a node, or a NODEMIX blend `sum w * world[src] * invBind[nd]` (src = node id the slot was stored from, null if unknown). */
export type Tag = { key: string; node: number } | { key: string; node?: undefined; terms: [number | null, number, number][] };
export interface Vert { pos: V3; uv: [number, number]; nrm: V3; /** matrix tag + position before it (model-local x posScale), for joint animation */ tag?: Tag; local?: V3 }
export type Tri = [Vert, Vert, Vert];
export interface Material {
  name: string; tex: string | null; pal: string | null; diffamb: number; polyattr: number; texparam: number;
  w: number; h: number; flag: number; magw: number; magh: number;
}
export interface MeshDraw { material: number; shape: number; tris: Tri[] }
export interface Model {
  name: string; nodes: string[]; materials: Material[]; meshes: MeshDraw[]; posScale: number;
  /** MdlInfo scalingRule (0 standard, 1 Maya SSC, 2 Si3d) */
  scaling: number;
  /** per node: translation, row-vector rotation, scale, stored inverse scale */
  srt: Srt[];
  /** node -> parent node (null = root) for the nodes the SBC drew, and node -> bind-pose world matrix */
  parent: Map<number, number | null>;
  world: Map<number, Mat>;
  invBind: (n: number) => Mat;
}
export interface Bmd0 { models: Model[]; tex0: TexSet | null }

const GX_PARAMS: Record<number, number> = {
  0x00: 0, 0x10: 1, 0x11: 0, 0x12: 1, 0x13: 1, 0x14: 1, 0x15: 0, 0x16: 16, 0x17: 12, 0x18: 16, 0x19: 12,
  0x1a: 9, 0x1b: 3, 0x1c: 3, 0x20: 1, 0x21: 1, 0x22: 1, 0x23: 2, 0x24: 1, 0x25: 1, 0x26: 1, 0x27: 1,
  0x28: 1, 0x29: 1, 0x2a: 1, 0x2b: 1, 0x30: 1, 0x31: 1, 0x32: 1, 0x33: 1, 0x34: 32, 0x40: 1, 0x41: 0,
  0x50: 1, 0x60: 1, 0x70: 3, 0x71: 2, 0x72: 1,
};

export interface Srt { T: V3; R: number[][]; S: V3; Si: V3 }

/** Node transform: translation, the file's row-vector 3x3, scale and its stored inverse. */
function parseNodeSrt(b: Uint8Array, o0: number): Srt {
  let o = o0;
  const flags = u16(b, o);
  const m00 = s16(b, o + 2);
  o += 4;
  let T: V3 = [0, 0, 0];
  if (!(flags & 1)) {
    T = [s32(b, o) / 4096, s32(b, o + 4) / 4096, s32(b, o + 8) / 4096];
    o += 12;
  }
  let R: number[][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (!(flags & 2)) {
    if (flags & 8) {
      const A = s16(b, o) / 4096, B = s16(b, o + 2) / 4096;
      o += 4;
      const idx = (flags >> 4) & 15, neg = (flags >> 8) & 15;
      const r = Math.floor(idx / 3), c = idx % 3;
      R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      R[r][c] = neg & 1 ? -1 : 1;
      const C = neg & 2 ? -B : B;
      const D = neg & 4 ? -A : A;
      const rows = [0, 1, 2].filter((i) => i !== r), cols = [0, 1, 2].filter((i) => i !== c);
      R[rows[0]][cols[0]] = A; R[rows[0]][cols[1]] = B;
      R[rows[1]][cols[0]] = C; R[rows[1]][cols[1]] = D;
    } else {
      const v = [m00 / 4096];
      for (let i = 0; i < 8; i++) v.push(s16(b, o + 2 * i) / 4096);
      o += 16;
      R = [v.slice(0, 3), v.slice(3, 6), v.slice(6, 9)];
    }
  }
  let S: V3 = [1, 1, 1], Si: V3 = [1, 1, 1];
  if (!(flags & 4)) {
    S = [s32(b, o) / 4096, s32(b, o + 4) / 4096, s32(b, o + 8) / 4096];
    Si = [s32(b, o + 12) / 4096, s32(b, o + 16) / 4096, s32(b, o + 20) / 4096];
  }
  return { T, R, S, Si };
}

/** Column-form 4x4 from translation, row-vector rotation and scale: v' = v S R + T. */
function srtMatrix({ T, R, S }: Srt): Mat {
  const m = ident();
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) m[i][j] = R[j][i] * S[j];
    m[i][3] = T[i];
  }
  return m;
}

export type Acc = [V3, V3];
/** World matrix and accumulated (scale, inverse scale) of a node from its parent's. scalingRule 2 (Si3d, every map and prop): NNS
 *  getJointScale / sendJointSRT: world = parent * Trans(T) * Sp^-1 * R * Sp * S. Rule 0: parent * T * R * S
 *. */
export function nodeWorld(pw: Mat, pacc: Acc | undefined, n: Srt, rule: number): [Mat, Acc | undefined] {
  let Sp: V3, Spi: V3;
  [Sp, Spi] = pacc ?? [[1, 1, 1], [1, 1, 1]];
  const acc: Acc | undefined = rule === 2
    ? [[Sp[0] * n.S[0], Sp[1] * n.S[1], Sp[2] * n.S[2]], [Spi[0] * n.Si[0], Spi[1] * n.Si[1], Spi[2] * n.Si[2]]] : undefined;
  if (rule !== 2) { Sp = [1, 1, 1]; Spi = [1, 1, 1]; }
  const m = ident();
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) m[i][j] = Spi[i] * n.R[j][i] * Sp[j] * n.S[j];
    m[i][3] = Spi[i] * Sp[i] * n.T[i];
  }
  return [mmul(pw, m), acc];
}

export function parseBmd0(b: Uint8Array, base = 0): Bmd0 {
  if (magic(b, base) !== 'BMD0') throw new Error('BMD0: bad magic');
  const nblk = u16(b, base + 0x0e);
  const res: Bmd0 = { models: [], tex0: null };
  for (let i = 0; i < nblk; i++) {
    const blk = base + u32(b, base + 0x10 + 4 * i);
    const mg = magic(b, blk);
    if (mg === 'MDL0') {
      for (const e of readDict(b, blk + 8)) res.models.push(parseModel(b, blk + u32(e.data, 0), e.name));
    } else if (mg === 'TEX0') {
      res.tex0 = parseTex0(b, blk);
    }
  }
  return res;
}

function parseModel(b: Uint8Array, m: number, name: string): Model {
  const sbc = m + u32(b, m + 4), matb = m + u32(b, m + 8), shpb = m + u32(b, m + 12), envb = m + u32(b, m + 16);
  const scaling = b[m + 0x15];
  const posScale = s32(b, m + 0x1c) / 4096;
  const nodeDict = readDict(b, m + 0x40);
  const srt = nodeDict.map((e) => parseNodeSrt(b, m + 0x40 + u32(e.data, 0)));
  const nodes = nodeDict.map((e) => ({ name: e.name }));
  const texDict = readDict(b, matb + u16(b, matb));
  const palDict = readDict(b, matb + u16(b, matb + 2));
  const mats: Material[] = [];
  for (const e of readDict(b, matb + 4)) {
    const mo = matb + u32(e.data, 0);
    mats.push({
      name: e.name, tex: null, pal: null, diffamb: u32(b, mo + 4), polyattr: u32(b, mo + 0x0c), texparam: u32(b, mo + 0x14),
      w: u16(b, mo + 0x20), h: u16(b, mo + 0x22), flag: u16(b, mo + 0x1e),
      magw: s32(b, mo + 0x24) / 4096, magh: s32(b, mo + 0x28) / 4096,
    });
  }
  for (const [dict, key] of [[texDict, 'tex'], [palDict, 'pal']] as const) {
    for (const e of dict) {
      const off = u16(e.data, 0), cnt = e.data[2];
      for (let k = 0; k < cnt; k++) {
        const mi = b[matb + off + k];
        if (mi < mats.length) mats[mi][key] = e.name;
      }
    }
  }
  const shapes: Uint8Array[] = [];
  for (const e of readDict(b, shpb)) {
    const po = shpb + u32(e.data, 0);
    const dlo = po + u32(b, po + 8), dls = u32(b, po + 12);
    shapes.push(b.subarray(dlo, dlo + dls));
  }

  // SBC (render commands)
  const sizes: Record<number, number> = { 0x00: 0, 0x01: 0, 0x02: 2, 0x03: 1, 0x04: 1, 0x05: 1, 0x06: 3, 0x07: 1, 0x08: 1, 0x0b: 0, 0x0c: 2, 0x0d: 2 };
  const cmds: [number, Uint8Array][] = [];
  let p = sbc;
  while (p < matb) {
    const c = b[p++];
    const op = c & 0x1f;
    if (op === 0x01) break;
    if (op === 0x09) {
      const n = b[p + 1];
      cmds.push([c, b.subarray(p, p + 2 + 3 * n)]);
      p += 2 + 3 * n;
      continue;
    }
    let sz = sizes[op];
    if (sz === undefined) throw new Error('unknown SBC op ' + c.toString(16));
    if (op === 0x06) sz = 3 + (c === 0x26 || c === 0x46 ? 1 : c === 0x66 ? 2 : 0);
    cmds.push([c, b.subarray(p, p + sz)]);
    p += sz;
  }
  // inverse bind matrices (envelope block): per node id 84 bytes = MtxFx43 (row-vector 3x3 + translation row, fx32) + normal matrix
  const invBind = (n: number): Mat => {
    const q = envb + 84 * n;
    const v: number[] = [];
    for (let i = 0; i < 12; i++) v.push(s32(b, q + 4 * i) / 4096);
    return [[v[0], v[3], v[6], v[9]], [v[1], v[4], v[7], v[10]], [v[2], v[5], v[8], v[11]], [0, 0, 0, 1]];
  };
  const world = new Map<number, Mat>();
  const acc = new Map<number, Acc | undefined>();
  const stack = new Map<number, Mat>();
  const parentOf = new Map<number, number | null>();
  const slotNode = new Map<number, number | null>();
  const slotTag = new Map<number, Tag>();
  let curTag: Tag | undefined;
  let cur = ident();
  let curMat = 0;
  const meshes: MeshDraw[] = [];
  for (const [c, pr] of cmds) {
    const op = c & 0x1f;
    if (op === 0x06) {
      const node = pr[0], parent = pr[1];
      const hasP = parent !== node && world.has(parent);
      const pw = hasP ? world.get(parent)! : ident();
      if (node < srt.length) {
        const [w, a2] = nodeWorld(pw, hasP ? acc.get(parent) : undefined, srt[node], scaling);
        world.set(node, w); acc.set(node, a2);
      } else world.set(node, pw);
      cur = world.get(node)!; curTag = { key: 'n' + node, node };
      parentOf.set(node, parent !== node && world.has(parent) ? parent : null);
      // NODEDESC 0x26: store to slot p3; 0x46: restore p3 first (world[] already uses the parent); 0x66: restore p4, store p3
      if (c === 0x26 || c === 0x66) { stack.set(pr[3], cur); slotNode.set(pr[3], node); slotTag.set(pr[3], curTag!); }
    } else if (op === 0x09) {
      // NODEMIX: 09 slot n [srcSlot invBindNode weight/256] x n -> slot = sum w * stack[src] * invBind[node]
      const slot = pr[0], n = pr[1];
      const mx: Mat = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      const terms: [number | null, number, number][] = [];
      for (let k = 0; k < n; k++) {
        const src = pr[2 + 3 * k], nd = pr[3 + 3 * k], w = pr[4 + 3 * k] / 256;
        terms.push([slotNode.get(src) ?? null, nd, w]);
        const t = mmul(stack.get(src) ?? ident(), invBind(nd));
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) mx[i][j] += w * t[i][j];
      }
      stack.set(slot, mx); slotNode.set(slot, null);
      slotTag.set(slot, { key: 'm' + JSON.stringify(terms), terms });
    } else if (op === 0x03) {
      if (stack.has(pr[0])) { cur = stack.get(pr[0])!; curTag = slotTag.get(pr[0]); }
    } else if (op === 0x04) {
      curMat = pr[0];
    } else if (op === 0x05) {
      const shp = pr[0];
      meshes.push({ material: curMat, shape: shp, tris: runDisplayList(shapes[shp], cur, posScale, stack, curTag, slotTag) });
    }
  }
  return { name, nodes: nodes.map((n) => n.name), materials: mats, meshes, posScale, scaling, srt, parent: parentOf, world, invBind };
}

function runDisplayList(dl: Uint8Array, mat: Mat, posScale: number, stack: Map<number, Mat>, tag0: Tag | undefined, slotTag: Map<number, Tag>): Tri[] {
  const tris: Tri[] = [];
  let p = 0;
  let vtx = [0, 0, 0];
  let uv: [number, number] = [0, 0];
  let nrm: V3 = [0, 0, 0];
  let mode: number | null = null;
  let verts: Vert[] = [];
  let cur = mat;
  let curTag = tag0;
  while (p + 4 <= dl.length) {
    const cmdw = [dl[p], dl[p + 1], dl[p + 2], dl[p + 3]];
    p += 4;
    for (const c of cmdw) {
      const np = GX_PARAMS[c];
      if (np === undefined) throw new Error('bad GX command ' + c.toString(16));
      if (c === 0) continue;
      if (p + 4 * np > dl.length) throw new Error('display list truncated');
      const pr: number[] = [];
      for (let i = 0; i < np; i++) pr.push(u32(dl, p + 4 * i));
      p += 4 * np;
      if (c === 0x14) {
        if (stack.has(pr[0])) { cur = stack.get(pr[0])!; curTag = slotTag.get(pr[0]) ?? curTag; }
      } else if (c === 0x22) {
        uv = [sext(pr[0] & 0xffff, 16) / 16, sext(pr[0] >>> 16, 16) / 16];
      } else if (c === 0x21) {
        const v = pr[0];
        nrm = [sext(v & 0x3ff, 10) / 512, sext((v >>> 10) & 0x3ff, 10) / 512, sext((v >>> 20) & 0x3ff, 10) / 512];
      } else if (c === 0x40) {
        mode = pr[0]; verts = [];
      } else if (c === 0x41) {
        mode = null; verts = [];
      } else if (c >= 0x23 && c <= 0x28) {
        if (c === 0x23) {
          vtx = [sext(pr[0] & 0xffff, 16) / 4096, sext(pr[0] >>> 16, 16) / 4096, sext(pr[1] & 0xffff, 16) / 4096];
        } else if (c === 0x24) {
          const v = pr[0];
          vtx = [sext(v & 0x3ff, 10) / 64, sext((v >>> 10) & 0x3ff, 10) / 64, sext((v >>> 20) & 0x3ff, 10) / 64];
        } else if (c === 0x25) {
          vtx[0] = sext(pr[0] & 0xffff, 16) / 4096; vtx[1] = sext(pr[0] >>> 16, 16) / 4096;
        } else if (c === 0x26) {
          vtx[0] = sext(pr[0] & 0xffff, 16) / 4096; vtx[2] = sext(pr[0] >>> 16, 16) / 4096;
        } else if (c === 0x27) {
          vtx[1] = sext(pr[0] & 0xffff, 16) / 4096; vtx[2] = sext(pr[0] >>> 16, 16) / 4096;
        } else {
          const v = pr[0];
          vtx = [vtx[0] + sext(v & 0x3ff, 10) / 4096, vtx[1] + sext((v >>> 10) & 0x3ff, 10) / 4096, vtx[2] + sext((v >>> 20) & 0x3ff, 10) / 4096];
        }
        if (mode === null) continue;
        const loc: V3 = [vtx[0] * posScale, vtx[1] * posScale, vtx[2] * posScale];
        const vv: Vert = { pos: mapply(cur, loc), uv, nrm, tag: curTag, local: loc };
        verts.push(vv);
        if (mode === 0) {
          if (verts.length === 3) { tris.push([verts[0], verts[1], verts[2]]); verts = []; }
        } else if (mode === 1) {
          if (verts.length === 4) {
            const [a, b2, c2, d] = verts;
            tris.push([a, b2, c2]); tris.push([a, c2, d]); verts = [];
          }
        } else if (mode === 2) {
          if (verts.length >= 3) {
            const n = verts.length;
            const a = verts[n - 3], b2 = verts[n - 2], c2 = verts[n - 1];
            tris.push(n % 2 === 1 ? [a, b2, c2] : [b2, a, c2]);
          }
        } else if (mode === 3) {
          if (verts.length >= 4 && verts.length % 2 === 0) {
            const n = verts.length;
            const a = verts[n - 4], b2 = verts[n - 3], c2 = verts[n - 2], d = verts[n - 1];
            tris.push([a, b2, d]); tris.push([a, d, c2]);
          }
        }
      }
    }
  }
  return tris;
}

/** BMD0 model + texture set of one PAC; btx falls back to the model's own TEX0. */
export function loadPacModel(pac: Uint8Array): { bmd: Bmd0; btx: TexSet | null } {
  let bmd: Bmd0 | null = null;
  let btx: TexSet | null = null;
  for (const e of parsePac(pac)) {
    if (e.magic === 'BMD0') bmd = parseBmd0(pac, e.offset);
    else if (e.magic === 'BTX0') btx = parseBtx0(pac, e.offset);
  }
  if (!bmd) throw new Error('PAC without BMD0');
  if (!btx && bmd.tex0) btx = bmd.tex0;
  return { bmd, btx };
}

// ------------------------------------------------------------------ BTP0 (texture-pattern animation)
export interface PatAnim {
  frames: number; textures: string[]; palettes: string[];
  materials: { name: string; keys: [number, number, number][] }[];
}

/** Decode a BTP0 subfile at `base`: animation name -> keyframes (frame, texIndex, palIndex), indexes into the animation's own name lists. */
export function parseBtp0(b: Uint8Array, base = 0): Map<string, PatAnim> {
  if (magic(b, base) !== 'BTP0') throw new Error('BTP0: bad magic');
  const nblocks = u16(b, base + 0x0e);
  let pat = -1;
  for (let i = 0; i < nblocks; i++) {
    const o = base + u32(b, base + 0x10 + 4 * i);
    if (magic(b, o) === 'PAT0') pat = o;
  }
  if (pat < 0) throw new Error('BTP0: no PAT0 block');
  const out = new Map<string, PatAnim>();
  for (const e of readDict(b, pat + 8)) {
    const a = pat + u32(e.data, 0);
    if (b[a] !== 0x4d || magic(b, a + 2).slice(0, 2) !== 'PT') throw new Error('PAT0: bad animation block');
    const nframe = u16(b, a + 4), ntex = b[a + 6], npal = b[a + 7];
    const otex = u16(b, a + 8), opal = u16(b, a + 10);
    const names = (o: number, n: number): string[] => {
      const r: string[] = [];
      for (let k = 0; k < n; k++) {
        let s = '';
        for (let j = 0; j < 16; j++) { const c = b[a + o + 16 * k + j]; if (!c) break; s += String.fromCharCode(c); }
        r.push(s);
      }
      return r;
    };
    const materials = readDict(b, a + 12).map((m) => {
      const nfv = u16(m.data, 0), ofs = u16(m.data, 6);
      const keys: [number, number, number][] = [];
      for (let k = 0; k < nfv; k++) keys.push([u16(b, a + ofs + 4 * k), b[a + ofs + 4 * k + 2], b[a + ofs + 4 * k + 3]]);
      return { name: m.name, keys };
    });
    out.set(e.name, { frames: nframe, textures: names(otex, ntex), palettes: names(opal, npal), materials });
  }
  return out;
}

// ------------------------------------------------------------------ BTA0 (texture SRT animation)
/** One SRT track in the file's fixed point (1.0 == 4096): constant, or samples with a frame step.. */
export type SrtTrack = { c: number | [number, number] } | { step: number; last: number; v: number[] };
export interface SrtAnim { frames: number; materials: Map<string, Record<string, SrtTrack>> }
export const SRT_TRACKS = ['scaleS', 'scaleT', 'rot', 'transS', 'transT'] as const;

/** Decode a BTA0 subfile at `base`: animation name -> per-material tracks. */
export function parseBta0(b: Uint8Array, base = 0): Map<string, SrtAnim> {
  if (magic(b, base) !== 'BTA0') throw new Error('BTA0: bad magic');
  const nblocks = u16(b, base + 0x0e);
  let srt = -1;
  for (let i = 0; i < nblocks; i++) {
    const o = base + u32(b, base + 0x10 + 4 * i);
    if (magic(b, o) === 'SRT0') srt = o;
  }
  if (srt < 0) throw new Error('BTA0: no SRT0 block');
  const out = new Map<string, SrtAnim>();
  for (const e of readDict(b, srt + 8)) {
    const a = srt + u32(e.data, 0);
    if (b[a] !== 0x4d || b[a + 1] !== 0 || b[a + 2] !== 0x41 || b[a + 3] !== 0x54) throw new Error('SRT0: bad animation block');
    const nframe = u16(b, a + 4);
    const materials = new Map<string, Record<string, SrtTrack>>();
    for (const m of readDict(b, a + 8)) {
      const tr: Record<string, SrtTrack> = {};
      SRT_TRACKS.forEach((tn, k) => {
        const info = u32(m.data, 8 * k), val = u32(m.data, 8 * k + 4);
        if (info & 0x20000000) {
          tr[tn] = tn === 'rot' ? { c: [s16(m.data, 8 * k + 4), s16(m.data, 8 * k + 6)] } : { c: s32(m.data, 8 * k + 4) };
          return;
        }
        const last = Math.min(info & 0xffff, nframe - 1);
        const sh = info >>> 30, step = 1 << sh;
        const n = (last >> sh) + 1 + Math.max(0, nframe - 1 - last);
        const cnt = n * (tn === 'rot' ? 2 : 1);
        const v: number[] = [];
        for (let i = 0; i < cnt; i++) v.push(s16(b, a + val + 2 * i));
        tr[tn] = { step, last, v };
      });
      materials.set(m.name, tr);
    }
    out.set(e.name, { frames: nframe, materials });
  }
  return out;
}

/** anim.json for one battlefield mesh. `model` supplies texture size and wrap flags. */
export function buildMapAnimDoc(anims: Map<string, SrtAnim>, model: Model): Record<string, unknown> {
  const name = [...anims.keys()].sort()[0];
  const anim = anims.get(name)!;
  const byName = new Map(model.materials.map((m) => [m.name, m]));
  const materials: Record<string, unknown> = {};
  for (const [mn, tr] of anim.materials) {
    const mm = byName.get(mn);
    const d: Record<string, unknown> = mm
      ? { w: mm.w, h: mm.h, wrap: [(mm.texparam >>> 16) & 1, (mm.texparam >>> 17) & 1, (mm.texparam >>> 18) & 1, (mm.texparam >>> 19) & 1] }
      : {};
    for (const tn of SRT_TRACKS) if (tn in tr) d[tn] = tr[tn];
    materials[mn] = d;
  }
  return { fps: 60, frames: anim.frames, loop: true, name, materials };
}

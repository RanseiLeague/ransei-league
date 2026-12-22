// Grid <-> mesh pairing and the alignment transform. 
//
import type { ParsedMap } from './maps.ts';
import type { Bmd0, Tri } from './nitro.ts';

export const CELL_SIZE = 100.0;   // mesh units per grid cell edge
export const HEIGHT_SCALE = 25.0; // mesh units per grid height unit
// Raw cell height index for each slot of the row-major 3x3 vertex grid.
export const VERTEX_ORDER = [0, 5, 1, 8, 4, 6, 3, 7, 2];
const FRAC = [0.02, 0.5, 0.98];
export const TOL = 6.0;

type P3 = readonly [number, number, number];

function triHeight(tris: readonly (readonly [P3, P3, P3])[], x: number, z: number): number | null {
  let best: number | null = null;
  for (const [a, b, c] of tris) {
    const [ax, ay, az] = a, [bx, by, bz] = b, [cx, cy, cz] = c;
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-9) continue;
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
    const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) {
      const y = l1 * ay + l2 * by + l3 * cy;
      if (best === null || y > best) best = y;
    }
  }
  return best;
}

/** Top-surface y of a mesh at (x, z), via a bucket index over triangles. */
export class HeightField {
  private B: number;
  private buckets = new Map<string, (readonly [P3, P3, P3])[]>();
  constructor(tris: readonly (readonly [P3, P3, P3])[], B = 50.0) {
    this.B = B;
    for (const t of tris) {
      const xs = t.map((v) => v[0]), zs = t.map((v) => v[2]);
      const i0 = Math.floor(Math.min(...xs) / B), i1 = Math.floor(Math.max(...xs) / B);
      const j0 = Math.floor(Math.min(...zs) / B), j1 = Math.floor(Math.max(...zs) / B);
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const k = i + ',' + j;
          let l = this.buckets.get(k);
          if (!l) { l = []; this.buckets.set(k, l); }
          l.push(t);
        }
      }
    }
  }
  h(x: number, z: number): number | null {
    return triHeight(this.buckets.get(Math.floor(x / this.B) + ',' + Math.floor(z / this.B)) ?? [], x, z);
  }
}

export function meshTriangles(bmd: Bmd0): (readonly [P3, P3, P3])[] {
  const out: [P3, P3, P3][] = [];
  const m = bmd.models[0];
  if (m) for (const me of m.meshes) for (const t of me.tris as Tri[]) out.push([t[0].pos, t[1].pos, t[2].pos]);
  return out;
}

export function cellHeights(heights: number[]): number[] {
  return VERTEX_ORDER.map((k) => heights[k] * HEIGHT_SCALE);
}

export function originXZ(m: { width: number; height: number }): [number, number] {
  return [(-m.width * CELL_SIZE) / 2.0, (-m.height * CELL_SIZE) / 2.0];
}

/** mesh_y - grid_y at the nine vertex positions of every cell (where the mesh has a surface). */
export function residuals(m: ParsedMap, hf: HeightField): number[] {
  const [ox, oz] = originXZ(m);
  const out: number[] = [];
  for (let y = 0; y < m.height; y++) {
    for (let x = 0; x < m.width; x++) {
      const hs = cellHeights(m.cells[y * m.width + x].heights);
      for (let j = 0; j < 3; j++) {
        for (let i = 0; i < 3; i++) {
          const s = hf.h(ox + (x + FRAC[i]) * CELL_SIZE, oz + (y + FRAC[j]) * CELL_SIZE);
          if (s !== null) out.push(s - hs[j * 3 + i]);
        }
      }
    }
  }
  return out;
}

/** Python's round(): half to even. */
export function pyRound(x: number): number {
  const f = Math.floor(x), d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

export interface Fit { yOffset: number; fraction: number; median: number; n: number }

export function fit(res: number[], allowOffset: boolean): Fit {
  if (!res.length) return { yOffset: 0, fraction: 0, median: 0, n: 0 };
  const cnt = new Map<number, number>();
  for (const r of res) {
    const k = pyRound(r / 2.5);
    cnt.set(k, (cnt.get(k) ?? 0) + 1);
  }
  let bestK = 0, bestC = -1;
  for (const [k, c] of cnt) if (c > bestC) { bestK = k; bestC = c; }
  let off = bestK * 2.5;
  if (!allowOffset || Math.abs(off) < 10) off = 0.0;
  const good = res.map((r) => Math.abs(r - off)).filter((v) => v < TOL).sort((a, b) => a - b);
  const med = good.length ? good[Math.floor(good.length / 2)] : 0.0;
  return { yOffset: off, fraction: good.length / res.length, median: med, n: res.length };
}

/** Placeholder map: no start slots and at most the single placeholder gimmick. */
export function isStub(m: ParsedMap): boolean {
  return m.starts.length === 0 && m.nobj <= 1;
}

import type { Cell, MapDef, GimmickData, GimmickPlacement, GimmickType } from './types.ts';

// Converts an exporter-style grid.json into a MapDef.
// Cells[i].h   = 9 vertex heights, row-major h[j*3+i] (i along +x, j along +y/south), vertices on the
// Cell corners, edge midpoints and centre: centre = h[4], N = h[1], E = h[5], S = h[7], W = h[3].
// Cells[i].top = fallback centre height when `h` is absent.
// Source heights are mesh units; `meshPerUnit` of them make one game height unit (25 in the real data).
// Output heights are integers in 1/100 unit (see HEIGHT_UNIT in grid.ts), rounded to nearest.
export interface GridJsonLike {
  w: number; h: number;
  cells: { x: number; y: number; top: number; terrain: number; h?: number[]; margin?: number; obj?: number | null; cls?: number; lift?: number }[];
}

/** DESIGN CHOICE, NOT ROM (amended 2026-11-14): cells blocked on top of the ROM grid, keyed by map id.
 * 11_01 reuses the MAP11_00 mesh over a flat map11_01 grid (ROM mismatch): the original lets units walk onto the mesh rocks;
 * We block exactly the cells where the 11_00 grid is impassable (rock / margin terrain 12 or 27) but 11_01 is passable, so the board matches the picture.
 * Applied as pass class 1 (the same as the 11_00 rock cells) when the grid is loaded; the ROM-derived pack is unchanged. [x, y] pairs. */
export const DESIGN_BLOCKED_CELLS: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  '11_01': [[6, 5], [7, 5], [5, 6], [3, 7], [4, 8]],
};

export function mapFromGrid(g: GridJsonLike, meshPerUnit: number = 25, objects?: GimmickPlacement[], mapId?: string): MapDef {
  const q = (v: number): number => Math.round((v * 100) / meshPerUnit);
  const cells: Cell[] = new Array(g.w * g.h);
  for (let i = 0; i < cells.length; i++) cells[i] = { h: 0, t: 0 };
  for (const c of g.cells) {
    const v = c.h && c.h.length === 9 ? c.h : null;
    // Lift-type objects add their height (whole units, exporter field `lift`) to the centre and to every edge midpoint
    const lift = c.lift ? Math.round(c.lift * 100) : 0;
    const centre = q(v ? v[4] : c.top) + lift;
    cells[c.y * g.w + c.x] = {
      h: centre, t: c.terrain, ...(c.margin ? { m: 1 } : {}),
      ...(lift ? { l: lift } : {}),     // the baked lift is remembered so the live objects (gimmicks.ts initGimmicks) can replace it
      ...(c.obj !== undefined && c.obj !== null && c.cls !== undefined ? { g: c.cls, o: c.obj } : {}),
      e: v ? [q(v[1]) + lift, q(v[5]) + lift, q(v[7]) + lift, q(v[3]) + lift] : [centre, centre, centre, centre],
    };
  }
  for (const [x, y] of (mapId && DESIGN_BLOCKED_CELLS[mapId]) || []) { const c = cells[y * g.w + x]; if (c) c.g = 1; }
  return { w: g.w, h: g.h, cells, ...(objects ? { objects } : {}) };
}

// ---- gimmick objects (_out/data/gimmicks.json) ----
export interface GimmicksJsonLike {
  types: { id: number; name: string; passClass: number; category: number; liftInit: number; objA: number; objB: number; elemA: number; elemB: number;
    armyA: number; tagC: number; armyB: number; tagD: number; initState: number; w1c_f: number; w20_d: number; w1c_h: number; w18_d: number; w24_b?: number; initByte?: number; w14_f?: number; w18_b?: number; w18_c?: number }[];
  props: { nnn: number; lift: number }[];
  ranges: number[];
  liftProps: number[];
  rollTable?: number[][] | null;
  dropTable?: { thresholds: number[]; weights: number[][] } | null;
}
/** One map's `objects` array of gimmicks.json (maps[id].objects). */
export interface GimmickObjectJson {
  type: number; x: number; y: number; facing: number | null; mode: number; cells?: { x: number; y: number }[]; params?: number[];
}
/** Scenario exclusion trees. */
export type GimmickExclusionsJson = Record<string, { draws: number[]; fixed?: number[][]; outcomes: number[][][][] }>;

export function gimmickDataFrom(j: GimmicksJsonLike, exclusions?: GimmickExclusionsJson): GimmickData {
  const types: GimmickType[] = j.types.map((t) => ({
    id: t.id, name: t.name, passClass: t.passClass, category: t.category, liftInit: t.liftInit, objA: t.objA, objB: t.objB, elemA: t.elemA, elemB: t.elemB,
    armyA: t.armyA, tagC: t.tagC, armyB: t.armyB, tagD: t.tagD, initState: t.initState, footprint: t.w1c_f, area: t.w20_d, groundOnly: t.w1c_h, linked: t.w18_d, linked2: t.w24_b ?? 148, initByte: t.initByte || 0,
    effect: t.w14_f === undefined ? 64 : t.w14_f, fxB: t.w18_b ?? 255, fxC: t.w18_c ?? 255,
  }));
  const propLift: number[] = [];
  for (const p of j.props) propLift[p.nnn] = p.lift;
  const out: GimmickData = { types, ranges: j.ranges.slice(), liftProps: j.liftProps.slice(), propLift };
  if (j.rollTable) out.rollTable = j.rollTable.map((r) => r.slice());
  if (j.dropTable) out.dropTable = { thresholds: j.dropTable.thresholds.slice(), weights: j.dropTable.weights.map((r) => r.slice()) };
  if (exclusions) {
    out.exclusions = {};
    for (const k of Object.keys(exclusions)) {
      out.exclusions[k] = { draws: exclusions[k].draws.slice(), fixed: (exclusions[k].fixed || []).map((c) => ({ x: c[0], y: c[1] })), outcomes: exclusions[k].outcomes.map((row) => row.map((cells) => cells.map((c) => ({ x: c[0], y: c[1] })))) };
    }
  }
  return out;
}

/** Gimmicks.json maps[id].objects -> MapDef.objects (pass to mapFromGrid as the third argument). */
export function placementsFromGimmicks(objects: GimmickObjectJson[]): GimmickPlacement[] {
  return objects.map((o) => ({
    type: o.type, x: o.x, y: o.y, facing: o.facing === null || o.facing === undefined ? -1 : o.facing, mode: o.mode,
    cells: (o.cells || []).map((c) => ({ x: c.x, y: c.y })), params: (o.params || []).slice(),
  }));
}

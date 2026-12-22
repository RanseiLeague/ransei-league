import type { Action, BattleState, Unit } from './types.ts';
import type { Deps } from './battle.ts';
import { reduce, validate, cloneState } from './battle.ts';
import { DX, DY, inBounds, unitById } from './grid.ts';
import { canStep, canEnd, distanceField } from './movement.ts';
import { gimmicksOn, withCubeDestinations, landingOf, warpArrivalCells, objectAt, respondsTo, actionKind, CLASS, KIND, GT } from './gimmicks.ts';

// AI path field on the REAL movement graph of one unit. movement.ts `distanceField` is the plain walking grid; this one adds the edges the movement rules
// Add through the landing hooks of gimmick objects: a unit that ENDS its move on a gimmick 74 / Warp / Lift / gimmick 84 / gimmick 68 / Grass cell is carried
// To the hook's destination when its action ends (the arrival routine, `landing`, already pure in gimmicks.ts `landingOf`). A hook is per unit (a flyer is not carried), uses
// The live state (occupied cells, cube state, destroyed objects), and is one-way. Passing OVER a hook cell on the way does not trigger it (only the end cell does), so the walking edges stay.
// DESIGN (not ROM): the AI's advance logic uses it; the cost of a hook edge is 1 (one step onto the hook cell), the carry itself is free.

/** The hook edges for `u`: [source cell index, destination cell indexes]. The source must be an end cell for `u` (canEnd), else the unit cannot stop on it. */
export function hookEdges(s: BattleState, u: Unit): { from: number; to: number[] }[] {
  const out: { from: number; to: number[] }[] = [];
  if (!gimmicksOn(s)) return out;
  const cells = s.map.cells, after = withCubeDestinations(s).map.cells;   // `after`: a gimmick 84's far cell as it is once the cube has moved there (gimmicks.ts moveObject)
  for (let i = 0; i < cells.length; i++) {
    if (cells[i].i === undefined || !canEnd(s, u, cells[i])) continue;
    const l = landingOf(s, u, i);
    if (!l) continue;
    // A destination the unit could not stand on is no edge (a gimmick 84's far cell counts as enterable: the cube moves there first)
    const to = (l.kind === 'warp' ? warpArrivalCells(s, u, l) ?? [] : [l.dest]).filter((c) => canEnd(s, u, after[c]));
    if (to.length) out.push({ from: i, to });
  }
  return out;
}

/** Step distance (walking steps + one per hook) from the nearest of `goals`, over walking edges and the hook edges of `u`. Unreachable = -1. Same BFS and the same walking edges as
 * Movement.ts distanceField, so a cell that the plain field reaches never gets a larger value; a hook can only shorten it or make a -1 cell reachable. */
export function graphDistanceField(s: BattleState, u: Unit, goals: { x: number; y: number }[], hooks: { from: number; to: number[] }[] = hookEdges(s, u)): number[] {
  const { w, h } = s.map;
  s = withCubeDestinations(s);   // walking edges leave a cube's far cell once the cube is there
  const dist: number[] = new Array(w * h).fill(-1);
  const rev = new Map<number, number[]>();
  for (const e of hooks) for (const t of e.to) { const a = rev.get(t); if (a) a.push(e.from); else rev.set(t, [e.from]); }
  const q: number[] = [];
  for (const g of goals) { dist[g.y * w + g.x] = 0; q.push(g.y * w + g.x); }
  for (let qi = 0; qi < q.length; qi++) {
    const idx = q[qi];
    const x = idx % w, y = (idx - x) / w;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d], ny = y + DY[d];
      if (!inBounds(s, nx, ny) || !canStep(s, u, nx, ny, x, y)) continue;
      const ni = ny * w + nx;
      if (dist[ni] !== -1) continue;
      dist[ni] = dist[idx] + 1; q.push(ni);
    }
    const r = rev.get(idx);
    if (r) for (const f of r) if (dist[f] === -1) { dist[f] = dist[idx] + 1; q.push(f); }
  }
  return dist;
}

/** The cells where ending a move presses a switch (gimmick 33 / 35, gimmick 92: step-on action kind 10; gimmick 112): the AI's only way to change the map's pass classes by walking. */
function switchObjectAt(s: BattleState, x: number, y: number): boolean {
  const o = objectAt(s, x, y);
  if (!o) return false;
  if (o.type === GT.GIMMICK_112) return true;   // a gimmick 112 turns its 2 x 2 footprint and swaps the fences on its points (gimmicks.ts gimmick112): a switch for path purposes
  const t = s.data.gimmicks!.types[o.type], slot = respondsTo(t, CLASS.STEP);
  return slot >= 0 && actionKind(t, slot) === KIND.SWITCH;
}

/**
 * Phase C of the arena gimmick rules (DESIGN, not ROM): when neither the walking field nor the hook field reaches any foe, look one switch ahead. For every end cell of
 * This move that holds a switch, play "move there, then wait" on a copy of the battle with the REAL reducer (so gate toggles, door opening, unit sweeps and every other rule apply exactly)
 * And measure the movement-graph field from where the unit then stands. The switch that gives the shortest path to a foe wins (ties: the first cell in (y, x) order); none connects = null.
 * Deterministic, draws nothing from the AI stream (the battle rng is only advanced inside the throwaway copy).
 */
export function switchWaypoint(s: BattleState, u: Unit, cells: { x: number; y: number; to: { x: number; y: number } }[], deps: Deps = {}): { x: number; y: number; to: { x: number; y: number } } | null {
  if (!gimmicksOn(s) || u.hasMoved) return null;
  let best: { x: number; y: number; to: { x: number; y: number } } | null = null, bestD = Infinity;
  for (const c of cells) {
    if ((c.x === u.x && c.y === u.y) || !switchObjectAt(s, c.to.x, c.to.y)) continue;
    const mv: Action = { type: 'move', unit: u.id, to: c.to }, wt: Action = { type: 'wait', unit: u.id };
    if (!validate(s, mv).ok) continue;
    const s1 = reduce(s, mv, deps);
    if (!validate(s1, wt).ok) continue;
    const s2 = reduce(s1, wt, deps), v = unitById(s2, u.id);
    if (!v || s2.over) continue;
    const foes = s2.units.filter((e) => e.side !== u.side).map((e) => ({ x: e.x, y: e.y }));
    if (!foes.length) continue;
    const d = graphDistanceField(s2, v, foes)[v.y * s2.map.w + v.x];
    if (d >= 0 && d < bestD) { bestD = d; best = c; }
  }
  return best;
}

/**
 * Second stage of the switch rule: no switch can be pressed this turn, but one anywhere on the map would open a path if this unit stood on it. For each switch cell the unit could walk to
 * (plain walking distance >= 0) the press is played on a copy with the unit placed there (cloneState + wait, the real reducer); the nearest one that connects the unit to a foe wins
 * (ties: lowest cell index). Returns the walking-distance field TO that switch cell (the caller advances along it like along the foe field), or null.
 */
export function switchApproach(s: BattleState, u: Unit, deps: Deps = {}): number[] | null {
  if (!gimmicksOn(s) || u.hasMoved) return null;
  const w = s.map.w;
  let bestField: number[] | null = null, bestD = Infinity;
  for (let i = 0; i < s.map.cells.length; i++) {
    const x = i % w, y = (i - x) / w;
    if (s.map.cells[i].i === undefined || !switchObjectAt(s, x, y) || (x === u.x && y === u.y) || s.units.some((o) => o.x === x && o.y === y && o.hp > 0)) continue;
    const toIt = distanceField(s, u, [{ x, y }]), d0 = toIt[u.y * w + u.x];
    if (d0 < 0 || d0 >= bestD) continue;
    const t = cloneState(s), v = unitById(t, u.id) as Unit;
    v.x = x; v.y = y; v.hasMoved = true;
    const wt: Action = { type: 'wait', unit: u.id };
    if (!validate(t, wt).ok) continue;
    const s2 = reduce(t, wt, deps), v2 = unitById(s2, u.id);
    if (!v2 || s2.over) continue;
    const foes = s2.units.filter((e) => e.side !== u.side).map((e) => ({ x: e.x, y: e.y }));
    if (foes.length && graphDistanceField(s2, v2, foes)[v2.y * w + v2.x] >= 0) { bestD = d0; bestField = toIt; }
  }
  return bestField;
}

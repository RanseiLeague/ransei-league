// WORLD ROUTE (design choice, not ROM, user decisions 2026-11-29). The run's world map is ONE fixed winding road: home, the eight Gym places in some order, then the League seat.
// A place is only a name and a picture: it has NO type (the Gym leader types come from leaders.ts drawLeaderTypes and never depend on the route; decision Q1). Place ids are the Kuni.dat indices (0 = home, 14 = the League seat).
// DATA ORIGIN (observed, NOT ROM; user decision 2026-12-06): all 17 places sit at the centres of the castle sprites in the user's picture of the original Ransei map (picture 400 x 329 scaled x1.36 to 544 x 448), and the roads are the lines drawn between them (31 roads). The ROM holds Kuni.dat neighbour links and an ARM9 table at (id, x, y, flags; 17 records) that is probably the minimap layout; reading the real positions from the ROM is still TO DO.
// Place ids are Kuni.dat ids. Only the 9 route places + League are visited by the run; the rest are drawn / reserved.
import { randInt } from './rng.ts';
import { mixSeed, streamFrom } from './run_data.ts';

export type Pt = readonly [number, number];
/** The eight Gym places (Gym 1..8 are placed at `order[0..7]` of a route; the League seat comes after). Fixed set. */
export const GYM_PLACES: readonly number[] = [4, 1, 11, 2, 3, 12, 6, 5];
/** The League seat. Home is NOT fixed: each run draws its HOME place from `HOME_PLACES` (the starter pick and the first rival battle happen there; WORLD_HOME = kingdom 0 = the lab's old fixed home). */
export const WORLD_HOME = 0, WORLD_LEAGUE = 14;
/** Every traced place except the League seat: the home place of a run is one of these, the eight Gym places are the OTHER eight (so kingdom 0 is a Gym place whenever home is not kingdom 0). */
export const HOME_PLACES: readonly number[] = [0, ...GYM_PLACES];
/** Places that are never a stop (the seven kingdoms outside the route): a leg may pass through them (the original's road network needs it: kingdom 5 and the League seat only join through them). Design choice for the new network, to be confirmed by the user. */
export const PASS_PLACES: readonly number[] = [7, 8, 9, 10, 13, 15, 16];
/** Place positions on the 544 x 448 world picture. */
export const WORLD_POS: Readonly<Record<number, Pt>> = { 0: [197, 338], 1: [222, 305], 2: [222, 365], 3: [143, 245], 4: [139, 331], 5: [316, 78], 6: [235, 267], 7: [442, 242], 8: [320, 249], 9: [390, 188], 10: [262, 187], 11: [163, 203], 12: [404, 272], 13: [452, 120], 14: [398, 76], 15: [424, 340], 16: [371, 121] };
/** The roads of the original world map: [from, to, waypoints from -> to]; straight lines between the places, as the original draws them. */
export const ROAD_DEFS: readonly (readonly [number, number, readonly Pt[]])[] = [
  [5, 14, [[316, 78], [398, 76]]],   // kingdom 5-kingdom 14
  [5, 16, [[316, 78], [371, 121]]],   // kingdom 5-kingdom 16
  [5, 13, [[316, 78], [452, 120]]],   // kingdom 5-kingdom 13
  [14, 16, [[398, 76], [371, 121]]],   // kingdom 14-kingdom 16
  [14, 13, [[398, 76], [452, 120]]],   // kingdom 14-kingdom 13
  [16, 13, [[371, 121], [452, 120]]],   // kingdom 16-kingdom 13
  [16, 9, [[371, 121], [390, 188]]],   // kingdom 16-kingdom 9
  [13, 9, [[452, 120], [390, 188]]],   // kingdom 13-kingdom 9
  [13, 7, [[452, 120], [442, 242]]],   // kingdom 13-kingdom 7
  [10, 11, [[262, 187], [163, 203]]],   // kingdom 10-kingdom 11
  [10, 9, [[262, 187], [390, 188]]],   // kingdom 10-kingdom 9
  [10, 8, [[262, 187], [320, 249]]],   // kingdom 10-kingdom 8
  [10, 12, [[262, 187], [404, 272]]],   // kingdom 10-kingdom 12
  [9, 7, [[390, 188], [442, 242]]],   // kingdom 9-kingdom 7
  [11, 3, [[163, 203], [143, 245]]],   // kingdom 11-kingdom 3
  [11, 8, [[163, 203], [320, 249]]],   // kingdom 11-kingdom 8
  [11, 6, [[163, 203], [235, 267]]],   // kingdom 11-kingdom 6
  [3, 6, [[143, 245], [235, 267]]],   // kingdom 3-kingdom 6
  [3, 4, [[143, 245], [139, 331]]],   // kingdom 3-kingdom 4
  [6, 8, [[235, 267], [320, 249]]],   // kingdom 6-kingdom 8
  [6, 1, [[235, 267], [222, 305]]],   // kingdom 6-kingdom 1
  [8, 12, [[320, 249], [404, 272]]],   // kingdom 8-kingdom 12
  [8, 15, [[320, 249], [424, 340]]],   // kingdom 8-kingdom 15
  [12, 7, [[404, 272], [442, 242]]],   // kingdom 12-kingdom 7
  [12, 15, [[404, 272], [424, 340]]],   // kingdom 12-kingdom 15
  [7, 15, [[442, 242], [424, 340]]],   // kingdom 7-kingdom 15
  [4, 1, [[139, 331], [222, 305]]],   // kingdom 4-kingdom 1
  [4, 0, [[139, 331], [197, 338]]],   // kingdom 4-kingdom 0
  [4, 2, [[139, 331], [222, 365]]],   // kingdom 4-kingdom 2
  [1, 0, [[222, 305], [197, 338]]],   // kingdom 1-kingdom 0
  [0, 2, [[197, 338], [222, 365]]],   // kingdom 0-kingdom 2
];

export interface WorldLeg { from: number; to: number; pts: Pt[] }
export interface WorldRoute { /** the run's home place (the road starts here) */ home: number; /** the eight Gym places in visiting order (Gym i is at order[i]) */ order: number[]; /** nine legs: home -> order[0] .. order[7] -> League */ legs: WorldLeg[]; /** ranking score (shorter, less retracing = lower) */ score: number }
interface Edge { a: number; b: number; pts: readonly Pt[]; len: number; key: string }
const plen = (p: readonly Pt[]): number => p.reduce((l, q, i) => (i ? l + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
const EDGES: Edge[] = ROAD_DEFS.map(([a, b, pts]) => ({ a, b, pts, len: plen(pts), key: a < b ? a + '-' + b : b + '-' + a }));
/** Waypoints of the road between a and b, oriented a -> b (a straight line when no road joins them). */
export const roadPts = (a: number, b: number): Pt[] => { const r = ROAD_DEFS.find(d => (d[0] === a && d[1] === b) || (d[0] === b && d[1] === a)); return !r ? [WORLD_POS[a], WORLD_POS[b]] : r[0] === a ? [...r[2]] : [...r[2]].reverse(); };
/** Places joined to `k` by a road. */
export const roadNeighbours = (k: number): number[] => ROAD_DEFS.filter(r => r[0] === k || r[1] === k).map(r => (r[0] === k ? r[1] : r[0]));

/** Shortest road between two places that only passes through `allowed` places. */
function shortest(from: number, to: number, allowed: Set<number>): { edges: { e: Edge; fwd: boolean }[]; len: number } | null {
  const dist: Record<number, number> = { [from]: 0 }, prev: Record<number, { u: number; e: Edge }> = {}, todo = new Set<number>([from]);
  while (todo.size) {
    let u: number | null = null; for (const x of todo) if (u === null || dist[x] < dist[u]) u = x;
    todo.delete(u as number); if (u === to) break;
    for (const e of EDGES) { const v = e.a === u ? e.b : e.b === u ? e.a : null; if (v === null || !allowed.has(v)) continue; const d = dist[u as number] + e.len; if (dist[v] === undefined || d < dist[v]) { dist[v] = d; prev[v] = { u: u as number, e }; todo.add(v); } }
  }
  if (dist[to] === undefined) return null;
  const edges: { e: Edge; fwd: boolean }[] = []; for (let v = to; v !== from; v = prev[v].u) edges.unshift({ e: prev[v].e, fwd: prev[v].e.a === prev[v].u });
  return { edges, len: dist[to] };
}
const legPts = (edges: { e: Edge; fwd: boolean }[]): Pt[] => { const out: Pt[] = []; for (const { e, fwd } of edges) { const p = fwd ? e.pts : [...e.pts].reverse(); out.push(...(out.length ? p.slice(1) : p)); } return out; };

/** Every order of the eight Gym places where each leg follows painted roads through places already visited (so a road never cuts through an unvisited place) and retraces little (at most 4 retraced pieces in all, 4 pieces per leg),
 * Ranked shortest first; the best `keep` (160) are kept. */
export const ROUTE_COUNT = 160;   // kept per home place
export function generateRoutes(home = WORLD_HOME, keep = ROUTE_COUNT): WorldRoute[] {
  const gyms = HOME_PLACES.filter(k => k !== home);
  const found: WorldRoute[] = [];
  const dfs = (order: number[], legs: WorldLeg[], used: Set<string>, score: number, retr: number): void => {
    const here = order.length ? order[order.length - 1] : home, visited = new Set<number>([home, ...order]);
    const targets = order.length < 8 ? gyms.filter(k => !order.includes(k)) : [WORLD_LEAGUE];
    for (const k of targets) {
      const sp = shortest(here, k, new Set([...visited, k, ...PASS_PLACES])); if (!sp) continue;
      const re = sp.edges.filter(x => used.has(x.e.key)).length; if (retr + re > 4 || sp.edges.length > 4) continue;
      const used2 = new Set(used); sp.edges.forEach(x => used2.add(x.e.key));
      const nl = [...legs, { from: here, to: k, pts: legPts(sp.edges) }], ns = score + sp.len + 110 * re + 35 * (sp.edges.length - 1);
      if (k === WORLD_LEAGUE) found.push({ home, order: [...order], legs: nl, score: ns }); else dfs([...order, k], nl, used2, ns, retr + re);
    }
  };
  dfs([], [], new Set(), 0, 0);
  found.sort((x, y) => x.score - y.score); return found.slice(0, keep);
}
const ROUTES = new Map<number, WorldRoute[]>();
/** The kept routes of a home place (computed once per home, lazily; home 0 = the original 160). */
export const worldRoutes = (home = WORLD_HOME): WorldRoute[] => { let r = ROUTES.get(home); if (!r) ROUTES.set(home, r = generateRoutes(home)); return r; };
/** Own random streams of the world draw (never shared with the route map, battles, rewards or the leader draw): the route within a home (the original stream, so a seed that draws home 0 keeps its old route) and the home place itself. */
const WORLD_STREAM = 0x70771d3, HOME_STREAM = 0x0b0e5eed;
export interface WorldPick { home: number; route: number }
/** The run's world draw: home place (own stream) and the index into that home's routes: a pure function of the seed. */
export const pickWorld = (seed: number): WorldPick => {
  const home = HOME_PLACES[randInt(streamFrom(mixSeed(seed, HOME_STREAM)).rng, HOME_PLACES.length)];
  return { home, route: randInt(streamFrom(mixSeed(seed, WORLD_STREAM)).rng, worldRoutes(home).length) };
};
export const pickRoute = (seed: number): WorldRoute => { const w = pickWorld(seed); return worldRoutes(w.home)[w.route]; };
type WorldRun = { seed: number; world?: { home: number; route: number } };
/** The route of a run (`run.world`; falls back to the seed's draw for a run without the field). */
export const worldRoute = (run: WorldRun): WorldRoute => (run.world ? worldRoutes(run.world.home)[run.world.route] : undefined) ?? pickRoute(run.seed);
/** The home place of a run (the starter pick and the first rival battle happen here). */
export const homeOf = (run: WorldRun): number => worldRoute(run).home;
/** The place of an engine stage: Gym 1..8 (stages 0..7) at `order[stage]`, the League seat for stages 8..12 (Elite 1..4, Champion). */
export const placeOfStage = (run: WorldRun, stage: number): number => stage < 8 ? worldRoute(run).order[stage] : WORLD_LEAGUE;

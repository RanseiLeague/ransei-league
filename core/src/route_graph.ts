// ROUTE GRAPH (design choice, not ROM): the fork-and-merge map of a levels run (user decision 2026-11-23, Slay the Spire / Inscryption style).
// A stage is a small DAG stored FLAT in `run.nodes[stage]`: the array index IS the node id, the array is rank-major (edges only go to the NEXT rank, the boss is the last element and the only node of its rank).
// Every RunNode carries { id, rank, lane, next: id[] }; a linear stage (Gym 1 tutorial, Elite / Champion, branching off) is the degenerate graph id = rank = index, next = [index + 1].
//
// HARD INVARIANT (checked by validateRouteGraph, tests over thousands of seeds): the number of BATTLE nodes (trainer incl. rival, boss) is IDENTICAL on every entry-to-boss path of a stage, so the XP / level balance of 29 battles
// per run holds whatever the player picks and nobody can dodge or farm fights. It is built in: every rank of lanes is all-battle or all-non-battle (a rank of alternative trainers or a rank of alternative Routes), and
// the fixed rules stay on EVERY path: rival meetings, tutors, the relearner and the Gym 8 tail are single (pinned) nodes; a Warrior camp that lands on a lane rank turns the whole rank into camps (so every path sees the same camps).
//
// Layout of a forked stage:  entry -> lane ranks (2..3 lanes, `laneRanks` ranks) -> merge -> pinned nodes -> boss.
//   entry = the first linear node; pinned = rival / tutor / relearner / Gym 8 tail nodes (linear order); merge = the first pinned node (else a non-battle linear Route, else a new Route);
//   lane ranks = the other linear Routes (each is the MAIN lane node of its rank, a trainer rank stays a trainer rank) plus new non-battle ranks up to `laneRanks`; new lane nodes get new seeds mixSeed(seed, 0x40000 | stage << 8 | 0x80 + k).
// Streams (salts + stage): lanes 0xb0b000, kinds 0xb0b100, edges 0xb0b200, rank order / main lane 0xb0b400. Nodes that exist in the linear map KEEP their seed (same enemies / rewards).
import { randInt } from './rng.ts';
import { mixSeed, shuffle, streamFrom } from './run_data.ts';
import { LANE_KINDS, ROUTE_GYMS, pickWeighted } from './route_rules.ts';
import type { BranchingRules, LaneKind, RouteRules } from './route_rules.ts';
import type { NodeType, RunNode } from './run.ts';

export const isBattleType = (t: NodeType): boolean => t === 'trainer' || t === 'gym' || t === 'elite' || t === 'champion';
/** Successor ids of a node (a node without `next`, e.g. a hand-made test map, chains to the next index). */
export const nextOf = (seg: readonly RunNode[], id: number): number[] => seg[id].next ?? (id + 1 < seg.length ? [id + 1] : []);

/** Annotate a linear segment: id = rank = index, lane 0, next = [index + 1]. */
function chain(seg: RunNode[]): RunNode[] {
  seg.forEach((n, i) => { n.id = i; n.rank = i; n.lane = 0; n.next = i + 1 < seg.length ? [i + 1] : []; });
  return seg;
}

type Cell = RunNode & { lane: number };
const crosses = (a1: number, b1: number, a2: number, b2: number): boolean => (a1 - a2) * (b1 - b2) < 0;
/** Edges between two lane ranks (port of labs/routes/branching_gen.js laneEdges): a straight edge per node (nearest lane for a hole), optional diagonals (`diag`), crossings only within `maxCrossings`, repair so no node is orphaned. */
function laneEdges(rng: ReturnType<typeof streamFrom>['rng'], from: Cell[], to: Cell[], br: BranchingRules): [number, number][] {
  const E: [number, number][] = [], has = (i: number, j: number): boolean => E.some(e => e[0] === i && e[1] === j);
  const cross = (i: number, j: number): number => E.filter(e => crosses(from[i].lane, to[j].lane, from[e[0]].lane, to[e[1]].lane)).length;
  const nearest = (lane: number, list: Cell[]): number[] => list.map((n, k) => [Math.abs(n.lane - lane), k]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[1]);
  let budget = br.maxCrossings;
  const add = (i: number, j: number, force: boolean): void => { if (has(i, j)) return; const c = cross(i, j); if (!force && c > 0 && c > budget) return; if (c > 0 && !force) budget -= c; E.push([i, j]); };
  from.forEach((n, i) => { const j = to.findIndex(m => m.lane === n.lane); if (j >= 0) add(i, j, true); });
  from.forEach((n, i) => { for (const d of [-1, 1]) { const j = to.findIndex(m => m.lane === n.lane + d); if (j >= 0 && randInt(rng, 1000) < br.diag * 1000) add(i, j, false); } });
  const repair = (dir: 0 | 1): void => {   // dir 0: a node of `from` lacks an out-edge, 1: a node of `to` lacks an in-edge
    const list = dir === 0 ? from : to, other = dir === 0 ? to : from;
    list.forEach((n, i) => {
      if (dir === 0 ? E.some(e => e[0] === i) : E.some(e => e[1] === i)) return;
      let best: [number, number, number] | null = null;
      for (const k of nearest(n.lane, other)) { const [a, b] = dir === 0 ? [i, k] : [k, i], c = cross(a, b); if (c === 0) { add(a, b, true); best = null; break; } if (!best || c < best[0]) best = [c, a, b]; }
      if (best) add(best[1], best[2], true);
    });
  };
  repair(0); repair(1);
  return E.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** Turn one linear Gym segment into a fork-and-merge graph; null = the segment is too short to fork (stays a chain). */
function forkStage(seg: RunNode[], s: number, seed: number, br: BranchingRules): RunNode[] | null {
  const body = seg.slice(0, -1), boss = seg[seg.length - 1];
  if (body.length < 2) return null;
  const st = (salt: number) => streamFrom(mixSeed(seed, salt + s)).rng, rngL = st(0xb0b000), rngK = st(0xb0b100), rngE = st(0xb0b200), rngO = st(0xb0b400);
  const tailSeed = (n: RunNode): boolean => s === ROUTE_GYMS - 1 && (n.seed === mixSeed(seed, (s << 8) | 3) || n.seed === mixSeed(seed, (s << 8) | 4));   // Gym 8: shop (slot 4, the rest spot, was removed 2026-12-06)
  const pinned = (n: RunNode): boolean => n.rival !== undefined || n.type === 'tutor' || n.type === 'relearner' || tailSeed(n);
  const entry = body[0], rest = body.slice(1);
  let free = rest.filter(n => !pinned(n)), pins = rest.filter(pinned), fresh = 0;
  const freshSeed = (): number => mixSeed(seed, 0x40000 | (s << 8) | (0x80 + fresh++));
  const kindNew = (): NodeType => pickWeighted(rngK, br.pool, LANE_KINDS);
  /** A new non-battle lane node: the usual weighted draw; only when its kind is already taken in the rank a second weighted draw over the unused kinds (same stream, so nodes without a clash keep their kind). No unused kind with weight = identical kinds (never with the default pool: 4 kinds, <= 3 lanes). A camp rank is all camps by the camp rule (kind forced). */
  const kindDistinct = (used: Set<string>, camp: boolean): NodeType => {
    let k = kindNew();
    if (!camp && used.has(k)) { const w: Partial<Record<LaneKind, number>> = {}; for (const x of LANE_KINDS) if (!used.has(x)) w[x] = br.pool[x]; if (LANE_KINDS.some(x => (w[x] ?? 0) > 0)) k = pickWeighted(rngK, w, LANE_KINDS); }
    used.add(k); return k;
  };
  let merge: RunNode;
  if (pins.length) merge = pins.shift()!;
  else { const i = free.findIndex(n => !isBattleType(n.type)); if (i >= 0) { merge = free[i]; free = free.filter((_, j) => j !== i); } else merge = { type: kindNew(), seed: freshSeed() }; }
  // lane ranks: each free linear Route is the main node of one rank; non-battle ranks are added up to laneRanks (never a new battle rank: the battle count stays the linear one)
  const ranks: { battle: boolean; main?: RunNode }[] = free.map(n => ({ battle: isBattleType(n.type), main: n }));
  while (ranks.length < br.laneRanks) ranks.push({ battle: false });
  const order = shuffle(rngO, ranks), W = order.length;
  const L = br.lanes.min + randInt(rngL, br.lanes.max - br.lanes.min + 1), centre = Math.floor((L - 1) / 2);
  const cells: Cell[][] = order.map((rk, r) => {
    const lanes = Array.from({ length: L }, (_, l) => l);
    if (r > 0 && r < W - 1 && L > 2) for (const l of shuffle(rngL, lanes.slice())) if (lanes.length > 2 && randInt(rngL, 1000) < br.hole * 1000) lanes.splice(lanes.indexOf(l), 1);
    const mainLane = rk.main ? lanes[randInt(rngO, lanes.length)] : -1, camp = !!rk.main?.camp;   // a camp on a lane rank: every node of the rank is a camp (every path sees it)
    const used = new Set<string>(rk.main ? [rk.main.camp ? 'camp' : rk.main.type] : []);   // SIBLING RULE: the options of a non-battle rank differ in kind (the main node's kind is fixed by the linear map)
    return lanes.map((l): Cell => {
      let n: RunNode = l === mainLane ? rk.main! : { type: rk.battle ? 'trainer' : kindDistinct(used, camp), seed: freshSeed() };
      if (camp) n = l === mainLane ? n : { type: 'event', seed: n.seed };
      if (camp) n.camp = true;
      return Object.assign(n, { lane: l }) as Cell;
    });
  });
  const list: RunNode[] = [entry, ...cells.flat(), merge, ...pins, boss];
  list.forEach((n, i) => { n.id = i; });
  const mid = (n: RunNode, rank: number): void => { n.rank = rank; n.lane = centre; };
  mid(entry, 0); cells.forEach((rk, r) => rk.forEach(n => { n.rank = r + 1; })); mid(merge, W + 1); pins.forEach((n, k) => mid(n, W + 2 + k)); mid(boss, W + 2 + pins.length);
  const nx = new Map<number, number[]>(); const link = (a: RunNode, b: RunNode): void => { (nx.get(a.id!) ?? nx.set(a.id!, []).get(a.id!)!).push(b.id!); };
  for (const c of cells[0]) link(entry, c);
  for (let r = 0; r + 1 < W; r++) for (const [i, j] of laneEdges(rngE, cells[r], cells[r + 1], br)) link(cells[r][i], cells[r + 1][j]);
  for (const c of cells[W - 1]) link(c, merge);
  const tail = [merge, ...pins, boss]; for (let k = 0; k + 1 < tail.length; k++) link(tail[k], tail[k + 1]);
  for (const n of list) n.next = (nx.get(n.id!) ?? []).sort((a, b) => a - b);
  return list;
}

/** The route graph of a run map: `opts.fork` (levels runs) forks the Gym stages inside the rule window, every other stage is a chain. Pure + deterministic (own streams per stage). */
export function buildRouteGraph(nodes: RunNode[][], seed: number, rules: RouteRules, opts: { fork?: boolean } = {}): RunNode[][] {
  const br = rules.branching;
  return nodes.map((seg, s) => (opts.fork && br.enabled && s >= br.firstStage && s <= br.lastStage && s < ROUTE_GYMS ? forkStage(seg, s, seed, br) : null) ?? chain(seg));
}

// ---------------------------------------------------------------- queries (UI + tests)
/** Min / max number of nodes with `pred(node)` on a path entry (id 0) -> boss, plus the number of distinct paths. */
export function pathStats(seg: readonly RunNode[], pred: (n: RunNode) => boolean): { min: number; max: number; paths: number } {
  const n = seg.length, lo = new Array<number>(n).fill(0), hi = new Array<number>(n).fill(0), cnt = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    const nx = nextOf(seg, i), w = pred(seg[i]) ? 1 : 0;
    if (!nx.length) { lo[i] = hi[i] = w; cnt[i] = 1; continue; }
    lo[i] = Math.min(...nx.map(j => lo[j])) + w; hi[i] = Math.max(...nx.map(j => hi[j])) + w; cnt[i] = nx.reduce((a, j) => a + cnt[j], 0);
  }
  return { min: lo[0], max: hi[0], paths: cnt[0] };
}
/** The default path of a stage (always the first successor): what the old linear flow follows, debug skips and the simulators walk. Includes the boss. */
export function defaultPath(seg: readonly RunNode[]): number[] { const p = [0]; for (let c = nextOf(seg, 0)[0]; c !== undefined; c = nextOf(seg, c)[0]) p.push(c); return p; }
/** Shortest path of ids from the entry to `id` (BFS), or null if unreachable. */
export function pathTo(seg: readonly RunNode[], id: number): number[] | null {
  const prev = new Map<number, number>([[0, -1]]), q = [0];
  for (let h = 0; h < q.length; h++) for (const j of nextOf(seg, q[h])) if (!prev.has(j)) { prev.set(j, q[h]); q.push(j); }
  if (!prev.has(id)) return null; const out: number[] = []; for (let c = id; c >= 0; c = prev.get(c)!) out.unshift(c); return out;
}
/** Trainer fights (incl. rival) fought so far: the trail of the finished + current stage (each trail lists the nodes LEFT). Equal to the old "trainers before this node" on a linear run. */
export function trainersFought(run: { nodes: RunNode[][]; stage: number; trail?: number[][] }): number {
  let n = 0; for (let s = 0; s <= run.stage; s++) for (const id of run.trail?.[s] ?? []) if (run.nodes[s][id]?.type === 'trainer') n++;
  return n;
}

/** Validate a whole route map (13 stages). Returns the problems (empty = fine): ids / ranks / edges, boss last and single, no orphan, and the INVARIANTS: equal battle nodes on every path of a stage, and equal tutor / relearner / camp nodes per path
 *  (the fixed rules hold for every route the player can take). */
export function validateRouteGraph(nodes: readonly (readonly RunNode[])[]): string[] {
  const err: string[] = [];
  nodes.forEach((seg, s) => {
    const n = seg.length, boss = seg[n - 1];
    if (!boss || !['gym', 'elite', 'champion'].includes(boss.type)) { err.push(`stage ${s}: last node is not a boss`); return; }
    if (seg.some((x, i) => i < n - 1 && ['gym', 'elite', 'champion'].includes(x.type))) err.push(`stage ${s}: a boss before the last node`);
    if (boss.rank === undefined || seg.filter(x => x.rank === boss.rank).length !== 1) err.push(`stage ${s}: the boss shares its rank`);
    seg.forEach((x, i) => {
      if (x.id !== i) err.push(`stage ${s}: node ${i} has id ${String(x.id)}`);
      if (i > 0 && (x.rank ?? -1) < (seg[i - 1].rank ?? 0)) err.push(`stage ${s}: ranks not ascending at ${i}`);
      const nx = nextOf(seg, i);
      if (i < n - 1 && !nx.length) err.push(`stage ${s} node ${i}: dead end`);
      for (const j of nx) if (!seg[j] || (seg[j].rank ?? -9) !== (x.rank ?? -1) + 1) err.push(`stage ${s}: edge ${i}->${j} does not go to the next rank`);
    });
    const fwd = new Set<number>([0]); seg.forEach((_, i) => { if (fwd.has(i)) for (const j of nextOf(seg, i)) fwd.add(j); });
    seg.forEach((_, i) => { if (!fwd.has(i)) err.push(`stage ${s} node ${i}: not reachable from the entry`); });
    for (const [name, pred] of [['battle', (x: RunNode) => isBattleType(x.type)], ['tutor', (x: RunNode) => x.type === 'tutor'], ['relearner', (x: RunNode) => x.type === 'relearner'], ['camp', (x: RunNode) => !!x.camp], ['rival', (x: RunNode) => x.rival !== undefined]] as const) {
      const p = pathStats(seg, pred); if (p.min !== p.max) err.push(`stage ${s}: ${name} nodes differ per path (${p.min}..${p.max})`);
    }
  });
  return err;
}

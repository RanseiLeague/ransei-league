// ROUTE RULES (design choice, not ROM): the tunable rules that build the route map of a single-player run, as DATA (data/design/route_rules.json -> RunData.routeRules).
// DEFAULT_ROUTE_RULES reproduces the hard-coded generator that existed before (same seed -> same map, golden test in core/test/route_rules.test.ts); the Route Rules Lab edits these fields.
// Pure and deterministic: every draw comes from an sfc32 stream seeded by (run seed, a fixed salt), one stream per rule, so changing one rule never reshuffles another.
// No game data lives here. Streams (salts): flip 0x4e0de5, extra Route 0xe47a00 + stage, extra chance 0xe47b00 + stage, weighted / optional slot 0x5107000 + stage * 32 + slot, camps 0xca3b,
// tutor 0x7a70, relearner 0x7e1e (built: the extra Route of a stage becomes a tutor / relearner node; the node keeps its seed). Node seeds: mixSeed(seed, (stage << 8) | slotIndex), boss = slot count, extra Route (stage << 8) | 0xe0, rival insert (stage << 8) | 0xf0 | meeting.
import { randInt } from './rng.ts';
import { mixSeed, shuffle, streamFrom } from './run_data.ts';
import type { NodeType, RunNode } from './run.ts';

export const ROUTE_STAGES = 13, ROUTE_GYMS = 8;
/** Kinds a slot / extra Route may take. 'camp' is not a kind: a Warrior camp is an 'event' node marked by markWarriorCamps. */
export const SLOT_KINDS = ['trainer', 'wild', 'shop', 'event'] as const;
export type SlotKind = typeof SLOT_KINDS[number];
export const EXTRA_KINDS = ['event', 'shop', 'wild'] as const;   // the kinds of the extra Route's own draw (unchanged stream); tutor / relearner replace an extra Route afterwards (markTutorEvents)
export type ExtraKind = typeof EXTRA_KINDS[number];

/** One fixed position of a segment. `kind` = always that kind; `weights` = a seeded pick by weight (a single non-zero weight draws nothing). `chance` (0..100, default 100) = the slot exists only that often (own draw).
 *  `flips` = the run-level coin may swap shop <-> event in this slot (the old 'choice' slot). */
export interface RouteSlot { kind?: SlotKind; weights?: Partial<Record<SlotKind, number>>; chance?: number; flips?: boolean }
/** The extra non-battle Route of a Gym segment (levels runs only). `chance` % a Route is added, `weights` pick its kind, it is inserted at index minIndex + rand(len - minIndex - trim),
 *  `minIndex` 1 = never before the segment's first node (the Gym 1 opening rival), `trimEnd` = how many nodes right before the boss stay Route-free (0 = may sit right before the boss). The boss always stays last. */
export interface ExtraRule { chance: number; weights: Record<ExtraKind, number>; minIndex: number; trimEnd: number }
export interface StageRule { name: string; slots: RouteSlot[]; extra: ExtraRule | null }
/** Rival meetings: `stage`, optional `node` (index in the segment) or `insert`; none = the segment's last trainer (rival.ts RivalMeeting). */
export interface RivalMeetingRule { stage: number; node?: number; insert?: number }
/** GAME CORNER (gamecorner.ts): `share` of the non-camp event Routes of the finished map become Game Corners, count clamped to min..max (never more than there are; own stream 0x6a3c01). */
export interface GameCornerRule { share: number; min: number; max: number }
/** RUN EVENTS (core/src/run_events.ts; design choice, not ROM; user DQ-C1 / C2 / G6): variants of the plain 'event' Route. Each plain event (not a camp, Game Corner or rival node) draws its kind from `weights` (own per-node stream): 'plain' = the old pick-1-of-3, 'gift' = item gift, 'stone' = evolution-stone find.
 *  `legend`: with `chance` % per run ONE plain event of a stage >= `firstStage` (Gym 5 = index 4, i.e. after Gym 4) becomes the legendary offer; `species` = the fixed list as National Dex numbers (data/design/route_rules.json; the list is the user's to approve). */
export interface EventRules { weights: { plain: number; gift: number; stone: number }; legend: { chance: number; firstStage: number; species: number[] } }
export interface CampRule { share: number; min: number; max: number; offer: number }
/** TUTOR: a 4th kind of the extra Route, drawn AFTER the old 3-kind draw on its own stream (0x7a70) so no existing node moves. Per eligible stage (firstStage..lastStage, never Gym 1)
 *  `chance` % that its extra Route becomes a tutor; then the count is clamped to min..max per run (too few: random eligible stages are added, too many: a random subset is kept). `fromKinds` = which old extra kinds may be replaced.
 *  There is one extra Route per stage, so at most one tutor per stage. */
export interface TutorRule { enabled: boolean; min: number; max: number; chance: number; fromKinds: ExtraKind[]; firstStage: number; lastStage: number }
/** RELEARNER (10.2): `count` (1) of the listed stages (default Gym 7 / 8) has its extra Route replaced by the relearner (stream 0x7e1e); tutors never take that node. */
export interface RelearnerRule { enabled: boolean; count: number; stages: number[]; replaces: 'extra' }
/** FORK AND MERGE (route_graph.ts; design choice, user 2026-11-23): per Gym stage in firstStage..lastStage (never Gym 1, the tutorial; Elite / Champion stay boss only) the linear chain becomes a small graph:
 *  entry -> `laneRanks` ranks of 2..3 lanes -> merge -> pinned nodes (rival, tutor, relearner, Gym 8 tail) -> boss. INVARIANT: every rank of lanes is all-battle or all-non-battle, so every path of a stage holds the SAME number of battle nodes.
 *  `lanes` = lane count range per stage (seeded), `laneRanks` = lane ranks per stage (linear free Routes first, extra non-battle ranks added up to this), `hole` = chance a middle-rank lane cell is empty, `diag` = chance of each diagonal edge,
 *  `maxCrossings` = crossing edge pairs allowed per gap (0 = planar), `pool` = weights of the non-battle kinds of new lane nodes. enabled:false = every stage is a chain (the old map). */
export const LANE_KINDS = ['wild', 'shop', 'event'] as const;
export type LaneKind = typeof LANE_KINDS[number];
export interface BranchingRules { enabled: boolean; firstStage: number; lastStage: number; lanes: { min: number; max: number }; laneRanks: number; hole: number; diag: number; maxCrossings: number; pool: Record<LaneKind, number> }
export interface RouteRules {
  version: 1;
  /** the run-level coin (own stream) swapping shop <-> event in every slot with `flips` */
  flip: { enabled: boolean };
  stages: StageRule[];
  rivals: RivalMeetingRule[];
  camp: CampRule;
  gameCorner: GameCornerRule;
  events: EventRules;
  tutor: TutorRule;
  relearner: RelearnerRule;
  branching: BranchingRules;
}

const T: RouteSlot = { kind: 'trainer' };
const choice = (k: 'wild' | 'shop' | 'event'): RouteSlot => ({ weights: { [k]: 1 }, flips: true });
const GYM_CHOICES: ('wild' | 'shop' | 'event')[] = ['wild', 'shop', 'wild', 'event'];   // the old GROWTH.pacing.choices cycle
const EXTRA_DEFAULT = (s: number): ExtraRule => ({ chance: 100, weights: { event: 1, shop: 1, wild: 1 }, minIndex: s === 0 ? 1 : 0, trimEnd: 0 });
/** Exactly the behaviour of the old generator: Gym n = trainer, choice (cycle wild / shop / wild / event), trainer, [Gym 8: shop], boss; Elite / Champion boss only; one extra Route per Gym (levels runs). */
export const DEFAULT_ROUTE_RULES: RouteRules = {
  version: 1,
  flip: { enabled: true },
  stages: Array.from({ length: ROUTE_STAGES }, (_, s): StageRule => s < ROUTE_GYMS
    ? { name: 'Gym ' + (s + 1), slots: [T, choice(GYM_CHOICES[s % 4]), T, ...(s === ROUTE_GYMS - 1 ? [{ kind: 'shop' } as RouteSlot] : [])], extra: EXTRA_DEFAULT(s) }
    : { name: s < 12 ? 'Elite ' + (s - 7) : 'Champion', slots: [], extra: null }),
  rivals: [{ stage: 0, node: 0 }, { stage: 1 }, { stage: 2 }, { stage: 4 }, { stage: 6 }, { stage: 7 }],
  camp: { share: 0.75, min: 3, max: 5, offer: 3 },
  gameCorner: { share: 0.2, min: 0, max: 2 },
  events: { weights: { plain: 2, gift: 1, stone: 1 }, legend: { chance: 33, firstStage: 4, species: [639, 144, 379, 383, 483, 150, 643, 644, 384] } },
  tutor: { enabled: true, min: 1, max: 2, chance: 27, fromKinds: ['event', 'shop', 'wild'], firstStage: 1, lastStage: 7 },
  relearner: { enabled: true, count: 1, stages: [6, 7], replaces: 'extra' },
  branching: { enabled: true, firstStage: 1, lastStage: 7, lanes: { min: 2, max: 3 }, laneRanks: 2, hole: 0.15, diag: 0.5, maxCrossings: 0, pool: { wild: 3, shop: 2, event: 3 } },
};

export const bossOf = (stage: number): 'gym' | 'elite' | 'champion' => stage < ROUTE_GYMS ? 'gym' : stage < ROUTE_GYMS + 4 ? 'elite' : 'champion';

/** Weighted pick (one draw only when two or more weights are positive: a single option draws nothing). Key order = the given order. */
export function pickWeighted<K extends string>(rng: ReturnType<typeof streamFrom>['rng'], w: Partial<Record<K, number>>, order: readonly K[]): K {
  const ks = order.filter(k => (w[k] ?? 0) > 0); if (!ks.length) throw new Error('route rules: no positive weight');
  if (ks.length === 1) return ks[0];
  const total = ks.reduce((a, k) => a + w[k]!, 0); let r = randInt(rng, total), i = 0;
  while (r >= w[ks[i]]!) r -= w[ks[i++]]!;
  return ks[i];
}
const swapShopEvent = (k: SlotKind): SlotKind => k === 'shop' ? 'event' : k === 'event' ? 'shop' : k;

/** The base map of a run: per stage the slots resolved to kinds, then the boss. Node seed = (stage, slot index) so an absent optional slot never moves the others. */
export function generateNodesFromRules(seed: number, rules: RouteRules, opts: { extra?: boolean } = {}): RunNode[][] {
  const { rng } = streamFrom(mixSeed(seed, 0x4e0de5));
  const flip = randInt(rng, 2) === 1 && rules.flip.enabled;
  const out: RunNode[][] = [];
  rules.stages.forEach((st, s) => {
    const seg: RunNode[] = [];
    st.slots.forEach((slot, i) => {
      const r = streamFrom(mixSeed(seed, 0x5107000 + s * 32 + i)).rng;
      if (slot.chance !== undefined && slot.chance < 100 && randInt(r, 100) >= slot.chance) return;
      const w: Partial<Record<SlotKind, number>> = slot.weights ?? { [slot.kind ?? 'trainer']: 1 };
      let ww = w;
      if (flip && slot.flips) { ww = {}; for (const k of SLOT_KINDS) if (w[k] !== undefined) ww[swapShopEvent(k)] = w[k]; }
      seg.push({ type: pickWeighted(r, ww, SLOT_KINDS) as NodeType, seed: mixSeed(seed, (s << 8) | i) });
    });
    seg.push({ type: bossOf(s), seed: mixSeed(seed, (s << 8) | st.slots.length) });
    out.push(seg);
  });
  return opts.extra ? addExtraRoutesFromRules(out, seed, rules) : out;
}

/** The extra non-battle Route of each Gym segment (rule `stages[s].extra`; own streams so the other Routes keep their seeds). */
export function addExtraRoutesFromRules(nodes: RunNode[][], seed: number, rules: RouteRules): RunNode[][] {
  rules.stages.forEach((st, s) => {
    const ex = st.extra; if (!ex || !nodes[s]) return;
    if (ex.chance < 100 && randInt(streamFrom(mixSeed(seed, 0xe47b00 + s)).rng, 100) >= ex.chance) return;
    const seg = nodes[s], { rng } = streamFrom(mixSeed(seed, 0xe47a00 + s));
    const type = pickWeighted(rng, ex.weights, EXTRA_KINDS), lo = Math.min(ex.minIndex, seg.length - 1), span = Math.max(1, seg.length - lo - ex.trimEnd), at = lo + randInt(rng, span);   // at <= length - 1: the boss stays last
    seg.splice(at, 0, { type, seed: mixSeed(seed, (s << 8) | 0xe0) });
  });
  return markTutorEvents(nodes, seed, rules);
}

/** Tutors and the relearner: convert extra Routes (found by their node seed) into 'relearner' / 'tutor' nodes. Own streams, so the old draws never move; the converted Route loses its old kind
 *  (that is the only change to an old map: one node of a Gym stage changes its type, seeds and positions stay). Relearner first (its stage is then not a tutor stage), then the tutors. */
export function markTutorEvents(nodes: RunNode[][], seed: number, rules: RouteRules): RunNode[][] {
  const extraAt = (s: number): RunNode | undefined => nodes[s]?.find(n => n.seed === mixSeed(seed, (s << 8) | 0xe0));
  const taken = new Set<number>(), r = rules.relearner, t = rules.tutor;
  if (r.enabled && r.count > 0) {
    const { rng } = streamFrom(mixSeed(seed, 0x7e1e));
    for (const s of shuffle(rng, r.stages.filter(x => !!extraAt(x))).slice(0, r.count)) { extraAt(s)!.type = 'relearner'; taken.add(s); }
  }
  if (t.enabled && t.max > 0) {
    const { rng } = streamFrom(mixSeed(seed, 0x7a70)), stages: number[] = [];
    for (let s = Math.max(1, t.firstStage); s <= t.lastStage; s++) stages.push(s);
    const ok = (s: number): boolean => { const n = extraAt(s); return !!n && !taken.has(s) && (t.fromKinds as readonly string[]).includes(n.type); };
    const rolls = stages.map(() => randInt(rng, 100)), elig = stages.filter(ok);   // one roll per stage always, so the roll of a stage never depends on another stage's kind
    let pick = stages.filter((s, i) => ok(s) && rolls[i] < t.chance);
    if (pick.length > t.max) pick = shuffle(rng, pick).slice(0, t.max);
    if (pick.length < t.min) pick = pick.concat(shuffle(rng, elig.filter(s => !pick.includes(s))).slice(0, t.min - pick.length));
    for (const s of pick) extraAt(s)!.type = 'tutor';
  }
  return nodes;
}

/** Warrior camps: round(share * events) clamped to [min, max] (never more than the events), picked by a run-seed shuffle (own stream 0xca3b). */
export function markCampsFromRules(nodes: RunNode[][], seed: number, camp: CampRule): RunNode[][] {
  const ev = nodes.flat().filter(n => n.type === 'event');
  const k = Math.min(ev.length, Math.max(camp.min, Math.min(camp.max, Math.round(ev.length * camp.share))));
  const { rng } = streamFrom(mixSeed(seed, 0xca3b));
  for (const n of shuffle(rng, ev).slice(0, k)) n.camp = true;
  return nodes;
}

/** Game Corners: round(share * plain events) clamped to [min, max] among the 'event' nodes that are not Warrior camps / rival nodes, picked by a run-seed shuffle (stream 0x6a3c01). Call on the finished route graph. RULE (user 2026-12-05, design choice): never before Gym 2 (stage index 0 is skipped); the count and the shuffle are unchanged, so only a pick that fell on Gym 1 moves to the next shuffled node. */
export const GAME_CORNER_FIRST_STAGE = 1;
export function markGameCornerFromRules(nodes: RunNode[][], seed: number, gc: GameCornerRule): RunNode[][] {
  const ev = nodes.flat().filter(n => n.type === 'event' && !n.camp && n.rival === undefined);
  const k = Math.min(ev.length, Math.max(gc.min, Math.min(gc.max, Math.round(ev.length * gc.share))));
  const { rng } = streamFrom(mixSeed(seed, 0x6a3c01));
  const stageOf = new Map<RunNode, number>(); nodes.forEach((seg, i) => seg.forEach(n => stageOf.set(n, i)));
  for (const n of shuffle(rng, ev).filter(n => (stageOf.get(n) ?? 0) >= GAME_CORNER_FIRST_STAGE).slice(0, k)) n.gc = true;
  return nodes;
}

/** Run event kinds (gift / stone) on the plain event Routes + the once-per-run legendary offer (run_events.ts). One draw per plain event on its own stream keyed by the node seed (no other node or stream moves); the legendary has its own stream 0x1e6e4d. Call after markGameCornerFromRules. */
export function markRunEventsFromRules(nodes: RunNode[][], seed: number, ev: EventRules): RunNode[][] {
  const w = ev.weights, tot = w.plain + w.gift + w.stone;
  const plain = (n: RunNode): boolean => n.type === 'event' && !n.camp && !n.gc && n.rival === undefined;
  for (const n of nodes.flat()) {
    if (!plain(n) || tot <= 0) continue;
    const r = randInt(streamFrom(mixSeed(seed, n.seed ^ 0x3e0e17)).rng, tot);
    if (r >= w.plain) n.ev = r < w.plain + w.gift ? 'gift' : 'stone';
  }
  const { rng } = streamFrom(mixSeed(seed, 0x1e6e4d)), roll = randInt(rng, 100);
  const elig = nodes.flatMap((seg, s) => s >= ev.legend.firstStage && s < ROUTE_GYMS ? seg.filter(n => plain(n)) : []);
  if (roll < ev.legend.chance && elig.length && ev.legend.species.length) shuffle(rng, elig)[0].ev = 'legend';
  return nodes;
}

/** Validate + normalise a rules JSON (the `rules` of data/design/route_rules.json, or the whole file). Throws a message naming the bad field. */
export function parseRouteRules(json: unknown): RouteRules {
  const j = (json && typeof json === 'object' && 'rules' in json ? (json as { rules: unknown }).rules : json) as Partial<RouteRules> | null;
  if (!j || typeof j !== 'object') throw new Error('route_rules: not an object');
  if (j.version !== 1) throw new Error('route_rules: unsupported version');
  const num = (v: unknown, name: string, lo: number, hi: number): number => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`route_rules: ${name} must be a number in ${lo}..${hi}`); return v; };
  const int = (v: unknown, name: string, lo: number, hi: number): number => { if (!Number.isInteger(v)) throw new Error(`route_rules: ${name} must be an integer`); return num(v, name, lo, hi); };
  const wts = <K extends string>(w: unknown, kinds: readonly K[], name: string): Partial<Record<K, number>> => {
    if (!w || typeof w !== 'object') throw new Error(`route_rules: ${name} weights missing`);
    const o: Partial<Record<K, number>> = {}; let sum = 0;
    for (const [k, v] of Object.entries(w)) { if (!(kinds as readonly string[]).includes(k)) throw new Error(`route_rules: ${name} has unknown kind '${k}'`); o[k as K] = int(v, `${name}.${k}`, 0, 1000); sum += v as number; }
    if (!sum) throw new Error(`route_rules: ${name} needs a positive weight`); return o;
  };
  if (!Array.isArray(j.stages) || j.stages.length !== ROUTE_STAGES) throw new Error(`route_rules: stages must hold ${ROUTE_STAGES} entries`);
  const stages = j.stages.map((st, s): StageRule => {
    const nm = `stages[${s}]`;
    if (s >= ROUTE_GYMS && (st.slots?.length || st.extra)) throw new Error(`route_rules: ${nm} (Elite / Champion) is boss only`);
    if (!Array.isArray(st.slots) || st.slots.length > 24) throw new Error(`route_rules: ${nm}.slots must be a list of at most 24`);
    const slots = st.slots.map((sl, i): RouteSlot => {
      const n = `${nm}.slots[${i}]`;
      if ((sl.kind === undefined) === (sl.weights === undefined)) throw new Error(`route_rules: ${n} needs exactly one of kind / weights`);
      if (sl.kind !== undefined && !(SLOT_KINDS as readonly string[]).includes(sl.kind)) throw new Error(`route_rules: ${n}.kind unknown '${sl.kind}'`);
      return { ...(sl.kind !== undefined ? { kind: sl.kind } : { weights: wts(sl.weights, SLOT_KINDS, n + '.weights') }), ...(sl.chance !== undefined && sl.chance !== 100 ? { chance: int(sl.chance, n + '.chance', 0, 100) } : {}), ...(sl.flips ? { flips: true } : {}) };
    });
    const ex = st.extra ? { chance: int(st.extra.chance, nm + '.extra.chance', 0, 100), weights: wts(st.extra.weights, EXTRA_KINDS, nm + '.extra.weights') as Record<ExtraKind, number>, minIndex: int(st.extra.minIndex, nm + '.extra.minIndex', 0, 24), trimEnd: int(st.extra.trimEnd, nm + '.extra.trimEnd', 0, 24) } : null;
    return { name: String(st.name ?? 'Stage ' + (s + 1)), slots, extra: ex };
  });
  const rivals = (j.rivals ?? []).map((m, i): RivalMeetingRule => ({ stage: int(m.stage, `rivals[${i}].stage`, 0, ROUTE_STAGES - 1), ...(m.node !== undefined ? { node: int(m.node, `rivals[${i}].node`, 0, 24) } : {}), ...(m.insert !== undefined ? { insert: int(m.insert, `rivals[${i}].insert`, 0, 24) } : {}) }));
  const c = j.camp; if (!c) throw new Error('route_rules: camp missing');
  const camp: CampRule = { share: num(c.share, 'camp.share', 0, 1), min: int(c.min, 'camp.min', 0, 30), max: int(c.max, 'camp.max', 0, 30), offer: int(c.offer, 'camp.offer', 1, 6) };
  if (camp.min > camp.max) throw new Error('route_rules: camp.min > camp.max');
  const g = j.gameCorner ?? DEFAULT_ROUTE_RULES.gameCorner;
  const gameCorner: GameCornerRule = { share: num(g.share, 'gameCorner.share', 0, 1), min: int(g.min, 'gameCorner.min', 0, 10), max: int(g.max, 'gameCorner.max', 0, 10) };
  if (gameCorner.min > gameCorner.max) throw new Error('route_rules: gameCorner.min > gameCorner.max');
  const ed = DEFAULT_ROUTE_RULES.events, e = j.events ?? ed;
  const events: EventRules = { weights: { plain: int((e.weights ?? ed.weights).plain, 'events.weights.plain', 0, 1000), gift: int((e.weights ?? ed.weights).gift, 'events.weights.gift', 0, 1000), stone: int((e.weights ?? ed.weights).stone, 'events.weights.stone', 0, 1000) },
    legend: { chance: int((e.legend ?? ed.legend).chance, 'events.legend.chance', 0, 100), firstStage: int((e.legend ?? ed.legend).firstStage, 'events.legend.firstStage', 0, 7), species: ((e.legend ?? ed.legend).species ?? []).map((x, i) => int(x, `events.legend.species[${i}]`, 1, 649)) } };
  const t = j.tutor ?? DEFAULT_ROUTE_RULES.tutor, r = j.relearner ?? DEFAULT_ROUTE_RULES.relearner;
  const tutor: TutorRule = { enabled: !!t.enabled, min: int(t.min, 'tutor.min', 0, 8), max: int(t.max, 'tutor.max', 0, 8), chance: int(t.chance ?? DEFAULT_ROUTE_RULES.tutor.chance, 'tutor.chance', 0, 100),
    fromKinds: (t.fromKinds ?? [...EXTRA_KINDS]).filter((k): k is ExtraKind => (EXTRA_KINDS as readonly string[]).includes(k)), firstStage: int(t.firstStage, 'tutor.firstStage', 1, 7), lastStage: int(t.lastStage, 'tutor.lastStage', 1, 7) };
  if (tutor.min > tutor.max) throw new Error('route_rules: tutor.min > tutor.max');
  const relearner: RelearnerRule = { enabled: !!r.enabled, count: int(r.count, 'relearner.count', 0, 3), stages: (r.stages ?? []).map((x, i) => int(x, `relearner.stages[${i}]`, 0, 7)), replaces: 'extra' };
  const bd = DEFAULT_ROUTE_RULES.branching, b = j.branching ?? bd;
  const branching: BranchingRules = { enabled: b.enabled !== false, firstStage: int(b.firstStage ?? bd.firstStage, 'branching.firstStage', 1, 7), lastStage: int(b.lastStage ?? bd.lastStage, 'branching.lastStage', 1, 7),
    lanes: { min: int((b.lanes ?? bd.lanes).min, 'branching.lanes.min', 2, 4), max: int((b.lanes ?? bd.lanes).max, 'branching.lanes.max', 2, 4) }, laneRanks: int(b.laneRanks ?? bd.laneRanks, 'branching.laneRanks', 1, 4),
    hole: num(b.hole ?? bd.hole, 'branching.hole', 0, 1), diag: num(b.diag ?? bd.diag, 'branching.diag', 0, 1), maxCrossings: int(b.maxCrossings ?? bd.maxCrossings, 'branching.maxCrossings', 0, 6),
    pool: wts(b.pool ?? bd.pool, LANE_KINDS, 'branching.pool') as Record<LaneKind, number> };
  if (branching.lanes.min > branching.lanes.max) throw new Error('route_rules: branching.lanes.min > max');
  if (branching.firstStage > branching.lastStage) throw new Error('route_rules: branching.firstStage > lastStage');
  return { version: 1, flip: { enabled: j.flip?.enabled !== false }, stages, rivals, camp, gameCorner, events, tutor, relearner, branching };
}

/** The tutor / relearner nodes of a finished map as { stage, node, kind } (for the Route Rules Lab and the tests). `seed` / `rules` are kept for the old call shape and ignored: the map itself holds the events. */
export function previewPlannedEvents(nodes: RunNode[][], _seed?: number, _rules?: RouteRules): { stage: number; node: number; kind: 'tutor' | 'relearner' }[] {
  const out: { stage: number; node: number; kind: 'tutor' | 'relearner' }[] = [];
  nodes.forEach((seg, s) => seg.forEach((n, i) => { if (n.type === 'tutor' || n.type === 'relearner') out.push({ stage: s, node: i, kind: n.type }); }));
  return out;
}

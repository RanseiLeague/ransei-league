// MOVE TUTORS and the MOVE RELEARNER (design choice, NOT ROM, user decisions 2026-11-21). Levels runs only.
// A tutor node is a STORE: one themed pool of moves (data/design/tutor_pools.json via the pack's design/tutor_pools.json), each with a price by stage x tier; buy as many lessons as you can pay, leaving is free.
// A species may learn a tutor move when ANY Gen 1-5 game's tutor teaches it (facts: data/design/tutors_gen1_5.json); moves it learns later by level are still allowed early.
// The relearner (exactly one per run, after Gym 6) teaches LEVEL-UP MOVES ONLY (xp.ts relearnable) at a flat price. Both share the 4-slot replace rule of TMs (store.ts teachTm).
// Pure functions of (run, data): the pool of a node is picked at openNode (stored in `run.pending`, recorded in `run.usedPools`), so a reload never rerolls it.
import { randInt } from './rng.ts';
import { mixSeed, streamFrom } from './run_data.ts';
import type { RunData } from './run_data.ts';
import type { RunNode, RunState, RunUnit } from './run.ts';
import { MOVE_SLOTS, noteForgotten, relearnable, unforget } from './xp.ts';
import type { LearnsetRow, MoveKey, RelearnRow } from './xp.ts';

export type TutorTier = 'utility' | 'standard' | 'signature';
export interface TutorMove { slug: string; key: MoveKey; tier: TutorTier; /** optional fixed price (replaces the formula) */ price?: number }
export interface TutorPool { id: string; name: string; theme: string; moves: TutorMove[] }
export interface TutorPriceRule { baseEarly: number; baseLate: number; lateStage: number; max: number; round: number; tiers: Record<TutorTier, number> }
/** RunData.tutor: parseTutorData of the pack's design/tutor_pools.json (the builder resolved the move keys and kept only the ready moves of the pools that still have `minReady`). */
export interface TutorData { price: TutorPriceRule; relearnPrice: number; minReady: number; pools: TutorPool[]; /** move slug -> national dex numbers of the species that can learn it (union of the Gen 1-5 tutor lists) */ learners: Record<string, number[]> }

export const DEFAULT_RELEARN_PRICE = 2000;
const TIERS: readonly TutorTier[] = ['utility', 'standard', 'signature'];

export function parseTutorData(json: unknown): TutorData {
  const j = json as Record<string, any> | null;
  if (!j || typeof j !== 'object') throw new Error('tutor_pools: not an object');
  const p = j.price ?? {}, num = (v: unknown, n: string, lo: number): number => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo) throw new Error('tutor_pools: bad ' + n); return v; };
  const tiers = {} as Record<TutorTier, number>; for (const t of TIERS) tiers[t] = num(p.tiers?.[t], 'price.tiers.' + t, 0.01);
  const price: TutorPriceRule = { baseEarly: num(p.base_early, 'price.base_early', 1), baseLate: num(p.base_late, 'price.base_late', 1), lateStage: num(p.late_stage, 'price.late_stage', 1), max: num(p.max, 'price.max', 1), round: num(p.round ?? 50, 'price.round', 1), tiers };
  if (!Array.isArray(j.pools)) throw new Error('tutor_pools: pools missing');
  const ids = new Set<string>(), pools = j.pools.map((x: any): TutorPool => {
    if (typeof x?.id !== 'string' || ids.has(x.id) || !Array.isArray(x.moves)) throw new Error('tutor_pools: bad pool');
    ids.add(x.id);
    return { id: x.id, name: String(x.name ?? x.id), theme: String(x.theme ?? ''), moves: x.moves.map((m: any): TutorMove => {
      if (typeof m?.slug !== 'string' || !(typeof m.key === 'number' || typeof m.key === 'string') || !TIERS.includes(m.tier)) throw new Error('tutor_pools: bad move in pool ' + x.id);
      return { slug: m.slug, key: m.key, tier: m.tier, ...(typeof m.price === 'number' ? { price: m.price } : {}) };
    }) };
  });
  const learners: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(j.learners ?? {})) if (Array.isArray(v)) learners[k] = v.filter((x): x is number => typeof x === 'number');
  return { price, relearnPrice: num(j.relearner?.price_flat ?? DEFAULT_RELEARN_PRICE, 'relearner.price_flat', 1), minReady: num(j.min_ready ?? 4, 'min_ready', 1), pools, learners };
}

/** Lesson price: round(base(stage) x tier, 50) where base(stage) = baseEarly + (baseLate - baseEarly) x min(stage, lateStage) / lateStage (stage 0 = Gym 1), capped by `max`; a move may carry its own fixed `price`. */
export function tutorPrice(td: TutorData, stage: number, tier: TutorTier, fixed?: number): number {
  if (fixed !== undefined) return fixed;
  const p = td.price, base = p.baseEarly + (p.baseLate - p.baseEarly) * Math.min(Math.max(0, stage), p.lateStage) / p.lateStage;
  return Math.min(p.max, Math.round(base * p.tiers[tier] / p.round) * p.round);
}

const tdOf = (data: RunData): TutorData => { if (!data.tutor) throw new Error('tutors need RunData.tutor (pack design/tutor_pools.json)'); return data.tutor; };
const unitOf = (run: RunState, uid: number): RunUnit => { const u = run.army.find((x) => x.uid === uid); if (!u) throw new Error('no such unit'); return u; };
const dexOf = (data: RunData, species: number): number | undefined => data.levels?.design[species]?.dex;

/** 'can' | 'knows' (already has the move) | 'cannot' (its species is no Gen 1-5 tutor learner of it). */
export function tutorStatus(data: RunData, u: Pick<RunUnit, 'species' | 'moves'>, move: TutorMove): 'can' | 'knows' | 'cannot' {
  if ((u.moves ?? []).includes(move.key)) return 'knows';
  const dex = dexOf(data, u.species);
  return dex !== undefined && tdOf(data).learners[move.slug]?.includes(dex) ? 'can' : 'cannot';
}
/** The level the unit's species learns the move by level-up (undefined = never): the UI may show 'learns it later at level N'. */
export function levelUpAt(data: RunData, u: Pick<RunUnit, 'species'>, key: MoveKey): number | undefined {
  const rl = data.levels, dex = dexOf(data, u.species); if (!rl || dex === undefined) return undefined;
  const rows = (rl.learnsets[dex]?.level ?? []).filter((r) => r.move === key).map((r) => r.lv); return rows.length ? Math.min(...rows) : undefined;
}

/** Why a unit cannot take a lesson (UI text for the greyed entry). */
export const TUTOR_REASONS = { knows: 'already knows it', cannot: 'its species learns no tutor lesson for it' } as const;

export interface LessonUnit { uid: number; status: 'can' | 'knows' | 'cannot'; /** set unless 'can' */ reason?: string; /** the species also learns it by level at this level (info) */ levelUp?: number }
export interface TutorLesson { move: MoveKey; slug: string; tier: TutorTier; price: number; affordable: boolean; units: LessonUnit[] }
export interface TutorOffer { mode: 'tutor'; pool: string; name: string; theme: string; stage: number; money: number; lessons: TutorLesson[] }

/** The pool of a tutor node (pure: seeded by (run seed, node seed), weighted to the army, never a pool already used in this run, never a dead pool). Weight = army units that can learn >= 2 of the pool's moves; if no pool has
 *  such a unit, units that can learn >= 1; null only when no unused pool is usable by anyone (the node then offers nothing; leave it). */
export function pickTutorPool(run: Pick<RunState, 'seed' | 'army' | 'usedPools'>, data: RunData, node: Pick<RunNode, 'seed'>): TutorPool | null {
  if (!data.tutor) return null;
  const td = data.tutor, used = new Set(run.usedPools ?? []), cand = td.pools.filter((p) => !used.has(p.id) && p.moves.length);
  const usable = (p: TutorPool, min: number): number => run.army.filter((u) => p.moves.filter((m) => tutorStatus(data, u, m) === 'can').length >= min).length;
  let w = cand.map((p) => usable(p, 2));
  if (!w.some((x) => x > 0)) w = cand.map((p) => usable(p, 1));
  const total = w.reduce((a, b) => a + b, 0); if (!total) return null;
  const rng = streamFrom(mixSeed(run.seed, node.seed ^ 0x7a05)).rng; let r = randInt(rng, total), i = 0;
  while (r >= w[i]) r -= w[i++];
  return cand[i];
}

/** The offer of the open tutor node (the pool stored in `run.pending`; with no pending yet, the pool openNode would pick): every lesson with its price and, per army unit, whether it can take it. */
export function tutorOffer(run: RunState, data: RunData, node?: RunNode): TutorOffer {
  const at = node ?? run.nodes[run.stage][run.node], td = data.tutor;
  const pool = !td ? null : run.pending?.kind === 'tutor' ? td.pools.find((p) => p.id === (run.pending as { pool: string | null }).pool) ?? null : pickTutorPool(run, data, at);
  if (!pool) return { mode: 'tutor', pool: '', name: 'Move Tutor', theme: '', stage: run.stage, money: run.money, lessons: [] };
  return { mode: 'tutor', pool: pool.id, name: pool.name, theme: pool.theme, stage: run.stage, money: run.money, lessons: pool.moves.map((m) => {
    const price = tutorPrice(td, run.stage, m.tier, m.price);
    return { move: m.key, slug: m.slug, tier: m.tier, price, affordable: run.money >= price, units: run.army.map((u): LessonUnit => {
      const status = tutorStatus(data, u, m), lu = levelUpAt(data, u, m.key);
      return { uid: u.uid, status, ...(status !== 'can' ? { reason: TUTOR_REASONS[status] } : {}), ...(lu !== undefined ? { levelUp: lu } : {}) };
    }) };
  }) };
}

/** Put `move` into the unit: a free slot is used; with 4 moves known `slot` 0..3 names the move to replace (it is remembered as forgotten). Never a duplicate. Throws (nothing changed) otherwise. */
export function learnMove(u: RunUnit, move: MoveKey, slot: number | null): void {
  const mv = (u.moves ??= []);
  if (mv.includes(move)) throw new Error('already knows it');
  const free = mv.findIndex((m) => m === null);
  if (free >= 0 && mv.length <= MOVE_SLOTS) mv[free] = move;
  else if (mv.length < MOVE_SLOTS) mv.push(move);
  else {
    if (slot === null || !Number.isInteger(slot) || slot < 0 || slot >= MOVE_SLOTS) throw new Error('choose the move to replace');
    const old = mv[slot]; mv[slot] = move; noteForgotten(u, old);
  }
  unforget(u, move);
}

function needStore(run: RunState, kind: 'tutor' | 'relearner'): void {
  if (!run.levels) throw new Error('lessons need the level rules');
  if (run.pending?.kind !== kind) throw new Error(kind === 'tutor' ? 'no tutor is open' : 'no relearner is open');
}
/** Buy one lesson of the open tutor: pays the price, teaches `move` (the move KEY of the offer) to unit `uid` (4 moves known: `slot` names the move to replace). Unlimited lessons per visit; leave with leaveNode (free).
 *  Throws and changes nothing: 'no tutor is open', 'no such unit', 'not in this pool', 'cannot learn it', 'already knows it', 'not enough money', 'choose the move to replace'. */
export function buyTutorLesson(run: RunState, data: RunData, uid: number, move: MoveKey, slot: number | null = null): void {
  needStore(run, 'tutor');
  const td = tdOf(data), u = unitOf(run, uid), pool = td.pools.find((p) => p.id === (run.pending as { pool: string | null }).pool), m = pool?.moves.find((x) => x.key === move);
  if (!m) throw new Error('not in this pool');
  const st = tutorStatus(data, u, m); if (st === 'knows') throw new Error('already knows it'); if (st === 'cannot') throw new Error('cannot learn it');
  const price = tutorPrice(td, run.stage, m.tier, m.price); if (run.money < price) throw new Error('not enough money');
  learnMove(u, move, slot);   // throws before any change when the slot is missing
  run.money -= price;
}

export interface RelearnLesson extends RelearnRow { price: number }
export interface RelearnOffer { mode: 'relearner'; price: number; money: number; units: { uid: number; lessons: RelearnLesson[] }[] }
/** The level-up rows of a unit's evolution line (current species + every pre-evolution), for the forgotten moves of an evolved unit. */
function lineRows(data: RunData, species: number): LearnsetRow[] {
  const rl = data.levels, dex = dexOf(data, species); if (!rl || dex === undefined) return [];
  const seen = new Set<number>([dex]); const todo = [dex];
  while (todo.length) { const d = todo.pop()!; for (const e of rl.evolutions) if (e.to === d && !seen.has(e.from)) { seen.add(e.from); todo.push(e.from); } }
  return [...seen].flatMap((d) => rl.learnsets[d]?.level ?? []);
}
/** What the relearner can give back to a unit (xp.ts relearnable: level-up moves only), with the flat price. */
export function relearnRows(data: RunData, u: RunUnit): RelearnLesson[] {
  const rl = data.levels, dex = dexOf(data, u.species), price = data.tutor?.relearnPrice ?? DEFAULT_RELEARN_PRICE;
  if (!rl || dex === undefined || u.level === undefined) return [];
  return relearnable({ level: u.level, moves: u.moves ?? [], pendingMoves: u.pendingMoves, forgotten: u.forgotten }, rl.learnsets[dex], lineRows(data, u.species)).map((r) => ({ ...r, price }));
}
export function relearnOffer(run: RunState, data: RunData): RelearnOffer {
  return { mode: 'relearner', price: data.tutor?.relearnPrice ?? DEFAULT_RELEARN_PRICE, money: run.money, units: run.army.map((u) => ({ uid: u.uid, lessons: relearnRows(data, u) })) };
}
/** Buy one relearn lesson at the open relearner: `move` must be in relearnRows of the unit; flat price. Errors: 'no relearner is open', 'no such unit', 'not a relearnable move', 'not enough money', 'choose the move to replace'. */
export function buyRelearn(run: RunState, data: RunData, uid: number, move: MoveKey, slot: number | null = null): void {
  needStore(run, 'relearner');
  const u = unitOf(run, uid), row = relearnRows(data, u).find((r) => r.move === move);
  if (!row) throw new Error('not a relearnable move');
  if (run.money < row.price) throw new Error('not enough money');
  learnMove(u, move, slot);
  run.money -= row.price;
}

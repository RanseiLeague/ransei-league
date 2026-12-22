// LEVEL RULES slice B (design choice, NOT ROM): XP, level-up, move slots, happiness
// Pure functions over plain records, no battle internals: the run engine / UI feeds KOs (or battle events via XpTracker) and applies the results.
// Only meaningful with Rules.levels; nothing in the ROM rules calls this module.
import type { BattleEvent, BattleState } from './types.ts';
import type { GameData } from './types.ts';
import type { LevelsConfig, SpeciesDesign, LevelStats } from './levels.ts';
import { levelStats, clampLevel, resolveLevelsConfig } from './levels.ts';

/** A move reference: a numeric ROM move id or an authored slug (design `moves.json` id); mapping to MoveDef is a later slice. */
export type MoveKey = number | string;

// ---------------------------------------------------------------- data interfaces
export interface LearnsetRow { lv: number; move: MoveKey }
/** One row of `learnsets.json`: keyed by `dex`. */
export interface Learnset { dex: number; level: LearnsetRow[]; tm?: MoveKey[] }
export const parseLearnsets = (json: unknown): Record<number, Learnset> => {
  const rows = Array.isArray(json) ? json : (json as { data?: unknown[] })?.data;
  if (!Array.isArray(rows)) throw new Error('learnsets: expected an array of rows');
  const out: Record<number, Learnset> = {};
  for (const r of rows as any[]) {
    if (!r || typeof r.dex !== 'number' || !Array.isArray(r.level)) throw new Error('learnsets: bad row');
    out[r.dex] = { dex: r.dex, level: r.level.map((x: any) => ({ lv: x.lv, move: x.move })), tm: Array.isArray(r.tm) ? r.tm : [] };
  }
  return out;
};

// ---------------------------------------------------------------- unit progress
/** The per-unit state level rules add (RunUnit carries these as optional fields; battle Units only need `level`). */
export interface LevelProgress {
  species: number;            // species index (GameData.design key)
  bonus: number[];            // [hp, atk, def, spd] 0..31
  level: number;
  /** TOTAL xp (curve: xpForLevel). xpToNext = xpForLevel(level + 1) - xp. */
  xp: number;
  /** Up to 4 known moves, null = empty slot (initialMoves: the latest Gen V level-up moves; no signature move). */
  moves: (MoveKey | null)[];
  /** Move prompts the UI has not resolved (the unit knows 4 moves already). Core never blocks on them. */
  pendingMoves?: PendingMove[];
  /** Hidden happiness 0..255 (6.2.1), default 70. */
  happiness?: number;
  /** Moves the unit replaced / forgot (any source; most recent last, no duplicates, never a move it holds again). The Move Relearner offers those that are level-up moves of its line (relearnable). */
  forgotten?: MoveKey[];
}
export interface PendingMove { move: MoveKey; lv: number }
/** One TM / HM of the store (design/learnsets.json `tms`, 9.21): `slot` 'TM70' / 'HM01' (the proper name), `move` the move key, `price` in gold. */
export interface TmEntry { slot: string; hm: boolean; move: MoveKey; price: number }
export const parseTmShelf = (json: unknown): TmEntry[] => {
  const rows = (json as { tms?: unknown[] })?.tms;
  if (!Array.isArray(rows)) return [];
  return (rows as any[]).filter((t) => typeof t?.slot === 'string' && (typeof t.move === 'number' || typeof t.move === 'string') && Number.isFinite(t.price)).map((t) => ({ slot: t.slot, hm: !!t.hm, move: t.move, price: t.price }));
};
export const MOVE_SLOTS = 4;

/** Gen V "Medium Fast" curve (design choice, 4.4): total xp to be at level n = n^3. */
export const xpForLevel = (n: number): number => n * n * n;
export const xpToNext = (u: { level: number; xp: number }, maxLevel: number = 100): number => (u.level >= maxLevel ? 0 : Math.max(0, xpForLevel(u.level + 1) - u.xp));

/** Starting moves (levels rules; 9.12 design choice, not ROM; REPLACES the 9.8 'own Conquest move first' rule): the highest-level level-up moves of the species' Gen V list already learned at `level`, 4 slots max, no
 * duplicates. The species' own Conquest (ROM signature) move is NOT added: it is a normal move now, known only when the Gen V list gives it. `_own` is kept for call-site compatibility and ignored. */
export function initialMoves(_own: MoveKey | null | undefined, ls: Learnset | undefined, level: number): (MoveKey | null)[] {
  const out: MoveKey[] = [];
  if (ls) for (const r of ls.level.filter((x) => x.lv <= level).sort((a, b) => b.lv - a.lv)) { if (out.length >= MOVE_SLOTS) break; if (!out.includes(r.move)) out.push(r.move); }
  const slots: (MoveKey | null)[] = out.slice(0, MOVE_SLOTS);
  while (slots.length < MOVE_SLOTS) slots.push(null);
  return slots;
}

/** A fresh level unit: xp = the level's own threshold, moves from initialMoves. */
export function newLevelUnit(data: GameData, species: number, level: number, ls: Learnset | undefined, bonus: number[] = [15, 15, 15, 15], cfg?: Partial<LevelsConfig>): LevelProgress {
  const lv = clampLevel(resolveLevelsConfig(cfg), level);
  return { species, bonus: bonus.slice(), level: lv, xp: xpForLevel(lv), moves: initialMoves(data.species[species].move, ls, lv), happiness: 70 };
}

// ---------------------------------------------------------------- the pot (4.4)
/** Base XP yield of a species (Gen V base experience analogue). `SpeciesDesign.xpYield` (authored) wins; else round(BST / yieldDivisor), at least `yieldMin`. */
export function xpYieldOf(d: SpeciesDesign, cfg: LevelsConfig): number {
  if (d.xpYield !== undefined) return d.xpYield;
  const b = d.base;
  return Math.max(cfg.xpYieldMin, Math.round((b.hp + b.atk + b.spa + b.def + b.sdf + b.spe) / cfg.xpYieldDivisor));
}

/** The power-levelling multiplier at an enemy level: xpMultiplier * (Le / xpRefLevel)^xpLevelExp. */
export const xpMultiplierAt = (cfg: LevelsConfig, enemyLevel: number): number =>
  cfg.xpMultiplier * (cfg.xpLevelExp ? Math.pow(Math.max(1, enemyLevel) / cfg.xpRefLevel, cfg.xpLevelExp) : 1)
  * (cfg.xpEarlyBoost > 1 ? 1 + (cfg.xpEarlyBoost - 1) * Math.max(0, 1 - enemyLevel / cfg.xpEarlyLevel) : 1);

/** The pot of one defeated enemy: floor(yield * Le / 7 * trainerBonus * xpMultiplier) (Gen V shape yield * L / 7, trainer x1.5, then the single run multiplier xpMultiplier). Wild enemies pass trainer = false. */
export function koPot(cfg: LevelsConfig, enemyDesign: SpeciesDesign, enemyLevel: number, trainer: boolean = true): number {
  return Math.max(1, Math.floor((xpYieldOf(enemyDesign, cfg) * enemyLevel / 7) * (trainer ? cfg.xpTrainerBonus : 1) * xpMultiplierAt(cfg, enemyLevel)));
}

/** Level-gap catch-up weight (Gen V scaled formula): (2 Le + 10)^2.5 / (Le + Lp + 10)^2.5 + 1. Low-level units weigh more. 1 when gap scaling is off. */
export function gapWeight(cfg: LevelsConfig, enemyLevel: number, unitLevel: number): number {
  if (!cfg.xpGapScaling) return 1;
  return Math.pow(2 * enemyLevel + 10, 2.5) / Math.pow(enemyLevel + unitLevel + 10, 2.5) + 1;
}

export interface Sharer { uid: number; level: number }
/**
 * Split one pot. Killing blow: `killingBlow` (30 %) to the killer, only when it is a LIVING sharer (a killer the pot cannot reach, or a status / object KO with no killer, adds that
 * share to participation: nothing is lost). Participation: the rest, split among the living sharers by gapWeight, renormalised. Dead units are simply not in `living`.
 * Integer split with largest-remainder rounding: the payouts ALWAYS sum to the pot (finite, no farming). Returns uid -> xp (only positive entries).
 */
export function splitPot(cfg: LevelsConfig, pot: number, enemyLevel: number, killer: number | undefined, living: ReadonlyArray<Sharer>): Map<number, number> {
  const out = new Map<number, number>();
  if (living.length === 0 || pot <= 0) return out;
  const killerOk = killer !== undefined && living.some((s) => s.uid === killer);
  const kShare = killerOk ? pot * cfg.xpKillingBlow : 0;
  const partPot = pot - kShare;
  const w = living.map((s) => gapWeight(cfg, enemyLevel, s.level)), sum = w.reduce((a, b) => a + b, 0);
  const exact = living.map((s, i) => (s.uid === killer && killerOk ? kShare : 0) + (partPot * w[i]) / sum);
  const base = exact.map(Math.floor);
  let rest = pot - base.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - base[i], i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) base[order[k][1]]++;
  living.forEach((s, i) => { if (base[i] > 0) out.set(s.uid, base[i]); });
  return out;
}

// ---------------------------------------------------------------- level-up
export interface LevelUpEvent {
  /** The level reached by this step (one event per level). */
  level: number;
  from: number;
  /** New stats minus the stats at the previous level (HP, Atk, Def, SpA, SpD, Speed). */
  deltas: LevelStats;
  stats: LevelStats;
  /** Moves of the learnset at exactly this level that the unit did not know. Auto-learned into an empty slot (`learned`); otherwise they became a PendingMove prompt (`prompts`). */
  learned: MoveKey[];
  prompts: MoveKey[];
}
export interface AddXpResult { gained: number; events: LevelUpEvent[] }
export interface LevelupCtx { data: Pick<GameData, 'design'>; learnsets?: Record<number, Learnset>; cfg?: Partial<LevelsConfig> }

const dexOfSpecies = (d: SpeciesDesign | undefined): number | undefined => (d ? d.dex : undefined);

/**
 * Add xp to a unit (mutates it) and apply every level reached: level, stats (derived, nothing stored), moves of the learnset at each new level, happiness +2 per level (6.2.1).
 * Returns the levels gained and one LevelUpEvent per level. A learnset move with a free slot is learned at once; with 4 moves known it becomes a PendingMove the UI resolves
 * with resolveMovePrompt (learn into a slot or skip). Capped at maxLevel (xp stops at the cap).
 */
export function addXp(u: LevelProgress, xp: number, ctx: LevelupCtx): AddXpResult {
  const cfg = resolveLevelsConfig(ctx.cfg);
  const design = ctx.data.design?.[u.species];
  if (!design) throw new Error('addXp needs GameData.design for species ' + u.species);
  const dex = dexOfSpecies(design), ls = dex !== undefined ? ctx.learnsets?.[dex] : undefined;
  const events: LevelUpEvent[] = [];
  if (xp <= 0 || u.level >= cfg.maxLevel) return { gained: 0, events };
  u.xp = Math.min(xpForLevel(cfg.maxLevel), u.xp + Math.floor(xp));
  while (u.level < cfg.maxLevel && u.xp >= xpForLevel(u.level + 1)) {
    const before = levelStats(design, u.level, u.bonus);
    const from = u.level; u.level++;
    const stats = levelStats(design, u.level, u.bonus);
    const deltas = {} as LevelStats;
    for (const k of Object.keys(stats) as (keyof LevelStats)[]) deltas[k] = stats[k] - before[k];
    const learned: MoveKey[] = [], prompts: MoveKey[] = [];
    if (ls) for (const r of ls.level) {
      if (r.lv !== u.level || u.moves.includes(r.move) || (u.pendingMoves ?? []).some((p) => p.move === r.move)) continue;
      const free = u.moves.indexOf(null);
      if (free >= 0) { u.moves[free] = r.move; learned.push(r.move); }
      else { (u.pendingMoves ??= []).push({ move: r.move, lv: r.lv }); prompts.push(r.move); }
    }
    u.happiness = Math.min(255, (u.happiness ?? 70) + 2);
    events.push({ level: u.level, from, deltas, stats, learned, prompts });
  }
  return { gained: events.length, events };
}

/** EVOLUTION CATCH-UP (design choice, not ROM; user 2026-12-04: "leveling up never misses moves"). After a unit evolved, every level-up row of the NEW species' list at or below its level is offered when the unit does not
 *  hold it, it is not already pending, it is not a move it forgot / declined earlier, and the PRE-evolution's own list (`oldLs`) did not already give it at or below that level (that move was already offered / auto-learned
 *  under the old species; a declined one is never offered again, the Move Relearner remains for it). Rows go in learn-level order (ties: list order). A free slot learns the move at once (as addXp does); the rest become PendingMoves.
 *  No rng. Returns what was learned at once and what was queued. */
export function offerEvolutionMoves(u: LevelProgress, newLs: Learnset | undefined, oldLs: Learnset | undefined): { learned: MoveKey[]; queued: MoveKey[] } {
  const learned: MoveKey[] = [], queued: MoveKey[] = [];
  if (!newLs) return { learned, queued };
  const seen = new Set<MoveKey>(), forgotten = new Set<MoveKey>(u.forgotten ?? []);
  const rows = newLs.level.map((r, i) => ({ r, i })).filter(({ r }) => r.lv <= u.level).sort((a, b) => a.r.lv - b.r.lv || a.i - b.i);
  for (const { r } of rows) {
    if (seen.has(r.move)) continue; seen.add(r.move);
    if (u.moves.includes(r.move) || (u.pendingMoves ?? []).some((p) => p.move === r.move) || forgotten.has(r.move)) continue;
    if ((oldLs?.level ?? []).some((o) => o.move === r.move && o.lv <= u.level)) continue;
    const free = u.moves.indexOf(null);
    if (free >= 0) { u.moves[free] = r.move; learned.push(r.move); } else { (u.pendingMoves ??= []).push({ move: r.move, lv: r.lv }); queued.push(r.move); }
  }
  return { learned, queued };
}

/** Resolve one pending move prompt: `slot` 0..3 replaces that move, null skips. Returns false when the move is not pending. Never blocks anything. */
export function resolveMovePrompt(u: LevelProgress, move: MoveKey, slot: number | null): boolean {
  const i = (u.pendingMoves ?? []).findIndex((p) => p.move === move);
  if (i < 0) return false;
  if (slot !== null) {
    if (slot < 0 || slot >= MOVE_SLOTS) return false;
    const old = u.moves[slot]; u.moves[slot] = move; noteForgotten(u, old); unforget(u, move);
  }
  u.pendingMoves!.splice(i, 1);
  if (!u.pendingMoves!.length) delete u.pendingMoves;
  return true;
}

/** Remember a move the unit just replaced (forget flow of a level-up prompt, a TM, a tutor or a relearn lesson). Null / empty slots and moves it still holds are ignored. */
export function noteForgotten(u: { moves?: (MoveKey | null)[]; forgotten?: MoveKey[] }, old: MoveKey | null | undefined): void {
  if (old === null || old === undefined || (u.moves ?? []).includes(old)) return;
  const f = (u.forgotten ??= []); if (!f.includes(old)) f.push(old);
}
/** A move the unit holds again is no longer 'forgotten'. */
export function unforget(u: { forgotten?: MoveKey[] }, move: MoveKey): void {
  if (!u.forgotten) return;
  u.forgotten = u.forgotten.filter((m) => m !== move); if (!u.forgotten.length) delete u.forgotten;
}
export interface RelearnRow { move: MoveKey; lv: number; /** 'skipped' = a level-up move the unit never held (prompt skipped / kept only the 4 highest at the start), 'forgot' = one it replaced */ source: 'skipped' | 'forgot' }
/** MOVE RELEARNER scope (design choice): LEVEL-UP MOVES ONLY. The rows of the CURRENT species' level-up list at or below the unit's level that it does not hold and that are not in an unanswered
 *  prompt (those stay free in the old flow), plus the moves it forgot that are level-up moves of its evolution line (`lineRows` = the level-up rows of the current species and its pre-evolutions) at or below its level.
 *  Highest level first, no duplicates. TM / tutor moves are never offered. */
export function relearnable(u: { level: number; moves: (MoveKey | null)[]; pendingMoves?: PendingMove[]; forgotten?: MoveKey[] }, ls: Learnset | undefined, lineRows: LearnsetRow[] = ls?.level ?? []): RelearnRow[] {
  const held = new Set<MoveKey>(u.moves.filter((m): m is MoveKey => m !== null)), pend = new Set<MoveKey>((u.pendingMoves ?? []).map((p) => p.move)), out = new Map<MoveKey, RelearnRow>();
  for (const r of ls?.level ?? []) if (r.lv <= u.level && !held.has(r.move) && !pend.has(r.move)) { const o = out.get(r.move); if (!o || r.lv < o.lv) out.set(r.move, { move: r.move, lv: r.lv, source: (u.forgotten ?? []).includes(r.move) ? 'forgot' : 'skipped' }); }
  for (const m of u.forgotten ?? []) if (!out.has(m) && !held.has(m) && !pend.has(m)) { const row = lineRows.filter((r) => r.move === m && r.lv <= u.level).sort((a, b) => a.lv - b.lv)[0]; if (row) out.set(m, { move: m, lv: row.lv, source: 'forgot' }); }
  return [...out.values()].sort((a, b) => b.lv - a.lv || String(a.move).localeCompare(String(b.move)));
}

// ---------------------------------------------------------------- happiness (6.2.1, design choice)
/** After a battle: +4 when alive at the end, -3 when fainted (-1 more against an enemy 15+ levels above). Level-up +2 is in addXp, rest +4 is the run engine's. Clamped 0..255. */
export function happinessAfterBattle(u: { happiness?: number }, alive: boolean, faintedToEnemyLevelGap: number = 0): number {
  let h = (u.happiness ?? 70) + (alive ? 4 : -3 - (faintedToEnemyLevelGap >= 15 ? 1 : 0));
  h = Math.max(0, Math.min(255, h));
  u.happiness = h;
  return h;
}

// ---------------------------------------------------------------- battle tracker (4.4 "finite and fair")
export interface XpAward { enemy: number; enemyLevel: number; pot: number; killer?: number; payouts: Map<number, number> }
/**
 * Collects XP over one battle from the engine's events. Create it at battle start (units of `playerSide` are the sharers; enemies are everything else), then call
 * `feed(s, events)` with the state AFTER each action and the events that action returned. For every 'ko' of an enemy a pot is paid: the killer is the attacker of the last
 * 'damaged' event on that target (a status / gimmick KO has none, its killing share joins participation). Sharers = the player-side units still alive in `s`.
 * The total paid is the sum of the pots of the enemies defeated: bounded, nothing grows with time (no farming). Unit ids in the battle map to run uids via `uidOf` (default identity).
 */
export class XpTracker {
  readonly awards: XpAward[] = [];
  readonly totals = new Map<number, number>();
  private info = new Map<number, { level: number; species: number; side: number }>();
  private lastHit = new Map<number, number>();
  readonly playerSide: number; readonly cfg: LevelsConfig; readonly trainer: boolean; readonly uidOf: (battleId: number) => number;
  constructor(s0: BattleState, playerSide: number, cfg: LevelsConfig, trainer: boolean = true, uidOf: (battleId: number) => number = (x) => x) {
    this.playerSide = playerSide; this.cfg = cfg; this.trainer = trainer; this.uidOf = uidOf;
    for (const u of s0.units) this.info.set(u.id, { level: clampLevel(cfg, u.level), species: u.species, side: u.side });
  }
  feed(s: BattleState, events: ReadonlyArray<BattleEvent>): void {
    for (const e of events) {
      if (e.type === 'damaged') { if (e.damage > 0) this.lastHit.set(e.target, e.unit); continue; }
      if (e.type !== 'ko') continue;
      const inf = this.info.get(e.unit);
      if (!inf || inf.side === this.playerSide) continue;
      const design = s.data.design?.[inf.species];
      if (!design) throw new Error('XpTracker needs GameData.design for species ' + inf.species);
      const pot = koPot(this.cfg, design, inf.level, this.trainer);
      const living: Sharer[] = s.units.filter((u) => u.side === this.playerSide && u.hp > 0 && (this.info.get(u.id)?.level ?? 0) < this.cfg.maxLevel).map((u) => ({ uid: this.uidOf(u.id), level: this.info.get(u.id)?.level ?? 1 }));
      const k = this.lastHit.get(e.unit);
      const killerUnit = k !== undefined ? this.info.get(k) : undefined;
      const killer = killerUnit && killerUnit.side === this.playerSide ? this.uidOf(k!) : undefined;
      const payouts = splitPot(this.cfg, pot, inf.level, killer, living);
      this.awards.push({ enemy: e.unit, enemyLevel: inf.level, pot, ...(killer !== undefined ? { killer } : {}), payouts });
      for (const [uid, x] of payouts) this.totals.set(uid, (this.totals.get(uid) ?? 0) + x);
    }
  }
  /** Total xp paid out so far (= the sum of the pots of the defeated enemies that had a living sharer). */
  get paid(): number { let t = 0; for (const x of this.totals.values()) t += x; return t; }
}

/** Pay a tracker's totals into the units (by uid): returns the LevelUpEvents per uid. */
export function payTotals(totals: ReadonlyMap<number, number>, units: ReadonlyMap<number, LevelProgress>, ctx: LevelupCtx): Map<number, LevelUpEvent[]> {
  const out = new Map<number, LevelUpEvent[]>();
  for (const [uid, x] of totals) { const u = units.get(uid); if (u) out.set(uid, addXp(u, x, ctx).events); }
  return out;
}

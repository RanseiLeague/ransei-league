// DESIGN effect kinds, wave 1 of the gap mechanics (levels rules, design choice, NOT ROM .. 5.10): multi-stat, random stat, stage operations (reset / copy / swap /
// invert / set with HP cost), cure, self ailment (Rest), heal for allies, heal over time, fixed damage, variable power, self-KO, Perish Song, Yawn, Attract.
// Reuse check against the ROM: the ROM's status engine (status.ts) has one status per unit and its stat stages are the 0..8 engine, so nothing here has a ROM counterpart except the status ids themselves, which the cure / sleep /
// Yawn paths reuse (designInflict, setStatus). All state is plain JSON on Unit (regen, perish, yawn, attract), hashed only when present; every draw goes through the battle rng and only moves carrying the effect draw.
import type { BattleEvent, BattleState, Dir, FixedDamage, Fraction, MoveDef, MoveFx, PowerBy, StageOp, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { unitById } from './grid.ts';
import { ST, setStatus, abilityOf, AB } from './abilities.ts';
import { designInflict } from './status.ts';
import { levelStats } from './levels.ts';
import { changeStage, STAGE_STATS, stageOf } from './stages.ts';
import type { StageStat } from './stages.ts';
import { pursuitOfEntry } from './pursuit.ts';
import { lockOfEntry, applyLock, cureLocks, tickLocks, healBlocked } from './locks.ts';
const NO_ITEM = 0x86;   // status.ts: a consumed item (-1 would fall back to the warlord's item)
import { repoOfEntry, scatterUnit, swapPlaces, notActedYet } from './reposition.ts';
import { applyMeFirst, applySnatch, applyRoomFx, applyStock, lingerOfEntry, applyLinger, applyBond, userLinger, applyLevitate, lingerTicks, levitateTick, rampageEnded, isGhost } from './lingering.ts';

type Emit = (e: BattleEvent) => void;

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Row parsing: authored kind -> MoveFx. Each returns true when it consumed the entry. Malformed entries are ignored (like fxOfRow).

const STAT_OF: Record<string, StageStat> = { atk: 'atk', def: 'def', spa: 'spa', spd: 'sdf', sdf: 'sdf', spe: 'spe', acc: 'acc', eva: 'eva' };
const MAIN: readonly StageStat[] = ['atk', 'def', 'spa', 'sdf', 'spe'];
const AIL: Record<string, number> = { paralysis: 1, sleep: 2, poison: 3, bad_poison: 4, burn: 5, confusion: 6, freeze: 7 };
const isInt = (n: unknown, a: number, b: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= a && n <= b;
const frac = (f: unknown, maxD = 8): Fraction | null => Array.isArray(f) && f.length === 2 && isInt(f[0], 1, maxD) && isInt(f[1], 1, maxD) && f[0] <= f[1] ? [f[0], f[1]] : null;
const statList = (l: unknown): StageStat[] | undefined | null => {
  if (l === undefined) return undefined;
  if (!Array.isArray(l) || !l.length) return null;
  const out: StageStat[] = [];
  for (const x of l) { if (!STAT_OF[x as string]) return null; out.push(STAT_OF[x as string]); }
  return out;
};
const ailList = (l: unknown): number[] | 'any' | null => {
  if (l === 'any') return 'any';
  if (!Array.isArray(l) || !l.length) return null;
  const out: number[] = [];
  for (const x of l) { if (AIL[x as string] === undefined) return null; out.push(AIL[x as string]); }
  return out;
};

/** Weather-scaled healing (DESIGN, Gen V Moonlight / Morning Sun / Synthesis): the authored fraction in clear weather, 2/3 in sun, 1/4 in rain, sand and hail. */
export function weatherHeal(s: { zone?: { kind: string; turns: number } }, f: [number, number]): [number, number] {
  const z = s.zone && s.zone.turns > 0 ? s.zone.kind : '';
  return z === 'sun' ? [2, 3] : z === 'rain' || z === 'sand' || z === 'hail' ? [1, 4] : f;
}
/** Parse the wave-1 kinds of one authored effect entry into `fx`. Kinds: stat_random, stage_op, cure, self_ailment, heal (target allies / user_and_allies), regen, fixed_damage, power_by, self_ko, perish, yawn, attract. */
export function fxMoreOfEntry(e: any, fx: MoveFx): boolean {
  if (lockOfEntry(e, fx) || repoOfEntry(e, fx) || lingerOfEntry(e, fx) || pursuitOfEntry(e, fx)) return true;   // locks.ts / reposition.ts kinds
  switch (e.kind) {
    case 'stat_random':
      if (isInt(e.stages, -6, 6) && e.stages !== 0 && (e.target === 'user' || e.target === 'enemy') && (e.count === undefined || isInt(e.count, 1, 5))) fx.random = { stages: e.stages, count: e.count ?? 1, target: e.target };
      return true;
    case 'stage_op': {
      const ops = (fx.ops ??= []);
      if (e.op === 'reset' && (e.target === 'user' || e.target === 'enemy' || e.target === 'shape')) ops.push({ op: 'reset', target: e.target });
      else if ((e.op === 'copy' || e.op === 'swap') && statList(e.only) !== null) { const st = statList(e.only); ops.push(st ? { op: e.op, stats: st } : { op: e.op }); }
      else if (e.op === 'invert') ops.push({ op: 'invert' });
      else if (e.op === 'set' && STAT_OF[e.stat] && isInt(e.stage, -6, 6) && (e.cost === undefined || frac(e.cost))) ops.push({ op: 'set', stat: STAT_OF[e.stat], stage: e.stage, ...(e.cost ? { cost: frac(e.cost) as Fraction } : {}) });
      if (!ops.length) delete fx.ops;
      return true;
    }
    case 'cure': { const st = ailList(e.status); if (st && (e.target === 'self' || e.target === 'allies')) fx.cure = { status: st, target: e.target === 'self' ? 'self' : 'allies' }; return true; }
    case 'self_ailment':
      if (AIL[e.status] !== undefined && isInt(e.turns ?? 2, 1, 5)) fx.selfAilment = { status: AIL[e.status], turns: e.turns ?? 2, cureFirst: e.cure_first !== false };
      return true;
    case 'heal': {
      if (e.target !== 'allies' && e.target !== 'user_and_allies') return false;
      const f = frac(e.fraction); if (f) fx.healShape = { fraction: f, self: e.target === 'user_and_allies', ...(e.weather === true ? { weather: true } : {}) };
      return true;
    }
    case 'regen': {
      const f = frac(e.fraction, 16);
      if (f && isInt(e.turns, 1, 8) && (e.delay === undefined || isInt(e.delay, 0, 2)) && (e.target === 'user' || e.target === 'allies')) fx.regen = { fraction: f, turns: e.turns, delay: e.delay ?? 0, target: e.target === 'user' ? 'self' : 'allies' };
      return true;
    }
    case 'fixed_damage': {
      const a = e.amount;
      if (isInt(a, 1, 999)) fx.fixed = { mode: 'amount', amount: a };
      else if (a === 'level' || a === 'level_random' || a === 'to_match_hp') fx.fixed = { mode: a };
      else if ((a === 'target_hp_fraction' || a === 'user_hp_fraction') && frac(e.fraction)) fx.fixed = { mode: a, fraction: frac(e.fraction) as Fraction };
      return true;
    }
    case 'power_by': {
      const by = e.by;
      if (by === 'target_status' || by === 'user_status') { const st = e.status === undefined ? 'any' : ailList(e.status); if (st && isInt(e.mult, 2, 4)) fx.powerBy = { by, status: st, mult: e.mult }; }
      else if (by === 'target_hp_below_half') { if (isInt(e.mult, 2, 4)) fx.powerBy = { by, mult: e.mult }; }
      else if (by === 'user_stages') { if (isInt(e.per, 1, 40)) fx.powerBy = { by, per: e.per }; }
      else if (by === 'level' || by === 'level_inverse') { if (isInt(e.max, 20, 200)) fx.powerBy = { by, max: e.max }; }
      else if (by === 'stock') fx.powerBy = { by };
      else if (by === 'item_rank') fx.powerBy = isInt(e.lo, 1, 200) && isInt(e.hi, 1, 200) && e.lo <= e.hi ? { by, lo: e.lo, hi: e.hi } : { by };
      else if (by === 'user_damaged') { if (isInt(e.mult, 2, 4)) fx.powerBy = { by, mult: e.mult }; }
      else if (by === 'fusion') { if ((e.group === 'bolt' || e.group === 'flare') && isInt(e.mult, 2, 4)) fx.powerBy = { by, group: e.group, mult: e.mult }; }
      else if (by === 'chain') { if ((e.mode === 'linear' || e.mode === 'double') && isInt(e.max, 2, 8)) fx.powerBy = { by, mode: e.mode, max: e.max }; }
      else if (by === 'target_acted' || by === 'user_no_item') { if (isInt(e.mult, 2, 4)) fx.powerBy = { by, mult: e.mult }; }
      else if (by === 'target_hidden') { if (isInt(e.mult, 2, 4) && (e.hide === 'underground' || e.hide === 'airborne' || e.hide === 'underwater')) fx.powerBy = { by, mult: e.mult, hide: e.hide }; }
      else if (by === 'weight_target' || by === 'weight_ratio' || by === 'speed_target_ratio' || by === 'speed_user_ratio') fx.powerBy = { by };
      return true;
    }
    case 'self_ko': fx.selfKo = true; return true;
    case 'perish': if (e.turns === undefined || isInt(e.turns, 1, 5)) fx.perish = { turns: e.turns ?? 3 }; return true;
    case 'yawn': if (e.turns === undefined || isInt(e.turns, 1, 3)) fx.yawn = { turns: e.turns ?? 1 }; return true;
    case 'assist': if (e.mult === undefined || (Array.isArray(e.mult) && e.mult.length === 2 && isInt(e.mult[0], 1, 9) && isInt(e.mult[1], 1, 9) && e.mult[0] > e.mult[1])) fx.assist = { mult: e.mult ? [e.mult[0], e.mult[1]] : [3, 2] }; return true;
    case 'ability':
      if (e.op === 'swap' || e.op === 'copy' || e.op === 'give') fx.abilityFx = { op: e.op };
      else if (e.op === 'set' && e.ability === 'simple') fx.abilityFx = { op: 'set', id: AB.SIMPLE };
      else if (e.op === 'set' && e.ability === 'none') fx.abilityFx = { op: 'set', id: 511 };   // Gastro Acid (9.61): the target's ability is suppressed (the species' no-ability id) until the battle ends
      return true;
    case 'item':
      if (e.op === 'take' || e.op === 'swap' || e.op === 'throw') fx.itemFx = { op: e.op };
      else if (e.op === 'remove' && (e.boost === undefined || (Array.isArray(e.boost) && e.boost.length === 2 && isInt(e.boost[0], 1, 9) && isInt(e.boost[1], 1, 9) && e.boost[0] > e.boost[1]))) fx.itemFx = { op: 'remove', ...(e.boost ? { boost: [e.boost[0], e.boost[1]] as Fraction } : {}) };
      return true;
    case 'damage_rule': if (e.rule === 'no_ko') fx.noKo = true; else if (e.rule === 'ignore_stages') fx.ignoreStages = true; return true;   // False Swipe / Chip-Away (9.56)
    case 'hp_split': fx.hpSplit = true; return true;   // Pain Split
    case 'crit_boost': if (isInt(e.stages, 1, 4)) fx.critBoost = e.stages; return true;   // Focus Energy
    case 'ailment_random': { const st = Array.isArray(e.statuses) ? e.statuses.map((x: string) => AIL[x]) : []; if (st.length >= 2 && st.every((x: number | undefined) => x !== undefined) && (e.chance === undefined || isInt(e.chance, 1, 100))) fx.ailmentPick = { statuses: st as number[], chance: e.chance ?? 100 }; return true; }   // Tri Attack
    case 'mimic': fx.mimic = true; return true;
    case 'attract': if (e.chance === undefined || isInt(e.chance, 1, 100)) fx.attract = { chance: e.chance ?? 100 }; return true;
    default: return false;
  }
}

/** Design `stat_stage` entry -> one StageEffect per stat: the single form `{stat, stages}` or the multi-stat form `{changes: [{stat: 'atk', stages: 1}, {stat: 'spe', stages: 1}]}` (same target / chance for all). */
export function stagesOfEntry(e: any): { stat: StageStat; stages: number; target: 'user' | 'enemy'; chance: number }[] {
  if (!e || e.kind !== 'stat_stage' || (e.target !== 'user' && e.target !== 'enemy')) return [];
  const chance = typeof e.chance === 'number' ? e.chance : 100;
  if (Array.isArray(e.changes)) {
    const out: { stat: StageStat; stages: number; target: 'user' | 'enemy'; chance: number }[] = [];
    for (const c of e.changes) { if (!c || !STAT_OF[c.stat] || !isInt(c.stages, -6, 6) || c.stages === 0) return []; out.push({ stat: STAT_OF[c.stat], stages: c.stages, target: e.target, chance }); }
    return out;
  }
  return STAT_OF[e.stat] && isInt(e.stages, -6, 6) && e.stages !== 0 ? [{ stat: STAT_OF[e.stat], stages: e.stages, target: e.target, chance }] : [];
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Helpers

/** The move acts on the user only (no enemy needed in the shape): self stage ops, a random stat for the user, cure, Rest, heal / regen of the party, Perish Song, self-KO status moves. */
export function fxUserOnly(fx: MoveFx): boolean {
  if (fx.ops && fx.ops.some((o) => o.op === 'copy' || o.op === 'swap' || o.op === 'invert' || (o.op === 'reset' && o.target === 'enemy'))) return false;
  if (fx.lock && fx.lock.lock !== 'imprison') return false;
  if (fx.scatter && fx.scatter.target === 'enemy') return false;
  if (fx.quash || fx.abilityFx || fx.mimic || fx.itemFx || fx.hpSplit || (fx.linger && !userLinger(fx.linger.effect)) || fx.provoke || fx.meFirst || (fx.levitate && fx.levitate.target === 'enemy')) return false;
  return !!(fx.snatch || fx.room || fx.sideStage || fx.stock || fx.assist || fx.ops || fx.cureLock || (fx.lock && fx.lock.lock === 'imprison') || (fx.scatter && fx.scatter.target === 'user') || (fx.random && fx.random.target === 'user') || fx.cure || fx.selfAilment || fx.healShape || fx.regen || fx.perish || fx.critBoost || (fx.linger && userLinger(fx.linger.effect)) || (fx.levitate && fx.levitate.target === 'user')) && !fx.yawn && !fx.attract && !(fx.random && fx.random.target === 'enemy');
}
/** The move has an effect on each enemy in the shape (after the accuracy roll for a status move, after the hit for a damaging one). */
export function fxNeedsEnemy(fx: MoveFx): boolean {
  return !!(fx.quash || fx.abilityFx || fx.mimic || fx.itemFx || fx.hpSplit || (fx.linger && !userLinger(fx.linger.effect)) || fx.provoke || fx.meFirst || (fx.levitate && fx.levitate.target === 'enemy') || (fx.lock && fx.lock.lock !== 'imprison') || (fx.scatter && fx.scatter.target === 'enemy') || fx.yawn || fx.attract || (fx.random && fx.random.target === 'enemy') || (fx.ops && fx.ops.some((o) => o.op === 'copy' || o.op === 'swap' || o.op === 'invert' || (o.op === 'reset' && o.target === 'enemy'))));
}
/** Any wave-1 effect that makes a power-0 move a `fx` move even without ailments / heal (the status path of battle.ts). */
export function fxHasMore(fx: MoveFx): boolean {
  return !!(fx.meFirst || fx.snatch || fx.room || fx.sideStage || fx.stock || fx.random || fx.ops || fx.cure || fx.selfAilment || fx.healShape || fx.regen || fx.perish || fx.yawn || fx.attract || fx.selfKo || fx.lock || fx.cureLock || fx.scatter || fx.swap || fx.quash || fx.assist || fx.abilityFx || fx.mimic || fx.itemFx || fx.hpSplit || fx.critBoost || fx.linger || fx.levitate);
}

const snapshot = (u: Unit): Partial<Record<StageStat, number>> => { const o: Partial<Record<StageStat, number>> = {}; for (const k of STAGE_STATS) o[k] = stageOf(u, k); return o; };
const hasStages = (u: Unit): boolean => STAGE_STATS.some((k) => stageOf(u, k) !== 0);
const emitStat = (emit: Emit, u: Unit, by: Unit, move: number, c: ReturnType<typeof changeStage>): void =>
  emit({ type: 'statChange', unit: u.id, by: by.id, move, stat: c.stat, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after });
const allyIds = (s: BattleState, u: Unit, ids: number[]): Unit[] => ids.map((i) => unitById(s, i)).filter((t): t is Unit => !!t && t.side === u.side && t.id !== u.id && t.hp > 0);

function randomStat(s: BattleState, u: Unit, t: Unit, mv: MoveDef, rng: Rng, emit: Emit): void {
  const r = mv.fx!.random!;
  for (let i = 0; i < r.count; i++) {
    const cand = MAIN.filter((k) => (r.stages > 0 ? stageOf(t, k) < 6 : stageOf(t, k) > -6));
    if (!cand.length) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'stat_max' }); return; }
    emitStat(emit, t, u, mv.id, changeStage(t, cand[randInt(rng, cand.length)], r.stages));
  }
}

/** One stage operation on `t` (the user's own stages when `t === u`) -> whether anything happened. */
function stageOp(s: BattleState, u: Unit, t: Unit | null, op: StageOp, mv: MoveDef, ids: number[], once: { copied: boolean }, emit: Emit): void {
  const done = (x: Unit, kind: 'reset' | 'copy' | 'swap' | 'invert' | 'set'): void => emit({ type: 'stagesChanged', unit: x.id, by: u.id, move: mv.id, op: kind, stg: snapshot(x) });
  const pick = (x: Unit, stats?: StageStat[]): Partial<Record<StageStat, number>> => { const o: Partial<Record<StageStat, number>> = {}; for (const k of stats ?? STAGE_STATS) o[k] = stageOf(x, k); return o; };
  const assign = (x: Unit, vals: Partial<Record<StageStat, number>>): void => { const stg = (x.stg ??= {}); for (const k of Object.keys(vals) as StageStat[]) stg[k] = vals[k] ?? 0; };
  if (op.op === 'reset') {
    const who: Unit[] = op.target === 'user' ? [u] : op.target === 'enemy' ? (t ? [t] : []) : [u, ...ids.map((i) => unitById(s, i)).filter((x): x is Unit => !!x && x.id !== u.id && x.hp > 0)];
    for (const x of who) if (hasStages(x)) { x.stg = {}; if (x.srcStg) x.srcStg = {}; done(x, 'reset'); }   // a reset also wipes the skill stages (the grant stays, so the skill does not re-apply)
  } else if (op.op === 'set') {
    const cost = op.cost ? Math.max(1, Math.floor((u.maxHp * op.cost[0]) / op.cost[1])) : 0;
    if (cost && u.hp <= cost) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'hp_low' }); return; }
    if (stageOf(u, op.stat) === op.stage) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'stat_max' }); return; }
    if (cost) { u.hp -= cost; emit({ type: 'recoil', unit: u.id, move: mv.id, amount: cost, hp: u.hp }); }
    emitStat(emit, u, u, mv.id, changeStage(u, op.stat, op.stage - stageOf(u, op.stat)));
  } else if (op.op === 'copy' && t && !once.copied) {
    once.copied = true;
    assign(u, pick(t, op.stats)); done(u, 'copy');
  } else if (op.op === 'swap' && t && !once.copied) {
    once.copied = true;
    const a = pick(u, op.stats), b = pick(t, op.stats);
    assign(u, b); assign(t, a); done(u, 'swap'); done(t, 'swap');
  } else if (op.op === 'invert' && t) {
    if (hasStages(t)) { const v = pick(t); for (const k of Object.keys(v) as StageStat[]) v[k] = -(v[k] ?? 0); assign(t, v); done(t, 'invert'); }
  }
}

function cureUnit(x: Unit, which: number[] | 'any', emit: Emit): boolean {
  if (x.status === ST.NONE || x.hp <= 0 || (which !== 'any' && which.indexOf(x.status) < 0)) return false;
  const st = x.status; x.status = ST.NONE; x.statusCount = 0;
  emit({ type: 'statusCured', unit: x.id, status: st, reason: 'move' });
  return true;
}

/** Effects of a move on the user and the allies (no accuracy roll): stage ops on self / the shape, a random stat for the user, cure, Rest, heal / regen of the party, Perish Song. Order as listed.
 *  `ids` = the units in the move's shape. Called once per use. */
export function userSideFx(s: BattleState, u: Unit, mv: MoveDef, ids: number[], rng: Rng, emit: Emit, once: { copied: boolean }): void {
  const fx = mv.fx; if (!fx) return;
  if (fx.itemFx && fx.itemFx.op === 'throw' && u.item >= 0 && u.item !== NO_ITEM) { const from = u.item; u.item = NO_ITEM; emit({ type: 'itemThrown', unit: u.id, move: mv.id, item: from }); }   // Fling lite (user 2026-12-06): the held item is thrown and GONE for good (the run drops it: labs/singleplayer/battle.js itemsUsed), once per use, no item effect
  if (fx.lock && fx.lock.lock === 'imprison') applyLock(s, u, u, mv, rng, emit);
  if (fx.cureLock) for (const x of [u, ...(fx.cureLock.target === 'allies' ? allyIds(s, u, ids) : [])]) cureLocks(x, fx.cureLock.lock, emit);
  if (fx.scatter && fx.scatter.target === 'user') scatterUnit(s, u, u, mv, rng, emit);
  if (fx.swap) swapPlaces(s, u, mv, ids, rng, emit);
  if (fx.ops) for (const op of fx.ops) if (op.op === 'set' || (op.op === 'reset' && op.target !== 'enemy')) stageOp(s, u, null, op, mv, ids, once, emit);
  if (fx.random && fx.random.target === 'user') randomStat(s, u, u, mv, rng, emit);
  const party = (self: boolean, allies: boolean): Unit[] => [...(self ? [u] : []), ...(allies ? allyIds(s, u, ids) : [])];
  if (fx.cure) for (const x of party(true, fx.cure.target === 'allies')) cureUnit(x, fx.cure.status, emit);
  if (fx.selfAilment && u.hp > 0) {
    const sa = fx.selfAilment;
    if (sa.cureFirst) cureUnit(u, 'any', emit);
    if (u.status === ST.NONE) { setStatus(s, u, sa.status, sa.turns); emit({ type: 'statusInflicted', unit: u.id, status: sa.status, by: u.id, count: sa.turns }); }
  }
  if (fx.healShape) for (const x of party(fx.healShape.self, true)) {
    if (healBlocked(x)) continue;   // Heal Block (locks.ts)
    const hf = fx.healShape.weather ? weatherHeal(s, fx.healShape.fraction) : fx.healShape.fraction;
    const amt = Math.max(0, Math.min(x.maxHp - x.hp, Math.max(1, Math.floor((x.maxHp * hf[0]) / hf[1]))));
    x.hp += amt;
    emit(x === u ? { type: 'healed', unit: u.id, move: mv.id, amount: amt, hp: u.hp } : { type: 'healedBy', unit: x.id, by: u.id, move: mv.id, amount: amt, hp: x.hp });
  }
  if (fx.regen) for (const x of party(true, fx.regen.target === 'allies')) {
    x.regen = { fraction: [fx.regen.fraction[0], fx.regen.fraction[1]], turns: fx.regen.turns, delay: fx.regen.delay, by: u.id, move: mv.id };
    emit({ type: 'regenSet', unit: x.id, by: u.id, move: mv.id, fraction: [fx.regen.fraction[0], fx.regen.fraction[1]], turns: fx.regen.turns, delay: fx.regen.delay });
  }
  if (fx.assist) {   // Helping Hand (9.51): allies in the shape that still have to act deal more with their next damaging attack this round
    const who = allyIds(s, u, ids).filter((x) => !x.hasActed && !x.helped);
    if (!who.length) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'no_target' });
    for (const x of who) { x.helped = [fx.assist.mult[0], fx.assist.mult[1]]; emit({ type: 'helped', unit: x.id, by: u.id, move: mv.id }); }
  }
  if (fx.linger && userLinger(fx.linger.effect)) applyBond(u, mv, emit);
  if (fx.stock) applyStock(s, u, mv, emit);
  if (fx.room || fx.sideStage) applyRoomFx(s, u, mv, emit);
  if (fx.snatch) applySnatch(u, mv, emit);
  if (fx.levitate && fx.levitate.target === 'user') applyLevitate(s, u, u, mv, emit);
  if (fx.critBoost) { u.critBoost = Math.min(4, (u.critBoost ?? 0) + fx.critBoost); emit({ type: 'critBoosted', unit: u.id, move: mv.id, stages: u.critBoost }); }
  if (fx.perish) for (const x of [u, ...ids.map((i) => unitById(s, i)).filter((y): y is Unit => !!y && y.id !== u.id && y.hp > 0)]) {
    if (x.perish !== undefined) continue;   // an active countdown is not restarted
    x.perish = fx.perish.turns;
    emit({ type: 'perishSet', unit: x.id, by: u.id, move: mv.id, count: x.perish });
  }
}

/** Effects on one enemy `t` that the move reached (after the accuracy roll of a status move, after the hit of a damaging one): random stat for the target, ops that need a target, Yawn, Attract. */
export function enemyFx(s: BattleState, u: Unit, t: Unit, mv: MoveDef, ids: number[], rng: Rng, emit: Emit, once: { copied: boolean }): void {
  const fx = mv.fx; if (!fx || t.hp <= 0) return;
  if (fx.ops) for (const op of fx.ops) if (op.op === 'copy' || op.op === 'swap' || op.op === 'invert' || (op.op === 'reset' && op.target === 'enemy')) stageOp(s, u, t, op, mv, ids, once, emit);
  if (fx.random && fx.random.target === 'enemy') randomStat(s, u, t, mv, rng, emit);
  if (fx.lock && fx.lock.lock !== 'imprison') applyLock(s, u, t, mv, rng, emit);
  if (fx.scatter && fx.scatter.target === 'enemy') scatterUnit(s, u, t, mv, rng, emit);
  if (fx.abilityFx) {   // Skill Swap / Role Play / Entrainment / Simple Beam (9.51): Unit.ability is the active ability
    const af = fx.abilityFx, ua = abilityOf(s.data, u), ta = abilityOf(s.data, t);
    const to = af.op === 'copy' ? ta : af.op === 'give' ? ua : af.op === 'set' ? (af.id as number) : ta;
    const ok = af.op === 'swap' ? !(ua < 0 && ta < 0) && ua !== ta : to >= 0 && to !== (af.op === 'copy' ? ua : ta);
    if (!ok) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: ua === ta ? 'already' : 'immune' });
    else {
      const set = (x: Unit, from: number, v: number): void => { x.ability = v; emit({ type: 'abilityChanged', unit: x.id, by: u.id, move: mv.id, from, to: v }); };
      if (af.op === 'swap') { set(u, ua, ta); set(t, ta, ua); } else if (af.op === 'copy') set(u, ua, ta); else set(t, ta, to);
    }
  }
  if (fx.itemFx) {   // Item moves (9.53): battle-only edits of Unit.item; NO_ITEM (0x86) = a spent / removed item
    const own = (x: Unit): number => (x.item >= 0 && x.item !== NO_ITEM ? x.item : -1), a = own(u), b = own(t), op = fx.itemFx.op;
    const put = (x: Unit, from: number, to: number): void => { x.item = to < 0 ? NO_ITEM : to; emit({ type: 'itemMoved', unit: x.id, by: u.id, move: mv.id, from, to }); };
    if (op === 'throw') { /* handled once per use in userSideFx */ }
    else if (op === 'take') { if (a >= 0 || b < 0) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: a >= 0 ? 'already' : 'immune' }); else { put(t, b, -1); put(u, -1, b); } }
    else if (op === 'remove') { if (b < 0) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'immune' }); else put(t, b, -1); }
    else if (a < 0 && b < 0) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'immune' });
    else { put(u, a, b); put(t, b, a); }
  }
  if (fx.mimic) {   // Mimic (9.51): the slot holding this move becomes the target's last used move for the rest of the battle
    const slot = u.moves ? u.moves.indexOf(mv.id) : -1, lm = t.lastMove;
    if (lm === undefined) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'no_last_move' });
    else if (slot < 0 || lm === mv.id || s.data.moves[lm]?.fx?.mimic) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'immune' });
    else if (u.moves!.indexOf(lm) >= 0) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'already' });
    else { u.moves![slot] = lm; u.mimic = { slot, move: lm }; emit({ type: 'mimicked', unit: u.id, move: mv.id, learned: lm, slot }); }
  }
  if (fx.meFirst && t.side !== u.side) applyMeFirst(s, u, t, mv, emit);   // Me First (9.63)
  if (fx.provoke && t.hp > 0 && t.side !== u.side) { t.provoked = true; emit({ type: 'provoked', unit: t.id, by: u.id, move: mv.id }); }   // After You / Rage Powder (9.62)
  if (fx.linger && !userLinger(fx.linger.effect) && (fx.linger.effect !== 'curse' || isGhost(s, u))) applyLinger(s, u, t, mv, emit);
  if (fx.levitate && fx.levitate.target === 'enemy') applyLevitate(s, u, t, mv, emit);
  if (fx.hpSplit) {   // Pain Split (9.56): both take the average of their current HP, each capped by its own max
    const avg = Math.floor((u.hp + t.hp) / 2), a = Math.min(u.maxHp, avg), b = Math.min(t.maxHp, avg);
    u.hp = a; t.hp = b;
    emit({ type: 'hpSplit', unit: u.id, with: t.id, move: mv.id, hp: a, withHp: b });
  }
  if (fx.quash) {   // Quash (9.50): a target that has not acted yet this round acts last in its army's phase
    if (!notActedYet(s, t)) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'acted' });
    else if (t.quashed) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'already' });
    else { t.quashed = true; emit({ type: 'quashed', unit: t.id, by: u.id, move: mv.id }); }
  }
  if (fx.yawn) {
    if (t.yawn || t.status !== ST.NONE || t.noStatusKill) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'already' });
    else { t.yawn = { turns: fx.yawn.turns, by: u.id, move: mv.id }; emit({ type: 'yawnSet', unit: t.id, by: u.id, move: mv.id, turns: fx.yawn.turns }); }
  }
  if (fx.attract) {
    const g1 = u.gender, g2 = t.gender;
    if (!g1 || !g2 || g1 === 'genderless' || g2 === 'genderless' || g1 === g2) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'immune' });
    else if (t.attract) emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'already' });
    else if (fx.attract.chance >= 100 || randInt(rng, 100) < fx.attract.chance) { t.attract = { by: u.id, move: mv.id }; emit({ type: 'attractSet', unit: t.id, by: u.id, move: mv.id }); }
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Fixed damage, variable power, self-KO

/** The fixed damage of `mv` against `t` (null = the move fails against it: Endeavor on a target not above the user's HP). Type immunity is the caller's check (effectiveness 0). One draw for `level_random`. */
export function fixedDamageOf(f: FixedDamage, u: Unit, t: Unit, rng: Rng): number | null {
  const lv = Math.max(1, u.level ?? 1);
  switch (f.mode) {
    case 'amount': return f.amount ?? 1;
    case 'level': return lv;
    case 'level_random': return Math.max(1, Math.floor((lv * (50 + randInt(rng, 101))) / 100));
    case 'target_hp_fraction': return Math.max(1, Math.floor((t.hp * (f.fraction as Fraction)[0]) / (f.fraction as Fraction)[1]));
    case 'user_hp_fraction': return Math.max(1, Math.floor((u.hp * (f.fraction as Fraction)[0]) / (f.fraction as Fraction)[1]));
    case 'to_match_hp': return t.hp > u.hp ? t.hp - u.hp : null;
  }
}

/** Apply the fixed damage to a calcDamage result `r` in place (only a landed, unblocked hit that the target's type does not make immune). */
export function applyFixed(mv: MoveDef, u: Unit, t: Unit, r: { damage: number; hit: boolean; blocked?: string; effectiveness: number; crit: boolean }, rng: Rng, emit: Emit): void {
  const f = mv.fx && mv.fx.fixed;
  if (!f || !r.hit || r.blocked || r.effectiveness <= 0) return;
  const d = fixedDamageOf(f, u, t, rng);
  r.crit = false;
  if (d === null) { r.damage = 0; emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'not_higher' }); } else r.damage = d;
}

const baseTotal = (s: BattleState, x: Unit): number => { const d = s.data.design && s.data.design[x.species]; return d ? d.base.hp + d.base.atk + d.base.def + d.base.spa + d.base.sdf + d.base.spe : 400; };
/** Level Speed of a unit (Gen V stat at its level; stages and status are not applied). Speed is not turn order in this game, but the Gen V Speed-ratio moves read the stat itself. */
const speedStat = (s: BattleState, x: Unit): number => { const d = s.data.design && s.data.design[x.species]; return d ? levelStats(d, Math.max(1, x.level ?? 1), x.bonus).spe : 100; };
const bandTable = (v: number, t: number[]): number => (v <= t[0] ? 20 : v <= t[1] ? 40 : v <= t[2] ? 60 : v <= t[3] ? 80 : v <= t[4] ? 100 : 120);

/** The formula power of a `power_by` move against `def` (`base` = authored power). Weight is not modelled: the weight moves use base-stat total as a stand-in (heavier Pokemon have a higher total): Low Kick / Grass Knot by the target's
 *  total in bands (<= 250, 320, 400, 480, 540 -> 20 / 40 / 60 / 80 / 100, above 120); Heavy Slam / Heat Crash by user total / target total in percent (< 100 -> 40, 100 -> 60, 125 -> 80, 150 -> 100, 200 -> 120). */
const rankCache = new WeakMap<object, [number, number]>();
function itemRankRange(items: { valid: boolean; rank: number; holdable: boolean }[]): [number, number] {
  let r = rankCache.get(items); if (r) return r;
  let lo = 1e9, hi = -1e9; for (const i of items) if (i.valid && i.holdable) { lo = Math.min(lo, i.rank); hi = Math.max(hi, i.rank); }
  r = lo > hi ? [0, 0] : [lo, hi]; rankCache.set(items, r); return r;
}
export function powerByPower(s: BattleState | undefined, mv: MoveDef, att: Unit, def: Unit, base: number): number | undefined {
  const p = mv.fx && mv.fx.powerBy; if (!p) return undefined;
  const has = (x: Unit): boolean => x.status !== ST.NONE && (p.status === undefined || p.status === 'any' || p.status.indexOf(x.status) >= 0);
  const lv = Math.max(1, att.level ?? 1);
  switch (p.by) {
    case 'target_status': return has(def) ? base * (p.mult ?? 2) : base;
    case 'user_status': return has(att) ? base * (p.mult ?? 2) : base;
    case 'target_hp_below_half': return def.hp * 2 <= def.maxHp ? base * (p.mult ?? 2) : base;
    case 'item_rank': {   // Natural Gift (9.60): the held ROM item's rank, spread over the Gen V Natural Gift range 60..80; no held item = no damage
      if (!(att.item >= 0 && att.item !== NO_ITEM) || !s || !s.data.items) return 0;
      const rk = itemRankRange(s.data.items), it = s.data.items[att.item]; if (!it || !it.valid) return 0;
      const lo = p.lo ?? 60, hi = p.hi ?? 80;
      return rk[1] === rk[0] ? Math.round((lo + hi) / 2) : lo + Math.round(((hi - lo) * (it.rank - rk[0])) / (rk[1] - rk[0]));
    }
    case 'user_damaged': return att.hurt ? base * (p.mult ?? 2) : base;   // Revenge (design choice: damage taken since the user's own last phase end)
    case 'fusion': return s && s.fusion && s.fusion[p.group === 'bolt' ? 'flare' : 'bolt'] === s.turn ? base * (p.mult ?? 2) : base;   // Fusion Bolt / Flare: the other one was used this round
    case 'stock': return 100 * Math.min(3, att.stock ?? 0);   // Spit Up: 100 per Stockpile stack (0 stacks = no damage)
    case 'chain': { const n = Math.min(p.max ?? 5, Math.max(1, att.chain ?? 1)); return p.mode === 'double' ? base * 2 ** (n - 1) : base * n; }   // Echoed Voice (linear) / Rollout (double): consecutive uses of the move by the unit
    case 'target_acted': return def.hasActed ? base * (p.mult ?? 2) : base;   // Payback (Gen V: the target moved before the user)
    case 'user_no_item': return !(att.item >= 0 && att.item !== NO_ITEM) ? base * (p.mult ?? 2) : base;   // Acrobatics (Gen V: no held item)
    case 'target_hidden': return base;   // DROPPED (user 2026-12-05, TWO_TURN_MOVES Q4): an away unit is off the board, nothing can reach it, so the Earthquake / Surf / Gust x2 never applies   // Earthquake vs Dig, Surf vs Dive, Gust / Twister vs Fly
    case 'user_stages': return base + (p.per ?? 20) * STAGE_STATS.reduce((a, k) => a + Math.max(0, stageOf(att, k)), 0);
    case 'level': return Math.max(1, Math.floor((lv * (p.max ?? 102)) / 100));
    case 'level_inverse': return Math.max(1, (p.max ?? 102) - Math.floor((lv * (p.max ?? 102)) / 100));
    case 'weight_target': return s ? bandTable(baseTotal(s, def), [250, 320, 400, 480, 540]) : base;
    case 'speed_target_ratio': return s ? Math.min(150, Math.floor((25 * speedStat(s, def)) / Math.max(1, speedStat(s, att))) + 1) : base;   // Gyro Ball (Gen V): 25 * target Speed / user Speed + 1, at most 150
    case 'speed_user_ratio': { if (!s) return base; const r = Math.floor(speedStat(s, att) / Math.max(1, speedStat(s, def))); return r >= 4 ? 150 : r >= 3 ? 120 : r >= 2 ? 80 : r >= 1 ? 60 : 40; }   // Electro Ball (Gen V): user / target Speed ratio bands
    case 'weight_ratio': { if (!s) return base; const r = Math.floor((baseTotal(s, att) * 100) / Math.max(1, baseTotal(s, def))); return r >= 200 ? 120 : r >= 150 ? 100 : r >= 125 ? 80 : r >= 100 ? 60 : 40; }
  }
}

/** The user faints by its own move (call before the KO sweep of the attack). */
export function selfKo(u: Unit, mv: MoveDef, emit: Emit): void {
  if (!mv.fx || !mv.fx.selfKo || u.hp <= 0) return;
  u.hp = 0; emit({ type: 'selfKo', unit: u.id, move: mv.id });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Ticks: the unit's own army phase

/** Phase START of `side` (after the status roll): infatuated units lose the action half of the time (one draw each); an infatuation whose source is gone ends. */
export function attractRoll(s: BattleState, side: number, rng: Rng, emit: Emit): void {
  for (const u of s.units) {
    if (u.side !== side || !u.attract) continue;
    if (!unitById(s, u.attract.by)) { delete u.attract; emit({ type: 'attractEnded', unit: u.id, reason: 'attractorDown' }); continue; }
    if (u.hasActed) continue;
    if (randInt(rng, 2) === 0) { u.cantAct = true; emit({ type: 'actionSkipped', unit: u.id, reason: 'attract' }); }
  }
}

/** Phase END of `side` (after the status / trap / weather damage): heal over time, Yawn, Perish Song. Returns the units that fell (HP 0; the caller removes them like a status KO). */
export function phaseEndTicks(s: BattleState, side: number, rng: Rng, emit: Emit): Unit[] {
  const fell: Unit[] = [];
  for (const u of s.units.slice()) {
    if (u.side !== side || u.hp <= 0) continue;
    if (u.locks) for (const l of tickLocks(u, emit)) if (l.lock === 'rampage') rampageEnded(s, u, l.move, rng, emit);   // locks.ts: the unit's own phase ended; a rampage ends in confusion
    if ((u.seed || u.nightmare || u.cursed) && lingerTicks(s, u, emit)) { fell.push(u); continue; }   // lingering.ts: Leech Seed / Nightmare / Curse
    if (u.lev) levitateTick(u, emit);
    if (u.hurt) delete u.hurt;
    if (u.provoked) delete u.provoked;   // Provoked lasts until the unit's own phase ends (9.62)   // Revenge: the unit's own phase ended
    if (u.regen) {
      const r = u.regen;
      if (r.delay > 0) r.delay--;
      else {
        const amt = healBlocked(u) ? 0 : Math.max(0, Math.min(u.maxHp - u.hp, Math.max(1, Math.floor((u.maxHp * r.fraction[0]) / r.fraction[1]))));
        u.hp += amt; emit({ type: 'regenTick', unit: u.id, amount: amt, hp: u.hp });
        r.turns--;
        if (r.turns <= 0) { delete u.regen; emit({ type: 'regenEnded', unit: u.id }); }
      }
    }
    if (u.yawn) {
      u.yawn.turns--;
      if (u.yawn.turns <= 0) {
        const by = unitById(s, u.yawn.by) ?? u;
        delete u.yawn;
        const asleep = designInflict(s, by, u, ST.SLEEP, 100, rng, emit);
        emit({ type: 'yawnEnded', unit: u.id, asleep });
      }
    }
    if (u.perish !== undefined) {
      u.perish--;
      emit({ type: 'perishCount', unit: u.id, count: u.perish });
      if (u.perish <= 0) { delete u.perish; u.hp = 0; fell.push(u); }
    }
  }
  return fell;
}

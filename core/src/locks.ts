// DESIGN action LOCKS (levels rules, design choice, NOT ROM): Taunt, Encore, Disable, Torment, Imprison, Heal Block, Embargo.
// Reuse check: the ROM's restrictions on a unit's action are its status engine (sleep / freeze / paralysis / flinch / trap, status.ts) and the Warrior Skill / item windows; nothing there limits WHICH move
// a unit may choose, and the ROM has no per-unit move memory. These are new systems with Gen V wording, recorded as design choices.
//
// Timing: a lock lives on the afflicted unit (Imprison: on the user) and falls by one at the end of EACH OF THAT UNIT'S OWN army phases (fxmore.ts phaseEndTicks), so `turns` = how many of its own phases it is restricted.
// A lock applied by the unit's own army (Imprison) gets one extra turn, because the phase that applies it also ends. Enforcement is the single predicate `moveLockReason`, used by validate / legalActions / moveOptions / the AI.
// Nothing draws from the rng except the optional `chance`; state is plain JSON hashed only when present.
import type { ActiveLock, BattleEvent, BattleState, LockKind, MoveDef, MoveFx, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { suckerTarget } from './reposition.ts';

type Emit = (e: BattleEvent) => void;
export const LOCK_KINDS: readonly LockKind[] = ['taunt', 'encore', 'disable', 'torment', 'imprison', 'heal_block', 'embargo'];
/** Default duration (the unit's own phases) when an entry has no `turns`. */
export const LOCK_TURNS: Record<LockKind, number> = { taunt: 3, encore: 3, disable: 4, torment: 5, imprison: 5, heal_block: 5, embargo: 5, rampage: 3 };
const isInt = (n: unknown, a: number, b: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= a && n <= b;

/** Parse the `lock` / `cure_lock` entries of an authored effect into `fx`. Returns true when it consumed the entry. */
export function lockOfEntry(e: any, fx: MoveFx): boolean {
  if (e.kind === 'lock') {
    if (LOCK_KINDS.indexOf(e.lock) >= 0 && (e.turns === undefined || isInt(e.turns, 1, 8)) && (e.chance === undefined || isInt(e.chance, 1, 100))) fx.lock = { lock: e.lock, turns: e.turns ?? LOCK_TURNS[e.lock as LockKind], chance: e.chance ?? 100 };
    return true;
  }
  if (e.kind === 'cure_lock') {
    const which = e.lock === 'any' ? 'any' : Array.isArray(e.lock) && e.lock.length && e.lock.every((k: string) => LOCK_KINDS.indexOf(k as LockKind) >= 0) ? (e.lock as LockKind[]) : null;
    if (which && (e.target === 'self' || e.target === 'allies')) fx.cureLock = { lock: which, target: e.target };
    return true;
  }
  return false;
}

/** The move seal a unit already carries (any `disable`-kind lock: Disable, Spite, a permanent Grudge seal). DESIGN (user 2026-12-07): a unit has at most ONE disabled move at a time, so Disable / Spite fail on a unit for which this is set. */
export const disabledLock = (u: Unit): ActiveLock | undefined => u.locks && u.locks.find((l) => l.lock === 'disable');

export const lockOn = (u: Unit, kind: LockKind): ActiveLock | undefined => u.locks && u.locks.find((l) => l.lock === kind && !l.perm);   // a permanent Grudge seal is not 'the' lock of its kind

/** A move that heals (the user, the party, over time) or drains: Heal Block forbids using it. */
export const isHealingMove = (mv: MoveDef): boolean => !!mv.fx && (!!mv.fx.heal || !!mv.fx.healShape || !!mv.fx.regen || !!mv.fx.drain);

/** Heal Block: the unit cannot be healed by anything (moves, drain, heal over time, ally heals). */
export const healBlocked = (u: Unit): boolean => !!lockOn(u, 'heal_block');
/** Embargo: the unit cannot use its held item (the Item command). */
export const itemLocked = (u: Unit): boolean => !!lockOn(u, 'embargo');

/** Why `u` may NOT use move `id` now (null = usable): 'taunt' | 'encore' | 'disable' | 'torment' | 'heal_block' | 'imprison' | 'last' | 'moved' | 'last_resort'.
 *  A unit holding a charged move is never restricted from releasing it. Needs the state for Imprison (enemy units) and 'last' (the army's other units). */
export function moveLockReason(s: BattleState, u: Unit, id: number): string | null {
  const mv = s.data.moves[id];
  if (!mv) return null;
  if (u.charging && u.charging.move === id) return null;
  if (id === s.data.struggleId) return null;   // Struggle (9.73) is what a unit with no usable move falls back on: no lock can restrict it (Encore would otherwise forbid it)
  if (mv.fx && mv.fx.lastResort) { const others = (u.moves ?? []).filter((m): m is number => m !== null && m !== id); if (!others.length || others.some((m) => !(u.usedMoves ?? []).includes(m))) return 'last_resort'; }   // DESIGN Last Resort (Gen V rule, user 2026-12-05)
  if (mv.fx && mv.fx.unmovedOnly && u.hasMoved) return 'moved';   // DESIGN Focus Punch (user 2026-12-05): only usable while the unit has not moved this phase
  for (const l of u.locks ?? []) {
    switch (l.lock) {
      case 'taunt': if (mv.power === 0) return 'taunt'; break;
      case 'encore': if (l.arg !== undefined && id !== l.arg) return 'encore'; break;
      case 'rampage': if (l.arg !== undefined && id !== l.arg) return 'rampage'; break;   // lingering.ts startRampage: locked into the rampage move
      case 'disable': if (l.arg === id) return 'disable'; break;
      case 'torment': if (u.lastMove === id) return 'torment'; break;
      case 'heal_block': if (isHealingMove(mv)) return 'heal_block'; break;
      default: break;
    }
  }
  for (const e of s.units) if (e.side !== u.side && e.hp > 0 && e.moves && lockOn(e, 'imprison') && e.moves.indexOf(id) >= 0) return 'imprison';
  // 'moves last' (priority { last }): only once every other unit of the army that can still act has acted
  if (((mv.fx && mv.fx.priority && mv.fx.priority.last) || u.quashed) && s.units.some((o) => o.side === u.side && o.id !== u.id && o.hp > 0 && !o.hasActed && !o.cantAct && o.status !== 2 && o.status !== 7)) return 'last';   // asleep / frozen units (status ids 2 / 7) cannot act; importing status.ts here would be an import cycle
  return null;
}
/** STRUGGLE (design choice, not ROM): the virtual slot Struggle occupies while the unit has NO usable move, or undefined when it is not offered. It is the first EMPTY slot of the
 *  unit's move list, else one past the end (an extra entry that needs no slot, like a called move). A move counts as unusable for any lock reason except the two timing rules inside one phase ('last': the
 *  army has not acted yet, 'moved': Focus Punch after moving), which pass. Never stored: u.moves never holds it, so it cannot be learned, saved or listed. */
export function struggleSlot(s: BattleState, u: Unit): number | undefined {
  if (!s.rules.levels || s.data.struggleId === undefined || !u.moves || u.charging || u.hp <= 0) return undefined;
  for (const m of u.moves) if (m !== null) { const r = moveLockReason(s, u, m); if (r === null || r === 'last' || r === 'moved') return undefined; }
  const empty = u.moves.indexOf(null);
  return empty >= 0 ? empty : u.moves.length;
}
/** The move id of a slot of `u` in this state: the real move, or Struggle at its virtual slot (see struggleSlot). Every slot-to-move lookup of an action goes through here. */
export function slotMoveIdIn(s: BattleState, u: Unit, slot: number): number | undefined {
  const m = u.moves && Number.isInteger(slot) ? u.moves[slot] : undefined;
  if (m !== null && m !== undefined) return m;
  return slot !== undefined && slot === struggleSlot(s, u) ? s.data.struggleId : undefined;
}
/** The (slot, move id) pairs a unit may choose now: its usable known moves, or the single Struggle entry. */
export function choosableSlots(s: BattleState, u: Unit): { slot: number; id: number }[] {
  const out: { slot: number; id: number }[] = [];
  (u.moves ?? []).forEach((m, slot) => { if (m !== null && !moveLockReason(s, u, m)) out.push({ slot, id: m }); });
  const st = struggleSlot(s, u); if (st !== undefined) out.push({ slot: st, id: s.data.struggleId as number });
  return out;
}

/** A first-attack-only move (fx.firstAttack: Fake Out) of a unit that has already attacked this battle: still a legal action (it fails with `moveFailed` not_first), but the AI never picks it. */
export const firstAttackSpent = (s: BattleState, u: Unit, id: number): boolean => !!u.attacked && !!s.data.moves[id]?.fx?.firstAttack;
/** Sucker Punch (fx.sucker) when no enemy would qualify (none has yet to act with a damaging move): still a legal action (it fails, `not_attacking`), but the AI never picks it. */
export const suckerSpent = (s: BattleState, u: Unit, id: number): boolean => !!s.data.moves[id]?.fx?.sucker && !s.units.some((e) => e.side !== u.side && suckerTarget(s, e));
/** Pursuit (pursuit.ts): a stance move; the AI never plans with it (user 2026-12-06: keep minimal), a player or a scripted state may. */
export const stanceMove = (s: BattleState, id: number): boolean => !!s.data.moves[id]?.fx?.pursuit;
export const moveUsable = (s: BattleState, u: Unit, id: number): boolean => moveLockReason(s, u, id) === null && !firstAttackSpent(s, u, id) && !suckerSpent(s, u, id) && !stanceMove(s, id);

/** Apply the move's lock: `t` = the target (the user itself for Imprison). Fails with `moveFailed` already / no_last_move. One rng draw only when the entry has chance < 100. */
export function applyLock(s: BattleState, u: Unit, t: Unit, mv: MoveDef, rng: Rng, emit: Emit): boolean {
  const L = mv.fx && mv.fx.lock;
  if (!L || t.hp <= 0) return false;
  if (L.chance < 100 && randInt(rng, 100) >= L.chance) return false;
  if (L.lock === 'disable' && disabledLock(t)) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'already_disabled', target: t.id }); return false; }   // one disabled move at a time (9.72); checked per target, so an area Disable fails only on the already-disabled ones
  if (lockOn(t, L.lock)) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'already' }); return false; }
  let arg: number | undefined;
  if (L.lock === 'encore' || L.lock === 'disable') {
    if (t.lastMove === undefined) { emit({ type: 'moveFailed', unit: u.id, move: mv.id, reason: 'no_last_move' }); return false; }
    arg = t.lastMove;
  }
  const turns = L.turns + (t.side === u.side ? 1 : 0);   // the applying phase also ends: an own-army lock gets the extra turn
  (t.locks ??= []).push({ lock: L.lock, turns, by: u.id, move: mv.id, ...(arg !== undefined ? { arg } : {}) });
  emit({ type: 'lockApplied', unit: t.id, by: u.id, move: mv.id, lock: L.lock, turns, ...(arg !== undefined ? { arg } : {}) });
  return true;
}

/** `cure_lock`: clear matching locks of `x`. */
export function cureLocks(x: Unit, which: LockKind[] | 'any', emit: Emit): boolean {
  if (!x.locks || x.hp <= 0) return false;
  const gone = x.locks.filter((l) => l.lock !== 'rampage' && !l.perm && (which === 'any' || which.indexOf(l.lock) >= 0));
  if (!gone.length) return false;
  x.locks = x.locks.filter((l) => gone.indexOf(l) < 0);
  if (!x.locks.length) delete x.locks;
  for (const l of gone) emit({ type: 'lockEnded', unit: x.id, lock: l.lock, reason: 'cured' });
  return true;
}

/** Phase END of the unit's own army (called by fxmore.phaseEndTicks): every lock falls by one; at 0 it ends. */
export function tickLocks(u: Unit, emit: Emit): ActiveLock[] {
  if (!u.locks) return [];
  for (const l of u.locks) if (!l.perm) l.turns--;
  const done = u.locks.filter((l) => !l.perm && l.turns <= 0);
  if (!done.length) return [];
  u.locks = u.locks.filter((l) => l.perm || l.turns > 0);
  if (!u.locks.length) delete u.locks;
  for (const l of done) emit({ type: 'lockEnded', unit: u.id, lock: l.lock, reason: 'timer' });
  return done;
}

/** AI: is applying `fx.lock` to `t` worthwhile now? (the target is not already under it and the lock would bite). `u` = the user. */
export function lockUseful(s: BattleState, u: Unit, t: Unit, fx: MoveFx): boolean {
  const L = fx.lock;
  if (!L || lockOn(t, L.lock) || (L.lock === 'disable' && disabledLock(t))) return false;   // disable: never on a unit that already has a disabled move (9.72)
  const known = (t.moves ?? []).filter((m): m is number => m !== null).map((m) => s.data.moves[m]).filter(Boolean);
  switch (L.lock) {
    case 'taunt': return known.some((m) => m.power === 0);
    case 'encore': { const last = t.lastMove === undefined ? undefined : s.data.moves[t.lastMove]; return !!last && last.power === 0; }
    case 'disable': return t.lastMove !== undefined;
    case 'torment': return t.lastMove !== undefined;
    case 'heal_block': return t.hp * 2 <= t.maxHp || known.some(isHealingMove);
    case 'embargo': return false;
    case 'imprison': return (u.moves ?? []).some((m) => m !== null && s.units.some((e) => e.side !== u.side && e.moves && e.moves.indexOf(m) >= 0));
  }
}

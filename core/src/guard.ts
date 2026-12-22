// DESIGN guard family (levels rules, design choice, NOT ROM): PROTECT / ENDURE, SUBSTITUTE, COUNTER, SCREENS.(guard kinds)
// Reuse check: the ROM has Warrior-Skill / ability effects that block or reduce damage (evade all 21, block status items; abilities Solid Rock / Thick Fat / Sturdy), but nothing that a unit
// switches on with its own move for a phase, no decoy, no damage reflection and no side-wide screen. They are new systems with Gen V wording; every rule below is a design choice recorded in the docs.
//
// Timing (grid combat has no turn order by speed): a protect / endure / counter set by a unit lasts until ITS OWN army's next phase starts (clearGuards); a substitute lasts until it breaks; a screen lasts `turns` rounds
// (counted at the round wrap, like the weather zone). Every draw goes through the battle rng stream and only a protect used again right after a protect draws (so flag-off battles and old seeds are unchanged).
import type { BattleEvent, BattleState, CounterFx, Fraction, MoveDef, MoveFx, ProtectFx, ScreenFx, ScreenKind, ScreenState, SubstituteFx, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { moveUsable } from './locks.ts';

type Emit = (e: BattleEvent) => void;
const manhattan = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const fraction = (f: unknown): Fraction | null => Array.isArray(f) && f.length === 2 && Number.isInteger(f[0]) && Number.isInteger(f[1]) && f[0] > 0 && f[1] >= f[0] ? [f[0], f[1]] : null;

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Authoring: design effect entries -> MoveFx (stages.ts fxOfRow calls this for every effect entry).

/** `protect` {variant: block | endure, blocks?: all | melee | ranged | spread (all), only?: any | damage (any), radius?: 0..3 (0), punish?: [n, d]}, `substitute` {cost?: [n, d] ([1, 4])}, `counter` {against: physical | special | any, mult?: [n, d] ([2, 1])},
 *  `screen` {screen: physical | special | both | status, turns?: 1..8 (5), reduction?: [n, d] ([1, 3])}. Malformed entries are ignored (the validator reports them). */
export function guardFx(e: any, fx: MoveFx): void {
  if (!e || typeof e !== 'object') return;
  if (e.kind === 'protect' && (e.variant === 'block' || e.variant === 'endure')) {
    const blocks = e.blocks === undefined ? 'all' : e.blocks, only = e.only === undefined ? 'any' : e.only, radius = e.radius === undefined ? 0 : e.radius, pu = e.punish === undefined ? null : fraction(e.punish);
    if (['all', 'melee', 'ranged', 'spread'].indexOf(blocks) < 0 || (only !== 'any' && only !== 'damage') || !Number.isInteger(radius) || radius < 0 || radius > 3 || (e.punish !== undefined && !pu)) return;
    const p: ProtectFx = { variant: e.variant, blocks, only, radius };
    if (pu) p.punish = { fraction: pu };
    fx.protect = p;
  } else if (e.kind === 'substitute') {
    const c = e.cost === undefined ? ([1, 4] as Fraction) : fraction(e.cost);
    if (c) fx.substitute = { cost: c } as SubstituteFx;
  } else if (e.kind === 'counter' && (e.against === 'physical' || e.against === 'special' || e.against === 'any')) {
    const m = e.mult === undefined ? ([2, 1] as Fraction) : Array.isArray(e.mult) && e.mult.length === 2 && Number.isInteger(e.mult[0]) && Number.isInteger(e.mult[1]) && e.mult[0] > 0 && e.mult[1] > 0 && e.mult[0] <= 4 * e.mult[1] ? ([e.mult[0], e.mult[1]] as Fraction) : null;
    if (m) fx.counter = { against: e.against, mult: m } as CounterFx;
  } else if (e.kind === 'screen' && (e.screen === 'physical' || e.screen === 'special' || e.screen === 'both' || e.screen === 'status' || e.screen === 'stats' || e.screen === 'crit') && (e.turns === undefined || (Number.isInteger(e.turns) && e.turns >= 1 && e.turns <= 8))) {
    const r = e.reduction === undefined ? ([1, 3] as Fraction) : fraction(e.reduction);
    if (r && r[1] > r[0]) fx.screen = { screen: e.screen, turns: e.turns ?? 5, reduction: r } as ScreenFx;
  }
}

/** The move is a guard move (acts on the user / its side only, no target needed). */
export function isGuardFx(fx: MoveFx | undefined): boolean {
  return !!fx && (!!fx.protect || !!fx.substitute || !!fx.counter || !!fx.screen);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Using a guard move (a power-0 move with a guard `fx`; battle.ts performAttack).

/** Apply the guard effects of `mv` for user `u`. Each of the four kinds is independent; a failed one emits `guardFailed`. */
export function useGuardMove(s: BattleState, u: Unit, mv: MoveDef, rng: Rng, emit: Emit): void {
  const fx = mv.fx;
  if (!fx) return;
  if (fx.protect) useProtect(s, u, mv, fx.protect, rng, emit);
  if (fx.substitute) useSubstitute(u, mv, fx.substitute, emit);
  if (fx.counter) { u.guard = { move: mv.id, against: fx.counter.against, mult: [fx.counter.mult[0], fx.counter.mult[1]] }; emit({ type: 'counterReady', unit: u.id, move: mv.id, against: fx.counter.against }); }
  if (fx.screen) useScreen(s, u, mv, fx.screen, emit);
}

/** Protect: consecutive uses halve the chance (streak n succeeds with 1 in 2^n, one draw only when n >= 1); a failure resets the streak. On success the user (and allies within `radius` cells) is protected until its next phase. */
function useProtect(s: BattleState, u: Unit, mv: MoveDef, p: ProtectFx, rng: Rng, emit: Emit): void {
  const streak = u.protStreak ?? 0;
  if (streak > 0 && randInt(rng, 1 << Math.min(streak, 10)) !== 0) { u.protStreak = 0; emit({ type: 'guardFailed', unit: u.id, move: mv.id, reason: 'streak' }); return; }
  u.protStreak = streak + 1;
  const covered = [u, ...(p.radius > 0 ? s.units.filter((a) => a.id !== u.id && a.side === u.side && manhattan(a, u) <= p.radius) : [])];
  for (const a of covered) {
    a.prot = { move: mv.id, variant: p.variant, blocks: p.blocks, only: p.only, ...(p.punish ? { punish: [p.punish.fraction[0], p.punish.fraction[1]] as Fraction } : {}) };
    emit({ type: 'protected', unit: a.id, move: mv.id, variant: p.variant, blocks: p.blocks });
  }
}

/** Substitute: costs floor(max HP x cost) (at least 1); fails when the user already has one or its HP does not exceed the cost. The decoy has the cost as HP. */
function useSubstitute(u: Unit, mv: MoveDef, sub: SubstituteFx, emit: Emit): void {
  if (u.sub && u.sub > 0) { emit({ type: 'guardFailed', unit: u.id, move: mv.id, reason: 'substituteExists' }); return; }
  const cost = Math.max(1, Math.floor((u.maxHp * sub.cost[0]) / sub.cost[1]));
  if (u.hp <= cost) { emit({ type: 'guardFailed', unit: u.id, move: mv.id, reason: 'lowHp' }); return; }
  u.hp -= cost; u.sub = cost;
  emit({ type: 'substituteStarted', unit: u.id, move: mv.id, hp: cost, cost, unitHp: u.hp });
}

/** Screen: one per kind per side (a second use fails). */
function useScreen(s: BattleState, u: Unit, mv: MoveDef, sc: ScreenFx, emit: Emit): void {
  const list = (s.screens ??= []);
  if (list.some((x) => x.side === u.side && x.kind === sc.screen)) { emit({ type: 'guardFailed', unit: u.id, move: mv.id, reason: 'screenActive' }); return; }
  const st: ScreenState = { side: u.side, kind: sc.screen, turns: sc.turns, by: u.id, move: mv.id, reduction: [sc.reduction[0], sc.reduction[1]] };
  list.push(st);
  emit({ type: 'screenStarted', side: u.side, kind: sc.screen, turns: sc.turns, by: u.id, move: mv.id });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Timers

/** Phase start of `side`: protect / endure / counter end (`guardEnded`); a unit that did not use protect in its last phase loses its streak. */
export function clearGuards(s: BattleState, side: number, emit: Emit): void {
  for (const u of s.units) {
    if (u.side !== side) continue;
    if (!u.prot && u.protStreak) delete u.protStreak;
    if (u.prot) { delete u.prot; emit({ type: 'guardEnded', unit: u.id, what: 'protect' }); }
    if (u.guard) { delete u.guard; emit({ type: 'guardEnded', unit: u.id, what: 'counter' }); }
  }
}

/** The round wrap: one round of every screen used; at 0 it ends. */
export function tickScreens(s: BattleState, emit: Emit): void {
  if (!s.screens || !s.screens.length) return;
  for (const sc of s.screens) sc.turns--;
  for (const sc of s.screens) if (sc.turns <= 0) emit({ type: 'screenEnded', side: sc.side, kind: sc.kind, reason: 'timer' });
  s.screens = s.screens.filter((sc) => sc.turns > 0);
  if (!s.screens.length) delete s.screens;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Taking a hit (battle.ts performAttack)

/** Number of cells in the move's shape (the wide guard test). */
function shapeCells(s: BattleState, mv: MoveDef): number {
  const sh = s.data.shapes[mv.shape];
  if (!sh) return 1;
  if (sh.cells) return sh.cells.length;
  let n = 0;
  for (let m = sh.mask >>> 0; m; m >>>= 1) n += m & 1;
  return n;
}

/** Whether `t`'s protect stops `att`'s move `mv` (`damaging` = the move does damage). */
export function protectBlocks(s: BattleState, att: Unit, t: Unit, mv: MoveDef): boolean {
  const p = t.prot;
  if (!p || p.variant !== 'block') return false;
  if (p.only === 'damage' && mv.power <= 0) return false;
  switch (p.blocks) {
    case 'melee': return manhattan(att, t) <= 1;
    case 'ranged': return manhattan(att, t) >= 2;
    case 'spread': return shapeCells(s, mv) >= 2;
    default: return true;
  }
}

/** Does a protect (or a substitute, for a move that only changes the target) stop `att`'s move before it reaches `t`? Emits `blockedHit` (and the punish of a Spiky-Shield-style protect). null = it goes through.
 *  The attacker may fall to a punish (the caller removes units at 0 HP). */
export function guardStops(s: BattleState, att: Unit, t: Unit, mv: MoveDef, emit: Emit, statusOnly: boolean): 'protect' | 'substitute' | null {
  if (protectBlocks(s, att, t, mv)) {
    emit({ type: 'blockedHit', unit: att.id, target: t.id, move: mv.id, reason: 'protect' });
    const pu = t.prot && t.prot.punish;
    if (pu && manhattan(att, t) <= 1 && att.side !== t.side && att.hp > 0) {
      const amt = Math.min(att.hp, Math.max(1, Math.floor((att.maxHp * pu[0]) / pu[1])));
      att.hp -= amt;
      emit({ type: 'countered', unit: t.id, target: att.id, damage: amt, hp: att.hp, reason: 'punish' });
    }
    return 'protect';
  }
  if (statusOnly && t.sub && t.sub > 0 && t.id !== att.id && (t.side !== att.side || s.rules.friendlyFire)) { emit({ type: 'blockedHit', unit: att.id, target: t.id, move: mv.id, reason: 'substitute' }); return 'substitute'; }
  return null;
}

/** The substitute takes the hit: `damage` (already computed) comes off the decoy, the unit loses nothing and no effect of the move reaches it. Excess damage does not carry over. true = absorbed. */
export function substituteAbsorbs(att: Unit, t: Unit, damage: number, emit: Emit): boolean {
  if (!t.sub || t.sub <= 0 || damage <= 0) return false;
  t.sub = Math.max(0, t.sub - damage);
  const broken = t.sub <= 0;
  emit({ type: 'substituteHit', unit: att.id, target: t.id, damage, hp: t.sub, broken });
  if (broken) { delete t.sub; emit({ type: 'substituteBroken', unit: t.id }); }
  return true;
}

/** Endure: a hit that would knock out an enduring unit leaves it on 1 HP (the unit's HP before the hit `hp0`); returns the damage actually taken. */
export function endureClamp(t: Unit, hp0: number, damage: number, emit: Emit): number {
  if (!t.prot || t.prot.variant !== 'endure' || damage < hp0 || hp0 <= 0) return damage;
  emit({ type: 'endured', unit: t.id });
  return hp0 - 1;
}

/** Counter: the target `t` took `lost` HP of `att`'s move (category `cat`) and stands: when it is ready for that category the damage is reflected x mult at the attacker (once; the counter is used up). Returns the reflected damage (0 = none).
 *  A defeated attacker is removed by the caller. */
export function counterReflect(att: Unit, t: Unit, lost: number, cat: string, emit: Emit): number {
  const g = t.guard;
  if (!g || lost <= 0 || t.hp <= 0 || att.hp <= 0 || att.side === t.side) return 0;
  if (g.against !== 'any' && g.against !== cat) return 0;
  const amt = Math.min(att.hp, Math.max(1, Math.floor((lost * g.mult[0]) / g.mult[1])));
  delete t.guard;
  att.hp -= amt;
  emit({ type: 'countered', unit: t.id, target: att.id, damage: amt, hp: att.hp, reason: 'counter' });
  return amt;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Screens in the damage chain and the status engine

/** The factor [n, d] a screen of the defender's side puts on `mv`'s damage (the strongest applicable screen; undefined = none). `category` = the move's levels category. */
export function screenMul(s: BattleState, def: Unit, category: string): [number, number] | undefined {
  if (!s.screens) return undefined;
  let best: Fraction | undefined;
  for (const sc of s.screens) {
    if (sc.side !== def.side || sc.kind === 'status' || sc.kind === 'stats' || sc.kind === 'crit' || (sc.kind !== 'both' && sc.kind !== category)) continue;
    if (!best || sc.reduction[0] * best[1] > best[0] * sc.reduction[1]) best = sc.reduction;
  }
  return best ? [best[1] - best[0], best[1]] : undefined;
}

/** Mist: the side's units cannot have their stats lowered by an enemy. */
export function statsScreened(s: BattleState, def: Unit): boolean {
  return !!s.screens && s.screens.some((sc) => sc.side === def.side && sc.kind === 'stats');
}

/** A status screen (Safeguard) protects the unit's side from status ailments. */
export function statusScreened(s: BattleState, def: Unit): boolean {
  return !!s.screens && s.screens.some((sc) => sc.side === def.side && sc.kind === 'status');
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// AI (ai.ts fxChoice): deterministic, no draws. Returns the slot of the guard move worth using now, or -1.

/** The guard move the unit should use in place: a screen when an enemy is within 8 cells and the kind is not up for the side; protect / endure when at or under half HP (endure: a third) with an enemy within 6 cells and no streak;
 *  a substitute above half HP with an enemy within 5 and none up; a counter above half HP with an enemy within 3 and none ready. */
export function guardSlot(s: BattleState, u: Unit): number {
  if (!u.moves) return -1;
  const foes = s.units.filter((e) => e.side !== u.side);
  if (!foes.length) return -1;
  const near = Math.min(...foes.map((e) => manhattan(e, u)));
  const kinds: Record<string, number> = {};
  for (let slot = 0; slot < u.moves.length; slot++) {
    const id = u.moves[slot];
    if (id === null || !moveUsable(s, u, id)) continue;
    const fx = s.data.moves[id] && s.data.moves[id].fx;
    if (!fx || !isGuardFx(fx)) continue;
    if (fx.screen && near <= 8 && !(s.screens || []).some((x) => x.side === u.side && x.kind === fx.screen!.screen) && kinds.screen === undefined) kinds.screen = slot;
    if (fx.protect && !u.prot && !u.protStreak && near <= 6 && (fx.protect.variant === 'block' ? u.hp * 2 <= u.maxHp : u.hp * 3 <= u.maxHp) && kinds.protect === undefined) kinds.protect = slot;
    if (fx.substitute && !(u.sub && u.sub > 0) && u.hp * 2 > u.maxHp && near <= 5 && kinds.sub === undefined) kinds.sub = slot;
    if (fx.counter && !u.guard && u.hp * 2 > u.maxHp && near <= 3 && kinds.counter === undefined) kinds.counter = slot;
  }
  for (const k of ['screen', 'protect', 'sub', 'counter']) if (kinds[k] !== undefined) return kinds[k];
  return -1;
}

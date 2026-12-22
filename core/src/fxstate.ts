// DESIGN effect kinds with state that outlives one action (levels rules, design choice, not ROM): trap, charge turns, weather zones.
// Each has its own section. Everything is plain JSON state on Unit / BattleState; every draw goes through the battle rng stream and only
// moves that carry the effect draw, so flag-off battles and old seeds are unchanged.
import type { BattleEvent, BattleState, Dir, MoveDef, Unit, ZoneKind } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { unitById } from './grid.ts';
import { powerByPower } from './fxmore.ts';

type Emit = (e: BattleEvent) => void;

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// TRAP (Wrap, Bind, Fire Spin, Whirlpool, Clamp...). No ROM counterpart: the ROM's Trap / Switch 86 holds (objectHeld) are map gimmick objects. Modelled like the ROM's own holds where they overlap:
// a held unit cannot move (movement.ts canMove) but can still be commanded to attack (canCommand), and its per-phase counter runs at its own army's phase.

/** The unit is currently held by a live trapper (a trap whose holder is gone is dead even before sweepTraps removes it). */
export function isTrapped(s: BattleState, u: Unit): boolean {
  return !!u.trap && !!unitById(s, u.trap.by);
}

/** Trap `t` (it has just been damaged by `att`'s move `mv`, which carries `fx.trap`): the duration is `min..max` of its own phases (one draw when min < max). No effect on a unit already held,
 *  on a unit flagged `noStatusKill` (away from the board) or on an ally. true = applied. */
export function applyTrap(s: BattleState, att: Unit, t: Unit, mv: MoveDef, rng: Rng, emit: Emit): boolean {
  const tr = mv.fx && mv.fx.trap;
  if (!tr || t.hp <= 0 || (t.side === att.side && !s.rules.friendlyFire) || t.noStatusKill || isTrapped(s, t)) return false;
  const turns = tr.min >= tr.max ? tr.min : tr.min + randInt(rng, tr.max - tr.min + 1);
  t.trap = { by: att.id, move: mv.id, turns, fraction: [tr.fraction[0], tr.fraction[1]] };
  emit({ type: 'trapped', unit: t.id, by: att.id, move: mv.id, turns });
  return true;
}

/** Release a trap (the unit's own field); no-op when it holds none. */
export function releaseTrap(t: Unit, reason: 'timer' | 'trapperDown' | 'displaced', emit: Emit): void {
  if (!t.trap) return;
  const by = t.trap.by;
  delete t.trap;
  emit({ type: 'trapEnded', unit: t.id, by, reason });
}

/** Every trap whose holder has left the battle lets go (call after any KO). Unit order. */
export function sweepTraps(s: BattleState, emit: Emit): void {
  for (const u of s.units) if (u.trap && !unitById(s, u.trap.by)) releaseTrap(u, 'trapperDown', emit);
}

/** End-of-phase chip of the unit's own army: floor(maxHP x fraction) (at least 1, capped at its HP; HP stays >= 1 for a `noStatusKill` unit), one phase of the counter used; at 0 the trap ends.
 *  Returns the damage (0 = not trapped). The caller removes a unit that fell. */
export function trapChip(s: BattleState, u: Unit, emit: Emit): number {
  const tr = u.trap;
  if (!tr || !unitById(s, tr.by)) return 0;
  if (tr.fraction[0] === 0) { tr.turns--; if (tr.turns <= 0) releaseTrap(u, 'timer', emit); return 0; }   // pure root (fraction 0): no chip, no event, the counter still runs
  let dmg = Math.max(1, Math.floor((u.maxHp * tr.fraction[0]) / tr.fraction[1]));
  if (u.noStatusKill) dmg = Math.min(dmg, u.hp - 1);
  dmg = Math.max(0, Math.min(dmg, u.hp));
  u.hp -= dmg;
  emit({ type: 'trapDamage', unit: u.id, by: tr.by, damage: dmg, hp: u.hp });
  tr.turns--;
  if (tr.turns <= 0 && u.hp > 0) releaseTrap(u, 'timer', emit);
  return dmg;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// HP-SCALED POWER (Eruption, Water Spout, Flail, Reversal, Crush Grip). Levels rules only; the damage chain reads the result through DamageCtx.powerOverride (damage.ts), so the AI estimate, the hit and any preview agree.

/** Gen V Flail / Reversal table: p = floor(48 x HP / max HP): <= 1 -> 200, <= 4 -> 150, <= 9 -> 100, <= 16 -> 80, <= 32 -> 40, else 20. */
export function flailPower(hp: number, maxHp: number): number {
  const p = Math.floor((48 * hp) / Math.max(1, maxHp));
  return p <= 1 ? 200 : p <= 4 ? 150 : p <= 9 ? 100 : p <= 16 ? 80 : p <= 32 ? 40 : 20;
}

/** The formula power of `att`'s move `mv` against `def` (`base` = the move's effective power): undefined when the move has no `hpPower`. At least 1. */
export function hpScaledPower(mv: MoveDef, att: Unit, def: Unit, base: number, s?: BattleState): number | undefined {
  if (mv.fx && mv.fx.powerBy) return powerByPower(s, mv, att, def, base);   // DESIGN `power_by` (fxmore.ts) shares this hook
  const f = mv.fx && mv.fx.hpPower;
  if (!f) return undefined;
  if (f === 'low_hp_user') return flailPower(att.hp, att.maxHp);
  const u = f === 'user_hp_fraction' ? att : def;
  return Math.max(1, Math.floor((base * Math.max(0, u.hp)) / Math.max(1, u.maxHp)));
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// WEATHER ZONES (Sunny Day, Rain Dance, Sandstorm, Hail). Battle-wide, one at a time, `BattleState.zone`. The ROM has no battlefield-wide weather: its zone-like gimmicks are map objects
// acting on cells / areas, so this is a new battle state with the same plumbing as the ROM turn tick: a counter run down once per round (at the round wrap, like gimmickTurnTick's turn step), events, hashed state.
// Gen V effects (design choice): sun x1.5 Fire / x0.5 Water, rain the reverse; sand chip 1/16 max HP to units that are not Rock / Ground / Steel, and Rock units' Sp. Def x1.5; hail chip 1/16 to non-Ice units.

const TY = { FIRE: 1, WATER: 2, ICE: 5, GROUND: 8, ROCK: 12, STEEL: 16 } as const;
export const ZONE_CHIP: [number, number] = [1, 16];
const SAND_IMMUNE = [TY.ROCK, TY.GROUND, TY.STEEL], HAIL_IMMUNE = [TY.ICE];

/** Whether the unit takes the zone's end-of-phase chip (sand: not Rock / Ground / Steel, hail: not Ice; sun / rain never). */
export function zoneHurts(s: BattleState, u: Unit, zone: ZoneKind): boolean {
  if (zone !== 'sand' && zone !== 'hail') return false;
  const types = s.data.species[u.species].types, immune = zone === 'sand' ? SAND_IMMUNE : HAIL_IMMUNE;
  return !types.some((t) => immune.indexOf(t) >= 0);
}

/** The damage factor [n, d] the active zone puts on `mv` against `def` (undefined = none): sun / rain on Fire / Water moves, sand on a special move against a Rock unit (its Sp. Def x1.5 = damage x2/3),
 *  and the half power of a sun-skip charge move (Solar Beam) in rain / sand / hail. Factors multiply. */
export function zoneDamageMul(s: BattleState, mv: MoveDef, def: Unit, special: boolean): [number, number] | undefined {
  const z = s.zone && s.zone.turns > 0 ? s.zone.kind : undefined;
  if (!z) return undefined;
  let n = 1, d = 1;
  if (z === 'sun' || z === 'rain') {
    const up = z === 'sun' ? TY.FIRE : TY.WATER, down = z === 'sun' ? TY.WATER : TY.FIRE;
    if (mv.type === up) { n *= 3; d *= 2; } else if (mv.type === down) d *= 2;
  }
  if (z === 'sand' && special && s.data.species[def.species].types.indexOf(TY.ROCK) >= 0) { n *= 2; d *= 3; }
  if (z !== 'sun' && mv.fx && mv.fx.charge && mv.fx.charge.sunSkip) d *= 2;
  return n === d ? undefined : [n, d];
}

/** The unit's move starts its zone (a move with `fx.zone`): replaces another weather (the old one gets a `zoneEnded` 'replaced'); the same weather already active changes nothing (no event). true = started. */
export function startZone(s: BattleState, u: Unit, mv: MoveDef, emit: Emit): boolean {
  const z = mv.fx && mv.fx.zone;
  if (!z) return false;
  const cur = s.zone && s.zone.turns > 0 ? s.zone : undefined;
  if (cur && cur.kind === z.zone) return false;
  if (cur) emit({ type: 'zoneEnded', zone: cur.kind, reason: 'replaced' });
  s.zone = { kind: z.zone, turns: z.turns, by: u.id, move: mv.id };
  emit({ type: 'zoneStarted', zone: z.zone, turns: z.turns, by: u.id, move: mv.id, ...(cur ? { replaced: cur.kind } : {}) });
  return true;
}

/** The round wrap: one round of the zone used; at 0 it ends. */
export function tickZone(s: BattleState, emit: Emit): void {
  if (!s.zone) return;
  s.zone.turns--;
  if (s.zone.turns <= 0) { const k = s.zone.kind; delete s.zone; emit({ type: 'zoneEnded', zone: k, reason: 'timer' }); }
}

/** End-of-phase chip of the unit's own army (sand / hail): max(1, floor(maxHP x 1/16)), capped at its HP (>= 1 HP left for a `noStatusKill` unit). Returns the damage (0 = none); the caller removes a unit that fell. */
export function zoneChip(s: BattleState, u: Unit, emit: Emit): number {
  if (!s.zone || s.zone.turns <= 0 || !zoneHurts(s, u, s.zone.kind) ) return 0;   // (an away unit is not in `units`, so it never gets here; see away.ts) a semi-invulnerable unit is spared
  let dmg = Math.max(1, Math.floor((u.maxHp * ZONE_CHIP[0]) / ZONE_CHIP[1]));
  if (u.noStatusKill) dmg = Math.min(dmg, u.hp - 1);
  dmg = Math.max(0, Math.min(dmg, u.hp));
  if (dmg <= 0) return 0;
  u.hp -= dmg;
  emit({ type: 'zoneDamage', unit: u.id, zone: s.zone.kind, damage: dmg, hp: u.hp });
  return dmg;
}

/** Whose side the zone favours, for the AI: own units minus enemy units, +1 for each that gains (sun: Fire, rain: Water, sand / hail: immune to the chip) and -1 for each that loses (sun: Water, rain: Fire, sand / hail: hurt). */
export function zoneScore(s: BattleState, zone: ZoneKind, side: number): number {
  let sc = 0;
  for (const u of s.units) {
    const types = s.data.species[u.species].types;
    let v = 0;
    if (zone === 'sun' || zone === 'rain') { const up = zone === 'sun' ? TY.FIRE : TY.WATER, down = zone === 'sun' ? TY.WATER : TY.FIRE; v = (types.indexOf(up) >= 0 ? 1 : 0) - (types.indexOf(down) >= 0 ? 1 : 0); }
    else v = zoneHurts(s, u, zone) ? -1 : 1;
    sc += u.side === side ? v : -v;
  }
  return sc;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// CHARGE TURNS (Solar Beam, Dig, Fly, Dive, Sky Attack, Razor Wind, Shadow Force) and RECHARGE (Hyper Beam, Giga Impact). Design choice, not ROM. Reuse check: the ROM's charge moves (Waza movement 0: Dig, Sky Drop, Fly...)
// are one-action jump attacks with a landing cell; their multi-phase scene sets the "away from the board" flag +0xC bit 0 (Unit.noStatusKill, nothing sets it in core), but no move in the ROM waits a
// turn before hitting, so the two-turn state is new. Recharge IS the ROM's effect 23 (selfTimer 2, canCommand false while >= 1): the design kind only adds that effect to the move (stages.ts).
//
// Turn 1: the attack action with a charge move does not strike: the unit commits (`Unit.charging`, `charging` event), its action is spent, it may have moved first. Turn 2 (its next own phase): the unit may move, then must
// release the move (the locked slot, any facing; the other slots and `wait` are illegal); an idle unit releases in its stored facing when the phase ends (status.ts endPhase). Lost action = lost charge (flinch, sleep,
// freeze, paralysis: `chargeCancelled`).

/** The unit's move would start a charge now (it has a charge, is not already charging, and harsh sunlight does not make it instant). */
export function willCharge(s: BattleState, u: Unit, mv: MoveDef): boolean {
  const ch = s.rules.levels && mv.fx && mv.fx.charge;
  if (!ch || u.charging) return false;
  return !(ch.sunSkip && s.zone && s.zone.turns > 0 && s.zone.kind === 'sun');
}

/** Start the charge (turn 1). */
export function startCharge(u: Unit, mv: MoveDef, dir: Dir, emit: Emit): void {
  u.charging = { move: mv.id, dir };
  emit({ type: 'charging', unit: u.id, move: mv.id, dir });
}

/** Phase start of `side` (after the flinch / status processors): a charging unit that lost its action or cannot be commanded loses the charge. */
export function cancelCharges(s: BattleState, side: number, canAct: (u: Unit) => boolean, emit: Emit): void {
  for (const u of s.units) {
    if (u.side !== side || !u.charging) continue;
    if (u.hasActed) { const mv = u.charging.move; delete u.charging; emit({ type: 'chargeCancelled', unit: u.id, move: mv, reason: 'flinch' }); }
    else if (!canAct(u)) { const mv = u.charging.move; delete u.charging; emit({ type: 'chargeCancelled', unit: u.id, move: mv, reason: 'incapacitated' }); }
  }
}

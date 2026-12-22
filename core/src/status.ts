// Status effects, stat-stage move effects, flinch and the turn / phase structure
// Rule constants and algorithms only; nothing here is game data (move effect ids are rule constants, the move chances come from GameData).
//
// Confidence labels: [C] confirmed, [E] observed, [L] read / meaning inferred, [G] guess (a stand-in).
//
// RNG DRAW ORDER (everything goes through the battle stream, randInt = the game's rand(n)):
// Hit time, per surviving target after all strikes (called from), all [E]:
// Warrior Skill confusion (31), skill 41 (27: rand(6), then its effect),
// The move's effect slots in the ROM's order: slot 0 = effect_b (Waza word 0x10), slot 1 = effect_a (word 0x18); Link 100: effect_b_id2, f1c_effect_a:
// Status effect:  (if eligible: alive, status 0, type, skill block, item 44) [effect 55 only: rand(7)] -> duration (sleep rand(3) / confusion, 8, 9: rand(4))
// -> rand(100) chance roll -> (on success) ability / item protection, else applied
// Stage effect:   (pair timer < 2, stage in range) rand(100) -> (on success, lowering the target) Clear Body / Keen Eye
// Wake-Up Slap cure, Flame Wheel self-thaw, ONE flinch roll (move chance + skill 26) -> already-flinched / Inner Focus / sleep / freeze tests after it,
// Recharge effects 23 / 24 / 25: user timer 2, no draw
// Then the defender's contact ability (abilities.ts onHit: rand(100), duration rolls)   [G: move effects first]
// Phase start of the army (startPhase):
// 1. Shed Skin units in state order: rand(2) each
// 2. status roll, units of the army in state order, each unit finished (including a confusion attack) before the next:
// Paralysis rand(4) | freeze thaw rand(4) | confusion rand(2), then rand(#cells), rand(#facings with an enemy), then the attack's own draws
// 3. other heals (ability 59: rand(n)), auras draw nothing
// Phase end: status damage draws nothing.
import type { BattleEvent, BattleState, Dir, MoveDef, Unit } from './types.ts';
import type { Rng } from './rng.ts';
import { randInt } from './rng.ts';
import { linkTier } from './stats.ts';
import { levelSpeedOf, confusionSelfDamage } from './damage.ts';
import { moveRecalc, moveApply } from './movebattle.ts';
import {
  AB, ST, T, ITEM_44, itemOf, activeEffects, objectHeld, moveHas, selfTimer, abilityOf, isMoldBreaker, statusIneligible, statusProtected, statusDuration, setStatus, statusImmune, MOVE_STAGE_EFFECTS, EFFECT_59_DEF, REL_MOVE,
  turnStartTimers, turnStartShedSkin, turnStartHeals, turnStartAuras, onMoved,
} from './abilities.ts';
import { reachableCells } from './movement.ts';
import { rootChip, tickRootCd } from './roots.ts';
import { sweepTraps, trapChip, zoneChip, tickZone, cancelCharges } from './fxstate.ts';
import { resolveAway } from './away.ts';
import { facingAllowed } from './attack.ts';
import { attractRoll, phaseEndTicks } from './fxmore.ts';
import { clearBonds, tickRooms } from './lingering.ts';
import { clearStances } from './pursuit.ts';
import { cellStatusBlocked } from './cellfx.ts';
import { bindCellInflict, onEnter as cellEnter, onPhaseEnd as cellPhaseEnd, onRoundTick as cellRoundTick } from './cellrun.ts';
import { clearGuards, tickScreens, statusScreened } from './guard.ts';
import { onItemMoveEffects } from './items.ts';
import { unitById, unitMoveId } from './grid.ts';
import { gimmickTurnTick, gimmickPhaseStart, koDrop, onLanded, phaseEndArrival } from './gimmicks.ts';
import { hasPassive } from './passives.ts';
import { SE, VIPER_EFFECTS, skillsOn, skillEffectArg, lastSkillEffectArg, hasSkillEffect, skillPhaseStart, skillRegen, skillRangeEnd } from './skills.ts';

type Emit = (e: BattleEvent) => void;
type AbEmit = (e: Extract<BattleEvent, { type: 'ability' }>) => void;

const n0 = (v: number | undefined): number => (v === undefined ? 0 : v);

/** Move-effect ids (Waza effect ids) that the status rules read. */
export const EFX = {
  PARALYSIS: 37, SLEEP: 38, POISON: 39, BAD_POISON: 40, BURN: 41, FREEZE: 42, CONFUSION: 43, FLINCH: 44, FLAME_WHEEL: 45, WAKE_UP: 46,
  UNTARGETABLE: 53, STATUS_9: 54, RANDOM_STATUS: 55, LOWER_ATK_DEF: 59, RECHARGE: 23, RAMPAGE: 24, RECOIL_DEF: 25,
} as const;

/** Effect id -> status value it inflicts. */
const EFFECT_STATUS: Record<number, number> = {
  37: ST.PARALYSIS, 38: ST.SLEEP, 39: ST.POISON, 40: ST.BAD_POISON, 41: ST.BURN, 42: ST.FREEZE, 43: ST.CONFUSION, 53: ST.UNTARGETABLE, 54: 9,
};

/** Status ids (the abilities.ts ST has 0..8): 9 is the unnamed status of effect 54 (carried, no behaviour) [L]. */
export const ST9 = 9;

export const statusOn = (s: BattleState): boolean => s.rules.status !== false;

export { moveHas, selfTimer };
export const unitMove = (s: BattleState, u: Unit): MoveDef => s.data.moves[unitMoveId(s, u)];

// ---------------------------------------------------------------- turn counters

/** The game's turn counter: phases of army slot 0 that have ended (0 in the first phase, +1 between slot 0's and slot 1's phase). Needs only s.turn / s.orderIdx. */
export function turnCounter(s: BattleState): number { return s.turn - 1 + (s.orderIdx >= 1 ? 1 : 0); }

/** "Turns left" as the game's HUD shows it: limit - turn counter (20 in the first phase of a 20-turn map). */
export function turnsLeft(s: BattleState): number { return Math.max(0, s.rules.turnLimit - turnCounter(s)); }

// ---------------------------------------------------------------- commands

/**
 * Whether the unit may be given orders this phase: not while asleep, not with the paralysis flag set,
 * A frozen unit only when its move has effect 45 (Flame Wheel). Always true with rules.status === false.
 */
export function canCommand(s: BattleState, u: Unit): boolean {
  if (!statusOn(s)) return !objectHeld(s, u);
  if (u.cantAct || u.status === ST.SLEEP) return false;
  if (u.status === ST.FREEZE) return moveHas(u, unitMove(s, u), EFX.FLAME_WHEEL);
  if (u.status === ST.PARALYSIS) return true;    //: paralysis without the flag returns before the recharge test
  // Recharge (effect 23): not while the unit's own pair timer is >= 1 [C]
  if (moveHas(u, unitMove(s, u), EFX.RECHARGE) && selfTimer(u) >= 1) return false;
  return !objectHeld(s, u);                      //: held by a Trap / Switch 86 [C]
}


// ---------------------------------------------------------------- chance [C]

/**
 * `rand(100) + 1 <= floor(chance * (10 + min(5, tier + itemBonus)) / 10)`; tier = the ATTACKER's Link tier. The item bonus is the attacker's warlord item `Item.value`
 * When its cat_c == 12: no shipped item has that, so it is 0 here. The Warrior Skill bonus (effect 24, skill 12 +30) is added to `chance` by the caller (inflict).
 * Always draws one rand(100).
 */
export function chanceSucceeds(chance: number, attacker: Unit, rng: Rng): boolean {
  const mult = 10 + Math.min(5, linkTier(attacker.link));
  return randInt(rng, 100) + 1 <= Math.floor((chance * mult) / 10);
}

// ---------------------------------------------------------------- cures

function cure(u: Unit, reason: Extract<BattleEvent, { type: 'statusCured' }>['reason'], emit: Emit): void {
  const st = u.status;
  u.status = ST.NONE;
  if (reason === 'thaw' || reason === 'fire' || reason === 'flameWheel' || reason === 'wakeUp') u.statusCount = 0;   // thaw / Wake-Up Slap clear the counter
  emit({ type: 'statusCured', unit: u.id, status: st, reason });
}

// ---------------------------------------------------------------- flinch

/** LEVEL RULES passive Steady (passives.ts): the first status ailment that would land on the holder in a battle is blocked (checked after the chance roll, so only a real infliction uses it up). */
function steadyBlocks(s: BattleState, def: Unit, status: number, emit: Emit, by?: number): boolean {
  if (def.steadyUsed || !hasPassive(s, def, 'steady')) return false;
  def.steadyUsed = true;
  emit({ type: 'passive', unit: def.id, passive: 'steady', effect: 'block', status });
  emit({ type: 'statusBlocked', unit: def.id, status, ...(by !== undefined ? { by } : {}), reason: 'passive' });
  return true;
}

/**
 * . `chance` = the flinch chance (the caller adds move + skill), or null for an unconditional flinch whose roll was made elsewhere (ability 35).
 * Order [E]: an already flinched target draws nothing; then the roll; then Inner Focus (not against a Mold Breaker) and (dead, asleep, frozen) block.
 * On success: a target of the running army that has not acted loses its action now (flinch 1), otherwise it loses its next phase's action (flinch 2).
 * LEVELS (design choice, Gen V mapping, replaces the ROM carry-over 'Flinch'): a flinch only works on a unit that has not acted yet THIS ROUND (the target's own phase
 * Comes later in the round, or it is the running army and has not acted); otherwise it fails at once, no roll drawn (Gen V: a flinch needs the target to move after the attacker).
 * SPEED GATE (user 2026-11-30): and the attacker must be faster than the target (Gen V move order); a target with equal or higher Speed is never flinched.
 * So a flinch is always spent inside its own round and never makes a unit skip the first action of the next round; the counter is cleared at the end of the unit's own phase (no immunity: a chain is only luck).
 */
export function applyFlinch(s: BattleState, target: Unit, by: Unit, chance: number | null, rng: Rng, emit: Emit): boolean {
  if (!statusOn(s)) return false;
  if (n0(target.flinch) > 0) return false;
  if (s.rules.levels) {   // DESIGN (Gen V mapping, replaces the ROM flinch carry-over flinch): only a unit that has NOT acted yet this round can be flinched
    const slot = s.rules.turnOrder.indexOf(target.side);
    const notYet = target.side === s.side ? !target.hasActed : slot > s.orderIdx;
    if (!notYet) return false;
    if (levelSpeedOf(s, by) <= levelSpeedOf(s, target)) return false;   // Gen V order rule: the attacker must move first = be faster (a tie counts as the target moving first)
  }
  if (chance !== null && !chanceSucceeds(chance, by, rng)) return false;
  if (abilityOf(s.data, target) === AB.INNER_FOCUS && !isMoldBreaker(abilityOf(s.data, by))) return false;
  if (target.hp <= 0 || target.status === ST.SLEEP || target.status === ST.FREEZE) return false;
  if (target.side === s.side && !target.hasActed) {
    target.hasActed = true; target.hasMoved = true; target.flinch = 1;
    emit({ type: 'flinched', unit: target.id, by: by.id, delayed: false });
  } else {
    target.flinch = 2;
    emit({ type: 'flinched', unit: target.id, by: by.id, delayed: true });
  }
  // (after both flinch paths, i.e. every flinch that took effect): Steadfast sets its own marker to 2 (Spd +1 via the Tokusei kind).
  if (abilityOf(s.data, target) === AB.STEADFAST) {
    target.counter = 2;
    emit({ type: 'ability', unit: target.id, ability: AB.STEADFAST, effect: 'oneShot', target: by.id });
  }
  return true;
}

// ---------------------------------------------------------------- move effects after a hit

const CHANNEL_NAME = ['atk', 'def', 'spd', 'acc', 'crit', 'move'] as const;

function addMoveRelation(u: Unit, from: number, effect: number, value: number): void {
  const rels = u.relations || (u.relations = []);
  for (const r of rels) if (r.kind === REL_MOVE && r.from === from && r.effect === effect) { r.value = value; return; }
  rels.push({ from, kind: REL_MOVE, value, effect });
}

/** Current derived stage (0..8, 4 neutral) of a channel, for the stage-effect eligibility tests. The Move channel has no bound [G]. */
function stageOf(u: Unit, channel: number): number {
  return channel === 0 ? u.stages[0] : channel === 1 ? u.stages[1] : channel === 2 ? u.stages[2] : channel === 3 ? (u.accStage === undefined ? 4 : u.accStage) : 4;
}

function stageEffect(s: BattleState, att: Unit, def: Unit, id: number, chance: number, rng: Rng, emit: Emit): void {
  const ids = id === EFX.LOWER_ATK_DEF ? [id, EFFECT_59_DEF] : [id];
  const e0 = MOVE_STAGE_EFFECTS[id];
  if (!e0) return;
  if (e0.on === 'target') {
    // Lower the target (27 / 30 / 33 / 36 / 58): not while the pair timer (target, attacker) >= 2 [L: pair timer = any move relation from this
    // Attacker], target alive with stage > 0, the roll, THEN Clear Body (Keen Eye for accuracy) unless the attacker is a Mold Breaker [E]
    if (def.relations && def.relations.some((r) => r.kind === REL_MOVE && r.from === att.id && r.value >= 2)) return;
    if (def.hp <= 0) return;
    if (e0.channel !== 4 && e0.channel !== 5 && stageOf(def, e0.channel) <= 0) return;
    if (!chanceSucceeds(chance, att, rng)) return;
    const dab = abilityOf(s.data, def);
    if (!isMoldBreaker(abilityOf(s.data, att)) && (dab === AB.CLEAR_BODY || (e0.channel === 3 && dab === AB.KEEN_EYE))) return;
    // Timer 2 when the target belongs to another army than the running phase, else 1
    addMoveRelation(def, att.id, id, def.side === s.side ? 1 : 2);
    emit({ type: 'stageEffect', unit: att.id, target: def.id, effect: id, channel: CHANNEL_NAME[e0.channel], delta: e0.delta });
    return;
  }
  // Raise / lower the user (28 / 31 / 34 raise: stage < 8; 29 / 32 / 35 / 59 lower: stage > 0 [G]), /: not while the user's own pair
  // Timer is >= 2, then the roll; timer 2
  if (selfTimer(att) >= 2) return;
  const cur = stageOf(att, e0.channel);
  // 59 (lower Atk and Def): either stage above 0 is enough [E]
  if (id === EFX.LOWER_ATK_DEF ? cur <= 0 && stageOf(att, 1) <= 0 : e0.delta > 0 ? cur >= 8 : cur <= 0) return;
  if (!chanceSucceeds(chance, att, rng)) return;
  for (const k of ids) {
    const e = MOVE_STAGE_EFFECTS[k];
    addMoveRelation(att, att.id, k, 2);
    emit({ type: 'stageEffect', unit: att.id, target: att.id, effect: k, channel: CHANNEL_NAME[e.channel], delta: e.delta });
  }
}

/**
 * A status move effect, order [E]: eligibility (alive, status 0, type, skill block, item 44; no draw when it fails),
 * The duration draw, the chance roll (Warrior Skill effect 24 adds the arg of its last active source), then the immunity step
 * (abilities unless Mold Breaker, protection item, charm), then the status.
 */
function inflict(s: BattleState, att: Unit, def: Unit, status: number, chance: number, rng: Rng, emit: Emit): void {
  if (def.hp <= 0 || def.status !== ST.NONE) return;          // a unit source never overwrites [C]
  const inel = statusIneligible(s, def, status);
  if (inel !== null) { emit({ type: 'statusBlocked', unit: def.id, status, by: att.id, reason: inel }); return; }
  const count = statusDuration(status, rng);
  if (!chanceSucceeds(chance + lastSkillEffectArg(s, att, SE.STATUS_CHANCE), att, rng)) return;
  const prot = statusProtected(s, def, status, isMoldBreaker(abilityOf(s.data, att)));
  if (prot !== null) { emit({ type: 'statusBlocked', unit: def.id, status, by: att.id, reason: prot }); return; }
  if (steadyBlocks(s, def, status, emit, att.id)) return;
  setStatus(s, def, status, count);
  emit({ type: 'statusInflicted', unit: def.id, status, by: att.id, count: n0(def.statusCount) });
}

/**
 * 9.26 (design choice, not ROM): an ailment of a design move. The ROM's steps in the ROM's order (eligibility, duration draw, chance roll, ability / item protection, set), but the chance is the plain Gen V percent
 * (a roll only when < 100): the ROM's Link-tier bonus and Warrior Skill chance bonus do not apply in levels mode. A unit with a status never takes another (the ROM has one status slot; Gen V does not let a second major status in either).
 * Returns whether the status was set. Emits statusBlocked / statusInflicted as the ROM path does.
 */
export function designInflict(s: BattleState, att: Unit, def: Unit, status: number, chance: number, rng: Rng, emit: Emit): boolean {
  if (!statusOn(s) || def.hp <= 0 || def.status !== ST.NONE) return false;
  if (s.rules.levels && def.snatch && !att.snatch && def.id !== att.id && (att.side !== def.side || s.rules.friendlyFire) && att.hp > 0) { emit({ type: 'snatchReflected', unit: def.id, to: att.id, what: 'status' }); return designInflict(s, def, att, status, chance, rng, emit); }   // Snatch (lingering.ts, 9.62)
  if (statusScreened(s, def) && def.id !== att.id && (def.side !== att.side || s.rules.friendlyFire)) { emit({ type: 'statusBlocked', unit: def.id, status, by: att.id, reason: 'screen' }); return false; }   // DESIGN screen 'status' (Safeguard, guard.ts)
  if (cellStatusBlocked(s, def, status)) { emit({ type: 'statusBlocked', unit: def.id, status, by: att.id, reason: 'cell' }); return false; }   // DESIGN cell terrain (misty / electric, cellfx.ts)
  const inel = statusIneligible(s, def, status);
  if (inel !== null) { emit({ type: 'statusBlocked', unit: def.id, status, by: att.id, reason: inel }); return false; }
  const count = statusDuration(status, rng);
  if (chance < 100 && randInt(rng, 100) >= chance) return false;
  const prot = statusProtected(s, def, status, isMoldBreaker(abilityOf(s.data, att)));
  if (prot !== null) { emit({ type: 'statusBlocked', unit: def.id, status, by: att.id, reason: prot }); return false; }
  if (steadyBlocks(s, def, status, emit, att.id)) return false;
  setStatus(s, def, status, count);
  emit({ type: 'statusInflicted', unit: def.id, status, by: att.id, count: n0(def.statusCount) });
  return true;
}
bindCellInflict(designInflict);

/**
 * Eligibility with the "source is not a unit" flag set (attacker slot 0x15: fails): the defender must be alive
 * And have status 0, except that poison / bad poison may replace any status but 3 / 4 and burn any status but 5;
 * The type immunities (Poison / Steel, Fire, Ice), block_status (not for 53) and the item 44 (burn, freeze) as for a unit source.
 */
function objectStatusIneligible(s: BattleState, def: Unit, effect: number): boolean {
  if (def.hp <= 0) return true;
  const cur = def.status;
  const types = s.data.species[def.species].types;
  if (effect === EFX.POISON || effect === EFX.BAD_POISON) {
    if (cur === ST.POISON || cur === ST.BAD_POISON) return true;
    if (types.indexOf(T.POISON) >= 0 || types.indexOf(T.STEEL) >= 0) return true;
  } else if (effect === EFX.BURN) {
    if (cur === ST.BURN || types.indexOf(T.FIRE) >= 0 || itemOf(s, def) === ITEM_44) return true;
  } else {
    if (cur !== ST.NONE) return true;
    if (effect === EFX.FREEZE && (types.indexOf(T.ICE) >= 0 || itemOf(s, def) === ITEM_44)) return true;
  }
  return effect !== EFX.UNTARGETABLE && hasSkillEffect(s, def, SE.BLOCK_STATUS);
}

/**
 * A move effect with no unit source, used by gimmick objects (nodes, gimmicks, the
 * Arrival terrain, gimmick 47). Status effects only: eligibility (objectStatusIneligible; 55 draws `0x25 + rand(7)` only when the target
 * Passes 55's own test), the duration draw, then sees the invalid attacker and, the current status differing, calls the apply step
 * Directly: **no chance roll**; the immunity step (Limber / Immunity / Own Tempo, Block items, charms; no Mold Breaker source) still runs.
 * The stage effects need a valid user or roll against the target's relations and are not reached by an object with the game's data [L]. Returns whether a status was set.
 */
export function objectInflict(s: BattleState, def: Unit, effect: number, rng: Rng, emit: Emit): boolean {
  if (!statusOn(s)) return false;
  let id = effect;
  if (id === EFX.RANDOM_STATUS) {
    if (def.hp <= 0 || def.status !== ST.NONE || hasSkillEffect(s, def, SE.BLOCK_STATUS)) return false;
    id = 0x25 + randInt(rng, 7);
  }
  const status = EFFECT_STATUS[id];
  if (status === undefined || objectStatusIneligible(s, def, id)) return false;
  const count = statusDuration(status, rng);
  if (def.status === status) return false;
  const prot = statusProtected(s, def, status, false);
  if (prot !== null) { emit({ type: 'statusBlocked', unit: def.id, status, reason: prot }); return false; }
  if (steadyBlocks(s, def, status, emit)) return false;
  setStatus(s, def, status, count);
  emit({ type: 'statusInflicted', unit: def.id, status, count: n0(def.statusCount) });
  return true;
}

/** The flinch chance of a move (its first slot with effect 44), 0 when it has none. */
function flinchChance(u: Unit, move: MoveDef): number | null {
  const e = activeEffects(u, move).find((x) => x.id === EFX.FLINCH);
  return e ? e.chance : null;
}

/**
 * The after-hit effects routine, called per target that is still standing after all strikes. Order [E]:
 * Warrior Skill 31 confusion, 27 skill 41, the move's effect slots (effect_b then effect_a; the Link-100 set at Link 100), Wake-Up Slap (effect 46) wakes a
 * Sleeper, a Flame-Wheel user (effect 45) thaws itself, one flinch roll for the move's effect 44 and skill effect 26 together, the recharge
 * Effects 23 / 24 / 25 set the user's timer to 2 (no draw). The Fire thaw happens before it and is done here first.
 * Without the final clean of onMoveEffects (the caller's). Does nothing when rules.status === false.
 */
export function afterHitEffects(s: BattleState, att: Unit, def: Unit, move: MoveDef, hit: boolean, effectiveness: number, rng: Rng, emit: Emit): void {
  if (!statusOn(s) || !hit || def.hp <= 0) return;
  if (def.status === ST.FREEZE && move.type === T.FIRE && effectiveness > 0) cure(def, 'fire', emit);
  const sk = skillsOn(s);
  const confuse = sk ? skillEffectArg(s, att, SE.CONFUSE) : null;
  if (confuse !== null) inflict(s, att, def, ST.CONFUSION, confuse, rng, emit);
  const viper = sk ? skillEffectArg(s, att, SE.VIPER) : null;
  const dw = def.warlord >= 0 ? s.data.warlords[def.warlord] : undefined;
  if (viper !== null && def.hp > 0 && (s.rules.levels ? def.gender === 'male' : dw && !dw.female)) {   // levels: the Pokemon's gender (genderless is never bitten)
    // Only against a unit with a male warlord; rand(6) picks the outcome [C]
    const id = VIPER_EFFECTS[randInt(rng, 6)];
    if (id === EFX.FLINCH) applyFlinch(s, def, att, viper, rng, emit);
    else inflict(s, att, def, EFFECT_STATUS[id], viper, rng, emit);
  }
  const set = activeEffects(att, move);
  for (const e0 of set) {
    const e = set.find((x) => x.id === e0.id) || e0;   // the chance of the first slot with this id
    let id = e.id;
    if (id === EFX.RANDOM_STATUS) {
      // 0x25 + rand(7): paralysis .. confusion, drawn only when the target is eligible; the new id is then processed with its own tests and chance
      if (def.hp <= 0 || def.status !== ST.NONE || hasSkillEffect(s, def, SE.BLOCK_STATUS)) continue;
      id = 0x25 + randInt(rng, 7);
    }
    const st = EFFECT_STATUS[id];
    if (st !== undefined) inflict(s, att, def, st, e.id === EFX.RANDOM_STATUS ? 0 : e.chance, rng, emit);   // [C] the chance of id (none on the move: 0)
    else if (id !== EFX.RECOIL_DEF && MOVE_STAGE_EFFECTS[id] && !s.rules.levels) stageEffect(s, att, def, id, e.chance, rng, emit);
  }
  if (def.hp > 0 && def.status === ST.SLEEP && moveHas(att, move, EFX.WAKE_UP)) cure(def, 'wakeUp', emit);
  if (att.status === ST.FREEZE && moveHas(att, move, EFX.FLAME_WHEEL)) cure(att, 'flameWheel', emit);
  // Flinch: move chance, plus the skill's arg when both, or the skill's arg alone (with the move / skill flags)
  const mf = flinchChance(att, move);
  const sf = sk ? skillEffectArg(s, att, SE.FLINCH) : null;
  if (def.hp > 0 && (mf !== null || sf !== null)) applyFlinch(s, def, att, (mf || 0) + (sf || 0), rng, emit);
  // Recharge / rampage / recoil-Def (23 / 24 / 25): the user's own pair timer becomes 2 unless it is already >= 2; 25's Def drop is the relation's channel
  for (const id of [EFX.RECHARGE, EFX.RAMPAGE, EFX.RECOIL_DEF]) {
    if (s.rules.levels && id === EFX.RECOIL_DEF) continue;   // DQ-G10 (design choice, not ROM): Levels recoil is Gen V HP recoil (design fx.recoil); the ROM's Def drop channel is not read there
    if (!moveHas(att, move, id) || selfTimer(att) >= 2) continue;
    addMoveRelation(att, att.id, id, 2);
    if (MOVE_STAGE_EFFECTS[id]) emit({ type: 'stageEffect', unit: att.id, target: att.id, effect: id, channel: CHANNEL_NAME[MOVE_STAGE_EFFECTS[id].channel], delta: MOVE_STAGE_EFFECTS[id].delta });
  }
}

/** Everything a landed hit does besides damage: afterHitEffects, then a defender whose ability makes its status impossible is cleaned. */
export function onMoveEffects(s: BattleState, att: Unit, def: Unit, move: MoveDef, hit: boolean, effectiveness: number, rng: Rng, emit: Emit): void {
  afterHitEffects(s, att, def, move, hit, effectiveness, rng, emit);
  if (hit) onItemMoveEffects(s, att, def, move, emit);
  if (!statusOn(s) || !hit) return;
  if (def.hp > 0 && def.status !== ST.NONE && !isMoldBreaker(abilityOf(s.data, att)) && statusImmune(abilityOf(s.data, def), def.status)) cure(def, 'immune', emit);
}

// ---------------------------------------------------------------- phase start

/** Phase-start counter ticks of the army: status 4 / 7 count up (max 15), 2 / 6 / 8 count down (min 0), flinch and protection timers count down. Status 9 is not ticked [L]. */
export function statusTick(s: BattleState, side: number): void {
  for (const u of s.units) {
    if (u.side !== side) continue;
    if (u.status === ST.BAD_POISON || u.status === ST.FREEZE) u.statusCount = Math.min(15, n0(u.statusCount) + 1);
    else if (u.status === ST.SLEEP || u.status === ST.CONFUSION || u.status === ST.UNTARGETABLE) u.statusCount = Math.max(0, n0(u.statusCount) - 1);
    if (n0(u.flinch) > 0) u.flinch = n0(u.flinch) - 1;
    if (n0(u.blockTimer) > 0) { u.blockTimer = n0(u.blockTimer) - 1; if (u.blockTimer === 0) u.blockKind = 0; }
  }
}

/** Cure at counter 0: sleep, confusion and status 8 (message "no longer invincible"). */
export function statusCure(s: BattleState, side: number, emit: Emit): void {
  for (const u of s.units) {
    if (u.side !== side || n0(u.statusCount) !== 0) continue;
    if (u.status === ST.SLEEP || u.status === ST.CONFUSION || u.status === ST.UNTARGETABLE) cure(u, 'timer', emit);
  }
}

/** Everything the phase-start processors need from battle.ts. */
export interface PhaseCtx {
  s: BattleState;
  rng: Rng;
  emit: Emit;
  /** Same sink for the ability events (abilities.ts hooks). */
  abEmit: AbEmit;
  abilitiesOn: boolean;
  /** Recompute with the event sink. */
  rec(): void;
  /** Perform a full attack of `u` towards `dir` (the same code path as the attack action; sets hasActed). */
  attack(u: Unit, dir: Dir): void;
  /** End `u`'s action without an attack (acted flag, end-of-action abilities and skills). */
  endAction(u: Unit): void;
  /** Annihilation / win check (battle.ts). */
  checkEnd(): void;
}

/**
 * Confusion, branch 6 [C], after the caller's rand(2) == 0: the reach driver in mode 0 from the unit's
 * Cell (ordinary movement); the marked cells in cell-index order (row by row; the own cell is marked again by the driver) form the list, one is picked with
 * Rand(count) and the unit is placed there by (arrival). Then a second rand(2): non-zero -> no attack. Else every facing 0..3 that passes
 * The facing test (Splash / Teleport always; a charge move's landing cell must be reachable, attack.ts chargeAllowed; an enemy or a targetable
 * Object in the area) is listed and one is picked with rand(count); none -> no attack. The attack runs through the normal executor.
 * Either way the action ends (acted flag). [L] With an empty list (the unit cannot move: a Trap hold,
 * Skill 16, ability 87) the ROM's rand(0) returns 0 without drawing and reads an unset list entry; the core leaves the unit on its cell.
 */
function confusionHop(c: PhaseCtx, u: Unit): void {
  const s = c.s;
  const from = { x: u.x, y: u.y };
  const cells = reachableCells(s, u.id);                        // already in cell-index order (row by row)
  const pick = cells.length ? cells[randInt(c.rng, cells.length)] : { x: u.x, y: u.y, cost: 0 };
  u.x = pick.x; u.y = pick.y;
  onLanded(s, u, c.rng, c.emit);
  if (s.units.indexOf(u) >= 0 && s.rules.levels) cellEnter(s, u, c.rng, c.emit);   // DESIGN cell hazards (cellfx.ts)
  if (s.units.indexOf(u) < 0) return;
  u.hasMoved = true; u.cellsMoved = Math.min(7, pick.cost);
  if (pick.x !== from.x || pick.y !== from.y) c.emit({ type: 'moved', unit: u.id, from, to: { x: u.x, y: u.y } });
  let dir: Dir | undefined;
  if (randInt(c.rng, 2) === 0) {
    const facings: Dir[] = [];
    for (let d = 0; d < 4; d++) if (facingAllowed(s, u, d as Dir)) facings.push(d as Dir);
    if (facings.length) dir = facings[randInt(c.rng, facings.length)];
  }
  c.emit({ type: 'confusionHop', unit: u.id, from, to: { x: u.x, y: u.y }, ...(dir !== undefined ? { dir } : {}) });
  if (c.abilitiesOn) onMoved(s, u, c.rng, c.abEmit);
  if (dir !== undefined) c.attack(u, dir); else c.endAction(u);
}

/**
 * LEVELS (design choice, Gen V mapping, replaces the ROM's random hop): the 50 % roll of the ROM stays, but the confused unit hits itself
 * (Gen V: 40 power typeless physical, confusionSelfDamage) and loses its action; it may faint from it.
 */
function confusionSelfHit(c: PhaseCtx, u: Unit): void {
  const s = c.s;
  const dmg = Math.min(u.hp, confusionSelfDamage(s, u, c.rng));
  u.hp -= dmg;
  u.hasActed = true; u.hasMoved = true;
  c.emit({ type: 'actionSkipped', unit: u.id, reason: 'confusion' });
  c.emit({ type: 'statusDamage', unit: u.id, status: ST.CONFUSION, damage: dmg });
  if (u.hp <= 0) {
    s.units = s.units.filter((x) => x.id !== u.id);
    c.emit({ type: 'ko', unit: u.id });
    koDrop(s, undefined, u, c.rng, c.emit);
    c.checkEnd();
  }
}

/** The status roll of the phase start, units of the army in state order. */
function statusRoll(c: PhaseCtx, side: number): void {
  const s = c.s;
  for (const id of s.units.filter((u) => u.side === side).map((u) => u.id)) {
    if (s.over) return;
    const u = unitById(s, id);
    if (!u) continue;
    if (u.status === ST.PARALYSIS) {
      if (randInt(c.rng, 4) === 0) { u.cantAct = true; c.emit({ type: 'actionSkipped', unit: u.id, reason: 'paralysis' }); }   // [E]
    } else if (u.status === ST.SLEEP) {
      c.emit({ type: 'actionSkipped', unit: u.id, reason: 'sleep' });
    } else if (u.status === ST.FREEZE) {
      // Thaw if counter - 1 > rand(4) [E]; [L] the rand(4) is drawn whatever the counter
      if (n0(u.statusCount) - 1 > randInt(c.rng, 4)) cure(u, 'thaw', c.emit);
      else if (!moveHas(u, unitMove(s, u), EFX.FLAME_WHEEL)) c.emit({ type: 'actionSkipped', unit: u.id, reason: 'freeze' });
    } else if (u.status === ST.CONFUSION && !u.hasActed && !u.noStatusKill) {
      if (randInt(c.rng, 2) === 0) { if (s.rules.levels) confusionSelfHit(c, u); else confusionHop(c, u); }            //: not acted, unit flag +0xC bit 0 clear, then rand(2)
    }
  }
}

/**
 * Start of the phase of army `s.side`: flags reset, counters tick, recompute, Shed Skin, cure at 0, flinch, status roll, heals, auras.
 * The caller has set s.side. Emits turnStart.
 */
export function startPhase(c: PhaseCtx): void {
  const s = c.s, side = s.side;
  for (const u of s.units) if (u.side === side) { u.hasMoved = false; u.hasActed = false; delete u.afterMove; }
  c.emit({ type: 'turnStart', side, turn: s.turn });
  if (s.rules.levels) clearGuards(s, side, c.emit);                  // DESIGN guard family (guard.ts): protect / endure / counter end at the unit's own phase start
  if (c.abilitiesOn) turnStartTimers(s, side);
  statusTick(s, side);
  skillPhaseStart(s, side);                                   // Warrior Skill counters -1, second-action flag off (same pass)
  c.rec();
  if (c.abilitiesOn) turnStartShedSkin(s, side, c.rng, c.abEmit);
  statusCure(s, side, c.emit);
  if (s.rules.levels) moveRecalc(s, side);                    // Speed timers expired / status cured at this phase start (movebattle.ts)
  gimmickPhaseStart(s, side, !c.abilitiesOn, c.emit);         // gimmick-slot release and hold (after the cure processor)
  for (const u of s.units) {                                  // flinch processor: a counter still at 1 after the tick = the action is lost now
    if (u.side === side && n0(u.flinch) === 1 && u.status !== ST.SLEEP) {
      u.hasActed = true; u.hasMoved = true;
      c.emit({ type: 'actionSkipped', unit: u.id, reason: 'flinch' });
    }
  }
  statusRoll(c, side);
  if (s.rules.levels) clearStances(s, side, c.emit);   // Pursuit: an unused stance is wasted when the user's army acts again (pursuit.ts)
  if (s.rules.levels) clearBonds(s, side);   // Destiny Bond lasts until the user's army acts again (lingering.ts)
  if (s.rules.levels) attractRoll(s, side, c.rng, c.emit);   // DESIGN `attract` (fxmore.ts): an infatuated unit loses the action half of the time
  if (s.over) return;
  cancelCharges(s, side, (u) => canCommand(s, u), c.emit);   // DESIGN `charge`: a lost action loses the charge (fxstate.ts)
  if (s.rules.levels && s.away) resolveAway(s, side, (u) => canCommand(s, u), c.attack, c.emit);   // DESIGN `away` (away.ts): the units that left the arena land and strike
  if (s.rules.levels) for (const u of s.units) {            // DESIGN `recharge` (the ROM's effect 23 timer, canCommand): told as a skipped action; the unit's flags are left as the ROM leaves them
    if (u.side === side && !u.hasActed && moveHas(u, unitMove(s, u), EFX.RECHARGE) && selfTimer(u) >= 1) c.emit({ type: 'actionSkipped', unit: u.id, reason: 'recharge' });
  }
  if (c.abilitiesOn) turnStartHeals(s, side, c.rng, c.abEmit, false);
  skillRegen(s, side, c.emit);                                // Warrior Skill effect 17, with the other phase-start heals [G: after the ability heals]
  if (c.abilitiesOn) turnStartAuras(s, side, c.abEmit);
  c.rec();
}

// ---------------------------------------------------------------- phase end

/** Damage of poison / bad poison / burn at the end of the unit's own army phase [E]. */
export function statusDamageOf(u: Unit): number {
  if (u.status === ST.POISON || u.status === ST.BURN) return u.maxHp >> 3;
  if (u.status === ST.BAD_POISON) return (Math.min(15, n0(u.statusCount)) * u.maxHp) >> 4;
  return 0;
}

/**
 * End of the phase of army `s.side`: status damage (can KO unless Unit.noStatusKill, then HP stays >= 1), recompute (Pinch abilities), win check, then the per-phase
 * Flags clear. Not modelled: the "units that have not acted" hooks (terrain heals, Medic, Healer / Nurse at the end of the phase).
 */
export function endPhase(c: PhaseCtx): void {
  const s = c.s, side = s.side;
  for (const u of s.units.slice()) if (u.side === side && !u.hasActed && u.charging && canCommand(s, u) && !s.over) c.attack(u, u.charging.dir);   // DESIGN `charge`: an idle charging unit releases in its stored facing
  if (s.over) return;
  for (const u of s.units) if (u.side === side && !u.hasActed) skillRangeEnd(s, u, c.emit);   // the not-acted loop calls the action-end hook [L]
  // The same loop ends with the arrival routine on each not-acted unit: unit order, the list taken before any carry
  for (const u of s.units.filter((v) => v.side === side && !v.hasActed)) if (s.units.indexOf(u) >= 0 && !s.over) { phaseEndArrival(s, u, c.rng, c.emit); if (s.rules.levels && s.units.indexOf(u) >= 0) cellEnter(s, u, c.rng, c.emit); }   // + DESIGN cell hazards (cellfx.ts)
  for (const u of s.units.slice()) {
    if (u.side !== side) continue;
    let dmg = statusDamageOf(u);
    if (dmg <= 0) continue;
    if (u.noStatusKill) dmg = Math.min(dmg, u.hp - 1);
    if (dmg <= 0) continue;
    dmg = Math.min(dmg, u.hp);
    u.hp -= dmg;
    c.emit({ type: 'statusDamage', unit: u.id, status: u.status, damage: dmg });
    if (u.hp <= 0) {
      s.units = s.units.filter((x) => x.id !== u.id);
      c.emit({ type: 'ko', unit: u.id });
      koDrop(s, undefined, u, c.rng, c.emit);   //  /: -> the KO drop with no killer
    }
  }
  if (s.rules.levels) for (const u of s.units) if (u.side === side && u.quashed) delete u.quashed;
  if (s.rules.levels) for (const u of s.units) if (u.side === side && u.helped) delete u.helped;   // Helping Hand ends with the helped unit's phase (9.51)
  if (s.rules.levels) for (const u of s.units) if (u.side === side && u.quashed) delete u.quashed;   // DESIGN Quash (9.50) ends with the unit's own phase
  if (s.rules.levels) for (const u of s.units) if (u.side === side && n0(u.flinch) > 0) u.flinch = 0;   // DESIGN (Gen V mapping): a flinch ends with the round; no one-phase immunity, a chain is only luck
  sweepTraps(s, c.emit);
  for (const u of s.units.slice()) {   // DESIGN `trap` (fxstate.ts): the held unit's end-of-phase chip, after the status damage; a trapped unit that falls is removed like a status KO
    if (u.side !== side || !u.trap) continue;
    if (trapChip(s, u, c.emit) > 0 && u.hp <= 0) {
      s.units = s.units.filter((x) => x.id !== u.id);
      c.emit({ type: 'ko', unit: u.id });
      koDrop(s, undefined, u, c.rng, c.emit);
      sweepTraps(s, c.emit);
    }
  }
  for (const u of s.units.slice()) {   // DESIGN `root` (roots.ts): Spider Web's chip at the end of the rooted unit's own phase
    if (u.side === side) tickRootCd(u);
    if (u.side !== side || !u.roots) continue;
    if (rootChip(s, u, c.emit) > 0 && u.hp <= 0) {
      s.units = s.units.filter((x) => x.id !== u.id);
      c.emit({ type: 'ko', unit: u.id });
      koDrop(s, undefined, u, c.rng, c.emit);
      sweepTraps(s, c.emit);
    }
  }
  for (const u of s.units.slice()) {   // DESIGN weather zone (fxstate.ts): sand / hail chip at the end of the unit's own army phase, after status and trap damage
    if (u.side !== side) continue;
    if (zoneChip(s, u, c.emit) > 0 && u.hp <= 0) {
      s.units = s.units.filter((x) => x.id !== u.id);
      c.emit({ type: 'ko', unit: u.id });
      koDrop(s, undefined, u, c.rng, c.emit);
      sweepTraps(s, c.emit);
    }
  }
  if (s.rules.levels) cellPhaseEnd(s, side, c.rng, c.emit);   // DESIGN cell pools / fields (cellfx.ts), after the zone chip
  if (s.rules.levels) for (const u of phaseEndTicks(s, side, c.rng, c.emit)) {   // DESIGN heal over time / Yawn / Perish Song (fxmore.ts); a unit whose count ran out faints like a status KO
    if (s.units.indexOf(u) < 0) continue;
    s.units = s.units.filter((x) => x.id !== u.id);
    c.emit({ type: 'ko', unit: u.id });
    koDrop(s, undefined, u, c.rng, c.emit);
    sweepTraps(s, c.emit);
  }
  c.rec();
  c.checkEnd();
  if (s.over) return;
  if (s.rules.levels) { moveRecalc(s, side); moveApply(s, side); }   // Move (movebattle.ts): Speed changes of this phase end, then the drops this side's round caused land
  for (const u of s.units) if (u.side === side) u.cantAct = false;
}

/**
 * The endTurn action with the ROM phase structure: endPhase, advance (phase counter, turn counter, time-up), startPhase of the next army.
 * Time-up: right after army slot 0 (turnOrder[0]) ends the phase that brings the turn counter to the limit, "Time's up!", the battle ends;
 * The winner is the non-attacker side (slot 1 in the campaign) or nobody when rules.timeout is 'draw'.
 */
export function endTurnPhase(c: PhaseCtx): void {
  const s = c.s;
  endPhase(c);
  if (s.over) return;
  const prev = s.orderIdx;
  s.orderIdx++; s.phase++;
  if (s.orderIdx >= s.rules.turnOrder.length) { s.orderIdx = 0; s.turn++; }
  if (prev === 0 && turnCounter(s) >= s.rules.turnLimit) {
    s.over = true;
    s.winner = -1;
    if (s.rules.timeout === 'attackerLoses') {
      for (const side of s.rules.turnOrder) if (side !== s.rules.attackerSide) { s.winner = side; break; }
    }
    c.emit({ type: 'timeUp', winner: s.winner });
    c.emit({ type: 'battleEnd', winner: s.winner, reason: 'timeout' });
    return;
  }
  if (prev === s.rules.turnOrder.length - 1) { tickZone(s, c.emit); tickScreens(s, c.emit); if (s.rules.levels) tickRooms(s, c.emit); if (s.rules.levels) cellRoundTick(s, c.emit); }   // the round wrapped: one round of the weather zone used (fxstate.ts)
  if (s.phase % 2 === 0) gimmickTurnTick(s, c.emit, c.rng, turnCounter(s));              // the turn counter stepped: gimmick turn tick
  s.side = s.rules.turnOrder[s.orderIdx];
  startPhase(c);
}

// ---------------------------------------------------------------- win conditions

/**
 * HOOK: the ROM's win types 2 / 3 (claim / hold banners) are REMOVED (design choice, not ROM); type 1 (capture the main camp) never occurs in
 * Map.dat. battle.ts runs the kill-all check and then Hooks.winCondition, which a caller can implement; it returns the winning side, or null / undefined.
 */
export type WinCondition = (s: BattleState) => number | null | undefined;

/**
 * Status-cure items (Item.dat cat_c 11, `kind` = word 0x1C bits 27..31; the same kinds as the Block items): usable when the unit has the status the kind names
 * (kind 28 = any status), applied by setStatus(unit, 0) whatever the status was [C].
 * Returns false (nothing consumed) when the item cannot be used. The caller that consumes the item (move effect 51) is not modelled.
 */
export const CURE_ITEM_STATUS: Record<number, number[]> = { 18: [ST.PARALYSIS], 19: [ST.SLEEP], 20: [ST.POISON, ST.BAD_POISON], 22: [ST.BURN], 23: [ST.FREEZE] };
export function useCureItem(u: Unit, kind: number, emit: Emit): boolean {
  if (u.hp <= 0 || u.status === ST.NONE) return false;
  if (kind !== 28 && !(CURE_ITEM_STATUS[kind] ?? []).includes(u.status)) return false;
  const st = u.status;
  u.status = ST.NONE;
  emit({ type: 'statusCured', unit: u.id, status: st, reason: 'item' });
  return true;
}

/**
 * Use the cure item held by `u` (effect 51 consumer: the user applies it via and the item is removed, item messages [C]).
 * Clearing `u.item` on success is the observable consume rule; the Item.dat `kind` of the held id must be supplied by the caller (core ItemDef carries none) [G].
 * Nothing is consumed when the cure does not apply.
 */
export function useHeldCureItem(u: Unit, kind: number, emit: Emit): boolean {
  if (u.item < 0 || !useCureItem(u, kind, emit)) return false;
  u.item = 0x86;   // NO_ITEM (-1 would fall back to the warlord item in itemOf)
  return true;
}

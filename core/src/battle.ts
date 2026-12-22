import { passiveOfWarrior, hasPassive, vigorHp, scavengerHeal, PASSIVE_VALUES } from './passives.ts';
import type {
  Action, BattleEvent, BattleState, Dir, Pos, Setup, Unit, ValidateResult,
} from './types.ts';
import type { DamageResult } from './damage.ts';
import type { RngAlgo, Rng } from './rng.ts';
import { defaultRng, streamOf, randInt } from './rng.ts';
import { calcDamage, buildDamageCtx, statInput, hitChance, typeEffectiveness, FLAME_BURST, flameBurstSplash, objectDamage, positionBreakdown } from './damage.ts';
import { sturdyDamage } from './abilities.ts';
import { hpStat, DEFAULT_GRADE } from './stats.ts';
import { resolveLevelsConfig, clampLevel, levelStats, designOf } from './levels.ts';
import { unitById, unitAt, unitMoveId, withMoveId, slotMoveId } from './grid.ts';
import { resolveSlots } from './multimove.ts';
import { changeStage, type StageEffect } from './stages.ts';
import { recompute, onAbsorb, onHit, onDodged, onDefeat, onDisgust, applyBodyguards, heightWithin3, unitHeldFlag, isMoldBreaker, onMoved, onUnitTurnEnd, onTurnStart, abilityOf, AB } from './abilities.ts';
import { reachableCells, canMove, iceSlide, moveRange } from './movement.ts';
import { hasAllyForSwap } from './attack.ts';
import { attackCells, attackTargets, targetsFrom, hasEnemyIn, needsNoTarget, chargeCommitsEmpty, objectTargetsFrom, moveCandidateCells, chargeAllowed, chargeLanding, voltSwitch, pushCell, attackOrigin, retreatCell, designPush, aoeModeOf, splitDamage } from './attack.ts';
import { initGimmicks, cloneGimmickState, hitObjects, onLanded, finalPickup, phaseEndArrival, gimmicksOn, gimmickPhaseStart, koDrop, setItemChoices } from './gimmicks.ts';
import { MOVE_TELEPORT, applyTeleport } from './teleport.ts';
import { setStance, pursuitInterrupt } from './pursuit.ts';
import { meFirstReactors, snatchMirror, mustAttackFirst, chooseProxy, bidePhase, stockFull, isGhost, startRampage, bondTriggered, grudgeTriggered } from './lingering.ts';
import { useCellMove, onEnter as cellEnter, onRoundTick as cellRoundTick } from './cellrun.ts';
import { hasCellFx } from './cellfx.ts';
import { useGuardMove, isGuardFx, guardStops, substituteAbsorbs, endureClamp, counterReflect, clearGuards, tickScreens, statsScreened } from './guard.ts';
import { moveCategory } from './levels.ts';
import { moveInit, moveRecalc } from './movebattle.ts';
import { applyRoot, rootsOnAttack, sweepRoots } from './roots.ts';
import { applyTrap, releaseTrap, sweepTraps, startZone, willCharge, startCharge } from './fxstate.ts';
import { moveLockReason, healBlocked, slotMoveIdIn, choosableSlots } from './locks.ts';
import { startAway, sideHasAway, restoreAway } from './away.ts';
import { afterMoveCells, suckerTarget } from './reposition.ts';
import { fxNeedsEnemy, fxHasMore, userSideFx, enemyFx, applyFixed, selfKo, weatherHeal } from './fxmore.ts';
import { canCommand, statusOn, onMoveEffects, applyFlinch, endTurnPhase, designInflict } from './status.ts';
import type { PhaseCtx } from './status.ts';
import { canUseItem, useItem } from './items.ts';
import { canUseSkill, useSkill, skillActionEnd, skillPhaseStart, skillRegen } from './skills.ts';

// ---------- extension points ----------
// Abilities, warlord skills, statuses, gimmicks (switches/trapdoors) and knockback plug in here
// Without touching the reducer. Hooks receive the WORKING COPY of the state and may mutate it
// (it is already a private clone). They must be deterministic and must not hold state of their own.
export interface Hooks {
  onEvent?(s: BattleState, e: BattleEvent): void;
  modifyDamage?(s: BattleState, attacker: Unit, defender: Unit, r: DamageResult): void;
  /** HOOK for the win-condition types 1..3 (unmodelled): called after the kill-all check; return the winning side to end the battle. */
  winCondition?(s: BattleState): number | null | undefined;
}
export interface Deps { rng?: RngAlgo; hooks?: Hooks }

export interface StepResult { state: BattleState; events: BattleEvent[] }

// ---------- setup ----------

export function checkSetup(setup: Setup): string[] {
  const errs: string[] = [];
  const d = setup.data;
  const idx = (name: string, arr: { id: number }[]): void => {
    arr.forEach((e, i) => { if (e.id !== i) errs.push(name + '[' + i + '].id must equal its index'); });
  };
  idx('terrains', d.terrains); idx('species', d.species); idx('moves', d.moves);
  idx('shapes', d.shapes); idx('warlords', d.warlords);
  for (const sp of d.species) {
    if (sp.types.length < 1 || sp.types.length > 2) errs.push('species ' + sp.id + ': needs 1-2 types');
    for (const t of sp.types) if (t < 0 || t >= d.typeChart.n) errs.push('species ' + sp.id + ': bad type');
    if (!d.moves[sp.move]) errs.push('species ' + sp.id + ': bad move');
  }
  for (const m of d.moves) {
    if (!d.shapes[m.shape]) errs.push('move ' + m.id + ': bad shape');
    if (m.type < 0 || m.type >= d.typeChart.n) errs.push('move ' + m.id + ': bad type');
  }
  if (d.typeChart.code.length !== d.typeChart.n * d.typeChart.n) errs.push('typeChart size mismatch');
  if (d.typeChart.dualCombine.length !== 16 || d.typeChart.codeMult.length < 7) errs.push('typeChart combine/mult tables missing');
  if (!d.tables || !d.tables.flankTables || d.tables.flankTables.length < 4) errs.push('tables.flankTables missing');
  const m = setup.map;
  if (m.cells.length !== m.w * m.h) errs.push('map cells length != w*h');
  for (const c of m.cells) if (!d.terrains[c.t]) { errs.push('map: unknown terrain ' + c.t); break; }
  if (setup.rules.turnOrder.length < 2) errs.push('rules.turnOrder needs >=2 sides');
  const seen: Record<string, boolean> = {};
  const ids: Record<number, boolean> = {};
  for (const u of setup.units) {
    if (!d.species[u.species]) errs.push('unit ' + u.id + ': bad species');
    if (u.level === undefined && u.link !== undefined && !(Number.isInteger(u.link) && u.link >= 1 && u.link <= 100)) errs.push('unit ' + u.id + ': link must be 1..100');
    if (u.grade !== undefined && !(Number.isInteger(u.grade) && u.grade >= 0 && u.grade <= 4)) errs.push('unit ' + u.id + ': grade must be 0..4');
    if (u.bonus && u.bonus.some((b) => !(Number.isInteger(b) && b >= 0 && b <= 31))) errs.push('unit ' + u.id + ': bonus must be 0..31');
    if (u.stages && u.stages.some((b) => !(Number.isInteger(b) && b >= 0 && b <= 8))) errs.push('unit ' + u.id + ': stages must be 0..8');
    if (u.x < 0 || u.y < 0 || u.x >= m.w || u.y >= m.h) errs.push('unit ' + u.id + ': out of bounds');
    if (setup.rules.turnOrder.indexOf(u.side) < 0) errs.push('unit ' + u.id + ': side not in turnOrder');
    const k = u.x + ',' + u.y;
    if (seen[k]) errs.push('unit ' + u.id + ': cell occupied');
    seen[k] = true;
    if (ids[u.id]) errs.push('duplicate unit id ' + u.id);
    ids[u.id] = true;
  }
  return errs;
}

export function newBattle(setup: Setup, seed: number, deps: Deps = {}): BattleState {
  const errs = checkSetup(setup);
  if (errs.length) throw new Error('bad setup: ' + errs.join('; '));
  const algo = deps.rng || defaultRng;
  const units: Unit[] = setup.units.map((u) => {
    const bonus: [number, number, number, number] = u.bonus ? [u.bonus[0], u.bonus[1], u.bonus[2], u.bonus[3]] : [0, 0, 0, 0];
    const link = u.link === undefined || u.level !== undefined ? 100 : u.link,   /* LEVEL RULES: Link is the neutral constant, never read */ grade = u.grade === undefined ? DEFAULT_GRADE : u.grade;
    const unit: Unit = {
      id: u.id, side: u.side, species: u.species, warlord: u.warlord,
      x: u.x, y: u.y, dir: u.dir === undefined ? 0 : u.dir,
      hp: 0, maxHp: 0, link, grade, bonus,
      stages: u.stages ? [u.stages[0], u.stages[1], u.stages[2]] : [4, 4, 4],
      item: u.item === undefined ? -1 : u.item,
      ...(u.ability !== undefined ? { ability: u.ability } : {}),
      hasMoved: false, hasActed: false, status: u.status === undefined ? 0 : u.status,
      cellsMoved: 0, critLevel: 0, accStage: 4, moveMod: 0, counter: 0, usedOneShot: false, statusCount: u.statusCount === undefined ? 0 : u.statusCount, relations: [],
    };
    if (setup.rules.levels) {   // level rules (levels.ts): level HP, Link / grade play no part
      const cfg = resolveLevelsConfig(setup.rules.levelsConfig);
      unit.level = clampLevel(cfg, u.level);
      unit.maxHp = levelStats(designOf(setup.data, u.species), unit.level, unit.bonus).hp;
      unit.moves = resolveSlots(setup.data, u.moves, setup.data.species[u.species].move);   // slice E1: up to 4 known moves, never empty
      unit.moveId = unit.moves.find((m) => m !== null) as number;   // active move = the first slot
      if (u.gender) unit.gender = u.gender;
      const ps = passiveOfWarrior(setup.data.passives, u.warlord);   // warrior passives (passives.ts): Vigor max HP, Swift Start Speed +1
      if (ps === 'vigor') unit.maxHp = vigorHp(unit.maxHp);
      if (ps === 'swift_start') unit.stg = { spe: PASSIVE_VALUES.swiftStartStages };
    } else unit.maxHp = hpStat(statInput(setup.data, unit, 'hp'));
    unit.hp = u.hp === undefined ? unit.maxHp : u.hp;
    return unit;
  });
  const s: BattleState = {
    data: setup.data, map: setup.map, rules: { ...setup.rules, turnOrder: setup.rules.turnOrder.slice() },
    turn: 1, phase: 1, orderIdx: 0, side: setup.rules.turnOrder[0], units,
    rngState: algo.init(seed), over: false, winner: -1,
    ...(setup.battleConfig !== undefined ? { battleConfig: setup.battleConfig } : {}), ...(setup.progress !== undefined ? { progress: setup.progress } : {}),
    ...(setup.noTreasure ? { noTreasure: true } : {}), ...(setup.playerSide !== undefined ? { playerSide: setup.playerSide } : {}), ...(setup.nodeWave ? { nodeWave: true } : {}),
    ...(setup.seen?.length ? { seen: setup.seen.slice() } : {}),
  };
  initGimmicks(s, setup, streamOf(algo, s.rngState));     // live objects, per-battle exclusion draws (gimmicks.ts); no-op without gimmick data
  checkAnnihilation(s, () => {});
  if (s.rules.abilities !== false) {
    // The first army's turn starts now: auras register, turn-start heals run (the events are not reported from newBattle).
    const rng = streamOf(algo, s.rngState);
    onTurnStart(s, s.side, rng, () => {});
    recompute(s, rng);
  }
  if (s.rules.levels) moveInit(s);   // base Move from the pooled CURRENT Speed (movebattle.ts, design choice); after the ability stages are in
  return s;
}

function cloneUnit(u: Unit): Unit {
  const c = { ...u };
  if (u.relations) c.relations = u.relations.map((r) => ({ ...r }));
  if (u.skillCounters) c.skillCounters = u.skillCounters.map((k) => ({ ...k }));
  if (u.gimmickSlots) c.gimmickSlots = u.gimmickSlots.map((k) => ({ ...k }));
  if (u.srcGrant) c.srcGrant = { ...u.srcGrant };
  if (u.srcStg) c.srcStg = { ...u.srcStg };
  if (u.stg) c.stg = { ...u.stg };            // level rules (slice T2): stages and move slots are per state, never shared between clones
  if (u.moves) c.moves = u.moves.slice();
  if (u.charging) c.charging = { ...u.charging };
  if (u.prot) c.prot = { ...u.prot, ...(u.prot.punish ? { punish: [u.prot.punish[0], u.prot.punish[1]] as [number, number] } : {}) };
  if (u.guard) c.guard = { ...u.guard, mult: [u.guard.mult[0], u.guard.mult[1]] };
  if (u.fxCell !== undefined) c.fxCell = u.fxCell;
  if (u.locks) c.locks = u.locks.map((l) => ({ ...l }));
  if (u.trap) c.trap = { ...u.trap, fraction: [u.trap.fraction[0], u.trap.fraction[1]] };
  if (u.roots) c.roots = u.roots.map((r) => ({ ...r, ...(r.fraction ? { fraction: [r.fraction[0], r.fraction[1]] as [number, number] } : {}) }));
  if (u.regen) c.regen = { ...u.regen, fraction: [u.regen.fraction[0], u.regen.fraction[1]] };   // fxmore.ts: the end-of-phase tick counts regen.turns down IN PLACE; a shared object leaked into the caller's state (fuzz seeds 241, 366, 500, 664, 835)
  if (u.yawn) c.yawn = { ...u.yawn };
  if (u.meFirst) c.meFirst = { ...u.meFirst };
  if (u.bide) c.bide = { ...u.bide };   // lingering.ts: mutated in place
  if (u.seed) c.seed = { ...u.seed, fraction: [u.seed.fraction[0], u.seed.fraction[1]] };
  if (u.cursed) c.cursed = { ...u.cursed, fraction: [u.cursed.fraction[0], u.cursed.fraction[1]] };
  if (u.attract) c.attract = { ...u.attract };
  if (u.movePend) c.movePend = { ...u.movePend };   // movebattle.ts: a pending Move decrease
  c.bonus = [u.bonus[0], u.bonus[1], u.bonus[2], u.bonus[3]]; c.stages = [u.stages[0], u.stages[1], u.stages[2]];
  return c;
}

export function cloneState(s: BattleState): BattleState {
  return {
    ...s,
    rules: { ...s.rules, turnOrder: s.rules.turnOrder.slice() },
    units: s.units.map(cloneUnit),
    rngState: s.rngState.slice(),
    ...(s.zone ? { zone: { ...s.zone } } : {}),
    ...(s.away ? { away: s.away.map((a) => ({ ...a, unit: cloneUnit(a.unit), origin: { ...a.origin }, ...(a.carried ? { carried: cloneUnit(a.carried), carriedFrom: { ...(a.carriedFrom as Pos) } } : {}) })) } : {}),
    ...(s.fusion ? { fusion: { ...s.fusion } } : {}),
    ...(s.magicRoom ? { magicRoom: { ...s.magicRoom } } : {}),
    ...(s.trickRoom ? { trickRoom: { ...s.trickRoom } } : {}),
    ...(s.sideBuffs ? { sideBuffs: s.sideBuffs.map((b) => ({ ...b, units: b.units.map((x) => ({ ...x })) })) } : {}),
    ...(s.cellFx ? { cellFx: Object.fromEntries(Object.entries(s.cellFx).map(([k, v]) => [k, v.map((l) => ({ ...l }))])), nextLayerId: s.nextLayerId } : (s.nextLayerId !== undefined ? { nextLayerId: s.nextLayerId } : {})),
    ...(s.screens ? { screens: s.screens.map((x) => ({ ...x, reduction: [x.reduction[0], x.reduction[1]] as [number, number] })) } : {}),
    ...(s.seen ? { seen: s.seen.slice() } : {}),
    ...(s.spoils ? { spoils: Object.fromEntries(Object.entries(s.spoils).map(([k, v]) => [k, { items: v.items.slice(), gold: v.gold }])) } : {}),
    ...cloneGimmickState(s),    // own cells array + copied objects when the gimmick rules are live (gimmicks.ts)
  };
}

// ---------- validation ----------

const bad = (reason: string): ValidateResult => ({ ok: false, reason });
const OK: ValidateResult = { ok: true };
const isInt = (n: unknown): boolean => typeof n === 'number' && Math.floor(n) === n;

export function validate(s: BattleState, a: Action): ValidateResult {
  if (s.over) return bad('game_over');
  if (!a || typeof a !== 'object') return bad('bad_action');
  if (a.type === 'endTurn' || a.type === 'surrender') return OK;
  if (a.type !== 'move' && a.type !== 'attack' && a.type !== 'wait' && a.type !== 'skill' && a.type !== 'item') return bad('bad_action');
  const u = unitById(s, a.unit);
  if (!u) return bad('unknown_unit');
  if (u.side !== s.side) return bad('wrong_turn');
  if (u.hasActed && !(a.type === 'move' && u.afterMove && !u.hasMoved)) return bad('already_acted');   // DESIGN priority (reposition.ts): the move after a priority attack
  if (!canCommand(s, u) && !(a.type === 'attack' && sleepTalkOk(s, u, a.moveSlot))) return bad('cannot_act');   // asleep / frozen / paralysed; Sleep Talk (9.60) is the one move an asleep unit may use
  if ((a.type === 'wait' || a.type === 'move') && mustAttackFirst(s, u, canAttackNow(s))) return bad('provoked');   // DESIGN Provoked (lingering.ts, 9.62): attack first
  if (a.type === 'wait') return u.charging ? bad('charging') : OK;   // DESIGN `charge`: a charging unit must release its move
  // Warrior Skill: before the attack, before or after the move; availability as in the original game
  if (a.type === 'skill') return canUseSkill(s, u) ? OK : bad('skill_unavailable');
  // Item command: the unit's own held item, usable per
  if (a.type === 'item') return canUseItem(s, u) ? OK : bad('item_unavailable');
  if (a.type === 'move') {
    if (u.hasMoved) return bad('already_moved');
    // Can-move test: Trap / Switch 86 holds, skill 16 (skill effect 18), ability 87 (movement.ts canMove) [C]
    if (!canMove(s, u)) return bad('cannot_move');
    if (!a.to || !isInt(a.to.x) || !isInt(a.to.y)) return bad('bad_action');
    if (a.to.x === u.x && a.to.y === u.y) return bad('no_movement');
    const cells = u.hasActed ? afterMoveCells(s, u) : reachableCells(s, u.id);
    for (const c of cells) if (c.x === a.to.x && c.y === a.to.y) return OK;
    return bad('out_of_range');
  }
  // Attack (slice E1: with a moveSlot the checks run for that move)
  if (u.charging) {   // DESIGN `charge`: locked to the charged move (any facing, no target needed); a different slot is refused
    if (a.moveSlot !== undefined && slotMoveIdIn(s, u, a.moveSlot) !== u.charging.move) return bad('charging');
    return withMoveId(u, u.charging.move, () => validateAttack(s, a, u));
  }
  if (a.moveSlot !== undefined) {
    const id = s.rules.levels ? slotMoveIdIn(s, u, a.moveSlot) : undefined;   // Struggle (locks.ts struggleSlot) is a virtual slot
    if (id === undefined) return bad('bad_move');
    if (moveLockReason(s, u, id)) return bad('move_locked');   // DESIGN locks (locks.ts)
    return withMoveId(u, id, () => validateAttack(s, a, u));
  }
  return validateAttack(s, a, u);
}

/** Sleep Talk (design choice 9.60): an asleep unit (not frozen / paralysed-stuck) may attack, but only with a `proxy known` move. */
export function sleepTalkOk(s: BattleState, u: Unit, slot: number | undefined): boolean {
  if (!s.rules.levels || u.status !== 2 || u.cantAct || slot === undefined) return false;
  const id = slotMoveId(u, slot); const m = id === undefined ? undefined : s.data.moves[id];
  return !!m && !!m.fx && !!m.fx.proxy && m.fx.proxy.mode === 'known';
}

/** Can `u` hit something from where it stands with any move it knows, in any facing? (Provoked, 9.62) */
export const canAttackNow = (s: BattleState) => (u: Unit): boolean => !!u.moves && u.moves.some((m, slot) => m !== null && s.data.moves[m] && s.data.moves[m].power > 0 && withMoveId(u, m, () => ([0, 1, 2, 3] as Dir[]).some((d) => hasEnemyIn(s, u, targetsFrom(s, u, u.x, u.y, d)))) && slot >= 0);

function validateAttack(s: BattleState, a: Extract<Action, { type: 'attack' }>, u: Unit): ValidateResult {
  if (a.dir !== 0 && a.dir !== 1 && a.dir !== 2 && a.dir !== 3) return bad('bad_dir');
  if (!chargeAllowed(s, u, u.x, u.y, a.dir)) return bad('landing_blocked');   // charge move: landing cell unreachable
  const hits = targetsFrom(s, u, u.x, u.y, a.dir);
  if (a.target) {
    if (!isInt(a.target.x) || !isInt(a.target.y)) return bad('bad_action');
    let found = false;
    for (const id of hits) {
      const t = unitById(s, id) as Unit;
      if (t.x === a.target.x && t.y === a.target.y) found = true;
    }
    if (!found) return bad('bad_target');
  } else if (!u.charging && !chargeCommitsEmpty(s, u) && !hasEnemyIn(s, u, hits) && !hasAllyForSwap(s, u, hits) && objectTargetsFrom(s, u, u.x, u.y, a.dir).length === 0 && !s.rules.allowEmptyAttack && !needsNoTarget(s, u)) {
    return bad('no_target');
  }
  return OK;
}

// All legal actions for the side to move (deterministic order). Empty when the battle is over.
export function legalActions(s: BattleState): Action[] {
  const out: Action[] = [];
  if (s.over) return out;
  for (const u of s.units) {
    if (u.side !== s.side || !canCommand(s, u)) continue;
    if (u.hasActed) {   // DESIGN priority (reposition.ts): after a priority attack the unit may still move up to `afterMove` cells
      if (u.afterMove && !u.hasMoved && canMove(s, u)) for (const c of afterMoveCells(s, u)) if (c.x !== u.x || c.y !== u.y) out.push({ type: 'move', unit: u.id, to: { x: c.x, y: c.y } });
      continue;
    }
    if (canUseSkill(s, u)) out.push({ type: 'skill', unit: u.id });
    if (canUseItem(s, u)) out.push({ type: 'item', unit: u.id });
    const forced = mustAttackFirst(s, u, canAttackNow(s));   // Provoked (9.62): attack before moving
    if (!forced && !u.hasMoved && canMove(s, u)) {
      for (const c of reachableCells(s, u.id)) {
        if (c.x !== u.x || c.y !== u.y) out.push({ type: 'move', unit: u.id, to: { x: c.x, y: c.y } });
      }
    }
    const attacks = (slot?: number): void => {
      const tag = slot === undefined ? {} : { moveSlot: slot };
      if (u.charging && unitMoveId(s, u) !== u.charging.move) return;   // DESIGN `charge`: only the charged move
      if (s.rules.allowEmptyAttack) {
        for (let d = 0; d < 4; d++) if (chargeAllowed(s, u, u.x, u.y, d as Dir)) out.push({ type: 'attack', unit: u.id, dir: d as Dir, ...tag });
      } else {
        for (const o of attackTargets(s, u.id)) out.push({ type: 'attack', unit: u.id, dir: o.dir, ...tag });
      }
    };
    if (s.rules.levels && u.moves) for (const c of choosableSlots(s, u)) withMoveId(u, c.id, () => attacks(c.slot));   // slice E1: each known move with its own shape / targets
    else attacks();
    if (!u.charging && !forced) out.push({ type: 'wait', unit: u.id });
  }
  out.push({ type: 'endTurn' });
  return out;
}

// ---------- reducer ----------

function checkAnnihilation(s: BattleState, emit: (e: BattleEvent) => void): void {
  if (s.over) return;
  let alive = -1, count = 0;
  for (const side of s.rules.turnOrder) {
    if (s.units.some((u) => u.side === side) || sideHasAway(s, side)) { alive = side; count++; }   // DESIGN away (away.ts, Q12): the battle waits for a unit that is away
  }
  if (count <= 1) {
    s.over = true; s.winner = count === 1 ? alive : -1;
    emit({ type: 'battleEnd', winner: s.winner, reason: 'annihilation' });
  }
}

/**
 * Explode 0x53 (victim list, executor; ROM_AUDIT 11): when the unit holding it is defeated it hits the units on its 8 neighbour cells whose
 * Height difference is within 3 (not the +0xC unit; allies and enemies alike) with power = the Tokusei param (100). [G] The ROM runs the resolver with the exploder as attacker and
 * The pseudo move 0x8F; core uses the object-hit formula `objectDamage` (the same pseudo move, averaged attacker stats) with the Normal type. A unit knocked out by it is removed
 * And joins `kills` (its own Explode then chains).
 */
function explodeOnDefeat(s: BattleState, k: Unit, kills: Unit[], rng: Rng, emit: (e: BattleEvent) => void): void {
  if (abilityOf(s.data, k) !== AB.EXPLODE) return;
  const power = s.data.tokusei?.[AB.EXPLODE]?.param ?? 100;
  emit({ type: 'ability', unit: k.id, ability: AB.EXPLODE, effect: 'explode' });
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (dx === 0 && dy === 0) continue;
    const w = unitAt(s, k.x + dx, k.y + dy);
    if (!w || w.hp <= 0 || w.noStatusKill || !heightWithin3(s, { ...k } as Unit, w)) continue;
    const r = objectDamage(s.data, s.units, w, 0, power, rng);
    w.hp -= r.damage;
    emit({ type: 'damaged', unit: k.id, target: w.id, damage: r.damage, hit: r.hit, crit: false, effectiveness: r.effectiveness });
    if (w.hp <= 0 && s.units.includes(w)) { s.units = s.units.filter((x) => x.id !== w.id); emit({ type: 'ko', unit: w.id }); kills.push(w); explodeOnDefeat(s, w, kills, rng, emit); }
  }
}

/**
 * Shield 0x65 (ROM_AUDIT 13): a move of category 2 or 5 from a non-Mold-Breaker attacker is stopped (a miss) for a defender when, walking the move's
 * Cells in range-table order, a Shield ally of the defender (not the defender, not the +0xC unit, not held) stands on a cell BEFORE the defender's cell; the last such unit counts.
 */
function shieldProtects(s: BattleState, u: Unit, t: Unit, mv: import('./types.ts').MoveDef, dir: Dir): Unit | undefined {
  if (mv.category !== 2 && mv.category !== 5) return undefined;
  if (isMoldBreaker(abilityOf(s.data, u))) return undefined;
  let shield: Unit | undefined;
  for (const c of moveCandidateCells(s, u, u.x, u.y, dir)) {
    if (c.x === t.x && c.y === t.y) return shield;
    const g = unitAt(s, c.x, c.y);
    if (g && g.id !== t.id && g.side === t.side && abilityOf(s.data, g) === AB.SHIELD && !g.noStatusKill && !unitHeldFlag(s, g)) shield = g;
  }
  return undefined;
}

export function step(state: BattleState, action: Action, deps: Deps = {}): StepResult {
  const v = validate(state, action);
  if (!v.ok) throw new Error('illegal action (' + v.reason + '): ' + JSON.stringify(action));
  const algo = deps.rng || defaultRng;
  const hooks = deps.hooks;
  const s = cloneState(state);
  const events: BattleEvent[] = [];
  const emit = (e: BattleEvent): void => { events.push(e); if (hooks && hooks.onEvent) hooks.onEvent(s, e); };

  setItemChoices(action.choices);   // the item menus' answers (gimmicks.ts giveItem)
  const abilitiesOn = s.rules.abilities !== false;
  const rng = streamOf(algo, s.rngState);
  const abEmit = (e: Extract<BattleEvent, { type: 'ability' }>): void => emit(e);
  const rec = (): void => {
    if (abilitiesOn) recompute(s, rng, (u, ability, effect, amount) => emit({ type: 'ability', unit: u.id, ability, effect, ...(amount !== undefined ? { amount } : {}) }), emit);
  };

  // 9.26 helpers (design move effect kinds, levels only)
  /** Gen V multi-hit count: min == max fixed; 2..5 = 2 / 3 hits 35 % each, 4 / 5 hits 15 % each; any other range uniform. One draw when min < max. */
  const rollHits = (min: number, max: number): number => {
    if (min >= max) return min;
    if (min === 2 && max === 5) { const r = randInt(rng, 100); return r < 35 ? 2 : r < 70 ? 3 : r < 85 ? 4 : 5; }
    return min + randInt(rng, max - min + 1);
  };
  /** Healing move: floor(max HP x fraction), at least 1, capped at the missing HP; `amount` 0 = already full. */
  const healUser = (u: Unit, move: number, f: [number, number]): void => {
    if (healBlocked(u)) return;   // DESIGN Heal Block (locks.ts)
    const amt = Math.max(0, Math.min(u.maxHp - u.hp, Math.max(1, Math.floor((u.maxHp * f[0]) / f[1]))));
    u.hp += amt;
    emit({ type: 'healed', unit: u.id, move, amount: amt, hp: u.hp });
  };
  /** One-hit KO on one enemy (Gen V): fails with no roll when the target's level is higher; else accuracy 30 + (user level - target level), one draw; a type immunity has no effect; the target loses all its HP (Sturdy leaves 1). true = it will be knocked out. */
  const ohko = (u: Unit, t: Unit, mv: import('./types.ts').MoveDef, move: number): boolean => {
    const lu = u.level ?? 1, lt = t.level ?? 1;
    if (lt > lu) { emit({ type: 'ohko', unit: u.id, target: t.id, move, result: 'failed' }); return false; }
    if (typeEffectiveness(s.data, mv.type, s.data.species[t.species].types) === 0) { emit({ type: 'ohko', unit: u.id, target: t.id, move, result: 'noEffect' }); return false; }
    if (randInt(rng, 100) >= Math.min(100, 30 + lu - lt)) { emit({ type: 'ohko', unit: u.id, target: t.id, move, result: 'missed' }); return false; }
    const ab = buildDamageCtx(s, u, t, mv).ab;
    const dmg = ab ? sturdyDamage(ab, t, t.hp) : t.hp;
    const lost = Math.min(dmg, t.hp);
    t.hp -= lost;
    emit({ type: 'damaged', unit: u.id, target: t.id, damage: lost, hit: true, crit: false, effectiveness: 100 });
    emit({ type: 'ohko', unit: u.id, target: t.id, move, result: 'ko' });
    return t.hp <= 0;
  };

  // The attack action; also used by the confusion hop (status.ts). Sets hasActed.
  const performAttack = (u: Unit, dir: Dir, deferEnd = false): void => {
    if (u.charging) u.moveId = u.charging.move;   // DESIGN `charge`: the release always uses the charged move
    if (s.rules.levels && s.units.some((z) => z.meFirst)) {   // DESIGN Me First (lingering.ts, 9.63): a faster shielded unit hits `u` first with the move `u` is about to use, at x1.5
      const planned = unitMoveId(s, u);
      for (const { z } of meFirstReactors(s, u, planned, emit)) {
        let rd = -1;
        for (let d = 0; d < 4 && rd < 0; d++) if (withMoveId(z, planned, () => targetsFrom(s, z, z.x, z.y, d as Dir).indexOf(u.id) >= 0)) rd = d;
        if (rd < 0) { emit({ type: 'moveFailed', unit: z.id, move: planned, reason: 'no_target' }); continue; }
        emit({ type: 'meFirstUsed', unit: z.id, target: u.id, move: planned });
        const keep = { a: z.hasActed, m: z.hasMoved, d: z.dir, id: z.moveId, h: z.helped, am: z.afterMove };
        z.moveId = planned; z.helped = [3, 2];
        performAttack(z, rd as Dir, true);
        const zz = unitById(s, z.id);
        if (zz) { zz.hasActed = keep.a; zz.hasMoved = keep.m; zz.dir = keep.d; zz.moveId = keep.id; delete zz.helped; if (keep.h) zz.helped = keep.h; if (keep.am === undefined) delete zz.afterMove; else zz.afterMove = keep.am; }
        if (!unitById(s, u.id) || u.hp <= 0) { rec(); if (!deferEnd) checkEnd(); return; }   // the attacker fell before it could act
      }
    }
    if (s.rules.levels) {   // DESIGN `proxy` (lingering.ts, 9.60): Metronome / Sleep Talk use another move
      const bm = s.data.moves[unitMoveId(s, u)];
      if (bm && bm.fx && bm.fx.proxy) {
        const pick = chooseProxy(s, u, bm, rng);
        if (pick < 0) { u.dir = dir; u.hasActed = true; u.hasMoved = true; emit({ type: 'moveFailed', unit: u.id, move: bm.id, reason: 'no_move' }); if (abilitiesOn && unitById(s, u.id)) onUnitTurnEnd(s, u, false, emit); skillActionEnd(s, u, emit); rec(); if (!deferEnd) checkEnd(); return; }   // the action still ends: terrain heals run
        emit({ type: 'moveChosen', unit: u.id, from: bm.id, move: pick }); u.moveId = pick;
      }
    }
    const mvId = unitMoveId(s, u);
    const mv = s.data.moves[mvId];
    const hadMoved = u.hasMoved;
    u.dir = dir; u.hasActed = true; u.hasMoved = true;
    if (s.rules.levels && s.units.some((z) => z.roots)) rootsOnAttack(s, u, mv, targetsFrom(s, u, u.x, u.y, dir), emit);   // DESIGN `root` (roots.ts): any attack action but the same rooting move aimed at the same target lets go
    if (s.rules.levels && mvId !== s.data.struggleId) {   // Struggle is no move of the unit: it is not 'last used' (Encore / Disable / Torment / Copycat / Last Resort never see it)
      const prevLast = u.lastMove;
      if (!s.data.moves[mvId]?.fx?.proxy) s.lastUsed = mvId;   // Copycat (9.62): battle-wide last move (Metronome / Sleep Talk / Copycat record the move they called, not themselves)
      if (!(u.usedMoves ?? []).includes(mvId)) u.usedMoves = [...(u.usedMoves ?? []), mvId];   // DESIGN Last Resort (locks.ts): which moves this unit has used this battle
      u.lastMove = mvId;   // DESIGN locks (locks.ts): Encore / Disable / Torment read the last move used
      const pbFx = s.data.moves[mvId]?.fx?.powerBy; if (pbFx && pbFx.by === 'fusion' && pbFx.group) (s.fusion ??= {})[pbFx.group] = s.turn;   // Fusion Bolt / Flare: remember the round of use
      if (s.data.moves[mvId]?.fx?.powerBy?.by === 'chain') u.chain = prevLast === mvId ? (u.chain ?? 0) + 1 : 1;   // DESIGN `power_by chain` (Echoed Voice / Rollout): consecutive uses of the same move (9.57)
    }
    // DESIGN Pursuit (pursuit.ts): the move sets a stance INSTEAD of attacking, unless this call is the stance's own strike
    if (s.rules.levels && mv.fx && mv.fx.pursuit && u.pursuitStrike === undefined) {
      setStance(u, mvId, emit);
      if (abilitiesOn) onUnitTurnEnd(s, u, false, emit);
      skillActionEnd(s, u, emit);
      rec();
      if (!deferEnd) checkEnd();
      return;
    }
    // DESIGN `away` (away.ts, type A two-turn moves): the use turn leaves the board with the nearest enemy of the shape as the target; the strike is made by the unit's next phase start (status.ts startPhase)
    if (s.rules.levels && mv.fx && mv.fx.away && !u.awayStrike) {
      const r = startAway(s, u, mv, dir, emit);
      if (r !== 'left') emit({ type: 'moveFailed', unit: u.id, move: mvId, reason: r === 'immune' ? 'immune' : 'no_target' });
      if (abilitiesOn) onUnitTurnEnd(s, u, false, emit);
      skillActionEnd(s, u, emit);
      rec();
      if (!deferEnd) checkEnd();
      return;
    }
    // DESIGN `charge` (fxstate.ts): turn 1 spends the action charging (no strike, no `attacked` scene); turn 2 releases (`chargedHit`); a sun-skip move in harsh sunlight strikes at once
    if (s.rules.levels && mv.fx && mv.fx.charge) {
      if (willCharge(s, u, mv)) {
        startCharge(u, mv, dir, emit);
        { const cs = mv.fx.charge.stage; if (cs) { const c = changeStage(u, cs.stat, cs.stages); emit({ type: 'statChange', unit: u.id, by: u.id, move: mvId, stat: c.stat, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after }); } }   // Skull Bash: +1 Def when the charge starts
        if (abilitiesOn) onUnitTurnEnd(s, u, false, emit);
        skillActionEnd(s, u, emit);
        rec();
        if (!deferEnd) checkEnd();
        return;
      }
      const released = !!u.charging;
      delete u.charging;
      emit({ type: 'chargedHit', unit: u.id, move: mvId, instant: !released });
    }
    // Charge moves: the landing cell (before the strikes). Only Volt Switch can move another unit (its partner).
    const sw = mv.movement === 0 ? voltSwitch(s, u, dir) : null;
    const land = mv.movement === 0 ? (sw ? sw.land : chargeLanding(s, u, u.x, u.y, dir)) : undefined;
    const home = { x: u.x, y: u.y };
    // DESIGN `dash` (before the hit): the user slides to the cell the shape is made from; the arrival effects (traps, water, ice) run at the action end like a charge landing
    const org = attackOrigin(s, u, u.x, u.y, dir);
    if (org.x !== u.x || org.y !== u.y) { u.x = org.x; u.y = org.y; emit({ type: 'dashed', unit: u.id, move: mvId, from: home, to: { ...org }, phase: 'before' }); }
    emit({ type: 'attacked', unit: u.id, dir: dir, move: mvId, ...(land !== undefined ? { land } : {}) });
    // DESIGN `first_attack` (Fake Out): works only on the user's first attack of the battle; any later use fails after its scene. A damaging move marks the unit as having attacked (status moves do not).
    if (s.rules.levels) {
      const spent = !!(mv.fx && mv.fx.firstAttack && u.attacked);
      if (mv.power > 0) u.attacked = true;
      if (spent) {
        emit({ type: 'moveFailed', unit: u.id, move: mvId, reason: 'not_first' });
        if (abilitiesOn) onUnitTurnEnd(s, u, false, emit);
        skillActionEnd(s, u, emit);
        rec();
        if (!deferEnd) checkEnd();
        return;
      }
    }
    // DESIGN `sucker` (Sucker Punch, 9.50): fails unless a target in the shape has not acted yet this round and knows a damaging move (Gen V: the target is about to attack)
    if (s.rules.levels && mv.fx && mv.fx.sucker && !targetsFrom(s, u, u.x, u.y, dir).some((id) => { const t = unitById(s, id); return !!t && t.side !== u.side && suckerTarget(s, t); })) {
      emit({ type: 'moveFailed', unit: u.id, move: mvId, reason: 'not_attacking' });
      if (abilitiesOn) onUnitTurnEnd(s, u, false, emit);
      skillActionEnd(s, u, emit);
      rec();
      if (!deferEnd) checkEnd();
      return;
    }
    if (mvId === MOVE_TELEPORT) {
      const to = applyTeleport(s, u, rng);   // DESIGN: a random open cell anywhere on the battlefield that the unit may stand on (teleport.ts); the hold of a trapper is broken like any displacement
      if (to) { if (u.trap) releaseTrap(u, 'displaced', emit); emit({ type: 'teleported', unit: u.id, from: home, to }); }
      else emit({ type: 'moveFailed', unit: u.id, move: mvId, reason: 'no_room' });
    }
    // Gimmick objects in the move's stage-1 cells react first (trees / rocks / ice destroyed, gimmick 25), before the hit marks are built
    // LEVEL RULES stat-stage move (slice T2): no damage. 'user' = the user's own stages, no roll; 'enemy' = every enemy in the shape, an accuracy roll each (hitChance), then the chance roll when < 100.
    // 9.26: a power-0 move with `fx` (ailment / heal / one-hit KO) takes the same no-damage path: heal = the user, once; ailment = per enemy after the accuracy roll (and the stat roll, when the move also has one); ohko = own accuracy rule.
    const harmsT = (t: Unit): boolean => t.id !== u.id && (t.side !== u.side || s.rules.friendlyFire);   // 9.71: an enemy, or (friendly fire on) an ally in the shape: Mist / Snatch / Substitute guard against it too
    const ghostCurse = s.rules.levels && !!mv.fx && !!mv.fx.linger && mv.fx.linger.effect === 'curse' && isGhost(s, u);   // DESIGN Curse (9.57): a Ghost user curses the target instead of its stat changes
    const stageMove = s.rules.levels && mv.stageEffect && !ghostCurse && !stockFull(u, mv) ? mv.stageEffect : null;
    const stageAll = stageMove ? (mv.stageList ?? [stageMove]) : [];   // DESIGN multi-stat (fxmore.ts): every stat entry of the move, one accuracy / chance roll for all
    const enemyStage = stageAll.find((e) => e.target === 'enemy');
    const fxMove = s.rules.levels && mv.power === 0 && mv.fx ? mv.fx : null;
    const koTargets: number[] = [];
    const fxOnce = { copied: false };
    if (stageMove || fxMove) {
      const change = (t: Unit, who: 'user' | 'enemy'): void => {
        for (const se of stageAll) {
          if (se.target !== who) continue;
          if (se.stages < 0 && harmsT(t) && s.rules.levels && statsScreened(s, t)) { emit({ type: 'statusBlocked', unit: t.id, status: 0, by: u.id, reason: 'mist' }); continue; }   // Mist (guard.ts)
          const rt = se.stages < 0 && harmsT(t) && t.snatch && !u.snatch && s.rules.levels ? u : t;   // Snatch (9.62): an enemy stat drop goes back to the applier
          if (rt !== t) emit({ type: 'snatchReflected', unit: t.id, to: u.id, what: 'stat' });
          const c = changeStage(rt, se.stat, se.stages);
          emit({ type: 'statChange', unit: rt.id, by: u.id, move: mvId, stat: c.stat, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after });
        }
      };
      const shapeIds = fxMove && fxHasMore(fxMove) ? targetsFrom(s, u, u.x, u.y, dir) : [];
      if (fxMove && fxMove.heal) healUser(u, mvId, fxMove.healWeather ? weatherHeal(s, fxMove.heal) : fxMove.heal);
      if (fxMove && fxMove.zone) startZone(s, u, mv, emit);   // DESIGN weather zone (fxstate.ts): a power-0 move sets it, no accuracy roll
      if (stageAll.some((e) => e.target === 'user')) change(u, 'user');
      if (s.rules.levels && s.units.some((z) => z.snatch)) snatchMirror(s, u, mv, stageAll, emit);   // Snatch (lingering.ts, 9.62): a buff or heal nearby also lands on the shielded unit
      if (fxMove && fxHasMore(fxMove)) userSideFx(s, u, mv, shapeIds, rng, emit, fxOnce);   // DESIGN wave 1 (fxmore.ts): self stage ops, random stat, cure, Rest, party heal, regen, Perish Song
      if (fxMove && hasCellFx(fxMove)) useCellMove(s, u, mv, dir, attackCells(s, u, u.x, u.y, dir), true, emit);   // DESIGN cell effects (cellfx.ts): a power-0 setter marks / clears its cells, no accuracy roll
      if (fxMove && isGuardFx(fxMove)) useGuardMove(s, u, mv, rng, emit);   // DESIGN guard family (guard.ts): protect / substitute / counter / screen act on the user / its side
      if (enemyStage || (fxMove && (fxMove.ailments || fxMove.ohko || fxMove.trap || fxMove.root || fxNeedsEnemy(fxMove)))) for (const tid of targetsFrom(s, u, u.x, u.y, dir)) {
        const t = unitById(s, tid) as Unit;
        if (u.pursuitStrike !== undefined && t.id !== u.pursuitStrike) continue;   // a Pursuit strike is a reaction: only the enemy that tried to leave, never an ally (9.71)
        if (t.side === u.side && !s.rules.friendlyFire) continue;   // 9.71 friendly fire: with the switch on, a harmful status effect also reaches an ally in the shape (targetsFrom never lists the user)
        if (guardStops(s, u, t, mv, emit, true)) continue;   // DESIGN guard family: a protect stops the move, a substitute stops its effect on the unit
        if (fxMove && fxMove.ohko) { if (ohko(u, t, mv, mvId)) koTargets.push(t.id); continue; }
        if (randInt(rng, 100) + 1 > hitChance(u, t, mv, buildDamageCtx(s, u, t, mv)).pct) { emit({ type: 'statMissed', unit: u.id, target: t.id, move: mvId }); continue; }
        if (enemyStage && (enemyStage.chance >= 100 || randInt(rng, 100) < enemyStage.chance)) change(t, 'enemy');
        if (fxMove && fxNeedsEnemy(fxMove)) enemyFx(s, u, t, mv, shapeIds, rng, emit, fxOnce);
        if (fxMove && fxMove.ailments) for (const a of fxMove.ailments) designInflict(s, u, t, a.status, a.chance, rng, emit);
        if (fxMove && fxMove.ailmentPick) designInflict(s, u, t, fxMove.ailmentPick.statuses[randInt(rng, fxMove.ailmentPick.statuses.length)], fxMove.ailmentPick.chance, rng, emit);
        if (fxMove && fxMove.trap) applyTrap(s, u, t, mv, rng, emit);
        if (fxMove && fxMove.root) applyRoot(s, u, t, mv, emit);
      }
    }
    const noDamage = !!(stageMove || fxMove);
    if (!noDamage && gimmicksOn(s)) hitObjects(s, { attacker: u, move: mv, rng, emit, dir }, moveCandidateCells(s, u, u.x, u.y, dir));
    let targets = noDamage ? koTargets : targetsFrom(s, u, u.x, u.y, dir);
    if (u.pursuitStrike !== undefined) targets = targets.filter((id) => id === u.pursuitStrike);   // Pursuit strike (pursuit.ts): only the enemy that tried to leave
    // DESIGN `aoe_mode` (9.34): 'split' divides each hit between the N units in the shape, 'random' lets one random unit of the shape (seeded rng, one draw) take the whole hit. Nothing changes (no draw, no event) for N < 2.
    const aoe = noDamage ? 'all' : aoeModeOf(s, u);
    const aoeN = targets.length, aoeAll = targets.slice();
    if (aoe !== 'all' && aoeN >= 2) {
      const chosen = aoe === 'random' ? targets[randInt(rng, aoeN)] : undefined;
      emit({ type: 'aoeResult', unit: u.id, move: mvId, mode: aoe, targets: aoeAll.slice(), ...(chosen !== undefined ? { chosen } : {}) });
      if (chosen !== undefined) targets = [chosen];
    }
    const aoeActive = aoe !== 'all' && aoeN >= 2;
    if (abilitiesOn && !noDamage) targets = applyBodyguards(s, u, targets, abEmit).targets;   // ability 60: an adjacent allied guard swaps in and takes the hit
    const bide = s.rules.levels ? bidePhase(u, mv, emit) : null;   // DESIGN Bide (lingering.ts, 9.58): store / release
    const bideStored = bide === 'release' && u.bide ? u.bide.dmg : 0;
    if (bide === 'release') { delete u.bide; emit({ type: 'bideReleased', unit: u.id, move: mvId, damage: bideStored * 2 }); }
    const dealt: { t: Unit; hit: boolean; dmg: number; eff: number; lost: number }[] = [];
    const designPushes: { t: Unit; from: Pos; to: Pos; moved: number }[] = [];   // DESIGN `push` results, events after the KO removal
    const claimed = new Set<number>();         // cells already claimed by a design push of this attack
    const pushes = new Map<number, Pos>();    // battle result +0xA30 per unit (setter), set in the damage loop, applied after it
    // DESIGN (user 2026-11-29, Gen 5 wins over the ROM): Flame Burst's splash cells are resolved after the main target and only when that target was affected (hit, not blocked)
    let splashOk = true;
    if (mv.id === FLAME_BURST && !noDamage) {
      const isSplash = (id: number): boolean => flameBurstSplash(s.data, u, unitById(s, id) as Unit, mv) !== undefined;
      targets = [...targets.filter((id) => !isSplash(id)), ...targets.filter(isSplash)];
      splashOk = false;
    }
    for (const tid of targets.slice()) {
      const t = unitById(s, tid) as Unit;
      const isSplashVictim = mv.id === FLAME_BURST && !noDamage && flameBurstSplash(s.data, u, t, mv) !== undefined;
      if (isSplashVictim && !splashOk) continue;
      if (s.rules.levels && (t.prot || t.sub) && guardStops(s, u, t, mv, emit, false)) { dealt.push({ t, hit: false, dmg: 0, eff: 100, lost: 0 }); continue; }   // DESIGN protect: the hit never lands (no accuracy roll, no damage, no effect)
      if (abilitiesOn && !noDamage) {
        const sh = shieldProtects(s, u, t, mv, dir);
        if (sh) { emit({ type: 'ability', unit: sh.id, ability: AB.SHIELD, effect: 'shield', target: t.id }); emit({ type: 'damaged', unit: u.id, target: t.id, damage: 0, hit: false, crit: false, effectiveness: 100 }); dealt.push({ t, hit: false, dmg: 0, eff: 100, lost: 0 }); continue; }
      }
      const ctx = buildDamageCtx(s, u, t, mv);
      const r = calcDamage(u, t, mv, ctx, rng);
      if (mv.id === FLAME_BURST && !isSplashVictim && r.hit && !r.blocked) splashOk = true;
      if (hooks && hooks.modifyDamage) hooks.modifyDamage(s, u, t, r);
      if (s.rules.levels && mv.fx && mv.fx.fixed) applyFixed(mv, u, t, r, rng, emit);   // DESIGN `fixed_damage` (fxmore.ts)
      if (bide && r.hit && !r.blocked && r.effectiveness > 0) { r.crit = false; r.damage = bide === 'release' ? bideStored * 2 : 0; }   // Bide: nothing while storing, double the stored damage on release
      if (aoeActive && aoe === 'split' && r.hit && !r.blocked) r.damage = splitDamage(r.damage, aoeN);
      if (s.rules.levels && r.hit && !r.blocked && r.damage > 0) {
        if (t.sub && t.sub > 0 && harmsT(t) && substituteAbsorbs(u, t, r.damage, emit)) { dealt.push({ t, hit: false, dmg: 0, eff: r.effectiveness, lost: 0 }); continue; }   // DESIGN substitute: the decoy takes it, nothing reaches the unit
        r.damage = endureClamp(t, t.hp, r.damage, emit);   // DESIGN endure: left on 1 HP
        if (mv.fx && mv.fx.noKo && r.damage >= t.hp) r.damage = Math.max(0, t.hp - 1);   // DESIGN `damage_rule no_ko` (False Swipe, 9.56): never takes the target below 1 HP
      }
      // R.attStages / r.defStages (strike reset, Unaware, ability 67, ability 68, Sacred Sword) hold for this hit only: the resolver restores the
      // Attacker's Atk stage and the defender's Def / Spd stages and grade from their entry values at its end
      const hp0 = t.hp;
      t.hp -= r.damage;
      if (t.bide && r.damage > 0 && t.side !== u.side) t.bide.dmg += r.damage;
      if (s.rules.levels && r.damage > 0 && t.side !== u.side) t.hurt = true;   // Revenge (fxmore.ts power_by user_damaged)   // Bide stores the damage it takes (lingering.ts)
      emit({ type: 'damaged', unit: u.id, target: t.id, damage: r.damage, hit: r.hit, crit: r.crit, effectiveness: r.effectiveness,
        ...(r.blocked ? { blocked: r.blocked } : {}), ...(r.strikes !== undefined && r.strikes > 1 ? { strikes: r.strikes } : {}), ...(r.hit && !r.blocked && positionBreakdown(r.trace) ? { pos: positionBreakdown(r.trace) } : {}) });
      if (r.blocked === 'immune' && r.by !== undefined) onAbsorb(s, t, r.by, abEmit);
      else if (r.blocked === 'perception' && r.by !== undefined) emit({ type: 'ability', unit: t.id, ability: r.by, effect: 'perception', target: u.id });
      else if (r.blocked === 'dodge') onDodged(s, u, t, abEmit);
      if (r.strikeArmor) emit({ type: 'ability', unit: t.id, ability: abilityOf(s.data, t), effect: 'armor', target: u.id });
      if (r.strikes !== undefined && r.strikes > 1) emit({ type: 'ability', unit: u.id, ability: abilityOf(s.data, u), effect: 'strikes', target: t.id, amount: r.strikes });
      if (r.sturdy) emit({ type: 'ability', unit: t.id, ability: AB.STURDY, effect: 'sturdy', target: u.id });
      if (r.trace && r.trace.abilityNotes) {
        for (const n of r.trace.abilityNotes) {
          if (n === 'unaware') emit({ type: 'ability', unit: t.id, ability: AB.UNAWARE, effect: 'unaware', target: u.id });
          else if (n === 'solidRock') emit({ type: 'ability', unit: t.id, ability: AB.SOLID_ROCK, effect: 'solidRock', target: u.id });
          else if (n === 'thickFat') emit({ type: 'ability', unit: t.id, ability: AB.THICK_FAT, effect: 'thickFat', target: u.id });
          else if (n === 'ability68') emit({ type: 'ability', unit: t.id, ability: AB.ABILITY_68, effect: 'ability68', target: u.id });
          else if (n.indexOf('sequence') === 0) emit({ type: 'ability', unit: u.id, ability: AB.SEQUENCE, effect: 'sequence', target: t.id, amount: parseInt(n.slice(9), 10) });
        }
      }
      // 9.26 multi-hit: the first hit above rolled accuracy; hits 2.. are sure hits (Gen V rolls accuracy once), each its own `damaged` event, stopping when the target faints
      let total = r.damage;
      if (s.rules.levels && mv.fx && mv.fx.hits && r.hit && !r.blocked && r.damage > 0 && (t.hp > 0 || (aoeActive && aoe === 'random' && aoeAll.some((id) => id !== t.id && unitById(s, id) && (unitById(s, id) as Unit).hp > 0)))) {
        const n = rollHits(mv.fx.hits.min, mv.fx.hits.max);
        let landed = 1;
        for (let i = 1; i < n && (aoeActive && aoe === 'random' ? aoeAll.some((id) => unitById(s, id) && (unitById(s, id) as Unit).hp > 0) : t.hp > 0); i++) {
          // 'random' picks again for every further hit among the shape's units still standing; every other mode keeps hitting the same unit
          let tt = t;
          if (aoeActive && aoe === 'random') {
            const alive = aoeAll.filter((id) => unitById(s, id) && (unitById(s, id) as Unit).hp > 0);
            tt = unitById(s, alive[randInt(rng, alive.length)]) as Unit;
          }
          const ctx2 = tt === t ? ctx : buildDamageCtx(s, u, tt, mv);
          const r2 = calcDamage(u, tt, mv, { ...ctx2, autoHit: true, strikes: 1, strikeIndex: i + 1 }, rng);
          if (hooks && hooks.modifyDamage) hooks.modifyDamage(s, u, tt, r2);
          if (aoeActive && aoe === 'split' && r2.hit && !r2.blocked) r2.damage = splitDamage(r2.damage, aoeN);
          if (s.rules.levels && r2.hit && !r2.blocked && r2.damage > 0) r2.damage = endureClamp(tt, tt.hp, r2.damage, emit);
          if (s.rules.levels && mv.fx && mv.fx.noKo && r2.damage >= tt.hp) r2.damage = Math.max(0, tt.hp - 1);
          const hpB = tt.hp;
          tt.hp -= r2.damage; landed++;
          if (tt === t) total += r2.damage;
          else {
            if (targets.indexOf(tt.id) < 0) targets.push(tt.id);
            const prev = dealt.find((d) => d.t === tt);
            if (prev) { prev.dmg += r2.damage; prev.lost += Math.max(0, Math.min(r2.damage, hpB)); } else dealt.push({ t: tt, hit: r2.hit && !r2.blocked, dmg: r2.damage, eff: r2.effectiveness, lost: Math.max(0, Math.min(r2.damage, hpB)) });
          }
          emit({ type: 'damaged', unit: u.id, target: tt.id, damage: r2.damage, hit: r2.hit, crit: r2.crit, effectiveness: r2.effectiveness });
        }
        emit({ type: 'multiHit', unit: u.id, target: t.id, move: mvId, hits: n, landed });
      }
      dealt.push({ t, hit: r.hit && !r.blocked, dmg: total, eff: r.effectiveness, lost: Math.max(0, Math.min(total, hp0)) });
      if (s.rules.levels && t.guard && r.hit && !r.blocked && total > 0) counterReflect(u, t, Math.max(0, Math.min(total, hp0)), moveCategory(resolveLevelsConfig(s.rules.levelsConfig), mv), emit);   // DESIGN counter (guard.ts)
      // Knockback: result not 1 / 5 and damage > 0 -> the push cell, against the board before any unit moves
      if (r.hit && !r.blocked && r.damage > 0) {
        const pc = pushCell(s, u, t, dir);
        if (pc) { pushes.set(t.id, pc.to); if (pc.swap !== undefined) pushes.set(pc.swap, { x: t.x, y: t.y }); }
        else if (s.rules.levels && mv.fx && mv.fx.push && t.hp > 0 && (mv.fx.push.chance >= 100 || randInt(rng, 100) < mv.fx.push.chance)) {
          const dp = designPush(s, u, t, dir, claimed);
          designPushes.push({ t, from: { x: t.x, y: t.y }, to: dp.to, moved: dp.moved });
          if (dp.moved > 0) { pushes.set(t.id, dp.to); claimed.add(dp.to.y * s.map.w + dp.to.x); }
        }
      }
    }
    // LEVEL RULES 9.19: Gen V secondary stat-stage effects of a damaging move, after the `damaged` events. Only when the move dealt damage (a miss / block / 0 damage = none). 'enemy' entries: one chance roll per hit enemy that is
    // Still alive; 'user' entries (Close Combat, Hammer Arm, Flame Charge): one roll per use when any target took damage. A move without sideStages (every ROM move, existing data) draws nothing, so old seeds do not shift.
    if (s.rules.levels && mv.sideStages) {
      const apply = (t: Unit, list: StageEffect[]): void => {
        for (const se of list) {
          if (se.stages < 0 && harmsT(t) && s.rules.levels && statsScreened(s, t)) { emit({ type: 'statusBlocked', unit: t.id, status: 0, by: u.id, reason: 'mist' }); continue; }   // Mist (guard.ts)
          const rt = se.stages < 0 && harmsT(t) && t.snatch && !u.snatch && s.rules.levels ? u : t;   // Snatch (9.62): an enemy stat drop goes back to the applier
          if (rt !== t) emit({ type: 'snatchReflected', unit: t.id, to: u.id, what: 'stat' });
          const c = changeStage(rt, se.stat, se.stages);
          emit({ type: 'statChange', unit: rt.id, by: u.id, move: mvId, stat: c.stat, stages: c.requested, applied: c.applied, direction: c.direction, atLimit: c.atLimit, stage: c.after });
        }
      };
      const roll = (list: StageEffect[]): boolean => list[0].chance >= 100 || randInt(rng, 100) < list[0].chance;
      const foe = mv.sideStages.filter((e) => e.target === 'enemy'), own = mv.sideStages.filter((e) => e.target === 'user');
      if (foe.length) for (const d of dealt) if (d.hit && d.dmg > 0 && d.t.hp > 0 && (d.t.side !== u.side || s.rules.friendlyFire) && d.t.id !== u.id && roll(foe)) apply(d.t, foe);
      if (own.length && dealt.some((d) => d.hit && d.dmg > 0) && roll(own)) apply(u, own);
    }
    // LEVEL RULES 9.26: Gen V effect kinds of a design move after the hit, only for the targets that took damage. Order: drain (per target), recoil (one total), then per surviving enemy: each ailment roll, the flinch roll.
    // Every draw is gated by `mv.fx`, so a move without it (every ROM move) shifts no seed.
    if (s.rules.levels && mv.fx && !noDamage) {
      const fx = mv.fx;
      const hurt = dealt.filter((d) => d.hit && d.dmg > 0);
      if (fx.zone && hurt.length) startZone(s, u, mv, emit);
      if (hasCellFx(fx)) useCellMove(s, u, mv, dir, attackCells(s, u, u.x, u.y, dir), hurt.length > 0, emit);   // damaging move with a cell rider (Rapid Spin, Stealth Rock): needs a hit by default   // a damaging move with a zone side effect: only when it hit
      if (fx.drain) for (const d of hurt) {
        const amt = Math.min(u.maxHp - u.hp, Math.max(1, Math.floor((d.lost * fx.drain[0]) / fx.drain[1])));
        if (u.hp > 0 && d.lost > 0 && !healBlocked(u)) { u.hp += Math.max(0, amt); emit({ type: 'drained', unit: u.id, target: d.t.id, move: mvId, amount: Math.max(0, amt), hp: u.hp }); }
      }
      if (fx.recoil) {
        const lost = hurt.reduce((a, d) => a + d.lost, 0);
        if (lost > 0) { const amt = Math.min(u.hp, Math.max(1, Math.floor((lost * fx.recoil[0]) / fx.recoil[1]))); u.hp -= amt; emit({ type: 'recoil', unit: u.id, move: mvId, amount: amt, hp: u.hp }); }
      }
      if (fx.recoilMax && dealt.some((d) => d.hit)) {   // Struggle (9.73): a fraction of the USER's max HP once the move hit, whatever the damage; no ability reduces it
        const amt = Math.min(u.hp, Math.max(1, Math.floor((u.maxHp * fx.recoilMax[0]) / fx.recoilMax[1]))); u.hp -= amt; emit({ type: 'recoil', unit: u.id, move: mvId, amount: amt, hp: u.hp });
      }
      if (!hurt.length && fx.itemFx && fx.itemFx.op === 'throw' && !(u.item >= 0 && u.item !== 0x86)) emit({ type: 'moveFailed', unit: u.id, move: mvId, reason: 'no_item' });   // Fling lite: nothing to throw
      if (hurt.length) userSideFx(s, u, mv, aoeAll, rng, emit, fxOnce);   // DESIGN wave 1 (fxmore.ts): the user's own part of a damaging move (cure, regen, stat ops on self)
      for (const d of hurt) {
        if ((d.t.side === u.side && !s.rules.friendlyFire) || d.t.id === u.id || d.t.hp <= 0) continue;   // 9.71 friendly fire: allies in the shape take the design side effects too
        if (fxNeedsEnemy(fx)) enemyFx(s, u, d.t, mv, aoeAll, rng, emit, fxOnce);
        if (fx.ailments) for (const a of fx.ailments) designInflict(s, u, d.t, a.status, a.chance, rng, emit);
        if (fx.ailmentPick && d.t.hp > 0) designInflict(s, u, d.t, fx.ailmentPick.statuses[randInt(rng, fx.ailmentPick.statuses.length)], fx.ailmentPick.chance, rng, emit);   // Tri Attack (9.56): one chance roll, one random status
        if (fx.flinch && d.t.hp > 0 && randInt(rng, 100) < fx.flinch) applyFlinch(s, d.t, u, null, rng, emit);
        if (fx.trap) applyTrap(s, u, d.t, mv, rng, emit);   // DESIGN `trap` (fxstate.ts): the hit target is held
      }
    }
    for (const d of dealt) onMoveEffects(s, u, d.t, mv, d.hit, d.eff, rng, emit);      // (before the contact abilities [G])
    if (abilitiesOn) for (const d of dealt) onHit(s, u, d.t, mv, d.hit && d.dmg > 0, rng, abEmit, (target, by) => { applyFlinch(s, target, by, null, rng, emit); });
    if (s.rules.levels) selfKo(u, mv, emit);   // DESIGN `self_ko` (fxmore.ts): the user faints after the move, hit or miss
    if (s.rules.levels) startRampage(s, u, mv, rng, emit);   // DESIGN `rampage` (lingering.ts): Thrash / Rollout lock the user into the move
    const kills: Unit[] = [];
    for (const tid of targets) {
      const t = unitById(s, tid);
      if (t && t.hp <= 0) {
        s.units = s.units.filter((x) => x.id !== tid);
        emit({ type: 'ko', unit: tid });
        kills.push(t);
      }
    }
    if (s.rules.levels && mv.power > 0) for (const k of kills) { if (k.bond) bondTriggered(k, u, emit); if (k.grudge !== undefined) grudgeTriggered(k, u, mvId, emit); }   // DESIGN Destiny Bond (lingering.ts): the attacker falls with the bonded unit (handled below with the attacker's own KO)
    if (abilitiesOn) for (const k of kills.slice()) explodeOnDefeat(s, k, kills, rng, emit);   // Explode
    if (u.hp <= 0 && unitById(s, u.id)) { s.units = s.units.filter((x) => x.id !== u.id); emit({ type: 'ko', unit: u.id }); koDrop(s, undefined, u, rng, emit); }   // 9.26: knocked out by its own recoil
    sweepTraps(s, emit);   // a trapper that fell lets go
    if (s.rules.levels) {   // warrior passives (passives.ts): Sharp Eye is used up by the first attack of the battle; Scavenger heals the holder when it defeats an enemy
      if (!u.sharpEyeUsed && hasPassive(s, u, 'sharp_eye')) u.sharpEyeUsed = true;
      if (u.hp > 0 && u.hp < u.maxHp && hasPassive(s, u, 'scavenger') && kills.some((k) => k.side !== u.side)) {
        const amount = Math.min(u.maxHp - u.hp, scavengerHeal(u.maxHp)); u.hp += amount;
        emit({ type: 'passive', unit: u.id, passive: 'scavenger', effect: 'heal', amount });
      }
    }
    // Unit slot order, the acting unit skipped: a unit with a +0xA32 cell (the Volt Switch partner) is set onto it, else one with a push cell
    // (+0xA30) onto that (setCell); push cells are cleared. The attacker keeps its own cell, so a Volt Switch leaves both units on one cell [E].
    // [L] placed after the KO removal (a defeated target is not pushed); the ROM loop's place among the post-attack steps is not pinned down.
    const displaced: Unit[] = [];
    for (const dp of designPushes) if (unitById(s, dp.t.id)) emit({ type: 'pushed', unit: dp.t.id, by: u.id, move: mvId, from: dp.from, to: { ...dp.to }, blocked: dp.moved < (mv.fx!.push as { cells: number }).cells, direction: (mv.fx!.push as { dir: 'away' | 'toward' }).dir });
    for (const o of s.units) {
      if (o.id === u.id) continue;
      const to = sw && sw.partner === o.id ? home : pushes.get(o.id);
      if (!to) continue;
      const from = { x: o.x, y: o.y };
      o.x = to.x; o.y = to.y; displaced.push(o);
      if (o.trap) releaseTrap(o, 'displaced', emit);   // a pushed unit is torn out of the hold
      emit({ type: 'displaced', unit: o.id, by: u.id, from, to: { ...to }, ...(to === home ? {} : { push: true }) });
    }
    // DESIGN `dash` afterHit (hit and run): the user retreats once the hit is resolved, when still alive
    if (unitById(s, u.id)) { const rc = retreatCell(s, u, dir); if (rc) { const from = { x: u.x, y: u.y }; u.x = rc.x; u.y = rc.y; emit({ type: 'dashed', unit: u.id, move: mvId, from, to: { ...rc }, phase: 'after' }); } }
    // The executor's post-attack loop (after the push moves): Treasure Box drops for the defeated units outside the player's army, unit index order
    for (const k of kills.slice().sort((a, b) => a.id - b.id)) koDrop(s, u, k, rng, emit);
    // Then every displaced victim but the attacker is placed with (slot order): the arrival routine
    // On its new cell; the attacker's own landing waits for its action end
    for (const o of displaced) if (unitById(s, o.id)) { onLanded(s, o, rng, emit); if (s.rules.levels && unitById(s, o.id)) cellEnter(s, o, rng, emit); }
    if (abilitiesOn && unitById(s, u.id)) {          // ability 92: after the hits, before the kill reactions; the swapped units get the arrival routine on their new cells
      for (const o of onDisgust(s, u, dealt.filter((d) => d.hit).map((d) => d.t), rng, abEmit)) if (unitById(s, o.id)) { onLanded(s, o, rng, emit); if (s.rules.levels && unitById(s, o.id)) cellEnter(s, o, rng, emit); }
    }
    if (abilitiesOn && unitById(s, u.id)) for (const k of kills) onDefeat(s, u, k, abEmit);
    if (abilitiesOn && unitById(s, u.id) && u.hasActed) onUnitTurnEnd(s, u, false, emit);
    if (unitById(s, u.id) && u.hasActed) skillActionEnd(s, u, emit);   // range-only skills end, move twice (skills.ts)
    if (s.rules.levels && u.provoked && !hadMoved && !(mv.fx && mv.fx.priority && mv.fx.priority.afterMove > 0) && !u.charging && unitById(s, u.id) && u.hasActed && !u.afterMove) {   // DESIGN Provoked (9.62): after the forced attack the unit may move
      u.hasMoved = false; u.afterMove = moveRange(s, u);
      emit({ type: 'afterMoveReady', unit: u.id, move: mvId, cells: u.afterMove });
    }
    if (s.rules.levels && mv.fx && mv.fx.priority && mv.fx.priority.afterMove > 0 && !hadMoved && !u.charging && unitById(s, u.id) && u.hasActed) {   // DESIGN priority (reposition.ts): strike first, then move
      u.hasMoved = false; u.afterMove = mv.fx.priority.afterMove;
      emit({ type: 'afterMoveReady', unit: u.id, move: mvId, cells: u.afterMove });
    }
    if (mv.power > 0) delete u.helped;   // Helping Hand (9.51) is spent by the helped unit's next damaging attack
    rec();
    if (!deferEnd) checkEnd();
  };

  const checkEnd = (): void => {
    checkAnnihilation(s, emit);                  // every battle is won by defeating the other army (banner win types removed)
    if (!s.over && hooks && hooks.winCondition) {
      const w = hooks.winCondition(s);
      if (w !== null && w !== undefined) { s.over = true; s.winner = w; emit({ type: 'battleEnd', winner: w, reason: 'annihilation' }); }
    }
  };
  // Would checkEnd end the battle now? (no events, no state change)
  const endPending = (): boolean => {
    if (s.over) return true;
    if (new Set([...s.units.map((v) => v.side), ...(s.away ?? []).map((a) => a.unit.side)]).size <= 1) return true;
    if (hooks && hooks.winCondition) { const w = hooks.winCondition(s); return w !== null && w !== undefined; }
    return false;
  };

  // The end of every unit action (step 1 of the command step machine): the unit is placed on
  // Its final cell and, when alive, the arrival routine runs there (landing hooks, step-on switches, terrain status, class-4 areas)
  const actionEnd = (u: Unit): void => {
    if (s.over || !unitById(s, u.id)) { if (!s.over) checkEnd(); return; }
    // The ROM skips the arrival once the victory check has fired; LEVEL RULES (design choice, not ROM): a deciding action still opens the box under the unit
    if (endPending()) { if (s.rules.levels) finalPickup(s, u, rng, emit); }
    else { onLanded(s, u, rng, emit); if (s.rules.levels && unitById(s, u.id)) cellEnter(s, u, rng, emit); }   // DESIGN cell hazards (cellfx.ts)
    rec();
    checkEnd();
  };

  if (action.type === 'move') {
    const u = unitById(s, action.unit) as Unit;
    const from = { x: u.x, y: u.y };
    const to = action.to;
    let go = true;
    if (s.rules.levels && s.units.some((z) => z.pursuit)) {   // DESIGN Pursuit (pursuit.ts): a stance sees the enemy leave its reach and strikes first, before the move
      const first = iceSlide(s, u, from, to);
      const alive = pursuitInterrupt(s, u, from, first, (z, dir, t) => {
        const mvId = (z.pursuit as { move: number }).move, keep = { id: z.moveId, dir: z.dir, a: z.hasActed, m: z.hasMoved };
        delete z.pursuit; emit({ type: 'pursuitStrike', unit: z.id, target: t.id, move: mvId });
        z.moveId = mvId; z.pursuitStrike = t.id;
        performAttack(z, dir, true);
        const zz = unitById(s, z.id);
        if (zz) { delete zz.pursuitStrike; if (keep.id === undefined) delete zz.moveId; else zz.moveId = keep.id; zz.hasActed = keep.a; zz.hasMoved = keep.m; actionEnd(zz); }   // the landing cell's arrival effects, as for any dash
      }, emit);
      if (!alive) { go = false; rec(); checkEnd(); }
      else if (s.over) go = false;
      else if (!reachableCells(s, u.id).some((c) => c.x === to.x && c.y === to.y)) {   // the strike changed the board: the declared destination is gone, the move is lost
        go = false; u.hasMoved = true; emit({ type: 'pursuitBlocked', unit: u.id }); rec();
      }
    }
    if (go) {
    let steps = 0;
    for (const c of reachableCells(s, u.id)) if (c.x === to.x && c.y === to.y) { steps = c.cost; break; }
    const end = iceSlide(s, u, from, to);       // ending the move on a slippery ice cell slides the unit on
    u.x = end.x; u.y = end.y; u.hasMoved = true;
    u.cellsMoved = Math.min(7, steps);          // ability 66 / ability 97 (unit +0x74 bits 27..29, 0..7)
    emit({ type: 'moved', unit: u.id, from, to: { x: u.x, y: u.y }, ...(end.x !== to.x || end.y !== to.y ? { ice: { x: to.x, y: to.y } } : {}) });
    // No arrival here: the move step only sets the cell; the arrival runs at the action end
    if (abilitiesOn) onMoved(s, u, rng, abEmit);
    rec();
    if (u.hasActed && u.afterMove) { delete u.afterMove; actionEnd(u); }   // DESIGN priority: the extra move ends the action on its new cell
    }
  } else if (action.type === 'wait') {
    const u = unitById(s, action.unit) as Unit;
    u.hasActed = true; u.hasMoved = true;
    emit({ type: 'waited', unit: u.id });
    if (abilitiesOn) onUnitTurnEnd(s, u, true, emit);
    skillActionEnd(s, u, emit);
    actionEnd(u);
    rec();
  } else if (action.type === 'surrender') {
    // Menu > Run (a confirm prompt in the original): the acting side loses [L: the ROM's Run handler is not traced; result = defeat]
    s.over = true; s.winner = s.rules.turnOrder.find(x => x !== s.side) ?? -1;
    emit({ type: 'battleEnd', winner: s.winner, reason: 'surrender' });
    rec();
  } else if (action.type === 'item') {
    useItem(s, unitById(s, action.unit) as Unit, emit);   // does not end the action
    rec();
  } else if (action.type === 'skill') {
    useSkill(s, unitById(s, action.unit) as Unit, emit);   // does not end the action
    rec();
  } else if (action.type === 'attack') {
    const u = unitById(s, action.unit) as Unit;
    if (action.moveSlot !== undefined) u.moveId = slotMoveIdIn(s, u, action.moveSlot);   // validated: levels run, known slot
    performAttack(u, action.dir, true);
    actionEnd(u);
  } else if (statusOn(s)) {
    // EndTurn with the ROM phase structure (status.ts endTurnPhase: status damage, turn counter, time-up, phase-start processors)
    const endAction = (u: Unit): void => {
      u.hasActed = true; u.hasMoved = true;
      if (abilitiesOn) onUnitTurnEnd(s, u, false, emit);
      skillActionEnd(s, u, emit);
    };
    const ctx: PhaseCtx = { s, rng, emit, abEmit, abilitiesOn, rec, attack: performAttack, endAction, checkEnd };
    endTurnPhase(ctx);
  } else {
    // EndTurn (legacy rules, rules.status === false); the not-acted units still get the arrival of endPhase
    for (const u of s.units.filter((v) => v.side === s.side && !v.hasActed)) if (s.units.indexOf(u) >= 0 && !s.over) { phaseEndArrival(s, u, rng, emit); if (s.rules.levels && s.units.indexOf(u) >= 0) cellEnter(s, u, rng, emit); }
    checkEnd();
    if (s.over) { if (s.away) restoreAway(s, emit); return { state: s, events }; }
    s.orderIdx++; s.phase++;
    if (s.orderIdx >= s.rules.turnOrder.length) { s.orderIdx = 0; s.turn++; tickScreens(s, emit); if (s.rules.levels) cellRoundTick(s, emit); }
    if (s.turn > s.rules.turnLimit) {
      s.over = true;
      s.winner = -1;
      if (s.rules.timeout === 'attackerLoses') {
        for (const side of s.rules.turnOrder) if (side !== s.rules.attackerSide) { s.winner = side; break; }
      }
      emit({ type: 'battleEnd', winner: s.winner, reason: 'timeout' });
    } else {
      s.side = s.rules.turnOrder[s.orderIdx];
      for (const u of s.units) if (u.side === s.side) { u.hasMoved = false; u.hasActed = false; delete u.afterMove; }
      emit({ type: 'turnStart', side: s.side, turn: s.turn });
      if (s.rules.levels) clearGuards(s, s.side, emit);
      skillPhaseStart(s, s.side);
      skillRegen(s, s.side, emit);
      if (abilitiesOn) { onTurnStart(s, s.side, rng, abEmit); rec(); }
      gimmickPhaseStart(s, s.side, !abilitiesOn, emit);
    }
  }
  if (s.rules.levels && !s.over) moveRecalc(s, s.side);   // a Speed changed during this action / phase start: recalculate the Move (movebattle.ts)
  if (s.over && s.away) restoreAway(s, emit);   // DESIGN away: put the units that are away back on the board for the result
  if (s.rules.levels) sweepRoots(s, emit);   // DESIGN `root` (roots.ts): a user that moved / fell, or a displaced target, ends the root
  return { state: s, events };
}

export function reduce(state: BattleState, action: Action, deps: Deps = {}): BattleState {
  return step(state, action, deps).state;
}

// A battle is fully determined by (setup, seed, actions).
export function replay(setup: Setup, seed: number, actions: Action[], deps: Deps = {}): BattleState {
  let s = newBattle(setup, seed, deps);
  for (const a of actions) s = reduce(s, a, deps);
  return s;
}

export type * from './types.ts';
export { DIR_N, DIR_E, DIR_S, DIR_W } from './types.ts';
export type { Rng, RngAlgo } from './rng.ts';
export { sfc32, mathRand, defaultRng, streamOf, randInt, mul32x32 } from './rng.ts';
export { hashState } from './hash.ts';
export type { PositionBreakdown, DamageCtx, DamageResult, DamageTrace, HitChance, MoveEffectFactor, ObjectHit } from './damage.ts';
export {
  calcDamage, estimateDamage, explainDamage, hitChance, typeEffectiveness, typeCode, codeMultiplier, unitStats, statInput, stageTables,
  hiddenPowerType, HIDDEN_POWER_TYPE, flankValue, positionBreakdown, FLANK_DAMAGE_PCT_PER_STEP, FLANK_HIT_PCT_PER_STEP, TERRAIN_AFFINITY_FACTOR, HEIGHT_FACTORS, HEIGHT_MOVE_CATEGORIES, heightFactor, buildDamageCtx, flankTableForSlot, dreamEaterFails, repeatHitNoRoll, flameBurstSplash, FLAME_BURST_SPLASH_SLOTS, moveEffectFactor, moveIgnoresType, MOVE_NO_DAMAGE, objectDamage, levelStatInput,
} from './damage.ts';
export {
  rotateOffset, unitAt, unitById, inBounds, cellAt, edgeHeight, heightDiffUnits, HEIGHT_UNIT, STEP_LIMIT, STEP_LIMIT_JUMP, unitMoveId, withMoveId, slotMoveId,
} from './grid.ts';
export type { ReachCell } from './movement.ts';
export { moveBands, moveForSpeed, moveInit, moveRecalc, moveApply, setMoveReverse, movePending, battleMoves, MOVE_TIE, MOVE_STEP2 } from './movebattle.ts';
export { STEP_LIMITS, reachableCells, reachPath, iceSlide, reachSet, pushStep, canMove, chargeReaches, switchReaches, distanceField, canStep, canEnd, heightOk, canClimb, slippery, moveRange, moveRangePending, effectiveRange, passClass, mayEnter, activeAbility, flies, ABILITY, TYPE, TERRAIN } from './movement.ts';
export type { AttackOption } from './attack.ts';
export { aoeModeOf, splitDamage } from './attack.ts';
export { dashSpec, dashWalk, attackOrigin, retreatCell, pushAxis, designPush, pushCell, facingAllowed, threatRange, attackTargets, attackCells, chargeLanding, chargeAllowed, voltSwitch, targetsFrom, rangeCells, shapeOffsets, cellOffset, turnOffset, hasEnemyIn, needsNoTarget, moveNeedsNoTarget, candidateCells, moveCandidateCells, objectTargetsFrom } from './attack.ts';
export type { Hooks, Deps, StepResult } from './battle.ts';
export { checkSetup, newBattle, cloneState, validate, legalActions, step, reduce, replay } from './battle.ts';
export { chooseActions, simulateAI, aiStats, TUTORIAL_SKIP_PCT, TUTORIAL_DMG_PCT, TUTORIAL_WAIT_PCT } from './ai.ts';
export type { GridJsonLike, GimmicksJsonLike, GimmickObjectJson, GimmickExclusionsJson } from './adapters.ts';
export { mapFromGrid, DESIGN_BLOCKED_CELLS, gimmickDataFrom, placementsFromGimmicks } from './adapters.ts';
export type { Landing, LandingKind, HitCtx, UnhandledHit, Sweep } from './gimmicks.ts';
export {
  GT, KIND, CLASS, typeOf, respondsTo, actionKind, maskCells, footprintOf, liftHeight, gimmicksOn, objectAt, drawExclusions, buildObjects, initGimmicks,
  isTargetable, targetableObjects, hitObjects, landingOf, onLanded, phaseEndArrival, toggleFloodGate, gimmickTurnTick, setObjectLift, relativeSide, rollDistance, koDrop, WHEEL_OFS,
} from './gimmicks.ts';
export {
  SE, SK, MOVE_TWICE_SKILLS, AB_SHARE, ITEM_NOISEMAKER, VIPER_EFFECTS, ENERGY_GRADE, skillsOn, skillDef, warlordSkill, skillCounter, setSkillCounter, activeSkill,
  skillEffectArg, hasSkillEffect, lastSkillEffectArg, hasSkill, underSkill, skillUseful, skillTargets, canUseSkill, item32Refresh, useSkill, skillChannels, levelSkillStages, syncSkillStages, energize,
  cupidM2, skillPhaseStart, GREED_GOLD_PCT, LEVELS_SKILL_EFFECTS, levelsSaihai, skillHealAmount, skillRegen, skillRangeEnd, skillMoveTwice, skillActionEnd, cpuWantsSkill,
} from './skills.ts';
export type { DecodedTables, RulesJson } from './data.ts';
export { dataFromTables, BLOCKING_TERRAIN_IDS, JUMPER_ABILITY_IDS } from './data.ts';
export * from './stats.ts';
export type { AbilityCtx, BlockKind, HitStepResult, StrikeTables, StrikeResult } from './abilities.ts';
export {
  AB, ST, T as TYPE_ID, NO_ABILITY_CTX, abilityOf, isMoldBreaker, isDirectCategory, buildAbilityCtx, f40Factor, climberFloor, hitStep, immunityStep, dodgeStep, absorberFor,
  adjustTypeCode, solidRockFactor, strikeCount, sturdyDamage, applyTokusei, unitChannels, levelChannelStages, recompute, moveBonusPenalty, addRelation, statusImmune,
  inflictStatus, onAbsorb, onHit, onDodged, onDefeat, onMoved, onUnitTurnEnd, onTurnStart, useGraceItem, graceHeal, GRACE_TERRAINS, GRACE_DURATION, isGraceItem,
} from './abilities.ts';
export type { PhaseCtx, WinCondition } from './status.ts';
export {
  EFX, ST9, statusOn, unitMove, moveHas, selfTimer, turnCounter, turnsLeft, canCommand, chanceSucceeds, applyFlinch, onMoveEffects, afterHitEffects, statusTick, statusCure, useCureItem, useHeldCureItem, CURE_ITEM_STATUS,
  startPhase, endPhase, endTurnPhase, statusDamageOf, designInflict,
} from './status.ts';
export { grantStatusBlock, statusBlockReason, statusIneligible, statusProtected, statusDuration, setStatus, applyStatus, itemOf, STATUS_CHARM_ITEMS, ITEM_44, MOVE_STAGE_EFFECTS, REL_MOVE } from './abilities.ts';
export { MOVE_TELEPORT, teleportCandidates, teleportDestination, applyTeleport } from './teleport.ts';

export { NO_ITEM, IE, EFX_ITEM, itemUsable, itemModelled, applyItem, useItem, canUseItem, onItemMoveEffects } from './items.ts';

export * from './run_data.ts';
export { GEN5_BABY_DEX } from './babies.ts';
export * from './evolution.ts';
export * from './run.ts';
export * from './nickname.ts';
export * from './route_rules.ts';
export * from './leaders.ts';
export * from './world_route.ts';
export * from './route_graph.ts';
export * from './tutor.ts';
export * from './gamecorner.ts';
export * from './run_events.ts';
export * from './run_debug.ts';
export * from './rival.ts';
export * from './growth.ts';
export * from './run_sim.ts';
export * from './arenas.ts';
export * from './runsave.ts';
export * from './levels.ts';
export * from './xp.ts';
export * from './store.ts';
export * from './run_levels.ts';
export * from './difficulty.ts';
export * from './hof.ts';
export * from './multimove.ts';
export * from './stages.ts';
export * from './passives.ts';
export * from './warriors.ts';
export { isTrapped, applyTrap, releaseTrap, sweepTraps, trapChip } from './fxstate.ts';
export { pursuitZone, strikeFacing, pursuitInterrupt, clearStances, setStance } from './pursuit.ts';
export { isRooted, applyRoot, rootsOnAttack, sweepRoots, rootChip } from './roots.ts';
export { flailPower, hpScaledPower } from './fxstate.ts';
export { fxMoreOfEntry, stagesOfEntry, fxUserOnly, fxNeedsEnemy, fxHasMore, userSideFx, enemyFx, fixedDamageOf, applyFixed, powerByPower, selfKo, attractRoll, phaseEndTicks } from './fxmore.ts';
export * from './cellfx.ts';
export * from './cellrun.ts';
export { guardFx, isGuardFx, useGuardMove, clearGuards, tickScreens, protectBlocks, guardStops, substituteAbsorbs, endureClamp, counterReflect, screenMul, statusScreened, statsScreened, guardSlot } from './guard.ts';
export { zoneHurts, zoneDamageMul, startZone, tickZone, zoneChip, zoneScore, ZONE_CHIP } from './fxstate.ts';
export { willCharge, startCharge, cancelCharges } from './fxstate.ts';
export * from './locks.ts';
export * from './reposition.ts';
export { graphDistanceField, hookEdges, switchWaypoint } from './ai_paths.ts';

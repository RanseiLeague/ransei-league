import type { Action, BattleState, Dir, Setup, Unit } from './types.ts';
import type { Rng, RngAlgo } from './rng.ts';
import { randInt, defaultRng, streamOf } from './rng.ts';
import type { Deps } from './battle.ts';
import { newBattle, reduce, validate, canAttackNow, legalActions } from './battle.ts';
import { unitById, unitMoveId, withMoveId } from './grid.ts';
import { distanceField, reachableCells, iceSlide } from './movement.ts';
import { graphDistanceField, switchWaypoint, switchApproach } from './ai_paths.ts';
import { aoeModeOf, splitDamage, targetsFrom, hasEnemyIn, needsNoTarget, chargeAllowed, attackOrigin } from './attack.ts';
import { canCommand } from './status.ts';
import { pursuitZone, strikeFacing } from './pursuit.ts';
import { statusIneligible } from './abilities.ts';
import { cpuWantsSkill } from './skills.ts';
import { zoneScore, willCharge } from './fxstate.ts';
import { guardSlot } from './guard.ts';
import { cellScore, cellSlot } from './cellrun.ts';
import { moveUsable, lockUseful, lockOn, slotMoveIdIn, struggleSlot } from './locks.ts';
import { afterMoveChoice } from './reposition.ts';
import { estimateDamage, hitChance, buildDamageCtx } from './damage.ts';
import { stageOf } from './stages.ts';
import type { StageStat } from './stages.ts';
import { moveClassOf } from './multimove.ts';
import { resolveLevelsConfig } from './levels.ts';

// Greedy one-ply AI. Returns the whole turn for `side` as an action list ending in endTurn.
// It simulates its own actions with the real reducer, so (with the same deps) the returned
// Actions are exactly what will happen. `rng` is used ONLY for tie-breaks (separate stream from
// The battle RNG) so the output is deterministic for a given (state, rng seed).
/** Test hook: how many planned actions the safety net in chooseActions had to drop (must stay 0: a drop means a planner path missed a rule; core/test/ai_legal.test.ts). */
export const aiStats = { dropped: 0, /** planUnit advances that used the movement-graph field (the unit had no walking path to a foe) */ graphField: 0, /** planUnit advances that went to a switch cell */ switchWaypoint: 0, /** test / tool hook: true = the old plain walking field only (before / after comparisons; env AI_GRAPH_OFF=1 sets it for the tools) */ graphOff: typeof process !== 'undefined' && process.env?.AI_GRAPH_OFF === '1' };

export function chooseActions(state: BattleState, side: number, rng: Rng, deps: Deps = {}): Action[] {
  const actions: Action[] = [];
  if (state.over || state.side !== side) return actions;
  let s = state;
  const ids = s.units.filter((u) => u.side === side).map((u) => u.id);
  const hasLast = (id: number): number => { const u = unitById(s, id); return u && u.moves && (u.quashed || u.moves.some((m) => m !== null && !!s.data.moves[m]?.fx?.priority?.last)) ? 1 : 0; };
  ids.sort((a, b) => hasLast(a) - hasLast(b));   // DESIGN priority { last } (locks.ts): a unit with a 'moves last' move acts after the others
  for (const id of ids) {
    const u = unitById(s, id);
    if (u && !u.hasActed && u.moves && !canCommand(s, u)) {   // DESIGN Sleep Talk (9.60): an asleep unit that knows it uses it, facing the nearest enemy
      const slot = u.moves.findIndex((m, k) => m !== null && s.data.moves[m]?.fx?.proxy?.mode === 'known' && validate(s, { type: 'attack', unit: id, dir: 0, moveSlot: k }).ok);
      const foe = s.units.filter((x) => x.side !== u.side && x.hp > 0).sort((p, q) => Math.abs(p.x - u.x) + Math.abs(p.y - u.y) - Math.abs(q.x - u.x) - Math.abs(q.y - u.y))[0];
      if (slot >= 0 && foe) {
        const dx = foe.x - u.x, dy = foe.y - u.y, dir = (Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0)) as Dir;
        const a: Action = { type: 'attack', unit: id, dir, moveSlot: slot };
        if (validate(s, a).ok) { actions.push(a); s = reduce(s, a, deps); }
      }
    }
    if (!u || u.hasActed || !canCommand(s, u)) continue;   // asleep / frozen / paralysed units cannot be ordered
    // Warrior Skill first, asked once per unit before it acts (the rule itself is a [G] placeholder, skills.ts cpuWantsSkill)
    if (!(s.rules.levels && s.rules.tutorialSide === side) && cpuWantsSkill(s, u)) { const a: Action = { type: 'skill', unit: id }; if (validate(s, a).ok) { actions.push(a); s = reduce(s, a, deps); } }
    // A second pass when move twice gave the unit its action back (skills.ts skillMoveTwice)
    for (let pass = 0; pass < 2; pass++) {
      const v = unitById(s, id);
      if (!v || v.hasActed || !canCommand(s, v) || s.over) break;
      const plan = planUnit(s, v, rng, deps);
      // SAFETY NET: every planned action is checked with the same `validate` the reducer enforces. An action that would be rejected (a rule the planner missed) is dropped
      // Together with the rest of that plan and the unit waits instead, so the AI never emits an illegal action and never throws (regression: cellSlot ignored Torment).
      let ok = true;
      for (const a of plan) { if (!validate(s, a).ok) { ok = false; break; } actions.push(a); s = reduce(s, a, deps); }
      if (!ok && v.provoked) { const la = legalActions(s).find((x) => x.type === 'attack' && x.unit === id); if (la) { actions.push(la); s = reduce(s, la, deps); ok = true; } }   // Provoked: the planned attack was worthless / illegal, any legal attack will do
      if (!ok && !s.units.some((u) => u.id === id)) break;   // the acting unit died during its own plan (a Pursuit stance strike on its move, a trap): nothing left to plan or wait with, not a planner miss
      if (!ok) { aiStats.dropped++; const w: Action = { type: 'wait', unit: id }; if (validate(s, w).ok) { actions.push(w); s = reduce(s, w, deps); } else break; }
    }
    { const w = unitById(s, id); if (w && w.afterMove && w.hasActed && !w.hasMoved && !s.over) { const to = afterMoveChoice(s, w); if (to) { const a: Action = { type: 'move', unit: id, to }; if (validate(s, a).ok) { actions.push(a); s = reduce(s, a, deps); } } } }   // DESIGN priority: retreat after the strike
    if (s.over) return actions;
  }
  actions.push({ type: 'endTurn' });
  return actions;
}

interface Cand { x: number; y: number; to: { x: number; y: number }; dir: Dir; kos: number; value: number; slot?: number }

/** One candidate (cell, facing, move). `slot` = a known move of a levels unit (slice E1): evaluated with that move's own shape, power, type, category, accuracy; undefined = the unit's single ROM move (old behaviour). */
function evalAttack(s: BattleState, u: Unit, x: number, y: number, to: { x: number; y: number }, dir: Dir, slot?: number): Cand | null {
  if (slot === undefined) return evalAttackNow(s, u, x, y, to, dir);
  const id = slotMoveIdIn(s, u, slot);   // Struggle is a virtual slot (locks.ts struggleSlot)
  if (id === undefined) return null;
  if (s.data.moves[id]?.fx?.unmovedOnly && (to.x !== u.x || to.y !== u.y)) return null;   // DESIGN Focus Punch: only from where the unit stands (it may not have moved)
  const c = withMoveId(u, id, () => evalAttackNow(s, u, x, y, to, dir));
  return c ? { ...c, slot } : null;
}
function evalAttackNow(s: BattleState, u: Unit, x: number, y: number, to: { x: number; y: number }, dir: Dir): Cand | null {
  const hits = targetsFrom(s, u, x, y, dir);
  if (!hasEnemyIn(s, u, hits) || needsNoTarget(s, u) || !chargeAllowed(s, u, x, y, dir)) return null;
  const mv = s.data.moves[unitMoveId(s, u)];
  let kos = 0, value = 0;
  const aoe = aoeModeOf(s, u), n = hits.length;   // DESIGN aoe_mode (9.34): split = each target's damage / N, random = the average over the N units (one of them takes it all)
  for (const tid of hits) {
    const t = unitById(s, tid) as Unit;
    const org = attackOrigin(s, u, x, y, dir), ctx = buildDamageCtx(s, u, t, mv, org.x, org.y, dir);
    const full = estimateDamage(u, t, mv, ctx), raw = aoe === 'split' ? splitDamage(full, n) : full;
    let val = Math.floor((raw * hitChance(u, t, mv, ctx).pct) / 100);
    if (aoe === 'random' && n > 1) val = Math.floor(val / n);
    const ko = raw >= t.hp && (aoe !== 'random' || n < 2);   // a random strike is no sure kill
    if (t.side === u.side) { value -= val; if (ko) kos -= 1; }
    else { value += val; if (ko) kos += 1; }
  }
  if (willCharge(s, u, mv) || (s.rules.levels && mv.fx?.away && !u.awayStrike)) { kos = 0; value = Math.floor(value / 2); }   // DESIGN `charge` (fxstate.ts): the strike lands next turn (type B charge, or a type A `away` move that leaves the arena, src/away.ts), so it is worth half and never a kill now
  if (s.cellFx && s.rules.levels) value += Math.round((cellScore(s, u, x, y, mv) * u.maxHp) / 100);   // DESIGN cell effects: attack from a cell that does not hurt (hazards) or boosts the move
  return { x, y, to, dir, kos, value };
}

/** 9.71 friendly fire: allies standing in a status / debuff move's shape are harmed too (battle.ts). Counts the allies in `hits` that the effect would reach (`reach` filters the ones it could affect); a placement is used only when it harms more
 * Foes than allies, the way a damaging area move already scores allies negatively (evalAttackNow). Same on every difficulty (damage friendly fire is not tiered either). */
function allyHarm(s: BattleState, u: Unit, hits: number[], reach: (t: Unit) => boolean): number {
  if (!s.rules.friendlyFire || !s.rules.levels) return 0;
  return hits.map((h) => unitById(s, h) as Unit).filter((t) => t && t.side === u.side && t.id !== u.id && reach(t)).length;
}

const manhattan = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/**
 * Stat-stage move choice (levels runs). Buff (target 'user'): when no damaging attack is available now, the nearest enemy is 4..8 cells away (not threatened, about to engage), the stage is below +2 and the
 * Stat is useful (Atk / SpA only when the unit has a damaging move of that category); first slot that qualifies. Debuff (target 'enemy'): no kill available; hits the toughest enemy in reach (highest max HP);
 * Used when no damaging attack exists, or when the best attack is weak (< half the target's HP) against the toughest enemy still at stage 0 and the debuff hits a side the unit attacks with (Def for physical, SpD for special users).
 * A debuff never goes below stage -2 on the same target.
 */
function statChoice(s: BattleState, u: Unit, bestCand: Cand | null, cells: { x: number; y: number; to: { x: number; y: number } }[]): { x: number; y: number; to: { x: number; y: number }; dir: Dir; slot: number } | null {
  const cfg = resolveLevelsConfig(s.rules.levelsConfig);
  const enemies = s.units.filter((e) => e.side !== u.side);
  if (!enemies.length || !u.moves) return null;
  const maxHpAll = Math.max(...enemies.map((e) => e.maxHp));
  const classes = new Set(u.moves.filter((m): m is number => m !== null).map((m) => s.data.moves[m]).filter((m) => m.power > 0).map((m) => moveClassOf(cfg, m)));
  const useful = (stat: StageStat): boolean => stat === 'atk' ? classes.has('physical') : stat === 'spa' ? classes.has('special') : true;
  const nearest = Math.min(...enemies.map((e) => manhattan(u, e)));
  let debuff: { x: number; y: number; to: { x: number; y: number }; dir: Dir; slot: number; key: number[] } | null = null;
  for (let slot = 0; slot < u.moves.length; slot++) {
    const id = u.moves[slot]; if (id === null || !moveUsable(s, u, id)) continue;
    const mv = s.data.moves[id], se = mv.stageEffect; if (!se) continue;
    if (se.target === 'user') {
      if (!bestCand && nearest > 3 && nearest <= 8 && stageOf(u, se.stat) < 2 && useful(se.stat)) return { x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: u.dir, slot };
      continue;
    }
    if (se.stages >= 0) continue;
    const helps = se.stat === 'def' ? classes.has('physical') : se.stat === 'sdf' ? classes.has('special') : false;
    for (const c of cells) for (let d = 0; d < 4; d++) {
      const hits = withMoveId(u, id, () => (chargeAllowed(s, u, c.x, c.y, d as Dir) ? targetsFrom(s, u, c.x, c.y, d as Dir) : []));
      const foes = hits.map((h) => unitById(s, h) as Unit).filter((t) => t.side !== u.side && stageOf(t, se.stat) > -2);
      if (!foes.length || foes.length <= allyHarm(s, u, hits, (t) => stageOf(t, se.stat) > -2)) continue;
      const top = foes.reduce((a, b) => (b.maxHp > a.maxHp || (b.maxHp === a.maxHp && b.id < a.id) ? b : a));
      const ok = !bestCand || (top.maxHp === maxHpAll && stageOf(top, se.stat) === 0 && helps && bestCand.value < top.hp / 2);
      if (!ok) continue;
      const key = [top.maxHp, -se.stages, -slot, -(c.y * s.map.w + c.x), -d];
      if (!debuff || key.some((k, i) => k !== debuff!.key[i] && k > debuff!.key[i] && key.slice(0, i).every((v, j) => v === debuff!.key[j]))) debuff = { x: c.x, y: c.y, to: c.to, dir: d as Dir, slot, key };
    }
  }
  return debuff ? { x: debuff.x, y: debuff.y, to: debuff.to, dir: debuff.dir, slot: debuff.slot } : null;
}

/**
 * 9.26 effect moves (levels runs, design choice): only when no kill is available, deterministic, no rng draws. Healing: the unit is at or under half HP -> the first healing move, in place.
 * One-hit KO: an enemy in reach whose level is at least 20 below the user's (accuracy >= 50 %), the highest max HP first. Ailment status move: the toughest enemy in reach that still has more than half its HP, has no status,
 * Is not type-immune, and only when the best attack would not take half of its HP (or there is none). Returns the first match in that order.
 */
function fxChoice(s: BattleState, u: Unit, bestCand: Cand | null, cells: { x: number; y: number; to: { x: number; y: number } }[]): { x: number; y: number; to: { x: number; y: number }; dir: Dir; slot: number } | null {
  if (!u.moves) return null;
  const moves = u.moves.map((id, slot) => ({ slot, mv: id === null ? undefined : s.data.moves[id], id })).filter((m) => m.mv && m.mv.power === 0 && m.mv.fx && moveUsable(s, u, m.id as number));
  if (!moves.length) return null;
  { const cs = cellSlot(s, u); if (cs >= 0) return { x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: u.dir, slot: cs }; }   // DESIGN cell effects (cellrun.ts): hazards, fields, terrains, clearing
  { const gs = guardSlot(s, u); if (gs >= 0) return { x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: u.dir, slot: gs }; }   // DESIGN guard family (guard.ts): screens, protect, substitute, counter
  if (u.hp * 2 <= u.maxHp) for (const m of moves) if (m.mv!.fx!.heal && u.hp < u.maxHp && !lockOn(u, 'heal_block')) return { x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: u.dir, slot: m.slot };
  // DESIGN weather zone (fxstate.ts): used in place when it favours the unit's side more than the weather now in force (zoneScore), only while foes are left to fight
  if (s.units.some((e) => e.side !== u.side)) for (const m of moves) {
    const z = m.mv!.fx!.zone;
    if (!z || (s.zone && s.zone.kind === z.zone)) continue;
    if (zoneScore(s, z.zone, u.side) - (s.zone ? zoneScore(s, s.zone.kind, u.side) : 0) > 0) return { x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: u.dir, slot: m.slot };
  }
  // DESIGN Rooted (roots.ts): a unit that holds a root keeps the lock (re-uses the same move in place on the same foe) while no kill is on offer: moving or using another move would drop it
  for (const m of moves) {
    if (!m.mv!.fx!.root) continue;
    const held = s.units.filter((t) => t.side !== u.side && t.roots && t.roots.some((r) => r.by === u.id && r.move === m.id));
    if (!held.length) continue;
    for (let d = 0; d < 4; d++) {
      const hits = withMoveId(u, m.id as number, () => (chargeAllowed(s, u, u.x, u.y, d as Dir) ? targetsFrom(s, u, u.x, u.y, d as Dir) : []));
      if (held.every((t) => hits.indexOf(t.id) >= 0)) return { x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: d as Dir, slot: -1 };   // slot -1 = just wait: waiting keeps the lock, re-use would only fail (already rooted)
    }
  }
  for (const m of moves) { const l = m.mv!.fx!.lock; if (l && l.lock === 'imprison' && !lockOn(u, 'imprison') && lockUseful(s, u, u, m.mv!.fx!)) return { x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: u.dir, slot: m.slot }; }   // Imprison: in place when a foe shares a move
  let best: { x: number; y: number; to: { x: number; y: number }; dir: Dir; slot: number; key: number[] } | null = null;
  for (const m of moves) {
    const fx = m.mv!.fx!;
    if (!fx.ohko && !fx.ailments && !fx.root && !(fx.lock && fx.lock.lock !== 'imprison')) continue;
    for (const c of cells) for (let d = 0; d < 4; d++) {
      const hits = withMoveId(u, m.id as number, () => (chargeAllowed(s, u, c.x, c.y, d as Dir) ? targetsFrom(s, u, c.x, c.y, d as Dir) : []));
      let foes = hits.map((h) => unitById(s, h) as Unit).filter((t) => t.side !== u.side);
      if (fx.ohko) foes = foes.filter((t) => (u.level ?? 1) - (t.level ?? 1) >= 20);
      else if (fx.root) foes = foes.filter((t) => !t.roots && !t.rootCd);   // DESIGN Rooted (roots.ts): only an enemy this unit does not already root
      else if (fx.lock && !fx.ailments) foes = foes.filter((t) => lockUseful(s, u, t, fx));
      else foes = foes.filter((t) => t.status === 0 && t.hp * 2 > t.maxHp && fx.ailments!.some((a) => statusIneligible(s, t, a.status) === null));
      if (!foes.length) continue;
      const allyReach = (t: Unit): boolean => fx.ohko ? (u.level ?? 1) - (t.level ?? 1) >= 20 : fx.root ? !t.roots && !t.rootCd : fx.lock && !fx.ailments ? lockUseful(s, u, t, fx) : t.status === 0 && !!fx.ailments && fx.ailments.some((a) => statusIneligible(s, t, a.status) === null);
      if (foes.length <= allyHarm(s, u, hits, allyReach)) continue;   // 9.71: more allies than foes would be hit
      const top = foes.reduce((a, b) => (b.maxHp > a.maxHp || (b.maxHp === a.maxHp && b.id < a.id) ? b : a));
      if (bestCand && !(fx.ohko ? true : bestCand.value < top.hp / 2)) continue;
      const key = [fx.ohko ? 1 : 0, top.maxHp, -m.slot, -(c.y * s.map.w + c.x), -d];
      if (!best || key.some((k, i) => k !== best!.key[i] && k > best!.key[i] && key.slice(0, i).every((v, j) => v === best!.key[j]))) best = { x: c.x, y: c.y, to: c.to, dir: d as Dir, slot: m.slot, key };
    }
  }
  return best ? { x: best.x, y: best.y, to: best.to, dir: best.dir, slot: best.slot } : null;
}

/** TUTORIAL (the opening rival battle, Rules.tutorialSide): percent chance per unit turn that the AI does NOT attack although it could (it uses a stat-raising move in place when it has one, else only advances / waits). Seeded through the AI rng: deterministic. Tuned with the reference tool. */
export const TUTORIAL_SKIP_PCT = 95;

/** TUTORIAL (9.14): percent chance per unit turn that a unit which HAS a usable non-damaging move still attacks normally (otherwise it always uses the non-damaging move; 5 %: the 9.14 skip already makes attacks rare, 15 % measured slightly worse). Rules.tutorialDmgPct overrides. */
export const TUTORIAL_DMG_PCT = 5;

/**
 * TUTORIAL non-damaging move choice (design choice, not ROM): every usable power-0 move the unit knows, skipping pointless ones (self buff at +2, debuff on a foe already at -2 in reach: a rival buffed to +6 Def would be unkillable and time the tutorial out;
 * Ailment on a foe that has a status or is immune, heal at full HP). Foe-targeting moves need a foe in the move's reach from a reachable cell. Picks one at random (AI rng).
 */
function tutorialStatusChoice(s: BattleState, u: Unit, cells: { x: number; y: number; to: { x: number; y: number } }[], rng: Rng): { x: number; y: number; to: { x: number; y: number }; dir: Dir; slot: number } | null {
  if (!u.moves) return null;
  const opts: { x: number; y: number; to: { x: number; y: number }; dir: Dir; slot: number }[] = [];
  for (let slot = 0; slot < u.moves.length; slot++) {
    const id = u.moves[slot]; if (id === null || !moveUsable(s, u, id)) continue;
    const mv = s.data.moves[id]; if (!mv || mv.power !== 0) continue;
    const se = mv.stageEffect, fx = mv.fx;
    if (fx?.heal && u.hp < u.maxHp) { opts.push({ x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: u.dir, slot }); continue; }
    if (se && se.target === 'user') { if (se.stages > 0 ? stageOf(u, se.stat) < 2 : stageOf(u, se.stat) > -2) opts.push({ x: u.x, y: u.y, to: { x: u.x, y: u.y }, dir: u.dir, slot }); continue; }
    if (!se && !fx?.ailments) continue;
    let found: { x: number; y: number; to: { x: number; y: number }; dir: Dir; slot: number } | null = null;
    for (const c of cells) { for (let d = 0; d < 4 && !found; d++) {
      const hits = withMoveId(u, id, () => (chargeAllowed(s, u, c.x, c.y, d as Dir) ? targetsFrom(s, u, c.x, c.y, d as Dir) : []));
      const ok = hits.map((h) => unitById(s, h) as Unit).some((t) => t.side !== u.side && ((se && se.target !== 'user' && (se.stages < 0 ? stageOf(t, se.stat) > -2 : stageOf(t, se.stat) < 2)) || (fx?.ailments && t.status === 0 && fx.ailments.some((a) => statusIneligible(s, t, a.status) === null))));
      if (ok && !allyHarm(s, u, hits, () => true)) found = { x: c.x, y: c.y, to: c.to, dir: d as Dir, slot };   // 9.71: the tutorial rival never aims a debuff / status move through its own units
    } if (found) break; }
    if (found) opts.push(found);
  }
  return opts.length ? opts[opts.length === 1 ? 0 : randInt(rng, opts.length)] : null;
}

/** TUTORIAL: percent chance per unit turn that the unit does nothing but advance / wait (no attack, no status move). Rules.tutorialWaitPct overrides. */
export const TUTORIAL_WAIT_PCT = 50;


/** DESIGN AI vs Pursuit (design choice, NOT ROM; user 2026-12-06): on Normal / Hard (not Easy: Rules.aiDifficulty) the AI does not LEAVE a foe's Pursuit zone when the double-power strike would kill it or take at least half of its max HP.
 * The trigger is the real one (pursuit.ts): the move's start cell is in the zone and its final cell is not (walking inside the zone, or in from outside, is safe). The strike damage is the ordinary estimate x2 (double power, damage.ts powerOverride).
 * When every reachable cell is dangerous the plan is unchanged ("no safer legal plan"). Staying put never triggers. */
const PURSUIT_BAD_FRAC = 0.5;
function pursuitDanger(s: BattleState, u: Unit, to: { x: number; y: number }): boolean {
  if (!s.rules.levels || s.rules.aiDifficulty === 'easy' || (to.x === u.x && to.y === u.y)) return false;
  const w = s.map.w, from = u.y * w + u.x, end = to.y * w + to.x;
  for (const z of s.units) {
    if (!z.pursuit || z.side === u.side || z.hp <= 0 || !canCommand(s, z) || z.x !== z.pursuit.x || z.y !== z.pursuit.y) continue;
    const zone = pursuitZone(s, z, z.pursuit.move);
    if (!zone.has(from) || zone.has(end)) continue;
    const dir = strikeFacing(s, z, z.pursuit.move, u); if (dir < 0) continue;
    const mv = s.data.moves[z.pursuit.move], org = attackOrigin(s, z, z.x, z.y, dir as Dir);
    const dmg = withMoveId(z, z.pursuit.move, () => 2 * estimateDamage(z, u, mv, buildDamageCtx(s, z, u, mv, org.x, org.y, dir as Dir)));
    if (dmg >= u.hp || dmg >= PURSUIT_BAD_FRAC * u.maxHp) return true;
  }
  return false;
}

function planUnit(s: BattleState, u: Unit, rng: Rng, deps: Deps = {}): Action[] {
  const plan: Action[] = [];
  const reach = u.hasMoved ? [] : reachableCells(s, u.id);
  // Each candidate is the cell the move really ends on: a chosen slippery ice cell slides the unit on (the ROM's candidate builder
  // Applies the slide while building candidates), so the attack is planned from the final cell. The move action still targets the chosen cell.
  const cells: { x: number; y: number; to: { x: number; y: number } }[] = [];
  const seen = new Set<number>();
  for (const c of (reach.length ? reach : [{ x: u.x, y: u.y }])) {   // empty when the unit cannot move (movement.ts canMove)
    const e = iceSlide(s, u, { x: u.x, y: u.y }, c), k = e.y * s.map.w + e.x;
    if (seen.has(k)) continue;
    seen.add(k); cells.push({ x: e.x, y: e.y, to: { x: c.x, y: c.y } });
  }
  if (cells.length > 1 && s.units.some((z) => z.pursuit && z.side !== u.side)) { const safe = cells.filter((c) => !pursuitDanger(s, u, c.to)); if (safe.length && safe.length < cells.length) { cells.length = 0; cells.push(...safe); } }   // DESIGN AI vs Pursuit (pursuitDanger): no leaving a stance's zone into a heavy strike unless nothing safer exists
  if (u.provoked && !u.hasActed && s.rules.levels && canAttackNow(s)(u)) { const here = cells.filter((c) => c.x === u.x && c.y === u.y); cells.length = 0; cells.push(...(here.length ? here : [{ x: u.x, y: u.y, to: { x: u.x, y: u.y } }])); }   // DESIGN Provoked (lingering.ts, 9.62): attack from where it stands
  // 0) DESIGN `charge` (fxstate.ts): a unit that has charged must release the move now: the best facing from a reachable cell, else its stored facing in place
  if (u.charging && u.moves) {
    const slot = u.moves.indexOf(u.charging.move);
    let rel: Cand | null = null;
    for (const c of cells) for (let d = 0; d < 4; d++) {
      const cand = evalAttack(s, u, c.x, c.y, c.to, d as Dir, slot);
      if (cand && (cand.kos > 0 || cand.value > 0) && (!rel || cand.kos > rel.kos || (cand.kos === rel.kos && cand.value > rel.value))) rel = cand;
    }
    if (rel) { if (rel.x !== u.x || rel.y !== u.y) plan.push({ type: 'move', unit: u.id, to: rel.to }); plan.push({ type: 'attack', unit: u.id, dir: rel.dir, moveSlot: slot }); }
    else plan.push({ type: 'attack', unit: u.id, dir: u.charging.dir, moveSlot: slot });
    return plan;
  }
  // 1) best attack: KOs first, then total expected damage (over every known move of a levels unit: damage x hit chance, kills first, so coverage = the move that hits the target hardest; ties at random)
  const slots: (number | undefined)[] = s.rules.levels && u.moves ? [...u.moves.map((m, i) => m === null || !moveUsable(s, u, m) ? -1 : i).filter((i) => i >= 0), ...(struggleSlot(s, u) !== undefined ? [struggleSlot(s, u) as number] : [])] : [undefined];
  let best: Cand[] = [];
  for (const c of cells) {
    for (let d = 0; d < 4; d++) for (const slot of slots) {
      const cand = evalAttack(s, u, c.x, c.y, c.to, d as Dir, slot);
      if (!cand || (cand.kos <= 0 && cand.value <= 0)) continue;
      if (best.length === 0 || cand.kos > best[0].kos || (cand.kos === best[0].kos && cand.value > best[0].value)) best = [cand];
      else if (cand.kos === best[0].kos && cand.value === best[0].value) best.push(cand);
    }
  }
  // 1a0) TUTORIAL battle: PREFER a non-damaging move (stat move, ailment, heal; skipping pointless repeats). Only a 5 % seeded roll lets the unit attack normally. A skip chance of 0 = the normal AI (tests / tuning).
  let tutAttackOk = false, tutWait = false;
  if (s.rules.levels && s.rules.tutorialSide === u.side && (s.rules.tutorialSkipPct ?? TUTORIAL_SKIP_PCT) > 0) {
    if (randInt(rng, 100) < (s.rules.tutorialWaitPct ?? TUTORIAL_WAIT_PCT)) { tutWait = true; best = []; }   // a plain wait turn: only the advance below
    else {
    const pick = tutorialStatusChoice(s, u, cells, rng);
    if (pick) {
      if (randInt(rng, 100) >= (s.rules.tutorialDmgPct ?? TUTORIAL_DMG_PCT)) {
        if (pick.x !== u.x || pick.y !== u.y) plan.push({ type: 'move', unit: u.id, to: pick.to });
        plan.push({ type: 'attack', unit: u.id, dir: pick.dir, moveSlot: pick.slot });
        return plan;
      }
      tutAttackOk = true;   // the 5 % roll: this turn the unit attacks like the normal AI
    }
    }
  }
  // 1a) TUTORIAL battle: a seeded chance to skip the attack: a stat-raising move in place when the unit knows one, otherwise only the advance below
  if (s.rules.levels && s.rules.tutorialSide === u.side && !tutAttackOk && best.length > 0 && randInt(rng, 100) < (s.rules.tutorialSkipPct ?? TUTORIAL_SKIP_PCT)) {
    if (u.moves) for (let slot = 0; slot < u.moves.length; slot++) {
      const id = u.moves[slot], se = id === null ? undefined : s.data.moves[id]?.stageEffect;
      if (id !== null && moveUsable(s, u, id) && se && se.target === 'user' && se.stages > 0 && stageOf(u, se.stat) < 2) return [{ type: 'attack', unit: u.id, dir: u.dir, moveSlot: slot }];
    }
    best = [];
  }
  // 1b) LEVEL RULES stat moves (slice T2): only when no kill is available. Deterministic, no rng draws.
  if (s.rules.levels && u.moves && !tutWait && !(best.length > 0 && best[0].kos > 0)) {
    const st = fxChoice(s, u, best.length ? best[0] : null, cells) ?? statChoice(s, u, best.length ? best[0] : null, cells);
    if (st && st.slot === -1) { plan.push({ type: 'wait', unit: u.id }); return plan; }   // Rooted: hold the lock
    if (st) {
      if (st.x !== u.x || st.y !== u.y) plan.push({ type: 'move', unit: u.id, to: st.to });
      plan.push({ type: 'attack', unit: u.id, dir: st.dir, moveSlot: st.slot });
      return plan;
    }
  }
  if (best.length > 0) {
    const pick = best[best.length === 1 ? 0 : randInt(rng, best.length)];
    if (pick.x !== u.x || pick.y !== u.y) plan.push({ type: 'move', unit: u.id, to: pick.to });
    plan.push({ type: 'attack', unit: u.id, dir: pick.dir, ...(pick.slot !== undefined ? { moveSlot: pick.slot } : {}) });
    return plan;
  }
  // 2) advance toward the nearest enemy (path distance), then wait
  if (!u.hasMoved) {
    const enemies = s.units.filter((e) => e.side !== u.side).map((e) => ({ x: e.x, y: e.y }));
    if (enemies.length > 0) {
      // Arena gimmicks (arena gimmick rules): the plain walking field first (unchanged behaviour wherever the unit can walk to a foe); only a unit that has NO walking path
      // To any foe uses the movement-graph field with the landing-hook edges (gimmick 74, warp, lift, cube, passage)
      let field = distanceField(s, u, enemies);
      if (field[u.y * s.map.w + u.x] < 0 && !aiStats.graphOff) { aiStats.graphField++; field = graphDistanceField(s, u, enemies); }
      const w = s.map.w;
      if (field[u.y * w + u.x] < 0 && !aiStats.graphOff) {   // no path at all: a switch (gate / door) that opens one is the next waypoint (ai_paths.ts switchWaypoint)
        const sw = switchWaypoint(s, u, cells, deps);
        if (sw) { aiStats.switchWaypoint++; plan.push({ type: 'move', unit: u.id, to: sw.to }); plan.push({ type: 'wait', unit: u.id }); return plan; }
        const far = switchApproach(s, u, deps);   // a switch out of reach this turn: walk towards the nearest one that opens a path
        if (far) { aiStats.switchWaypoint++; field = far; }
      }
      const score = (x: number, y: number): number => { const d = field[y * w + x]; return d < 0 ? 1 << 20 : s.cellFx && s.rules.levels ? d * 20 - cellScore(s, u, x, y) : d; };   // DESIGN cell effects: a hazard cell costs about its percent of HP in 1/20 cells
      let bestScore = score(u.x, u.y);
      let pool: { x: number; y: number }[] = [];
      for (const c of cells) {
        const sc = score(c.x, c.y);
        if (sc < bestScore) { bestScore = sc; pool = [c]; }
        else if (sc === bestScore && pool.length > 0) pool.push(c);
      }
      if (pool.length > 0) {
        const p = pool[pool.length === 1 ? 0 : randInt(rng, pool.length)];
        plan.push({ type: 'move', unit: u.id, to: p.to });
      }
    }
  }
  plan.push({ type: 'wait', unit: u.id });
  return plan;
}

// Convenience for the skirmish lab / tests: AI plays every side to the end. Returns the final
// State and the full action log (so the battle can be replayed from (setup, seed, actions)).
export function simulateAI(
  setup: Setup, seed: number, aiSeed: number = seed, deps: Deps = {}, maxActions: number = 100000,
): { state: BattleState; actions: Action[] } {
  const algo: RngAlgo = (deps.rng || defaultRng);
  const aiRng = streamOf(algo, algo.init(aiSeed ^ 0x5a5a5a5a));
  let s = newBattle(setup, seed, deps);
  const log: Action[] = [];
  while (!s.over && log.length < maxActions) {
    const acts = chooseActions(s, s.side, aiRng, deps);
    for (const a of acts) { s = reduce(s, a, deps); log.push(a); if (s.over) break; }
  }
  return { state: s, actions: log };
}

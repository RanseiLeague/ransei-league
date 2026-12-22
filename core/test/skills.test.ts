// Warrior Skills. INVENTED data only: the skill records below are made up; only the effect ids, the skill ids the rules
// test by id (move twice 24..26 / 50, skill 31 / skill 46, skill 16, Grace 39, skill 51, skill 62) and the area codes are rule constants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, BattleState, GameData, MoveDef, RngAlgo, SaihaiDef, Setup, Unit, UnitSetup } from '../src/index.ts';
import {
  newBattle, step, reduce, validate, legalActions, hashState, cloneState, recompute, canClimb, statusBlockReason, simulateAI, ST,
  SE, canUseSkill, skillTargets, setSkillCounter, skillCounter, hasSkillEffect, hasSkill, item32Refresh, cpuWantsSkill, skillEffectArg,
} from '../src/index.ts';
import { fixtureData, flatMap, baseRules } from './fixture.ts';

const u32For = (n: number, r: number): number => Math.ceil((r * 2 ** 32) / n);
const scripted = (vals: number[]): RngAlgo => ({
  name: 'script', init: () => [0],
  step: (st) => { if (st[0] >= vals.length) throw new Error('rng over-consumed at ' + st[0]); return vals[st[0]++]; },
});
const HIT = u32For(100, 0), SPREAD = u32For(21, 10);
/** The rand(21) the resolver draws and discards after a landed hit. */
const DISC = u32For(21, 0);
const r100 = (r: number): number => u32For(100, r);

// ---------------- invented skill table: index = skill id; warlord w leads skill w (w = 63: a warlord without a skill) ----------------
const sk = (id: number, effects: [number, number][], turns: number, area: number): SaihaiDef =>
  ({ id, name: 'Invented ' + id, effects: effects.map(([e, arg]) => ({ id: e, arg })), turns, area });
const saihai: SaihaiDef[] = Array.from({ length: 63 }, (_, i) => sk(i, [[SE.ATK, 1]], 3, 0));
const put = (id: number, effects: [number, number][], turns: number, area: number): void => { saihai[id] = sk(id, effects, turns, area); };
put(1, [[SE.ATK, 1]], 3, 1);                          // self + adjacent allies
put(2, [[SE.MOVE, 2]], 1, 0);                         // range-only
put(3, [[SE.HEAL, 30]], 0, 2);                        // heal 30 HP, all allies
put(4, [[SE.HEAL, 0]], 0, 1);                         // full heal, self + adjacent
put(5, [[SE.CURE_PARALYSIS, 0], [SE.CURE_POISON, 0]], 0, 2);
put(6, [[SE.CANCEL, 0]], 0, 3);
put(8, [[SE.SURE_HIT, 0]], 1, 0);
put(9, [[SE.EVADE, 0]], 1, 0);
put(10, [[SE.CLIMB, 0]], 1, 0);
put(11, [[SE.BLOCK_STATUS, 0]], 3, 0);
put(12, [[SE.STATUS_CHANCE, 30]], 3, 0);
put(13, [[SE.FLINCH, 100]], 3, 0);
put(14, [[SE.CONFUSE, 100]], 1, 0);
put(15, [[SE.VIPER, 100]], 3, 0);
put(16, [[SE.HEAL, 0], [SE.NO_MOVE, 0]], 3, 0);      // skill 16 shape
put(17, [[SE.REGEN, 0]], 4, 1);
put(18, [[SE.DEF, 2], [SE.DEF_DOWN, 3], [SE.SPD, 1], [SE.ACC, 2], [SE.CRIT, 9]], 3, 0);
put(23, [[SE.BLOCK_CRITS, 0]], 3, 0);
put(24, [[SE.ATK, 1], [SE.MOVE_TWICE, 1]], 1, 0);    // a move-twice skill
put(28, [[SE.ENERGY, 0]], 3, 0);
put(31, [[SE.ATK, 1], [SE.MOVE, 1]], 1, 2);           // skill 31 id
put(39, [[SE.HEAL, 0], [SE.SLEEP, 0]], 3, 1);         // Grace id
put(46, [[SE.ATK, 1], [SE.MOVE, 1]], 1, 2);           // skill 46 id
put(51, [[SE.ATK, 1]], 1, 0);                         // skill 51 id
put(62, [[SE.ATK, 2], [SE.MOVE, 2], [SE.HP_TO_1, 0]], 1, 0);
const warlords = Array.from({ length: 64 }, (_, i) => ({ id: i, name: 'Lord ' + i, skill: i < 63 ? i : -1, ...(i === 40 ? { female: true } : {}) }));
const moves: MoveDef[] = [...fixtureData.moves, { id: 5, name: 'Para', type: 0, power: 25, acc: 100, shape: 0, effects: [{ id: 37, chance: 10 }] }];
const species = [...fixtureData.species, { ...fixtureData.species[0], id: 5, name: 'Paramon', move: 5 }];
const data: GameData = { ...fixtureData, warlords, saihai, moves, species };
const W_NONE = 63, W_FEMALE = 40;

const U = (id: number, side: number, x: number, y: number, warlord: number = W_NONE, extra: Partial<UnitSetup> = {}): UnitSetup =>
  ({ id, side, species: 0, warlord, x, y, ...extra });
const setup = (units: UnitSetup[], d: GameData = data): Setup => ({ data: d, map: flatMap(8, 8), rules: { ...baseRules }, units });
const get = (s: BattleState, id: number): Unit => s.units.find((u) => u.id === id) as Unit;
const run = (s: BattleState, ...acts: Parameters<typeof step>[1][]): { s: BattleState; ev: BattleEvent[] } => {
  const ev: BattleEvent[] = [];
  for (const a of acts) { const r = step(s, a); s = r.state; ev.push(...r.events); }
  return { s, ev };
};
const END = { type: 'endTurn' } as const;
const SKILL = (unit: number) => ({ type: 'skill', unit }) as const;

test('availability: needs skill data, a warlord with a skill, unused, no item 37, a non-empty target list; validate / legalActions', () => {
  const s = newBattle(setup([U(0, 0, 1, 1, 0), U(1, 0, 3, 3), U(2, 1, 6, 6, 0), U(3, 0, 5, 1, 3)]), 1);
  assert.equal(canUseSkill(s, get(s, 0)), true);
  assert.equal(canUseSkill(s, get(s, 1)), false, 'no skill');
  assert.equal(canUseSkill(s, get(s, 3)), false, 'heal with nobody hurt: empty target list');
  assert.equal(validate(s, SKILL(1)).ok, false);
  assert.deepEqual(validate(s, SKILL(2)), { ok: false, reason: 'wrong_turn' });
  assert.ok(legalActions(s).some((a) => a.type === 'skill' && a.unit === 0));
  assert.ok(!legalActions(s).some((a) => a.type === 'skill' && a.unit === 1));
  const n = cloneState(s); get(n, 0).blockKind = 0x25; get(n, 0).blockTimer = 1;
  assert.equal(canUseSkill(n, get(n, 0)), false, 'item 37');
  get(n, 0).blockTimer = 0;
  assert.equal(canUseSkill(n, get(n, 0)), true, 'item 37 timer ran out');
  const off = newBattle(setup([U(0, 0, 1, 1, 0), U(2, 1, 6, 6)], { ...data, saihai: undefined }), 1);
  assert.equal(canUseSkill(off, get(off, 0)), false, 'no Saihai table: skills off');
});

test('use: counter = turns on the targets, used flag, no action cost (move and attack still possible), one use per battle; item 32 allows another', () => {
  let { s, ev } = run(newBattle(setup([U(0, 0, 1, 1, 0), U(2, 1, 6, 6)]), 1), SKILL(0));
  const u = get(s, 0);
  assert.deepEqual(ev.find((e) => e.type === 'skillUsed'), { type: 'skillUsed', unit: 0, skill: 0, targets: [0] });
  assert.equal(skillCounter(u, 0), 3);
  assert.equal(u.skillUsed, true);
  assert.equal(u.stages[0], 5, 'Atk +1');
  assert.equal(u.hasActed, false); assert.equal(u.hasMoved, false);
  assert.equal(validate(s, SKILL(0)).ok, false, 'used');
  assert.ok(validate(s, { type: 'move', unit: 0, to: { x: 1, y: 2 } }).ok);
  s = reduce(s, { type: 'move', unit: 0, to: { x: 1, y: 2 } });
  item32Refresh(get(s, 0));
  assert.equal(canUseSkill(s, get(s, 0)), true);
  // the re-use overwrites (no stacking): back to the full count
  s = reduce(reduce(reduce(s, END), END), SKILL(0));
  assert.equal(skillCounter(get(s, 0), 0), 3);
});

test('countdown: ticked at the start of the target army phases; turns 3 = active in P, P+1, P+2, off at the start of P+3', () => {
  let s = reduce(newBattle(setup([U(0, 0, 1, 1, 0), U(2, 1, 6, 6)]), 1), SKILL(0));
  const seen: [number, number][] = [];
  for (let k = 0; k < 6; k++) { s = reduce(s, END); seen.push([skillCounter(get(s, 0), 0), get(s, 0).stages[0]]); }
  // enemy phase, own P+1, enemy, own P+2, enemy, own P+3
  assert.deepEqual(seen, [[3, 5], [2, 5], [2, 5], [1, 5], [1, 5], [0, 4]]);
});

test('targets: area 1 = self + orthogonal allies (no enemies, no diagonals); stacking of two sources; area 2 = the whole army; Share joins', () => {
  // A(1,1) and B(1,2) both lead skill 1; C(2,2) diagonal to A, orthogonal to B; E enemy adjacent to A
  let s = newBattle(setup([U(0, 0, 1, 1, 1), U(1, 0, 1, 2, 1), U(2, 0, 2, 2), U(3, 1, 2, 1), U(4, 0, 6, 1, W_NONE, { ability: 0x56 })]), 1);
  assert.deepEqual(skillTargets(s, get(s, 0)).targets.map((u) => u.id), [0, 1, 4]);
  assert.deepEqual(skillTargets(s, get(s, 0)).share.map((u) => u.id), [4]);
  s = reduce(reduce(s, SKILL(0)), SKILL(1));
  assert.equal(get(s, 0).stages[0], 6, 'two sources add up');
  assert.equal(get(s, 1).stages[0], 6);
  assert.equal(get(s, 2).stages[0], 5, 'only from B');
  assert.equal(get(s, 3).stages[0], 4);
  assert.equal(get(s, 4).stages[0], 6, 'Share unit received both');
  assert.equal(get(s, 4).usedOneShot, true);
  // a move-twice skill is not shared
  const t = newBattle(setup([U(0, 0, 1, 1, 24), U(4, 0, 6, 1, W_NONE, { ability: 0x56 }), U(9, 1, 7, 7)]), 1);
  assert.deepEqual(skillTargets(t, get(t, 0)).targets.map((u) => u.id), [0]);
});

test('instant effects: heal arg = HP (0 = full), cures only matching statuses, sleep with count = turns, HP = 1', () => {
  let s = newBattle(setup([U(0, 0, 1, 1, 3, { hp: 10 }), U(1, 0, 4, 4, W_NONE, { hp: 50 }), U(2, 0, 5, 5), U(9, 1, 7, 7, W_NONE, { hp: 5 })]), 1);
  const max = get(s, 0).maxHp;
  const r = step(s, SKILL(0)); s = r.state;
  assert.equal(get(s, 0).hp, Math.min(max, 40));
  assert.equal(get(s, 1).hp, Math.min(max, 80));
  assert.equal(get(s, 9).hp, 5, 'enemies are not in area 2');
  assert.deepEqual((r.events.find((e) => e.type === 'skillUsed') as { targets: number[] }).targets, [0, 1], 'unit 2 at full HP is filtered');
  // full heal, self + adjacent
  s = reduce(newBattle(setup([U(0, 0, 1, 1, 4), U(1, 0, 1, 2, W_NONE, { hp: 3 }), U(9, 1, 7, 7)]), 1), SKILL(0));
  assert.equal(get(s, 1).hp, get(s, 1).maxHp);
  // cures: paralysis + poison skill; a burnt unit is not a target
  s = newBattle(setup([U(0, 0, 1, 1, 5), U(1, 0, 3, 3, W_NONE, { status: ST.POISON }), U(2, 0, 4, 4, W_NONE, { status: ST.BURN }), U(3, 0, 5, 5, W_NONE, { status: ST.PARALYSIS }), U(9, 1, 7, 7)]), 1);
  assert.deepEqual(skillTargets(s, get(s, 0)).targets.map((u) => u.id), [1, 3]);
  s = reduce(s, SKILL(0));
  assert.deepEqual([1, 2, 3].map((i) => get(s, i).status), [0, ST.BURN, 0]);
  // Grace: heal + sleep for `turns`; at full HP the user is not a target
  s = newBattle(setup([U(0, 0, 1, 1, 39), U(1, 0, 1, 2, W_NONE, { hp: 20 }), U(9, 1, 7, 7)]), 1);
  assert.deepEqual(skillTargets(s, get(s, 0)).targets.map((u) => u.id), [1]);
  s = reduce(s, SKILL(0));
  assert.equal(get(s, 1).hp, get(s, 1).maxHp); assert.equal(get(s, 1).status, ST.SLEEP); assert.equal(get(s, 1).statusCount, 3);
  // skill 62-shaped skill 62: HP 1, Atk +2, Move +2
  s = reduce(newBattle(setup([U(0, 0, 1, 1, 62), U(9, 1, 7, 7)]), 1), SKILL(0));
  assert.equal(get(s, 0).hp, 1); assert.equal(get(s, 0).stages[0], 6); assert.equal(get(s, 0).moveMod, 2);
});

test('stage channels: Def / Def-down / Spd / Acc / crit (clamped to 4) / Move; skill 31 + skill 46 give Atk +1 and Move +1 more', () => {
  let s = reduce(newBattle(setup([U(0, 0, 1, 1, 18), U(9, 1, 7, 7)]), 1), SKILL(0));
  const u = get(s, 0);
  assert.deepEqual(u.stages, [4, 3, 5]); assert.equal(u.accStage, 6); assert.equal(u.critLevel, 4);
  s = reduce(reduce(newBattle(setup([U(0, 0, 1, 1, 31), U(1, 0, 3, 3, 46), U(9, 1, 7, 7)]), 1), SKILL(0)), SKILL(1));
  for (const id of [0, 1]) { assert.equal(get(s, id).stages[0], 7); assert.equal(get(s, id).moveMod, 3); }
  assert.ok(hasSkill(s, get(s, 0), 31) && hasSkill(s, get(s, 0), 46));
});

test('range-only skills end with the action; a defeated source stops working but its counter stays', () => {
  let s = reduce(newBattle(setup([U(0, 0, 1, 1, 2), U(9, 1, 7, 7)]), 1), SKILL(0));
  assert.equal(get(s, 0).moveMod, 2);
  const r = step(reduce(s, { type: 'move', unit: 0, to: { x: 1, y: 4 } }), { type: 'wait', unit: 0 });
  assert.equal(skillCounter(get(r.state, 0), 0), 0);
  assert.equal(get(r.state, 0).moveMod, 0);
  assert.ok(r.events.some((e) => e.type === 'skillEffect' && e.kind === 'expired'));
  // Rally from unit 0 on unit 1, then unit 0 is gone
  s = reduce(newBattle(setup([U(0, 0, 1, 1, 1), U(1, 0, 1, 2), U(9, 1, 7, 7)]), 1), SKILL(0));
  const n = cloneState(s); n.units = n.units.filter((u) => u.id !== 0);
  recompute(n);
  assert.equal(hasSkillEffect(n, get(n, 1), SE.ATK), false);
  assert.equal(hasSkill(n, get(n, 1), 1), true);
  assert.equal(get(n, 1).stages[0], 4);
});

test('move twice: the action comes back once, the move-twice entry is cleared, the own skill stays active until the next own phase', () => {
  let { s, ev } = run(newBattle(setup([U(0, 0, 1, 1, 24), U(9, 1, 7, 7)]), 1), SKILL(0), { type: 'wait', unit: 0 });
  let u = get(s, 0);
  assert.ok(ev.some((e) => e.type === 'skillEffect' && e.kind === 'actAgain'));
  assert.equal(u.hasActed, false); assert.equal(u.secondAction, true); assert.equal(skillCounter(u, 0), 0);
  assert.equal(u.stages[0], 5, 'Atk +1 kept by the second-action flag');
  s = reduce(s, { type: 'wait', unit: 0 });
  assert.equal(get(s, 0).hasActed, true, 'no third action');
  s = reduce(s, END);
  assert.equal(get(s, 0).stages[0], 5, 'still on in the enemy phase');
  s = reduce(s, END);
  u = get(s, 0);
  assert.equal(u.secondAction, false); assert.equal(u.stages[0], 4);
});

test('regen heals floor(maxHP / 8) at the start of the 3 following own phases (turns 4); Energy sets grade 4', () => {
  let s = reduce(newBattle(setup([U(0, 0, 1, 1, 17, { hp: 1 }), U(9, 1, 7, 7)]), 1), SKILL(0));
  const max = get(s, 0).maxHp, hp: number[] = [];
  for (let k = 0; k < 8; k++) { s = reduce(s, END); hp.push(get(s, 0).hp); }
  const h = Math.floor(max / 8);
  assert.deepEqual(hp, [1, 1 + h, 1 + h, 1 + 2 * h, 1 + 2 * h, 1 + 3 * h, 1 + 3 * h, 1 + 3 * h]);
  s = newBattle(setup([U(0, 0, 1, 1, 28), U(9, 1, 7, 7)]), 1);
  const before = get(s, 0).maxHp;
  s = reduce(s, SKILL(0));
  assert.equal(get(s, 0).grade, 4); assert.ok(get(s, 0).maxHp > before);
});

test('skill 45 (area 3) clears every counter of every unit under a skill, allies included; cannot move; climb; block status', () => {
  let s = reduce(newBattle(setup([U(0, 0, 1, 1, 0), U(9, 1, 7, 7, 6)]), 1), SKILL(0));
  s = reduce(s, END);
  assert.deepEqual(skillTargets(s, get(s, 9)).targets.map((u) => u.id), [0]);
  s = reduce(s, SKILL(9));
  assert.equal(skillCounter(get(s, 0), 0), 0); assert.equal(get(s, 0).stages[0], 4);
  assert.equal(canUseSkill(s, get(s, 9)), false);
  // skill 16 shape: no move step, attack and wait stay legal
  s = reduce(newBattle(setup([U(0, 0, 1, 1, 16, { hp: 5 }), U(9, 1, 7, 7)]), 1), SKILL(0));
  assert.equal(get(s, 0).hp, get(s, 0).maxHp);
  assert.deepEqual(validate(s, { type: 'move', unit: 0, to: { x: 1, y: 2 } }), { ok: false, reason: 'cannot_move' });
  assert.ok(!legalActions(s).some((a) => a.type === 'move'));
  s = reduce(newBattle(setup([U(0, 0, 1, 1, 10), U(9, 1, 7, 7)]), 1), SKILL(0));
  assert.equal(canClimb(s, get(s, 0)), true);
  s = reduce(newBattle(setup([U(0, 0, 1, 1, 11), U(9, 1, 7, 7)]), 1), SKILL(0));
  assert.equal(statusBlockReason(s, get(s, 0), ST.PARALYSIS, false), 'skill');
  assert.equal(statusBlockReason(s, get(s, 0), ST.UNTARGETABLE, false), null);
});

// ---------------- hit effects: the scripted RNG fails on any extra draw ----------------
/** Attacker 0 at (1,2) facing N hits defender 9 at (1,1); the defender's skill (if any) is put on directly. */
function duel(attW: number, defW: number, vals: number[], opts: { attSpecies?: number; defSkill?: number } = {}): { s: BattleState; ev: BattleEvent[] } {
  const deps = { rng: scripted(vals) };
  let s = newBattle(setup([U(0, 0, 1, 2, attW, { species: opts.attSpecies || 0 }), U(9, 1, 1, 1, defW)]), 1, deps);
  if (attW !== W_NONE) s = step(s, SKILL(0), deps).state;
  if (opts.defSkill !== undefined) { s = cloneState(s); setSkillCounter(get(s, 9), 9, opts.defSkill, 1); }
  const r = step(s, { type: 'attack', unit: 0, dir: 0 }, deps);
  return { s: r.state, ev: r.events };
}
const dmgEv = (ev: BattleEvent[]) => ev.find((e) => e.type === 'damaged') as Extract<BattleEvent, { type: 'damaged' }>;

test('sure hit skips the hit roll; evade all misses without a draw and beats sure hit; block crits feeds forceSingleStrike', () => {
  assert.equal(dmgEv(duel(8, W_NONE, [DISC, SPREAD]).ev).hit, true);
  assert.throws(() => duel(W_NONE, W_NONE, [DISC, SPREAD]), /over-consumed/, 'without the skill the hit roll is drawn');
  const e = dmgEv(duel(8, W_NONE, [], { defSkill: 9 }).ev);
  assert.equal(e.hit, false); assert.equal(e.damage, 0);
});

test('status chance + arg (24), flinch (26), confusion (31), Viper\'s Bite (27, male warlords only)', () => {
  // Para (chance 10, Link 100 -> threshold 15): roll 40 fails alone, passes with +30
  assert.equal(get(duel(W_NONE, W_NONE, [HIT, DISC, SPREAD, r100(39)], { attSpecies: 5 }).s, 9).status, 0);
  assert.equal(get(duel(12, W_NONE, [HIT, DISC, SPREAD, r100(39)], { attSpecies: 5 }).s, 9).status, ST.PARALYSIS);
  const f = duel(13, W_NONE, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(get(f.s, 9).flinch, 2);
  assert.equal(get(duel(14, W_NONE, [HIT, DISC, SPREAD, r100(0), u32For(4, 1)]).s, 9).status, ST.CONFUSION);
  // skill 41: rand(6) = 1 -> sleep, then the chance roll and the sleep length
  assert.equal(get(duel(15, 0, [HIT, DISC, SPREAD, u32For(6, 1), r100(0), u32For(3, 0)]).s, 9).status, ST.SLEEP);
  assert.equal(get(duel(15, W_FEMALE, [HIT, DISC, SPREAD]).s, 9).status, 0, 'female warlord: no draw, no effect');
  assert.equal(get(duel(15, -1, [HIT, DISC, SPREAD]).s, 9).status, 0, 'no warlord: no effect');
  assert.equal(get(duel(15, W_NONE, [HIT, DISC, SPREAD, u32For(6, 0), r100(0)]).s, 9).status, ST.PARALYSIS, 'a male warlord without a skill is bitten');
});

test('first live source gives the arg (hasEffect); determinism: counters / flags are hashed and cloned', () => {
  const s = reduce(newBattle(setup([U(0, 0, 1, 1, 12), U(9, 1, 7, 7)]), 1), SKILL(0));
  assert.equal(skillEffectArg(s, get(s, 0), SE.STATUS_CHANCE), 30);
  const c = cloneState(s);
  get(c, 0).skillCounters![0].turns = 1;
  assert.equal(skillCounter(get(s, 0), 0), 3, 'clone is deep');
  assert.notEqual(hashState(c), hashState(s));
  const d = cloneState(s); get(d, 0).secondAction = true; assert.notEqual(hashState(d), hashState(s));
  const e = cloneState(s); get(e, 0).skillUsed = false; assert.notEqual(hashState(e), hashState(s));
});

test('CPU placeholder [G]: offensive skills only with an attack from the current cell; heal-and-rest below half HP; AI battles stay legal and deterministic', () => {
  let s = newBattle(setup([U(0, 0, 1, 1, 0), U(9, 1, 7, 7)]), 1);
  assert.equal(cpuWantsSkill(s, get(s, 0)), false);
  s = newBattle(setup([U(0, 0, 1, 2, 0), U(9, 1, 1, 1)]), 1);
  assert.equal(cpuWantsSkill(s, get(s, 0)), true);
  s = newBattle(setup([U(0, 0, 1, 1, 16, { hp: 40 }), U(9, 1, 7, 7)]), 1);
  assert.equal(cpuWantsSkill(s, get(s, 0)), Math.floor((10 * 40) / get(s, 0).maxHp) < 5);
  const units = [U(0, 0, 1, 1, 24), U(1, 0, 2, 1, 31), U(2, 0, 3, 1, 1), U(9, 1, 5, 6, 46), U(10, 1, 6, 6, 13), U(11, 1, 6, 5, 62)];
  const a = simulateAI(setup(units), 7), b = simulateAI(setup(units), 7);
  assert.ok(a.state.over);
  assert.equal(hashState(a.state), hashState(b.state));
  assert.ok(a.actions.some((x) => x.type === 'skill'));
});

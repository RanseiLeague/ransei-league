// Status effects, stat-stage move effects, flinch and the turn structure. INVENTED data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, GameData, MoveDef, RngAlgo, Setup, Unit, UnitSetup } from '../src/index.ts';
import {
  AB, ST, newBattle, step, reduce, replay, validate, legalActions, hashState, cloneState, canCommand, chanceSucceeds, applyFlinch, turnCounter, turnsLeft,
  grantStatusBlock, statusDamageOf, useCureItem, useHeldCureItem, EFX, simulateAI,
} from '../src/index.ts';
import { fixtureData, flatMap, baseRules } from './fixture.ts';
import { levelStats, levelsBase } from '../src/levels.ts';

const u32For = (n: number, r: number): number => Math.ceil((r * 2 ** 32) / n);
const scripted = (vals: number[]): RngAlgo => ({
  name: 'script', init: () => [0],
  step: (st) => { if (st[0] >= vals.length) throw new Error('rng over-consumed at ' + st[0]); return vals[st[0]++]; },
});
const HIT = u32For(100, 0), SPREAD = u32For(21, 10);
/** The rand(21) the resolver draws and discards after a landed hit. */
const DISC = u32For(21, 0);
const r100 = (r: number): number => u32For(100, r);

// ---------------- invented data (type ids follow the rule constants: 1 fire, 5 ice, 7 poison, 16 steel) ----------------
const NT = 17;
const mv = (id: number, name: string, type: number, effects?: { id: number; chance: number }[], extra: Partial<MoveDef> = {}): MoveDef =>
  ({ id, name, type, power: 40, acc: 100, shape: 0, category: 2, ...(effects ? { effects } : {}), ...extra });
const moves: MoveDef[] = [
  mv(0, 'Poke', 0), mv(1, 'Para', 0, [{ id: 37, chance: 100 }]), mv(2, 'Sleepy', 0, [{ id: 38, chance: 100 }]), mv(3, 'Toxic', 0, [{ id: 40, chance: 100 }]),
  mv(4, 'Burner', 1, [{ id: 41, chance: 100 }]), mv(5, 'Froster', 5, [{ id: 42, chance: 100 }]), mv(6, 'Confuser', 0, [{ id: 43, chance: 100 }]),
  mv(7, 'Flincher', 0, [{ id: 44, chance: 100 }]),
  mv(8, 'Dual', 0, [{ id: 37, chance: 10 }], { effectsLink: [{ id: 38, chance: 100 }] }),
  mv(9, 'LowerAtk', 0, [{ id: 27, chance: 100 }]), mv(10, 'RaiseAtk', 0, [{ id: 28, chance: 100 }]), mv(11, 'Ember', 1),
  mv(12, 'Wheel', 1, [{ id: 45, chance: 0 }]), mv(13, 'WakeUp', 0, [{ id: 46, chance: 0 }]), mv(14, 'Random', 0, [{ id: 55, chance: 100 }]),
  mv(15, 'Lower59', 0, [{ id: 59, chance: 100 }]), mv(16, 'Poison', 0, [{ id: 39, chance: 100 }]), mv(17, 'Weak', 0, [{ id: 37, chance: 30 }]),
  mv(18, 'Contact', 0, undefined, { category: 6 }),
];
const mkSp = (id: number, mvId: number, types: number[]) =>
  ({ id, name: 'S' + id, hp: 200, atk: 50, def: 50, spd: 30, types, mov: 1, jumper: false, move: mvId, ability: -1, canSwim: false });
const species = [...moves.map((m, i) => mkSp(i, i, [0])), mkSp(19, 0, [7]), mkSp(20, 0, [16]), mkSp(21, 0, [1]), mkSp(22, 0, [5])];
const SP_POISON = 19, SP_STEEL = 20, SP_FIRE = 21, SP_ICE = 22;
const data: GameData = {
  ...fixtureData, species, moves,
  typeChart: { ...fixtureData.typeChart, n: NT, code: new Array(NT * NT).fill(0) },
  tables: { ...fixtureData.tables, terrainAffinity: Array.from({ length: NT }, () => Array.from({ length: 28 }, () => 0)) },
};

const us = (id: number, side: number, sp: number, x: number, y: number, extra: Partial<UnitSetup> = {}): UnitSetup =>
  ({ id, side, species: sp, warlord: -1, x, y, ...extra });
function setup(units: UnitSetup[], rules: Partial<Setup['rules']> = {}, d: GameData = data, w = 8, h = 8): Setup {
  return { data: d, map: flatMap(w, h), rules: { ...baseRules, ...rules }, units };
}
const go = (s: ReturnType<typeof newBattle>, a: Parameters<typeof step>[1], vals: number[] = []): ReturnType<typeof step> =>
  step({ ...s, rngState: [0] }, a, { rng: scripted(vals) });
const unitOf = (s: { units: Unit[] }, id: number): Unit => s.units.find((u) => u.id === id) as Unit;
const ofType = <T extends BattleEvent['type']>(evs: BattleEvent[], t: T): Extract<BattleEvent, { type: T }>[] =>
  evs.filter((e): e is Extract<BattleEvent, { type: T }> => e.type === t);
const END = { type: 'endTurn' } as const;
/** Side 0 unit 0 (move m) at (0,0) hits side 1 unit 1 at (0,1) (dir 2); fillers keep the battle alive. */
function duel(m: number, targetExtra: Partial<UnitSetup> = {}, attExtra: Partial<UnitSetup> = {}, targetSp: number = 0, rules: Partial<Setup['rules']> = {}) {
  return newBattle(setup([us(0, 0, m, 0, 0, attExtra), us(1, 1, targetSp, 0, 1, targetExtra), us(2, 0, 0, 7, 7), us(3, 1, 0, 6, 7)], rules), 1);
}
const ATTACK = { type: 'attack', unit: 0, dir: 2 } as const;
/** Skip to side 1's phase (side 0 ends its turn). */
const toSide1 = (s: ReturnType<typeof newBattle>, vals: number[] = []): ReturnType<typeof step> => go(s, END, vals);

// ---------------- chance (section 2.3) ----------------

test('chance: rand(100)+1 <= floor(chance * (10 + min(5, tier)) / 10), tier from the attacker Link', () => {
  const mk = (link: number): Unit => ({ ...unitOf(duel(0), 0), link });
  const rolls = (link: number, chance: number, roll: number): boolean => chanceSucceeds(chance, mk(link), { u32: () => r100(roll) });
  // Link 100: tier 5, x1.5: chance 30 -> 45; roll 44 (+1 = 45) passes, roll 45 fails
  assert.equal(rolls(100, 30, 44), true); assert.equal(rolls(100, 30, 45), false);
  // Link 10: tier 0, x1.0: chance 30 passes up to roll 29
  assert.equal(rolls(10, 30, 29), true); assert.equal(rolls(10, 30, 30), false);
  // Link 60 tier 3 (x1.3): 30 -> floor(39)
  assert.equal(rolls(60, 30, 38), true); assert.equal(rolls(60, 30, 39), false);
  // chance 100 always passes, chance 0 never; both still draw
  let draws = 0; const counting = { u32: () => { draws++; return r100(99); } };
  assert.equal(chanceSucceeds(100, mk(1), counting), true); assert.equal(chanceSucceeds(0, mk(100), counting), false); assert.equal(draws, 2);
});

// ---------------- infliction (section 2) ----------------

test('a landed hit inflicts the status of effect 37..43; durations 4 - rand(3) / 4 - rand(4); RNG order hit, spread, duration, chance [E]', () => {
  let r = go(duel(1), ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 1).status, ST.PARALYSIS);
  assert.deepEqual(ofType(r.events, 'statusInflicted').map((e) => [e.unit, e.status, e.by]), [[1, 1, 0]]);
  r = go(duel(2), ATTACK, [HIT, DISC, SPREAD, u32For(3, 2), r100(0)]);
  assert.equal(unitOf(r.state, 1).status, ST.SLEEP); assert.equal(unitOf(r.state, 1).statusCount, 2);     // 4 - 2
  r = go(duel(2), ATTACK, [HIT, DISC, SPREAD, u32For(3, 0), r100(0)]);
  assert.equal(unitOf(r.state, 1).statusCount, 4);
  r = go(duel(6), ATTACK, [HIT, DISC, SPREAD, u32For(4, 3), r100(0)]);
  assert.equal(unitOf(r.state, 1).status, ST.CONFUSION); assert.equal(unitOf(r.state, 1).statusCount, 1);   // 4 - 3
  r = go(duel(16), ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 1).status, ST.POISON);
  assert.equal(unitOf(r.state, 1).statusCount, 0);
  // the duration is drawn before the roll, so a failed roll still costs it
  assert.throws(() => go(duel(2), ATTACK, [HIT, DISC, SPREAD, u32For(3, 0)]), /over-consumed/);
  // a failed chance roll: no status
  r = go(duel(17), ATTACK, [HIT, DISC, SPREAD, r100(45)]);   // Weak 30 %, Link 100 -> 45: roll 45 fails
  assert.equal(unitOf(r.state, 1).status, 0);
  r = go(duel(17), ATTACK, [HIT, DISC, SPREAD, r100(44)]);
  assert.equal(unitOf(r.state, 1).status, ST.PARALYSIS);
});

test('bad poison counter: 1 when the victim army is the running one, else untouched; status 8 / 9 carry the value', () => {
  let r = go(duel(3), ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 1).status, ST.BAD_POISON); assert.equal(unitOf(r.state, 1).statusCount, 0);   // enemy army: untouched
  // friendly fire onto an ally of the running army: counter 1
  const ff = newBattle(setup([us(0, 0, 3, 0, 0), us(1, 0, 0, 0, 1), us(2, 1, 0, 7, 7)], { allowEmptyAttack: true }), 1);
  r = go(ff, ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 1).status, ST.BAD_POISON); assert.equal(unitOf(r.state, 1).statusCount, 1);
  // 54 -> status 9 with a 4 - rand(4) counter, no behaviour; 53 -> 8
  const m9: MoveDef[] = [...moves, mv(19, 'Nine', 0, [{ id: 54, chance: 100 }]), mv(20, 'Eight', 0, [{ id: 53, chance: 100 }])];
  const sp9 = [...species, mkSp(23, 19, [0]), mkSp(24, 20, [0])];
  const d9: GameData = { ...data, moves: m9, species: sp9 };
  const b9 = newBattle(setup([us(0, 0, 23, 0, 0), us(1, 1, 0, 0, 1), us(2, 1, 0, 7, 7)], {}, d9), 1);
  r = go(b9, ATTACK, [HIT, DISC, SPREAD, u32For(4, 1), r100(0)]);
  assert.equal(unitOf(r.state, 1).status, 9); assert.equal(unitOf(r.state, 1).statusCount, 3);
  const b8 = newBattle(setup([us(0, 0, 24, 0, 0), us(1, 1, 0, 0, 1), us(2, 1, 0, 7, 7)], {}, d9), 1);
  r = go(b8, ATTACK, [HIT, DISC, SPREAD, u32For(4, 0), r100(0)]);
  assert.equal(unitOf(r.state, 1).status, 8); assert.equal(unitOf(r.state, 1).statusCount, 4);
});

test('random status (effect 55) on a move: rand(7) only when eligible, then the picked id with the move\'s chance for THAT id (none: 0, never lands) [C]', () => {
  for (let k = 0; k < 7; k++) {
    const dur = k === 1 ? [u32For(3, 0)] : k === 6 ? [u32For(4, 0)] : [];
    const r = go(duel(14), ATTACK, [HIT, DISC, SPREAD, u32For(7, k), ...dur, r100(0)]);
    assert.equal(unitOf(r.state, 1).status, 0, 'k ' + k);
  }
  // an ineligible target (already has a status) draws nothing
  assert.equal(unitOf(go(duel(14, { status: ST.BURN }), ATTACK, [HIT, DISC, SPREAD]).state, 1).status, ST.BURN);
});

test('immunities: type and item 44 before the roll (no draw); abilities (Mold Breaker ignores) and protection items after it [E]; an existing status stays', () => {
  // Poison and Steel resist poison and bad poison; Fire resists burn; Ice resists freeze (nothing is drawn after the hit rolls)
  for (const [m, sp] of [[16, SP_POISON], [16, SP_STEEL], [3, SP_POISON], [3, SP_STEEL], [4, SP_FIRE], [5, SP_ICE]] as const) {
    const r = go(duel(m, {}, {}, sp), ATTACK, [HIT, DISC, SPREAD]);
    assert.equal(unitOf(r.state, 1).status, 0, 'move ' + m + ' vs ' + sp);
    assert.equal(ofType(r.events, 'statusBlocked')[0].reason, 'type');
  }
  // no type immunity for paralysis / sleep / confusion
  assert.equal(unitOf(go(duel(1, {}, {}, SP_STEEL), ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).status, ST.PARALYSIS);
  // item 44 (item 0x2C) blocks burning and freezing only
  assert.equal(unitOf(go(duel(4, { item: 0x2C }), ATTACK, [HIT, DISC, SPREAD]).state, 1).status, 0);
  assert.equal(unitOf(go(duel(5, { item: 0x2C }), ATTACK, [HIT, DISC, SPREAD]).state, 1).status, 0);
  assert.equal(unitOf(go(duel(1, { item: 0x2C }), ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).status, 1);
  // Limber 0x0F / Immunity 0x10 / Own Tempo 0x11
  assert.equal(unitOf(go(duel(1, { ability: AB.LIMBER }), ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).status, 0);
  assert.throws(() => go(duel(1, { ability: AB.LIMBER }), ATTACK, [HIT, DISC, SPREAD]), /over-consumed/);   // the roll comes first
  assert.equal(unitOf(go(duel(16, { ability: AB.IMMUNITY }), ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).status, 0);
  assert.equal(unitOf(go(duel(3, { ability: AB.IMMUNITY }), ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).status, 0);
  const ot = go(duel(6, { ability: AB.OWN_TEMPO }), ATTACK, [HIT, DISC, SPREAD, u32For(4, 0), r100(0)]);
  assert.equal(unitOf(ot.state, 1).status, 0); assert.equal(ofType(ot.events, 'statusBlocked')[0].reason, 'ability');
  // Mold Breaker attacker ignores the ability
  assert.equal(unitOf(go(duel(1, { ability: AB.LIMBER }, { ability: AB.MOLD_BREAKER }), ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).status, 1);
  // protection item kinds: 18 paralysis only, 28 everything
  const prot = (kind: number, m: number) => {
    const b = duel(m); grantStatusBlock(unitOf(b, 1), kind);
    return unitOf(go(b, ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).status;
  };
  assert.equal(prot(18, 1), 0); assert.equal(prot(18, 16), ST.POISON); assert.equal(prot(28, 16), 0); assert.equal(prot(20, 3), 0); assert.equal(prot(23, 5), 0);
  // an existing status is never overwritten and costs no roll
  const sick = go(duel(1, { status: ST.BURN }), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(sick.state, 1).status, ST.BURN);
});

test('the Link-100 attacker uses the second Waza effect set (effectsLink)', () => {
  let r = go(duel(8, {}, { link: 100 }), ATTACK, [HIT, DISC, SPREAD, r100(0), u32For(3, 0)]);
  assert.equal(unitOf(r.state, 1).status, ST.SLEEP);               // set 2: sleep 100 %
  r = go(duel(8, {}, { link: 99 }), ATTACK, [HIT, DISC, SPREAD, r100(5)]);
  assert.equal(unitOf(r.state, 1).status, ST.PARALYSIS);           // set 1: paralysis 10 % (Link 99: tier 4 -> 14 %)
  r = go(duel(8, {}, { link: 99 }), ATTACK, [HIT, DISC, SPREAD, r100(14)]);
  assert.equal(unitOf(r.state, 1).status, 0);
});

test('Fire hit thaws a frozen target (not on a miss / no effect), Wake-Up Slap wakes a sleeper, Flame Wheel thaws its user', () => {
  let r = go(duel(11, { status: ST.FREEZE, statusCount: 5 }), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(r.state, 1).status, 0); assert.equal(unitOf(r.state, 1).statusCount, 0);
  assert.equal(ofType(r.events, 'statusCured')[0].reason, 'fire');
  r = go(duel(0, { status: ST.FREEZE, statusCount: 5 }), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(r.state, 1).status, ST.FREEZE);
  r = go(duel(13, { status: ST.SLEEP, statusCount: 3 }), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(r.state, 1).status, 0); assert.equal(unitOf(r.state, 1).statusCount, 0);   // the counter is cleared too
  // a frozen Flame-Wheel user may act, and thaws after attacking
  const fw = duel(12, {}, { status: ST.FREEZE, statusCount: 2 });
  assert.equal(canCommand(fw, unitOf(fw, 0)), true);
  r = go(fw, ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(r.state, 0).status, 0);
  // an ordinary frozen unit cannot
  const fz = duel(0, {}, { status: ST.FREEZE, statusCount: 2 });
  assert.equal(canCommand(fz, unitOf(fz, 0)), false);
  assert.deepEqual(validate(fz, ATTACK), { ok: false, reason: 'cannot_act' });
});

// ---------------- phase start ----------------

test('paralysis: rand(4) == 0 at the phase start sets "cannot act" (cleared at the phase end); an unparalysed roll leaves the unit free', () => {
  const b = duel(0, { status: ST.PARALYSIS });
  let r = toSide1(b, [u32For(4, 0)]);
  assert.equal(unitOf(r.state, 1).cantAct, true);
  assert.equal(canCommand(r.state, unitOf(r.state, 1)), false);
  assert.equal(ofType(r.events, 'actionSkipped')[0].reason, 'paralysis');
  assert.deepEqual(validate(r.state, { type: 'wait', unit: 1 }), { ok: false, reason: 'cannot_act' });
  assert.ok(!legalActions(r.state).some((a) => 'unit' in a && a.unit === 1));
  assert.ok(legalActions(r.state).some((a) => 'unit' in a && a.unit === 3));
  const r2 = go(r.state, END, []);                   // side 1 ends its phase: flag cleared
  assert.equal(!!unitOf(r2.state, 1).cantAct, false);
  r = toSide1(b, [u32For(4, 1)]);
  assert.equal(!!unitOf(r.state, 1).cantAct, false); assert.equal(canCommand(r.state, unitOf(r.state, 1)), true);
});

test('sleep: counter N is asleep for N-1 own phases and is cured at counter 0; no RNG; Wake-Up cure keeps nothing', () => {
  let s = duel(0, { status: ST.SLEEP, statusCount: 3 });
  s = reduce(s, END);                                                   // phase of side 1: tick 3 -> 2
  assert.equal(unitOf(s, 1).status, ST.SLEEP); assert.equal(unitOf(s, 1).statusCount, 2);
  assert.equal(canCommand(s, unitOf(s, 1)), false);
  s = reduce(reduce(s, END), END);                                      // next side-1 phase: 2 -> 1
  assert.equal(unitOf(s, 1).status, ST.SLEEP); assert.equal(unitOf(s, 1).statusCount, 1);
  s = reduce(reduce(s, END), END);                                      // 1 -> 0: cured
  assert.equal(unitOf(s, 1).status, 0); assert.equal(canCommand(s, unitOf(s, 1)), true);
  // N = 2 sleeps one phase
  let t = duel(0, { status: ST.SLEEP, statusCount: 2 });
  const e = step(t, END); assert.equal(unitOf(e.state, 1).status, ST.SLEEP);
  assert.deepEqual(ofType(e.events, 'actionSkipped').map((x) => x.reason), ['sleep']);
  t = reduce(reduce(e.state, END), END); assert.equal(unitOf(t, 1).status, 0);
  const cured = step(reduce(e.state, END), END); assert.deepEqual(ofType(cured.events, 'statusCured').map((x) => [x.unit, x.status, x.reason]), [[1, 2, 'timer']]);
});

test('freeze: counter counts up each own phase; thaw if counter - 1 > rand(4); thaw clears the counter', () => {
  const b = (c: number) => duel(0, { status: ST.FREEZE, statusCount: c });
  // preset 0 -> tick 1: never thaws (the rand(4) is still drawn)
  for (let k = 0; k < 4; k++) assert.equal(unitOf(toSide1(b(0), [u32For(4, k)]).state, 1).status, ST.FREEZE);
  // preset 1 -> 2: thaws only for rand = 0 (25 %)
  assert.equal(unitOf(toSide1(b(1), [u32For(4, 0)]).state, 1).status, 0);
  assert.equal(unitOf(toSide1(b(1), [u32For(4, 1)]).state, 1).status, ST.FREEZE);
  // preset 2 -> 3: rand 0, 1 (50 %); preset 3 -> 4: rand 0..2 (75 %); preset 4 -> 5: always
  assert.deepEqual([0, 1, 2, 3].map((k) => unitOf(toSide1(b(2), [u32For(4, k)]).state, 1).status), [0, 0, ST.FREEZE, ST.FREEZE]);
  assert.deepEqual([0, 1, 2, 3].map((k) => unitOf(toSide1(b(3), [u32For(4, k)]).state, 1).status), [0, 0, 0, ST.FREEZE]);
  assert.deepEqual([0, 1, 2, 3].map((k) => unitOf(toSide1(b(4), [u32For(4, k)]).state, 1).status), [0, 0, 0, 0]);
  const th = toSide1(b(4), [u32For(4, 3)]);
  assert.equal(unitOf(th.state, 1).statusCount, 0); assert.equal(ofType(th.events, 'statusCured')[0].reason, 'thaw');
  // a still-frozen unit reports the skipped action; the counter keeps counting up to 15
  const fr = toSide1(b(14), [u32For(4, 0)]);
  assert.equal(unitOf(fr.state, 1).statusCount, 0, 'thawed at 15');
  const stuck = duel(0, { status: ST.FREEZE, statusCount: 15 });
  assert.equal(unitOf(go(stuck, END, [u32For(4, 3)]).state, 1).statusCount, 0);
  assert.deepEqual(ofType(toSide1(b(0), [u32For(4, 3)]).events, 'actionSkipped').map((x) => x.reason), ['freeze']);
});

test('RNG order at the phase start: Shed Skin rolls first, then the status rolls in unit order', () => {
  const b = newBattle(setup([us(0, 0, 0, 0, 0), us(9, 0, 0, 7, 7),
    us(1, 1, 0, 5, 5, { status: ST.PARALYSIS }), us(2, 1, 0, 6, 5, { status: ST.BURN, ability: AB.SHED_SKIN }), us(3, 1, 0, 6, 6, { status: ST.PARALYSIS })]), 1);
  // order: Shed Skin (unit 2) rand(2) = 0 cures burn; then unit 1 rand(4) = 0 (paralysed), unit 3 rand(4) = 2 (free)
  const r = go(b, END, [u32For(2, 0), u32For(4, 0), u32For(4, 2)]);
  assert.equal(unitOf(r.state, 2).status, 0);
  assert.equal(unitOf(r.state, 1).cantAct, true); assert.equal(!!unitOf(r.state, 3).cantAct, false);
});

test('confusion: rand(2) == 0 hops to a reach cell (rand(count), cell-index order), a second rand(2) == 0 attacks a random facing that passes', () => {
  const mk = (count: number) => newBattle(setup([us(0, 0, 0, 1, 0), us(9, 0, 0, 2, 2), us(1, 1, 0, 1, 1, { status: ST.CONFUSION, statusCount: count }), us(3, 1, 0, 2, 1)], {}, data, 3, 3), 1);
  // counter 1: cured at the first phase start, no roll drawn (a scripted RNG with no values would throw)
  const c1 = go(mk(1), END, []);
  assert.equal(unitOf(c1.state, 1).status, 0);
  // counter 2: confused this phase; rand(2) = 1: nothing happens
  const c2 = go(mk(2), END, [u32For(2, 1)]);
  assert.equal(unitOf(c2.state, 1).status, ST.CONFUSION); assert.equal(unitOf(c2.state, 1).statusCount, 1);
  assert.equal(unitOf(c2.state, 1).hasActed, false);
  // rand(2) = 0: a cell of the reach set (cell-index order: (0,1), own (1,1), (1,2)), the second rand(2) = 0, then the facing among those with an enemy
  // (north: unit 0 at (1,0)), then the attack rolls
  const hop = go(mk(2), END, [u32For(2, 0), u32For(3, 1), u32For(2, 0), u32For(1, 0), HIT, DISC, SPREAD]);
  const ev = ofType(hop.events, 'confusionHop')[0];
  assert.deepEqual([ev.unit, ev.to.x, ev.to.y, ev.dir], [1, 1, 1, 0]);
  assert.ok(hop.events.some((e) => e.type === 'attacked' && e.unit === 1 && e.dir === 0));
  assert.ok(ofType(hop.events, 'damaged').some((e) => e.unit === 1 && e.target === 0 && e.damage > 0));
  assert.equal(unitOf(hop.state, 1).hasActed, true);
  assert.equal(unitOf(hop.state, 1).status, ST.CONFUSION);
  // another cell is drawn: the unit moves there; no facing holds an enemy from (0,1), so no attack, but the action ends
  const mv1 = go(mk(2), END, [u32For(2, 0), u32For(3, 0), u32For(2, 0)]);
  assert.deepEqual(ofType(mv1.events, 'moved').map((e) => [e.unit, e.to.x, e.to.y]), [[1, 0, 1]]);
  assert.equal(ofType(mv1.events, 'attacked').length, 0);
  assert.deepEqual([unitOf(mv1.state, 1).x, unitOf(mv1.state, 1).y, unitOf(mv1.state, 1).hasActed], [0, 1, true]);
  // the second rand(2) = 1: the unit hops but does not attack, even with an enemy in front; no facing draw
  const still = go(mk(2), END, [u32For(2, 0), u32For(3, 1), u32For(2, 1)]);
  assert.equal(ofType(still.events, 'attacked').length, 0);
  assert.equal(ofType(still.events, 'confusionHop')[0].dir, undefined);
  assert.equal(unitOf(still.state, 1).hasActed, true);
  // unit flag +0xC bit 0: no roll at all
  const fl = mk(2); unitOf(fl, 1).noStatusKill = true;
  assert.equal(ofType(go(fl, END, []).events, 'confusionHop').length, 0);
});

test('flinch: a hit on the enemy army sets 2, the target loses its next phase action; applyFlinch rules (Inner Focus, sleep, already flinched, running army)', () => {
  const r = go(duel(7), ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 1).flinch, 2);
  assert.deepEqual(ofType(r.events, 'flinched').map((e) => [e.unit, e.delayed]), [[1, true]]);
  const e = go(r.state, END, []);                     // side 1's phase start: 2 -> 1, action lost
  assert.equal(unitOf(e.state, 1).flinch, 1); assert.equal(unitOf(e.state, 1).hasActed, true);
  assert.deepEqual(ofType(e.events, 'actionSkipped').map((x) => x.reason), ['flinch']);
  assert.deepEqual(validate(e.state, { type: 'wait', unit: 1 }), { ok: false, reason: 'already_acted' });
  const e2 = go(go(e.state, END).state, END);         // one more full round: 1 -> 0 at the next own phase start, acts normally
  assert.equal(unitOf(e2.state, 1).flinch, 0); assert.equal(unitOf(e2.state, 1).hasActed, false);
  // direct API
  const s = duel(0), emit = (_e: BattleEvent): void => {};
  const A = unitOf(s, 0), B = unitOf(s, 1), none = { u32: () => { throw new Error('no draw expected'); } };
  assert.equal(applyFlinch(s, A, B, null, none, emit), true);                // running army, not acted: lost now
  assert.deepEqual([A.flinch, A.hasActed], [1, true]);
  assert.equal(applyFlinch(s, A, B, null, none, emit), false);               // already flinched
  const sl = duel(0, { status: ST.SLEEP }); assert.equal(applyFlinch(sl, unitOf(sl, 1), unitOf(sl, 0), null, none, emit), false);
  const fr = duel(0, { status: ST.FREEZE }); assert.equal(applyFlinch(fr, unitOf(fr, 1), unitOf(fr, 0), null, none, emit), false);
  const inf = duel(0, { ability: AB.INNER_FOCUS }); assert.equal(applyFlinch(inf, unitOf(inf, 1), unitOf(inf, 0), null, none, emit), false);
  const infMb = duel(0, { ability: AB.INNER_FOCUS }, { ability: AB.TURBOBLAZE }); assert.equal(applyFlinch(infMb, unitOf(infMb, 1), unitOf(infMb, 0), null, none, emit), true);
  const dead = duel(0); unitOf(dead, 1).hp = 0; assert.equal(applyFlinch(dead, unitOf(dead, 1), unitOf(dead, 0), null, none, emit), false);
});

// ---------------- LEVELS flinch: Gen V mapping (design choice, replaces the ROM carry-over 'Flinch') ----------------
const DESIGN = { 0: { index: 0, base: { hp: 60, atk: 60, def: 60, spa: 60, sdf: 60, spe: 60 } } } as unknown as GameData['design'];
/** Levels flags on; side 0 units are level 50 and side 1 units level 10, so side 0 is the faster side unless a test says otherwise. */
const lv = (s: ReturnType<typeof newBattle>): ReturnType<typeof newBattle> => ({ ...s, data: { ...s.data, design: DESIGN }, rules: { ...s.rules, levels: true },
  units: s.units.map((u) => ({ ...u, level: u.side === 0 ? 50 : 10, bonus: u.bonus ?? [0, 0, 0, 0] })) });

test('LEVELS flinch: works only on a unit that has not acted yet this round; the later army loses its action in the same round', () => {
  const emit = (_e: BattleEvent): void => {}, none = { u32: () => { throw new Error('no draw expected'); } };
  const s = lv(duel(0));                                          // side 0 runs first: side 1 acts later this round
  assert.equal(applyFlinch(s, unitOf(s, 1), unitOf(s, 0), null, none, emit), true);
  assert.equal(unitOf(s, 1).flinch, 2);
  const e = go(s, END, []);                                       // side 1's phase start: the action is lost, the same round
  assert.deepEqual(ofType(e.events, 'actionSkipped').map((x) => x.reason), ['flinch']);
});

test('LEVELS flinch: a unit whose phase already passed this round cannot be flinched (no carry-over), and no roll is drawn', () => {
  const s = lv(toSide1(duel(0)).state);                           // side 1's phase: side 0 already acted this round
  assert.equal(s.side, 1);
  let draws = 0;
  assert.equal(applyFlinch(s, unitOf(s, 0), unitOf(s, 1), 100, { u32: () => { draws++; return 0; } }, () => {}), false);
  assert.equal(draws, 0); assert.equal(unitOf(s, 0).flinch || 0, 0);
  const next = go(go(s, END).state, END);                         // side 0 acts normally in the next round
  assert.deepEqual(ofType(next.events, 'actionSkipped').map((x) => x.reason), []);
});

test('LEVELS flinch: the running army can flinch only its own units that have not acted; an acted unit is out', () => {
  const s = lv(duel(0)), emit = (_e: BattleEvent): void => {}, none = { u32: () => { throw new Error('no draw expected'); } };
  const A = unitOf(s, 0), C = unitOf(s, 2);
  unitOf(s, 1).level = 60;                                         // faster than both, so only the acted rule decides
  A.hasActed = true;
  assert.equal(applyFlinch(s, A, unitOf(s, 1), null, none, emit), false);
  assert.equal(applyFlinch(s, C, unitOf(s, 1), null, none, emit), true); assert.equal(C.flinch, 1);
});

test('LEVELS flinch: at most one lost action per round (a second flinch in the same round is refused); a chain across rounds is only luck', () => {
  const emit = (_e: BattleEvent): void => {}, none = { u32: () => { throw new Error('no draw expected'); } };
  let st = lv(duel(0));
  assert.equal(applyFlinch(st, unitOf(st, 1), unitOf(st, 0), null, none, emit), true);
  assert.equal(applyFlinch(st, unitOf(st, 1), unitOf(st, 0), null, none, emit), false);        // two attackers in one round: one flinch
  const lost: number[] = [];
  for (let round = 0; round < 4; round++) {                       // flinch it again at every chance for four rounds
    if (st.side === 0) applyFlinch(st, unitOf(st, 1), unitOf(st, 0), null, none, emit);
    const a = go(st, END, []);
    lost.push(ofType(a.events, 'actionSkipped').filter((x) => x.unit === 1).length);
    st = go(a.state, END, []).state;
  }
  assert.ok(lost.every((v) => v <= 1), 'never more than one lost action per round ' + lost.join(','));
});

test('LEVELS flinch: Inner Focus blocks it (Mold Breaker pierces); sleeping and frozen targets are not flinched; skill chance goes through the same roll', () => {
  const emit = (_e: BattleEvent): void => {}, none = { u32: () => { throw new Error('no draw expected'); } };
  const inf = lv(duel(0, { ability: AB.INNER_FOCUS })); assert.equal(applyFlinch(inf, unitOf(inf, 1), unitOf(inf, 0), null, none, emit), false);
  const mb = lv(duel(0, { ability: AB.INNER_FOCUS }, { ability: AB.TURBOBLAZE })); assert.equal(applyFlinch(mb, unitOf(mb, 1), unitOf(mb, 0), null, none, emit), true);
  const sl = lv(duel(0, { status: ST.SLEEP })); assert.equal(applyFlinch(sl, unitOf(sl, 1), unitOf(sl, 0), null, none, emit), false);
  const fr = lv(duel(0, { status: ST.FREEZE })); assert.equal(applyFlinch(fr, unitOf(fr, 1), unitOf(fr, 0), null, none, emit), false);
  const ch = lv(duel(0)); assert.equal(applyFlinch(ch, unitOf(ch, 1), unitOf(ch, 0), 30, { u32: () => r100(0) }, emit), true);
  const ch2 = lv(duel(0)); assert.equal(applyFlinch(ch2, unitOf(ch2, 1), unitOf(ch2, 0), 30, { u32: () => r100(99) }, emit), false);
});

test('LEVELS flinch: Speed gate (Gen V move order): a target that is as fast or faster than the attacker is never flinched; no immunity, a flinch can repeat by luck', () => {
  const emit = (_e: BattleEvent): void => {}, none = { u32: () => { throw new Error('no draw expected'); } };
  const slow = lv(duel(0)); for (const u of slow.units) if (u.side === 0) u.level = 5;           // attacker slower than the target
  assert.equal(applyFlinch(slow, unitOf(slow, 1), unitOf(slow, 0), 100, none, emit), false);
  const same = lv(duel(0)); for (const u of same.units) u.level = 20;                           // equal Speed: the target counts as moving first
  assert.equal(applyFlinch(same, unitOf(same, 1), unitOf(same, 0), 100, none, emit), false);
  const para = lv(duel(0)); unitOf(para, 0).status = ST.PARALYSIS; unitOf(para, 0).level = 12;   // paralysis quarters Speed: 12 is slower than level 10 then
  assert.equal(applyFlinch(para, unitOf(para, 1), unitOf(para, 0), 100, { u32: () => 0 }, emit), false);
  // the counter is cleared at the end of the flinched unit's own phase: next round it can be flinched again
  const s0 = lv(duel(0)); assert.equal(applyFlinch(s0, unitOf(s0, 1), unitOf(s0, 0), null, none, emit), true);
  const r1 = go(go(s0, END, []).state, END, []);                                                 // side 1 lost its action, then side 0 phase of round 2
  assert.equal(unitOf(r1.state, 1).flinch || 0, 0);
  assert.equal(applyFlinch(r1.state, unitOf(r1.state, 1), unitOf(r1.state, 0), null, none, emit), true);
});

// ---------------- LEVELS confusion: Gen V self-hit (design choice, replaces the ROM hop) ----------------
test('LEVELS confusion: the 50 % roll stays; on it the unit hits itself for Gen V power 40 typeless physical (own Atk vs own Def, spread) and loses the action; no hop', () => {
  const mk = () => lv(newBattle(setup([us(0, 0, 0, 1, 0), us(9, 0, 0, 2, 2), us(1, 1, 0, 1, 1, { status: ST.CONFUSION, statusCount: 3 }), us(3, 1, 0, 2, 1)], {}, data, 3, 3), 1));
  const none = go(mk(), END, [u32For(2, 1)]);                                      // roll 1: acts normally
  assert.equal(unitOf(none.state, 1).hp, unitOf(mk(), 1).hp); assert.equal(unitOf(none.state, 1).hasActed, false);
  const hit = go(mk(), END, [u32For(2, 0), u32For(16, 15)]);                       // roll 0: self hit, spread 100 %
  const u0 = unitOf(mk(), 1), d = DESIGN![0], st = levelStats(d, 10, [0, 0, 0, 0]), want = Math.min(u0.hp, levelsBase(10, 40, st.atk, st.def));
  assert.equal(u0.hp - unitOf(hit.state, 1).hp, want);
  assert.equal(unitOf(hit.state, 1).hasActed, true);
  assert.deepEqual(ofType(hit.events, 'actionSkipped').map((e) => e.reason), ['confusion']);
  assert.deepEqual(ofType(hit.events, 'statusDamage').map((e) => [e.unit, e.damage, e.status]), [[1, want, ST.CONFUSION]]);
  assert.equal(ofType(hit.events, 'confusionHop').length, 0); assert.equal(ofType(hit.events, 'moved').length, 0);
  const low = go(mk(), END, [u32For(2, 0), u32For(16, 0)]);                        // spread 85 %
  assert.equal(u0.hp - unitOf(low.state, 1).hp, Math.max(1, Math.floor((levelsBase(10, 40, st.atk, st.def) * 85) / 100)));
  const ko = mk(); unitOf(ko, 1).hp = 1; const dead = go(ko, END, [u32For(2, 0), u32For(16, 15)]);
  assert.equal(dead.state.units.some((u) => u.id === 1), false); assert.equal(ofType(dead.events, 'ko').length, 1);
});

test('LEVELS flinch: Steadfast raises on a flinch that takes effect and only then', () => {
  const emit = (_e: BattleEvent): void => {}, none = { u32: () => { throw new Error('no draw expected'); } };
  const ok = lv(duel(0, { ability: AB.STEADFAST })); applyFlinch(ok, unitOf(ok, 1), unitOf(ok, 0), null, none, emit); assert.equal(unitOf(ok, 1).counter, 2);
  const late = lv(toSide1(duel(0, {}, { ability: AB.STEADFAST })).state); applyFlinch(late, unitOf(late, 0), unitOf(late, 1), null, none, emit); assert.ok((unitOf(late, 0).counter || 0) !== 2);
});

test('flag off (ROM rules): the flinch still carries to the next phase of a unit that already acted (unchanged)', () => {
  const emit = (_e: BattleEvent): void => {}, none = { u32: () => { throw new Error('no draw expected'); } };
  const s = toSide1(duel(0)).state;
  assert.equal(applyFlinch(s, unitOf(s, 0), unitOf(s, 1), null, none, emit), true); assert.equal(unitOf(s, 0).flinch, 2);
});

test('ability 35: a contact hit on the owner flinches the attacker (30 % roll made by the ability)', () => {
  const b = newBattle(setup([us(0, 0, 18, 0, 0), us(1, 1, 0, 0, 1, { ability: AB.TENACITY }), us(2, 0, 0, 7, 7), us(3, 1, 0, 6, 7)]), 1);
  const r = go(b, ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 0).flinch, 2);
  const none = go(b, ATTACK, [HIT, DISC, SPREAD, r100(30)]);
  assert.equal(unitOf(none.state, 0).flinch ?? 0, 0);
});

// ---------------- phase end ----------------

test('poison and burn: maxHP>>3 at the end of the afflicted army phase (not of the enemy phase); bad poison (min(15,count)*maxHP)>>4 with the counter ticking each own phase', () => {
  const b = newBattle(setup([us(0, 0, 0, 0, 0), us(9, 0, 0, 7, 7), us(1, 1, 0, 3, 3, { status: ST.POISON }), us(2, 1, 0, 4, 3, { status: ST.BURN }),
    us(3, 1, 0, 5, 3, { status: ST.BAD_POISON, statusCount: 0 }), us(4, 0, 0, 2, 2, { status: ST.POISON })]), 1);
  const max = unitOf(b, 1).maxHp;
  let r = step(b, END);                              // side 0 ends: its poisoned unit 4 takes damage; side 1's units start their phase (bad poison ticks to 1)
  assert.equal(unitOf(r.state, 4).hp, max - (max >> 3));
  assert.deepEqual(ofType(r.events, 'statusDamage').map((e) => [e.unit, e.status, e.damage]), [[4, 3, max >> 3]]);
  assert.equal(unitOf(r.state, 1).hp, max); assert.equal(unitOf(r.state, 3).statusCount, 1);
  r = step(r.state, END);                           // side 1 ends: its damage
  const dmg = r.events.filter((e) => e.type === 'statusDamage') as Extract<BattleEvent, { type: 'statusDamage' }>[];
  assert.deepEqual(dmg.map((e) => [e.unit, e.damage]), [[1, max >> 3], [2, max >> 3], [3, (1 * max) >> 4]]);
  r = step(step(r.state, END).state, END);          // next round: counter 2
  assert.equal(unitOf(r.state, 3).statusCount, 2);
  assert.equal(ofType(r.events, 'statusDamage').find((e) => e.unit === 3)!.damage, (2 * max) >> 4);
  // formula pieces
  assert.equal(statusDamageOf({ ...unitOf(b, 3), statusCount: 20 }), (15 * max) >> 4);
  assert.equal(statusDamageOf({ ...unitOf(b, 3), status: 0 }), 0);
});

test('status damage can KO (removes the unit, annihilation can end the battle); the noStatusKill hook leaves 1 HP', () => {
  const mk = (extra: Partial<UnitSetup>, hook = false) => {
    const b = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 3, 3, { status: ST.BURN, hp: 3, ...extra }), us(2, 1, 0, 4, 3)]), 1);
    if (hook) unitOf(b, 1).noStatusKill = true;
    return reduce(b, END);
  };
  const dead = step(mk({}), END);
  assert.deepEqual(ofType(dead.events, 'ko').map((e) => e.unit), [1]);
  assert.equal(dead.state.units.some((u) => u.id === 1), false);
  assert.equal(unitOf(mk({}, true), 1).hp, 3);        // not yet damaged before its own phase ends
  assert.equal(unitOf(step(mk({}, true), END).state, 1).hp, 1);
  // exact boundary: damage equal to HP kills, one less leaves 1
  const edge = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 3, 3, { status: ST.BURN }), us(2, 1, 0, 4, 3)]), 1);
  const max = unitOf(edge, 1).maxHp; unitOf(edge, 1).hp = (max >> 3) + 1;
  assert.equal(unitOf(step(reduce(edge, END), END).state, 1).hp, 1);
  unitOf(edge, 1).hp = max >> 3;
  assert.equal(step(reduce(edge, END), END).state.units.some((u) => u.id === 1), false);
  // the last unit of a side dying ends the battle
  const last = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 3, 3, { status: ST.POISON, hp: 1 })]), 1);
  const fin = step(reduce(last, END), END);
  assert.equal(fin.state.over, true); assert.equal(fin.state.winner, 0);
  assert.equal(ofType(fin.events, 'battleEnd')[0].reason, 'annihilation');
});

// ---------------- stat-stage effects (section 4) ----------------

test('lower-target effect: timer 2 on the enemy army covers its next phase and ends at the start of the one after; stages derive from the timers', () => {
  const b = duel(9);
  let r = go(b, ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 1).stages[0], 3);
  assert.deepEqual(ofType(r.events, 'stageEffect').map((e) => [e.unit, e.target, e.effect, e.channel, e.delta]), [[0, 1, 27, 'atk', -1]]);
  r = step(r.state, END);                           // side 1's phase starts: timer 2 -> 1, still lowered
  assert.equal(unitOf(r.state, 1).stages[0], 3);
  r = step(step(r.state, END).state, END);          // side 0 ends, side 1 starts again: 1 -> 0, back to neutral
  assert.equal(unitOf(r.state, 1).stages[0], 4);
  assert.equal(unitOf(r.state, 1).relations!.length, 0);
});

test('stage effects: a second hit from the same attacker is refused while its timer is 2; different attackers stack; floor at stage 0; Clear Body blocks after the roll [E]', () => {
  const b = newBattle(setup([us(0, 0, 9, 0, 0), us(5, 0, 9, 1, 1), us(1, 1, 0, 0, 1), us(3, 1, 0, 6, 7)]), 1);
  let r = go(b, ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 1).stages[0], 3);
  // the same attacker cannot re-hit (a fresh unit 0 action is not possible in the same phase, so simulate via a second attacker)
  const second = go(r.state, { type: 'attack', unit: 5, dir: 3 }, [HIT, DISC, SPREAD, r100(0)]);   // unit 5 at (1,1) faces west to (0,1)
  assert.equal(unitOf(second.state, 1).stages[0], 2, 'two sources stack');
  const dup = cloneState(r.state); dup.units.find((u) => u.id === 0)!.hasActed = false;
  const again = go(dup, ATTACK, [HIT, DISC, SPREAD]);                                              // pair timer >= 2: no roll drawn
  assert.equal(unitOf(again.state, 1).stages[0], 3);
  // floor
  const low = duel(9, { stages: [0, 4, 4] });
  assert.equal(unitOf(go(low, ATTACK, [HIT, DISC, SPREAD]).state, 1).stages[0], 0);
  // Clear Body, and Mold Breaker ignoring it
  assert.equal(unitOf(go(duel(9, { ability: AB.CLEAR_BODY }), ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).stages[0], 4);
  assert.throws(() => go(duel(9, { ability: AB.CLEAR_BODY }), ATTACK, [HIT, DISC, SPREAD]), /over-consumed/);
  assert.equal(unitOf(go(duel(9, { ability: AB.CLEAR_BODY }, { ability: AB.MOLD_BREAKER }), ATTACK, [HIT, DISC, SPREAD, r100(0)]).state, 1).stages[0], 3);
});

test('self-raise (28): timer 2 covers the rest of this phase, the enemy phase and the own next phase; Atk +1 per source, capped at stage 8', () => {
  let r = go(duel(10), ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 0).stages[0], 5);
  r = step(r.state, END);                           // enemy phase
  assert.equal(unitOf(r.state, 0).stages[0], 5);
  r = step(r.state, END);                           // own next phase: tick 2 -> 1, still raised
  assert.equal(unitOf(r.state, 0).stages[0], 5);
  r = step(step(r.state, END).state, END);          // the phase after: 1 -> 0, neutral
  assert.equal(unitOf(r.state, 0).stages[0], 4);
  assert.equal(unitOf(go(duel(10, {}, { stages: [8, 4, 4] }), ATTACK, [HIT, DISC, SPREAD]).state, 0).stages[0], 8);   // already max: nothing, no roll
  // effect 59 lowers the user's Atk and Def
  const l = go(duel(15), ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.deepEqual(unitOf(l.state, 0).stages, [3, 3, 4]);
});

// ---------------- turn structure ----------------

test('turn structure: phases alternate; the turn counter steps between slot 0 and slot 1; "turns left" = limit - counter; time-up after slot 0\'s last phase, slot 1 wins', () => {
  let s = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 7, 7)], { turnLimit: 3 }), 1);
  const seen: [number, number, number, number][] = [];
  const log = (): void => { seen.push([s.phase, s.side, turnCounter(s), turnsLeft(s)]); };
  log();
  const evs: BattleEvent[] = [];
  while (!s.over) { const r = step(s, END); evs.push(...r.events); s = r.state; if (!s.over) log(); }
  // phase 1: slot 0, turn 0, 3 left; phase 2: slot 1, turn 1; phase 3: slot 0, turn 1 ...
  assert.deepEqual(seen, [[1, 0, 0, 3], [2, 1, 1, 2], [3, 0, 1, 2], [4, 1, 2, 1], [5, 0, 2, 1]]);
  assert.equal(s.phase, 6, 'time-up fires right after slot 0\'s 3rd phase');
  assert.equal(s.winner, 1);
  assert.deepEqual(evs.slice(-2).map((e) => e.type), ['timeUp', 'battleEnd']);
  assert.equal(ofType(evs, 'turnStart').length, 4);
  assert.equal((evs.slice(-1)[0] as Extract<BattleEvent, { type: 'battleEnd' }>).reason, 'timeout');
  // a draw option and the attacker side
  let d = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 7, 7)], { turnLimit: 1, timeout: 'draw' }), 1);
  d = reduce(d, END); assert.equal(d.over, true); assert.equal(d.winner, -1);
  // legacy rules: whole rounds
  let l = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 7, 7)], { turnLimit: 2, status: false }), 1);
  for (let i = 0; i < 3; i++) l = reduce(l, END);
  assert.equal(l.over, false); l = reduce(l, END); assert.equal(l.over, true);
});

test('win condition hook for the undecoded camp type runs after the kill-all check, at the phase end and after attacks', () => {
  const b = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 7, 7)]), 1);
  let calls = 0;
  const never = { winCondition: () => { calls++; return null; } };
  assert.equal(step(b, END, { hooks: never }).state.over, false); assert.ok(calls >= 1);
  const win = step(b, END, { hooks: { winCondition: () => 1 } }).state;
  assert.equal(win.over, true); assert.equal(win.winner, 1);
  const att = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 0, 1), us(2, 1, 0, 7, 7)]), 1);
  const r = step({ ...att, rngState: [0] }, ATTACK, { hooks: { winCondition: () => 0 }, rng: scripted([HIT, DISC, SPREAD]) });
  assert.equal(r.state.over, true); assert.equal(r.state.winner, 0);
});

// ---------------- off switch, determinism, hashing ----------------

test('rules.status = false: statuses are inert (no cannot_act, no damage, no move effects, no ticks)', () => {
  const off = { status: false };
  const b = duel(1, { status: ST.SLEEP, statusCount: 1 }, {}, 0, off);
  const t = newBattle(setup([us(0, 0, 1, 0, 0, { status: ST.FREEZE }), us(1, 1, 0, 0, 1, { status: ST.POISON }), us(2, 1, 0, 7, 7)], off), 1);
  assert.equal(canCommand(t, unitOf(t, 0)), true);
  assert.equal(validate(t, ATTACK).ok, true);
  const r = go(t, ATTACK, [HIT, DISC, SPREAD]);
  assert.equal(unitOf(r.state, 1).status, ST.POISON);                 // nothing replaced it
  const e = step(r.state, END);
  assert.equal(ofType(e.events, 'statusDamage').length, 0);
  assert.equal(unitOf(b, 1).statusCount, 1);
  // legacy only: the old placeholder sleep timer (abilities.ts turnStartTimers) still runs the sleep count down at the owner's turn start [G]
  assert.equal(unitOf(reduce(b, END), 1).status, 0);
});

test('determinism: replay of the same actions gives the same hash; every new unit field is hashed and cloned', () => {
  const s0 = setup([us(0, 0, 6, 0, 0), us(1, 1, 6, 0, 1), us(2, 0, 0, 7, 7), us(3, 1, 9, 6, 7)]);
  const acts = [ATTACK, END, END, END];
  const a = replay(s0, 42, acts as any), b = replay(s0, 42, acts as any);
  assert.equal(hashState(a), hashState(b));
  assert.notEqual(hashState(a), hashState(replay(s0, 43, acts as any)));
  const base = newBattle(setup([us(0, 0, 0, 0, 0), us(1, 1, 0, 7, 7)]), 1);
  const h0 = hashState(base);
  const variants: ((u: Unit) => void)[] = [
    (u) => { u.statusCount = 3; }, (u) => { u.cantAct = true; }, (u) => { u.flinch = 2; }, (u) => { u.noStatusKill = true; },
    (u) => { u.blockKind = 18; }, (u) => { u.blockTimer = 2; }, (u) => { u.status = 9; },
    (u) => { u.relations = [{ from: 1, kind: 2, value: 2, effect: 27 }]; },
  ];
  const seen = new Set<string>([h0]);
  for (const v of variants) {
    const c = cloneState(base); v(c.units[0]);
    const h = hashState(c); assert.ok(!seen.has(h), 'variant not hashed'); seen.add(h);
    const cc = cloneState(c); assert.equal(hashState(cc), h, 'clone keeps the field');
  }
  const p = cloneState(base); p.phase = 5; assert.notEqual(hashState(p), h0);
  const x = cloneState(base); x.units[0].relations = [{ from: 1, kind: 2, value: 2, effect: 27 }];
  const y = cloneState(x); y.units[0].relations![0].effect = 30;
  assert.notEqual(hashState(x), hashState(y));
});

test('AI vs AI on statuses: sleeping / frozen / paralysed units are skipped (no illegal action), battle finishes deterministically', () => {
  const s0 = setup([us(0, 0, 1, 1, 1), us(1, 0, 2, 1, 3), us(2, 1, 5, 6, 1), us(3, 1, 6, 6, 3), us(4, 0, 16, 2, 6), us(5, 1, 7, 5, 6)], { turnLimit: 6 });
  const a = simulateAI(s0, 5), b = simulateAI(s0, 5);
  assert.equal(a.state.over, true);
  assert.equal(hashState(a.state), hashState(b.state));
  for (const seed of [1, 2, 3]) assert.equal(simulateAI(s0, seed).state.over, true);
});

test('EFX ids are the documented effect ids', () => {
  assert.deepEqual([EFX.PARALYSIS, EFX.FREEZE, EFX.CONFUSION, EFX.FLINCH, EFX.FLAME_WHEEL, EFX.WAKE_UP], [37, 42, 43, 44, 45, 46]);
});

// ---------------- confirmed order of the after-hit effects ----------------

test('flinch: one roll, drawn before the Inner Focus / sleep / freeze blocks; an already flinched target draws nothing [E]', () => {
  for (const extra of [{ ability: AB.INNER_FOCUS }, { status: ST.SLEEP, statusCount: 3 }, { status: ST.FREEZE, statusCount: 1 }] as Partial<UnitSetup>[]) {
    const r = go(duel(7, extra), ATTACK, [HIT, DISC, SPREAD, r100(0)]);
    assert.equal(unitOf(r.state, 1).flinch || 0, 0);
    assert.throws(() => go(duel(7, extra), ATTACK, [HIT, DISC, SPREAD]), /over-consumed/);
  }
  const fl = duel(7); unitOf(fl, 1).flinch = 2;
  assert.equal(unitOf(go(fl, ATTACK, [HIT, DISC, SPREAD]).state, 1).flinch, 2);
});

test('slot order: effect_b (slot 0) resolves before effect_a (slot 1); the Link-100 set replaces both [E]', () => {
  // slots [paralysis 100, confusion 100]: paralysis lands first, so confusion finds a status and draws nothing
  const two: MoveDef[] = [...moves, mv(19, 'Two', 0, [{ id: 37, chance: 100 }, { id: 43, chance: 100 }])];
  const d2: GameData = { ...data, moves: two, species: [...species, mkSp(23, 19, [0])] };
  const r = go(newBattle(setup([us(0, 0, 23, 0, 0), us(1, 1, 0, 0, 1), us(2, 1, 0, 7, 7)], {}, d2), 1), ATTACK, [HIT, DISC, SPREAD, r100(0)]);
  assert.equal(unitOf(r.state, 1).status, ST.PARALYSIS);
});

test('recharge (effect 23): user timer 2 after the hit, no draw; it cannot be commanded while the timer is >= 1; Link 100 drops it [E / C]', () => {
  const rc: MoveDef[] = [...moves, mv(19, 'Wrecker', 0, [{ id: 23, chance: 0 }], { effectsLink: [] })];
  const d3: GameData = { ...data, moves: rc, species: [...species, mkSp(23, 19, [0])] };
  const b = (link: number) => newBattle(setup([us(0, 0, 23, 0, 0, { link }), us(1, 1, 0, 0, 1), us(2, 1, 0, 7, 7)], {}, d3), 1);
  let r = go(b(50), ATTACK, [HIT, DISC, SPREAD]);
  assert.deepEqual(unitOf(r.state, 0).relations!.map((x) => [x.from, x.effect, x.value]), [[0, 23, 2]]);
  r = step(step(r.state, END).state, END);                    // own next phase: timer 2 -> 1
  assert.equal(canCommand(r.state, unitOf(r.state, 0)), false);
  r = step(step(r.state, END).state, END);                    // 1 -> 0: free again
  assert.equal(canCommand(r.state, unitOf(r.state, 0)), true);
  const l = go(b(100), ATTACK, [HIT, DISC, SPREAD]);
  assert.equal((unitOf(l.state, 0).relations || []).length, 0);
});

test('cure items: kind must match the status, Full Heal takes any', () => {
  const ev: BattleEvent[] = [];
  const u = { id: 0, hp: 10, status: ST.BAD_POISON } as Unit;
  assert.equal(useCureItem(u, 18, (e) => ev.push(e)), false);
  assert.equal(u.status, ST.BAD_POISON);
  assert.equal(useCureItem(u, 20, (e) => ev.push(e)), true);
  assert.equal(u.status, ST.NONE);
  assert.equal(useCureItem(u, 28, (e) => ev.push(e)), false);
  u.status = ST.FREEZE;
  assert.equal(useCureItem(u, 23, (e) => ev.push(e)), true);
  u.status = ST.SLEEP;
  assert.equal(useCureItem(u, 28, (e) => ev.push(e)), true);
  assert.equal(ev.length, 3);
});

test('held cure item is consumed only when the cure applies', () => {
  const u = { id: 0, hp: 10, status: ST.BURN, item: 5 } as Unit;
  assert.equal(useHeldCureItem(u, 18, () => {}), false);
  assert.equal(u.item, 5);
  assert.equal(useHeldCureItem(u, 22, () => {}), true);
  assert.equal(u.status, ST.NONE);
  assert.equal(u.item, 134);
});

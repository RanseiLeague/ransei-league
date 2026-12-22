// LEVELS: abilities, gimmick objects and ROM move-stage effects as ordinary Gen V stages on BOTH stats (user decision 2026-12-21, design choice, NOT ROM), and skill 51's multiplier on both
// damage classes. Invented fixture data (tokusei kinds / params, design stats); the sums, the +-6 cap, expiry and the no-double-apply rule are checked per source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, BattleState, GameData, GObject, MoveDef, SaihaiDef, Unit, UnitSetup } from '../src/index.ts';
import { newBattle, recompute, changeStage, stageOf, SE, REL_MOVE, unitChannels, levelChannelStages, levelStatInput, resolveLevelsConfig, estimateDamage, buildDamageCtx, setSkillCounter, cupidM2 } from '../src/index.ts';
import { turnStartTimers } from '../src/abilities.ts';
import { fixtureData, makeSetup, flatMap } from './fixture.ts';

// ability ids of the stage table rows invented below (any four distinct ids work; these are plain ids, the table is fixture data)
const A = { STATUS_ATK: 40, STATUS_ATK4: 41, DEF2: 91, DEF_DOWN: 69 } as const;
const tokusei = Array.from({ length: 0x70 }, (_, id) => ({ id, param: 0, kinds: [20, 20] as [number, number] }));
const setTk = (id: number, param: number, k0: number, k1: number = 20): void => { tokusei[id] = { id, param, kinds: [k0, k1] }; };
setTk(A.STATUS_ATK, 1, 1);                 // Atk +1 while the unit has a status ailment
setTk(A.DEF2, 2, 2, 3);            // always on: Def +2 and move +2 (Def kind 2, move kind 3)
setTk(A.DEF_DOWN, 1, 8, 4);      // always on: Def -1, Speed +1 (kind 8 lowers Def, kind 4 raises Speed)
setTk(A.STATUS_ATK4, 4, 1);                // Atk +4 with a status ailment (cap tests)
const design = Object.fromEntries([0, 1].map((i) => [i, { index: i, base: { hp: 80, atk: 100, spa: 100, def: 70, sdf: 70, spe: 60 } }]));
const saihai: SaihaiDef[] = Array.from({ length: 63 }, (_, i) => ({ id: i, name: 'Invented ' + i, effects: [{ id: SE.ATK, arg: 1 }], turns: 3, area: 0 }));
const warlords = Array.from({ length: 64 }, (_, i) => ({ id: i, name: 'Lord ' + i, skill: i < 63 ? i : -1 }));
// invented gimmick table: type 0 raises Atk (effect 28), type 1 raises Def (31), type 2 lowers Atk (27), type 3 raises Speed (34)
const gimmicks = { types: [{ effect: 28 }, { effect: 31 }, { effect: 27 }, { effect: 34 }] } as unknown as NonNullable<GameData['gimmicks']>;
const special: MoveDef = { ...fixtureData.moves[0], id: fixtureData.moves.length, name: 'Invented special', dmgClass: 'special' };
const physical: MoveDef = { ...fixtureData.moves[0], id: fixtureData.moves.length + 1, name: 'Invented physical', dmgClass: 'physical' };
const data: GameData = { ...fixtureData, moves: [...fixtureData.moves, special, physical], tokusei, design, saihai, warlords, gimmicks };

const U = (id: number, side: number, x: number, y: number, extra: Partial<UnitSetup> = {}): UnitSetup => ({ id, side, species: 0, warlord: -1, x, y, level: 50, ...extra });
const mk = (units: UnitSetup[], levels: boolean): BattleState => newBattle({ ...makeSetup(flatMap(8, 8), units, { abilities: true, status: true, ...(levels ? { levels: true } : {}) }), data }, 1);
const get = (s: BattleState, id: number): Unit => s.units.find((u) => u.id === id) as Unit;
const four = (u: Unit): number[] => [stageOf(u, 'atk'), stageOf(u, 'spa'), stageOf(u, 'def'), stageOf(u, 'sdf')];
const rec = (s: BattleState): BattleEvent[] => { const ev: BattleEvent[] = []; recompute(s, undefined, undefined, (e) => ev.push(e)); return ev; };
const changes = (ev: BattleEvent[]) => (ev.filter((e) => e.type === 'statChange') as Extract<BattleEvent, { type: 'statChange' }>[]).map((e) => [e.stat, e.applied, e.direction, e.move]);
const obj = (type: number): GObject => ({ type, x: 0, y: 0, facing: 0, mode: 0, params: [], state: 0, lift: false, alive: true, cells: [] }) as unknown as GObject;

// ---------------------------------------------------------------- abilities

test('ability (levels): Atk +1 is +1 Atk AND +1 SpA as a visible stage, applied once, ROM channel neutral, ends when the trigger ends', () => {
  const s = mk([U(0, 0, 1, 1, { ability: A.STATUS_ATK }), U(1, 1, 6, 6)], true), u = get(s, 0);
  assert.deepEqual(four(u), [0, 0, 0, 0]);
  u.status = 1;
  assert.deepEqual(changes(rec(s)), [['atk', 1, 'rose', -1], ['spa', 1, 'rose', -1]]);
  assert.deepEqual(four(u), [1, 1, 0, 0]); assert.deepEqual(u.stages, [4, 4, 4]);
  assert.deepEqual(changes(rec(s)), []); assert.deepEqual(changes(rec(s)), []);   // recompute again: no double apply, no new event
  assert.deepEqual(four(u), [1, 1, 0, 0]);
  u.status = 0;
  assert.deepEqual(changes(rec(s)), [['atk', -1, 'fell', -1], ['spa', -1, 'fell', -1]]);
  assert.deepEqual(four(u), [0, 0, 0, 0]); assert.equal(u.srcGrant, undefined);
});

test('ability (levels): a Def-raising ability is Def + SpD, a Def-lowering one is -1 on both; Speed and move channels stay on the ROM engine', () => {
  const s = mk([U(0, 0, 1, 1, { ability: A.DEF2 }), U(2, 0, 2, 2, { ability: A.DEF_DOWN }), U(1, 1, 6, 6)], true);
  rec(s);
  assert.deepEqual(four(get(s, 0)), [0, 0, 2, 2]); assert.equal(get(s, 0).moveMod, 2);   // move +2 is still the ROM channel
  assert.deepEqual(four(get(s, 2)), [0, 0, -1, -1]); assert.equal(stageOf(get(s, 2), 'spe'), 0); assert.equal(get(s, 2).stages[2], 5);   // Speed +1 stays the ROM channel
  assert.deepEqual(get(s, 0).stages, [4, 4, 4]);
  assert.deepEqual(unitChannels(s, get(s, 0)).slice(0, 2), [0, 0]); assert.deepEqual(levelChannelStages(s, get(s, 0)), { atk: 0, def: 2 });
});

test('ability (classic): the ROM 0..8 channels as before, Unit.stg untouched, no statChange event', () => {
  const s = mk([U(0, 0, 1, 1, { ability: A.DEF2, status: 1 } as Partial<UnitSetup>), U(2, 0, 2, 2, { ability: A.STATUS_ATK }), U(1, 1, 6, 6)], false);
  get(s, 2).status = 1;
  const ev = rec(s);
  assert.deepEqual(get(s, 0).stages, [4, 6, 4]); assert.deepEqual(get(s, 2).stages, [5, 4, 4]);
  assert.equal(get(s, 0).stg, undefined); assert.equal(changes(ev).length, 0);
});

test('ability (levels): the stage adds to a move stage as a SUM, never a multiplier; the cap is +-6 and ends exact', () => {
  const s = mk([U(0, 0, 1, 1, { ability: A.STATUS_ATK }), U(1, 1, 6, 6)], true), u = get(s, 0);
  u.status = 1; changeStage(u, 'atk', 2);     // a move: +2 Atk
  rec(s);
  assert.deepEqual(four(u), [3, 1, 0, 0]);    // 2 + 1 ability
  // the stat is the level stat at ONE combined stage (3), not stage(2) x ROM stage(+1)
  const cfg = resolveLevelsConfig(s.rules.levelsConfig);
  const flat = mk([U(0, 0, 1, 1), U(1, 1, 6, 6)], true); changeStage(get(flat, 0), 'atk', 3);
  assert.equal(levelStatInput(data, cfg, u, 'atk').base, levelStatInput(data, cfg, get(flat, 0), 'atk').base);
  assert.equal(u.stages[0], 4);
});

test('ability (levels): the cap swallows only what it must and the ability ends without taking the move stage', () => {
  const s = mk([U(0, 0, 1, 1, { ability: A.STATUS_ATK4 }), U(1, 1, 6, 6)], true), u = get(s, 0);
  u.status = 1; changeStage(u, 'atk', 5);     // +5 from a move, the ability asks for +4
  rec(s);
  assert.deepEqual(four(u), [6, 4, 0, 0]); assert.deepEqual(u.srcStg, { atk: 1, spa: 4 });
  u.status = 0; rec(s);
  assert.deepEqual(four(u), [5, 0, 0, 0]);    // only the +1 that really moved is undone
});

test('ability (levels): a stage reset (Haze) clears it and it does not come back while the ability stays on; clones carry the record', () => {
  const s = mk([U(0, 0, 1, 1, { ability: A.STATUS_ATK }), U(1, 1, 6, 6)], true), u = get(s, 0);
  u.status = 1; rec(s);
  u.stg = {}; u.srcStg = {};                  // what fxmore's reset does to a unit
  assert.deepEqual(changes(rec(s)), []); assert.deepEqual(four(u), [0, 0, 0, 0]);
  const c = newBattle({ ...makeSetup(flatMap(8, 8), [U(0, 0, 1, 1)], { levels: true }), data }, 1); assert.deepEqual(four(c.units[0]), [0, 0, 0, 0]);   // nothing leaks into a new battle
});

// ---------------------------------------------------------------- gimmick objects

test('gimmick object (levels): an Atk slot is +1 Atk AND +1 SpA, a Def slot +1 Def AND +1 SpD, an Atk-lowering slot -1 on both; Speed slots stay ROM', () => {
  const s = mk([U(0, 0, 1, 1), U(1, 1, 6, 6)], true), u = get(s, 0);
  s.objects = [obj(0), obj(1), obj(2), obj(3)];
  u.gimmickSlots = [{ obj: 0, value: 2 }, { obj: 1, value: 2 }];
  assert.deepEqual(changes(rec(s)), [['atk', 1, 'rose', -1], ['spa', 1, 'rose', -1], ['def', 1, 'rose', -1], ['sdf', 1, 'rose', -1]]);
  assert.deepEqual(four(u), [1, 1, 1, 1]); assert.deepEqual(u.stages, [4, 4, 4]);
  u.gimmickSlots = [{ obj: 0, value: 2 }, { obj: 2, value: 2 }, { obj: 3, value: 2 }];   // Atk +1 and Atk -1 cancel; the Speed object is the ROM channel
  rec(s);
  assert.deepEqual(four(u), [0, 0, 0, 0]); assert.equal(u.stages[2], 5);
});

test('gimmick object (levels): the stage expires with the slot duration, once, and stacks as a sum with a move stage', () => {
  const s = mk([U(0, 0, 1, 1), U(1, 1, 6, 6)], true), u = get(s, 0);
  s.objects = [obj(0)]; u.gimmickSlots = [{ obj: 0, value: 2 }]; changeStage(u, 'atk', 2);
  rec(s); assert.deepEqual(four(u), [3, 1, 0, 0]);
  turnStartTimers(s, 0); assert.equal(u.gimmickSlots![0].value, 1); assert.deepEqual(changes(rec(s)), []); assert.deepEqual(four(u), [3, 1, 0, 0]);   // still running
  turnStartTimers(s, 0); assert.equal(u.gimmickSlots![0].value, 0);
  assert.deepEqual(changes(rec(s)), [['atk', -1, 'fell', -1], ['spa', -1, 'fell', -1]]);
  assert.deepEqual(four(u), [2, 0, 0, 0]);    // the move stage stays
  assert.deepEqual(changes(rec(s)), []);
});

test('gimmick object (classic): the ROM channels, Unit.stg untouched', () => {
  const s = mk([U(0, 0, 1, 1), U(1, 1, 6, 6)], false), u = get(s, 0);
  s.objects = [obj(0), obj(1)]; u.gimmickSlots = [{ obj: 0, value: 2 }, { obj: 1, value: 2 }];
  const ev = rec(s);
  assert.deepEqual(u.stages, [5, 5, 4]); assert.equal(u.stg, undefined); assert.equal(changes(ev).length, 0);
});

// ---------------------------------------------------------------- ROM move-stage effects (relation kind 2)

test('ROM move effect relation (levels): effect 27 (target Atk -1) is -1 Atk AND -1 SpA, effect 31 (user Def +1) is Def + SpD, both expire with the relation', () => {
  const s = mk([U(0, 0, 1, 1), U(1, 1, 6, 6)], true), u = get(s, 0);
  u.relations = [{ from: 1, kind: REL_MOVE, value: 2, effect: 27 }, { from: 0, kind: REL_MOVE, value: 2, effect: 31 }];
  assert.deepEqual(changes(rec(s)), [['atk', -1, 'fell', -1], ['spa', -1, 'fell', -1], ['def', 1, 'rose', -1], ['sdf', 1, 'rose', -1]]);
  assert.deepEqual(four(u), [-1, -1, 1, 1]); assert.deepEqual(u.stages, [4, 4, 4]);
  rec(s); assert.deepEqual(four(u), [-1, -1, 1, 1]);
  turnStartTimers(s, 0); turnStartTimers(s, 0);   // value 2 -> 0: the relations end
  assert.equal(u.relations!.length, 0);
  assert.equal(changes(rec(s)).length, 4); assert.deepEqual(four(u), [0, 0, 0, 0]);
});

test('ROM move effect relation (levels): sums with an ability stage, capped at +6; classic keeps the ROM channel', () => {
  const s = mk([U(0, 0, 1, 1, { ability: A.STATUS_ATK4 }), U(1, 1, 6, 6)], true), u = get(s, 0);
  u.status = 1; u.relations = [{ from: 0, kind: REL_MOVE, value: 2, effect: 28 }];   // ability +4, effect 28 +1, move stage +3 -> 8, capped 6
  changeStage(u, 'atk', 3); rec(s);
  assert.deepEqual(four(u), [6, 5, 0, 0]);
  const c = mk([U(0, 0, 1, 1), U(1, 1, 6, 6)], false); get(c, 0).relations = [{ from: 0, kind: REL_MOVE, value: 2, effect: 28 }]; rec(c);
  assert.deepEqual(get(c, 0).stages, [5, 4, 4]); assert.equal(get(c, 0).stg, undefined);
});

// ---------------------------------------------------------------- skill 51

test('skill 51 (levels): the skill 51 multiplier m2 scales physical AND special damage by the same factor; the ROM channel and the stage are untouched', () => {
  const a = U(0, 0, 3, 3, { warlord: 51, gender: 'male' }), team = [a, U(2, 1, 6, 6, { gender: 'female' }), U(3, 1, 6, 5, { gender: 'female' }), U(1, 1, 3, 2, { species: 1 })];
  const est = (mv: MoveDef, cupid: boolean): number => {
    const s = mk(team, true), x = get(s, 0); if (cupid) setSkillCounter(x, x.id, 51, 3);
    return estimateDamage(x, get(s, 1), mv, buildDamageCtx(s, x, get(s, 1), mv));
  };
  const s0 = mk(team, true), x0 = get(s0, 0); setSkillCounter(x0, x0.id, 51, 3);
  assert.equal(cupidM2(s0, x0), 16);          // two female Pokemon
  for (const mv of [physical, special]) {
    const base = est(mv, false), boosted = est(mv, true);
    assert.ok(boosted > base, `${mv.dmgClass}: ${base} -> ${boosted}`);
    assert.ok(Math.abs(boosted / base - 1.6) < 0.08, `${mv.dmgClass} ratio ${boosted / base}`);
  }
  const ph = est(physical, true) / est(physical, false), sp = est(special, true) / est(special, false);
  assert.ok(Math.abs(ph - sp) < 0.08, `same factor: ${ph} vs ${sp}`);
});

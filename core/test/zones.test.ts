// DESIGN effect kind `zone` (battle-wide weather; levels rules, design choice, not ROM; fxstate.ts). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, chooseActions, hashState, cloneState, zoneDamageMul, zoneHurts, zoneScore, attackTargets } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, type: string, extra: object) => ({ id, name: id, type, category: power ? 'physical' : 'status', power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const Z = (zone: string, turns?: number) => ({ effect: { kind: 'zone', zone, ...(turns ? { turns } : {}), scope: 'battlefield' } });
const ROWS = [
  row('sunny', 0, 'Fire', Z('sun')), row('rain', 0, 'Water', Z('rain', 3)), row('sand', 0, 'Normal', Z('sand', 2)), row('hail', 0, 'Normal', Z('hail')),
  row('fire', 60, 'Fire', {}), row('water', 60, 'Water', {}), row('plain', 60, 'Normal', {}),
  row('bad', 0, 'Normal', { effect: { kind: 'zone', zone: 'fog' } }), row('bad2', 0, 'Normal', { effect: { kind: 'zone', zone: 'sun', turns: 99 } }), row('bad3', 0, 'Normal', { effect: { kind: 'zone', zone: 'sun', scope: 'area' } }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = { levels: true }) => newBattle({ ...makeSetup(flatMap(8, 8), units, rules), data }, 5);
const u0 = (move: string, species = 0, x = 1, y = 1, id = 0): UnitSetup => ({ ...unit(id, 0, species, x, y), level: 50, moves: [move] });
const foe = (id: number, x: number, y: number, species = 1, hp = 900): UnitSetup => ({ ...unit(id, 1, species, x, y), level: 50, hp, moves: ['plain'] });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const atk = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const END = { type: 'endTurn' } as const;
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;
const dmg = (s: BattleState) => kinds(step(s, atk, R0).events, 'damaged')[0].damage as number;
const withZone = (s: BattleState, kind: string, turns = 5): BattleState => { const c = cloneState(s); c.zone = { kind: kind as never, turns, by: 0, move: 0 }; return c; };

test('rows: zone parses (turns default 5); an unknown zone, a bad turns count or a non-battlefield scope is ignored', () => {
  assert.deepEqual(data.moves[K.sunny].fx, { zone: { zone: 'sun', turns: 5 } });
  assert.deepEqual(data.moves[K.rain].fx, { zone: { zone: 'rain', turns: 3 } });
  for (const k of ['bad', 'bad2', 'bad3']) assert.equal(data.moves[K[k]].fx, undefined);
});

test('a zone move needs no target, sets the weather for N rounds and emits zoneStarted; the unit has acted', () => {
  const s = lv([u0('sunny'), foe(1, 6, 6)]);
  assert.equal(attackTargets(s, 0).length, 1); assert.equal(validate(s, atk).ok, true);
  const r = step(s, atk, R0);
  assert.deepEqual(kinds(r.events, 'zoneStarted')[0], { type: 'zoneStarted', zone: 'sun', turns: 5, by: 0, move: K.sunny });
  assert.deepEqual(r.state.zone, { kind: 'sun', turns: 5, by: 0, move: K.sunny });
  assert.equal(at(r.state, 0).hasActed, true);
});

test('one weather at a time: another zone replaces it (zoneEnded replaced + zoneStarted.replaced); the same weather again changes nothing', () => {
  let s = step(lv([u0('sunny'), u0('rain', 0, 2, 1, 2), foe(1, 6, 6)]), atk, R0).state;
  const r = step(s, { type: 'attack', unit: 2, dir: 2, moveSlot: 0 }, R0);
  assert.deepEqual(kinds(r.events, 'zoneEnded'), [{ type: 'zoneEnded', zone: 'sun', reason: 'replaced' }]);
  assert.equal(kinds(r.events, 'zoneStarted')[0].replaced, 'sun'); assert.equal(r.state.zone!.kind, 'rain'); assert.equal(r.state.zone!.turns, 3);
  s = step(lv([u0('sunny'), u0('sunny', 0, 2, 1, 2), foe(1, 6, 6)]), atk, R0).state;
  const again = step(s, { type: 'attack', unit: 2, dir: 2, moveSlot: 0 }, R0);
  assert.equal(kinds(again.events, 'zoneStarted').length + kinds(again.events, 'zoneEnded').length, 0);
  assert.equal(again.state.zone!.turns, 5);
});

test('sun: Fire x1.5, Water x0.5; rain the reverse; other types unchanged (damage after the chain, floor)', () => {
  const base = (m: string) => lv([u0(m), foe(1, 1, 2, 3)]);   // target species 3 (type 1 in the fixture chart; same for every move)
  const d0 = { fire: dmg(base('fire')), water: dmg(base('water')), plain: dmg(base('plain')) };
  const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) <= 2, `${a} vs ${b}`);   // the factor is applied before the damage spread, so the rounding differs by 1 (2 when the draw-0 base crit doubles it)
  near(dmg(withZone(base('fire'), 'sun')), d0.fire * 1.5);
  near(dmg(withZone(base('water'), 'sun')), d0.water / 2);
  assert.equal(dmg(withZone(base('plain'), 'sun')), d0.plain);
  near(dmg(withZone(base('water'), 'rain')), d0.water * 1.5);
  near(dmg(withZone(base('fire'), 'rain')), d0.fire / 2);
  assert.equal(dmg(withZone(base('fire'), 'sand')), d0.fire);
});

test('sand: Rock defenders take x2/3 from special moves only; sun / rain / hail never; helpers', () => {
  const s = lv([u0('plain'), foe(1, 1, 2)]);
  const rock = { ...at(s, 1), species: 3 }, mv = data.moves[K.plain];
  const rockData = { ...data, species: data.species.map((sp, i) => i === 3 ? { ...sp, types: [12] } : sp) };
  const sr = { ...withZone(s, 'sand'), data: rockData };
  assert.deepEqual(zoneDamageMul(sr, mv, rock, true), [2, 3]); assert.equal(zoneDamageMul(sr, mv, rock, false), undefined);
  assert.equal(zoneDamageMul({ ...sr, zone: { kind: 'hail', turns: 3, by: 0, move: 0 } }, mv, rock, true), undefined);
  assert.equal(zoneHurts(sr, rock, 'sand'), false); assert.equal(zoneHurts(sr, rock, 'hail'), true); assert.equal(zoneHurts(sr, at(sr, 0), 'sun'), false);
});

test('sand / hail chip: 1/16 max HP at the end of each unit\'s own army phase, non-immune units only; sun / rain no chip; a chip KO removes the unit', () => {
  let s = withZone(lv([u0('plain', 3, 6, 6), foe(1, 1, 1, 1)]), 'sand');
  const m0 = at(s, 0).maxHp, m1 = at(s, 1).maxHp, hp0 = at(s, 0).hp, hp1 = at(s, 1).hp;
  let r = step(s, END, R0);
  assert.deepEqual(kinds(r.events, 'zoneDamage'), [{ type: 'zoneDamage', unit: 0, zone: 'sand', damage: Math.floor(m0 / 16), hp: hp0 - Math.floor(m0 / 16) }]);
  r = step(r.state, END, R0);
  assert.deepEqual(kinds(r.events, 'zoneDamage'), [{ type: 'zoneDamage', unit: 1, zone: 'sand', damage: Math.floor(m1 / 16), hp: hp1 - Math.floor(m1 / 16) }]);
  const hail = step(withZone(lv([u0('plain', 3, 6, 6), foe(1, 1, 1, 1)]), 'hail'), END, R0);
  assert.equal(kinds(hail.events, 'zoneDamage').length, 1);
  assert.equal(kinds(step(withZone(lv([u0('plain', 3, 6, 6), foe(1, 1, 1, 1)]), 'sun'), END, R0).events, 'zoneDamage').length, 0);
  const low = withZone(lv([u0('plain', 3, 6, 6), foe(1, 1, 1, 1)]), 'sand'); at(low, 0).hp = 1;
  const k = step(low, END, R0);
  assert.equal(kinds(k.events, 'ko').length, 1); assert.equal(k.state.over, true);
});

test('the zone runs down one per ROUND (both sides moved) and ends with zoneEnded timer; N rounds', () => {
  let s = step(lv([u0('sand'), foe(1, 6, 6)]), atk, R0).state;   // sand 2 rounds
  let r = step(s, END, R0); assert.equal(r.state.zone!.turns, 2);   // mid round: unchanged
  r = step(r.state, END, R0); assert.equal(r.state.zone!.turns, 1); assert.equal(kinds(r.events, 'zoneEnded').length, 0);
  r = step(r.state, END, R0); r = step(r.state, END, R0);
  assert.deepEqual(kinds(r.events, 'zoneEnded'), [{ type: 'zoneEnded', zone: 'sand', reason: 'timer' }]);
  assert.equal(r.state.zone, undefined);
});

test('AI: a Fire unit (species 1) uses Sunny Day when it favours its side, not when the same weather is on; no zone move when no foes', () => {
  const s = lv([{ ...u0('sunny', 1), ...{} }, foe(1, 6, 6, 2)]);
  const plan = chooseActions(s, 0, { u32: () => 0 } as never);
  assert.equal(plan.some(a => a.type === 'attack' && a.moveSlot === 0), true);
  assert.equal(zoneScore(s, 'sun', 0) > 0, true);
  const on = withZone(s, 'sun');
  assert.equal(chooseActions(on, 0, { u32: () => 0 } as never).some(a => a.type === 'attack'), false);
});

test('flag off: the fx is not read; deterministic; hash / clone carry the zone', () => {
  const off = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), moves: ['sunny'] } as UnitSetup, unit(1, 1, 1, 1, 2)]), data }, 5);
  assert.equal(kinds(step(off, { type: 'attack', unit: 0, dir: 2 }, R0).events, 'zoneStarted').length, 0);
  const a = step(lv([u0('sunny'), foe(1, 6, 6)]), atk, R0).state, b = step(lv([u0('sunny'), foe(1, 6, 6)]), atk, R0).state;
  assert.equal(hashState(a), hashState(b)); assert.notEqual(hashState(a), hashState({ ...a, zone: undefined } as BattleState));
  const c = cloneState(a); c.zone!.turns = 1; assert.equal(a.zone!.turns, 5);
});

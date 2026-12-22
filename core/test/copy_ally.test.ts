// (design choice, not ROM): Helping Hand, ability swap / copy / give / set, Mimic. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, hashState, cloneState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120) };
const row = (id: string, category: string, power: number, accuracy: number, extra: object, shape: number | string = 1) => ({ id, name: id, type: 'Normal', category, power, accuracy, shape: typeof shape === 'number' ? { kind: 'rom', id: shape } : { kind: 'new', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('help', 'status', 0, 100, { effect: { kind: 'assist' } }),
  row('swap', 'status', 0, 100, { effect: { kind: 'ability', op: 'swap' } }),
  row('copy', 'status', 0, 100, { effect: { kind: 'ability', op: 'copy' } }),
  row('give', 'status', 0, 100, { effect: { kind: 'ability', op: 'give' } }),
  row('simple', 'status', 0, 100, { effect: { kind: 'ability', op: 'set', ability: 'simple' } }),
  row('mimic', 'status', 0, 100, { effect: { kind: 'mimic' } }),
  row('thief', 'physical', 40, 100, { side_effects: [{ kind: 'item', op: 'take' }] }),
  row('knock', 'physical', 20, 100, { side_effects: [{ kind: 'item', op: 'remove', boost: [3, 2] }] }),
  row('trick', 'status', 0, 100, { effect: { kind: 'item', op: 'swap' } }),
  row('plain', 'physical', 60, 100, {}),
  row('growly', 'status', 0, 100, { effect: { kind: 'stat_stage', stat: 'atk', stages: -1, target: 'enemy', chance: 100 } }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, 5);
const u0 = (extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, ...extra });
const ally = (id = 2, x = 2, y = 1, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, 0, 0, x, y), level: 50, ...extra });
const foe = (id = 1, x = 1, y = 2, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp: 900, ...extra });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const rngConst = (u: number) => ({ name: 'c', init: () => [0], step: () => u });
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const unitOf = (st: { units: { id: number }[] }, id: number) => st.units.find(x => x.id === id) as any;
const R = { rng: rngConst(0xffffffff) };

test('parse: assist / ability / mimic fx', () => {
  assert.deepEqual(data.moves[K.help].fx?.assist, { mult: [3, 2] });
  assert.equal(data.moves[K.swap].fx?.abilityFx?.op, 'swap'); assert.equal(data.moves[K.simple].fx?.abilityFx?.op, 'set'); assert.ok((data.moves[K.simple].fx?.abilityFx?.id ?? -1) >= 0);
  assert.equal(data.moves[K.mimic].fx?.mimic, true);
});

test('Helping Hand: an ally that has not acted deals x1.5 with its next damaging attack, once; the flag shows in the hash and ends with the phase', () => {
  const base = lv([u0({ moves: ['help'] }), ally(2, 1, 2, { moves: ['plain'] }), foe(1, 1, 3, { hp: 900 })]);
  const plainHit = step(base, { type: 'attack', unit: 2, dir: 2, moveSlot: 0 }, R).events;
  const normal = kinds(plainHit, 'damaged')[0].damage;
  const h0 = hashState(base);
  const r = step(base, south, R);
  assert.equal(kinds(r.events, 'helped').length, 1); assert.deepEqual(unitOf(r.state, 2).helped, [3, 2]); assert.notEqual(hashState(r.state), h0);
  assert.deepEqual(unitOf(cloneState(r.state), 2).helped, [3, 2]);
  const hit = step(r.state, { type: 'attack', unit: 2, dir: 2, moveSlot: 0 }, R);
  assert.equal(kinds(hit.events, 'damaged')[0].damage, Math.floor(normal * 3 / 2));
  assert.equal(unitOf(hit.state, 2).helped, undefined);
  // not spent by a status move; ends with the phase
  let s = r.state; s = step(s, { type: 'endTurn' }, R).state;
  assert.equal(unitOf(s, 2).helped, undefined);
});
test('Helping Hand: no ally in the shape that can still act -> moveFailed no_target', () => {
  const r = step(lv([u0({ moves: ['help'] }), foe(1, 5, 5)]), south, R);
  assert.deepEqual(kinds(r.events, 'moveFailed').map(e => e.reason), ['no_target']);
});

test('ability moves: swap / copy / give / set change Unit.ability (hashed), fail when nothing changes', () => {
  const a = (extra: Partial<UnitSetup>) => lv([u0({ ...extra, ability: 3 }), foe(1, 1, 2, { ability: 7 })]);
  let r = step(a({ moves: ['swap'] }), south, R);
  assert.deepEqual([unitOf(r.state, 0).ability, unitOf(r.state, 1).ability], [7, 3]); assert.equal(kinds(r.events, 'abilityChanged').length, 2);
  r = step(a({ moves: ['copy'] }), south, R); assert.deepEqual([unitOf(r.state, 0).ability, unitOf(r.state, 1).ability], [7, 7]);
  r = step(a({ moves: ['give'] }), south, R); assert.deepEqual([unitOf(r.state, 0).ability, unitOf(r.state, 1).ability], [3, 3]);
  r = step(a({ moves: ['simple'] }), south, R); assert.equal(unitOf(r.state, 1).ability, data.moves[K.simple].fx!.abilityFx!.id);
  const same = step(lv([u0({ moves: ['swap'], ability: 4 }), foe(1, 1, 2, { ability: 4 })]), south, R);
  assert.deepEqual(kinds(same.events, 'moveFailed').map(e => e.reason), ['already']);
});

test('Mimic: the slot becomes the target\'s last move for the rest of the battle; fails with no last move, a known move, or on Mimic itself', () => {
  let s = lv([u0({ moves: ['mimic', 'growly'] }), foe(1, 1, 2, { moves: ['plain'] })]);
  assert.deepEqual(kinds(step(s, south, R).events, 'moveFailed').map(e => e.reason), ['no_last_move']);
  unitOf(s, 1).lastMove = K.plain;
  const h0 = hashState(s), r = step(s, south, R);
  assert.deepEqual(unitOf(r.state, 0).moves.slice(0, 2), [K.plain, K.growly]); assert.equal(kinds(r.events, 'mimicked')[0].learned, K.plain); assert.notEqual(hashState(r.state), h0);
  assert.deepEqual(unitOf(s, 0).moves.slice(0, 2), [K.mimic, K.growly]);   // the source state is untouched
  s = lv([u0({ moves: ['mimic', 'plain'] }), foe(1, 1, 2, { moves: ['plain'] })]); unitOf(s, 1).lastMove = K.plain;
  assert.deepEqual(kinds(step(s, south, R).events, 'moveFailed').map(e => e.reason), ['already']);
  s = lv([u0({ moves: ['mimic'] }), foe(1, 1, 2, { moves: ['mimic'] })]); unitOf(s, 1).lastMove = K.mimic;
  assert.deepEqual(kinds(step(s, south, R).events, 'moveFailed').map(e => e.reason), ['immune']);
});

test('item moves (battle only): Thief takes only when the user holds none, Knock Off removes (x1.5 vs a holder), Trick swaps; Unit.item is hashed state', () => {
  const mkb = (a: number | undefined, b: number | undefined, mv: string) => lv([u0({ moves: [mv], ...(a === undefined ? {} : { item: a }) }), foe(1, 1, 2, { ...(b === undefined ? {} : { item: b }) })]);
  let r = step(mkb(undefined, 5, 'thief'), south, R);
  assert.equal(unitOf(r.state, 0).item, 5); assert.equal(unitOf(r.state, 1).item, 0x86); assert.equal(kinds(r.events, 'itemMoved').length, 2);
  r = step(mkb(7, 5, 'thief'), south, R); assert.deepEqual(kinds(r.events, 'moveFailed').map(e => e.reason), ['already']); assert.equal(unitOf(r.state, 1).item, 5);
  r = step(mkb(undefined, undefined, 'thief'), south, R); assert.deepEqual(kinds(r.events, 'moveFailed').map(e => e.reason), ['immune']);
  const holder = step(mkb(undefined, 5, 'knock'), south, R), bare = step(mkb(undefined, undefined, 'knock'), south, R);
  assert.equal(unitOf(holder.state, 1).item, 0x86);
  assert.equal(kinds(holder.events, 'damaged')[0].damage, Math.floor(kinds(bare.events, 'damaged')[0].damage * 3 / 2));
  r = step(mkb(3, 5, 'trick'), south, R); assert.deepEqual([unitOf(r.state, 0).item, unitOf(r.state, 1).item], [5, 3]);
  r = step(mkb(undefined, 5, 'trick'), south, R); assert.deepEqual([unitOf(r.state, 0).item, unitOf(r.state, 1).item], [5, 0x86]);
  r = step(mkb(undefined, undefined, 'trick'), south, R); assert.deepEqual(kinds(r.events, 'moveFailed').map(e => e.reason), ['immune']);
  const s0 = mkb(undefined, 5, 'thief'); assert.notEqual(hashState(step(s0, south, R).state), hashState(s0));
});

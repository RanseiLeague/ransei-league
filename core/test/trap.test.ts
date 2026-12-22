// DESIGN effect kind `trap` (levels rules, design choice, not ROM; fxstate.ts). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, legalActions, reachableCells, hashState, cloneState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object, shape = 0) => ({ id, name: id, type: 'Normal', category: 'physical', power, accuracy: 100, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('wrap', 15, { side_effects: [{ kind: 'trap', turns: [2, 5], fraction: [1, 16] }] }),
  row('bind3', 15, { side_effects: [{ kind: 'trap', turns: [3, 3], fraction: [1, 8] }] }),
  row('shove', 15, { side_effects: [{ kind: 'push', cells: 1, direction: 'away' }] }),
  row('plain', 15, {}),
  row('meanlook', 0, { category: 'status', effect: { kind: 'trap', turns: [2, 2], fraction: [1, 16] } }),
  row('bad', 15, { side_effects: [{ kind: 'trap', turns: [0, 3], fraction: [1, 16] }, { kind: 'trap', turns: [2, 9], fraction: [1, 16] }, { kind: 'trap', turns: [2, 3], fraction: [2, 1] }, { kind: 'trap', turns: [2, 3], fraction: [0, 1] }] }),   // [0, 1] is no longer a pure root: that is kind root (roots.ts)
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = { levels: true }) => newBattle({ ...makeSetup(flatMap(8, 8), units, rules), data }, 5);
const u0 = (move: string, x = 1, y = 1, id = 0): UnitSetup => ({ ...unit(id, 0, 0, x, y), level: 50, moves: [move] });
const foe = (id: number, x: number, y: number, hp = 900): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp, moves: ['plain'] });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const rngConst = (u: number) => ({ name: 'c', init: () => [0], step: () => u });
const R0 = { rng: rngConst(0) };
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const END = { type: 'endTurn' } as const;
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;

test('rows: trap parses (turns [min,max], fraction); malformed entries are ignored', () => {
  assert.deepEqual(data.moves[K.wrap].fx, { trap: { min: 2, max: 5, fraction: [1, 16] } });
  assert.deepEqual(data.moves[K.meanlook].fx, { trap: { min: 2, max: 2, fraction: [1, 16] } });
  assert.equal(data.moves[K.bad].fx, undefined);
});

test('a hit traps the target for min..max own phases: event, state, one draw only when min < max', () => {
  let r = step(lv([u0('wrap'), foe(1, 1, 2)]), south, R0);
  assert.deepEqual(kinds(r.events, 'trapped')[0], { type: 'trapped', unit: 1, by: 0, move: K.wrap, turns: 2 });   // roll 0 -> min
  assert.equal(at(r.state, 1).trap.turns, 2);
  r = step(lv([u0('wrap'), foe(1, 1, 2)]), south, { rng: rngConst(0xffffffff) });
  assert.equal(at(r.state, 1).trap.turns, 5);                                                                    // top roll -> max
  const fixed = step(lv([u0('bind3'), foe(1, 1, 2)]), south, R0);
  assert.equal(at(fixed.state, 1).trap.turns, 3);
  const rngA = step(lv([u0('plain'), foe(1, 1, 2)]), south, R0), rngB = step(lv([u0('bind3'), foe(1, 1, 2)]), south, R0);
  assert.deepEqual(rngA.state.rngState, rngB.state.rngState);   // a fixed-turns trap draws nothing
});

test('a miss / no hit leaves no trap; an ally is trapped only with friendly fire (9.71); a unit already held keeps its hold', () => {
  const ally: UnitSetup = { ...unit(1, 0, 1, 1, 2), level: 50, hp: 900 };
  assert.equal(at(step(lv([u0('wrap'), ally, foe(2, 5, 5)], { levels: true, allowEmptyAttack: true, friendlyFire: false }), south, R0).state, 1).trap, undefined);   // switch off: allies are skipped
  assert.equal(at(step(lv([u0('wrap'), ally, foe(2, 5, 5)], { levels: true, allowEmptyAttack: true }), south, R0).state, 1).trap.by, 0);   // switch on: the ally in the shape is held too
  const s = step(lv([u0('wrap'), foe(1, 1, 2), u0('wrap', 2, 2, 3)]), south, R0).state;
  const again = step(s, { type: 'attack', unit: 3, dir: 3, moveSlot: 0 }, R0);
  assert.equal(kinds(again.events, 'trapped').length, 0); assert.equal(at(again.state, 1).trap.by, 0);
});

test('a trapped unit cannot move but can attack and use skills; the board still lists it as a unit', () => {
  const s = step(lv([u0('wrap'), foe(1, 1, 2)]), south, R0).state;
  const t = step(s, END, R0).state;                                       // side 1's phase
  assert.equal(t.side, 1);
  assert.deepEqual(reachableCells(t, 1).filter(c => c.x !== 1 || c.y !== 2), []);
  assert.equal(validate(t, { type: 'move', unit: 1, to: { x: 4, y: 4 } }).ok, false);
  const acts = legalActions(t);
  assert.equal(acts.some(a => a.type === 'move'), false);
  assert.equal(acts.some(a => a.type === 'attack' && a.unit === 1), true);   // the unit next to the trapper may still hit it
});

test('end-of-phase chip: floor(maxHP x fraction) each of the held unit\'s own phases, then the hold ends', () => {
  let s = step(lv([u0('wrap'), foe(1, 1, 2), u0('plain', 6, 6, 2)]), south, R0).state;   // 2 phases
  const maxHp = at(s, 1).maxHp, chip = Math.floor(maxHp / 16), hp0 = at(s, 1).hp;
  s = step(s, END, R0).state;                              // side 1 phase starts
  let r = step(s, END, R0);                                // side 1 phase ends: chip 1
  assert.deepEqual(kinds(r.events, 'trapDamage'), [{ type: 'trapDamage', unit: 1, by: 0, damage: chip, hp: hp0 - chip }]);
  assert.equal(kinds(r.events, 'trapEnded').length, 0);
  r = step(step(r.state, END, R0).state, END, R0);         // round 2: chip 2, ends
  assert.equal(kinds(r.events, 'trapDamage').length, 1);
  assert.deepEqual(kinds(r.events, 'trapEnded')[0], { type: 'trapEnded', unit: 1, by: 0, reason: 'timer' });
  assert.equal(at(r.state, 1).trap, undefined);
  assert.equal(at(r.state, 1).hp, hp0 - 2 * chip);
});

test('breaks when the trapper is defeated (no chip afterwards); a trap damage KO removes the unit', () => {
  let s = step(lv([u0('wrap'), foe(1, 1, 2), u0('plain', 6, 6, 2)]), south, R0).state;
  s = { ...cloneState(s), units: s.units.filter(u => u.id !== 0).map(u => ({ ...u })) };      // the trapper falls
  const r1 = step(s, END, R0), r2 = step(r1.state, END, R0), r = { events: [...r1.events, ...r2.events] };
  assert.deepEqual(kinds(r.events, 'trapEnded')[0], { type: 'trapEnded', unit: 1, by: 0, reason: 'trapperDown' });
  assert.equal(kinds(r.events, 'trapDamage').length, 0);
  const lowHp = step(lv([u0('wrap'), foe(1, 1, 2, 900), u0('plain', 6, 6, 2)]), south, R0).state;
  at(lowHp, 1).hp = 1;
  const k = step(step(lowHp, END, R0).state, END, R0);
  assert.equal(kinds(k.events, 'ko').length, 1); assert.equal(k.state.units.some(u => u.id === 1), false);
});

test('a pushed unit is torn out of the hold; a power-0 trap move (Mean Look style) holds after the accuracy roll', () => {
  let s = step(lv([u0('wrap'), foe(1, 1, 2), u0('shove', 2, 2, 3)]), south, R0).state;
  const r = step(s, { type: 'attack', unit: 3, dir: 3, moveSlot: 0 }, R0);
  assert.deepEqual(kinds(r.events, 'trapEnded')[0], { type: 'trapEnded', unit: 1, by: 0, reason: 'displaced' });
  assert.equal(at(r.state, 1).trap, undefined);
  const m = step(lv([u0('meanlook'), foe(1, 1, 2)]), south, R0);
  assert.equal(kinds(m.events, 'trapped').length, 1);
});

test('flag off (no levels) the fx is not read; deterministic; hash and clone carry the hold', () => {
  const off = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), moves: ['wrap'] } as UnitSetup, unit(1, 1, 1, 1, 2)]), data }, 5);
  assert.equal(kinds(step(off, { type: 'attack', unit: 0, dir: 2 }, R0).events, 'trapped').length, 0);
  const a = step(lv([u0('wrap'), foe(1, 1, 2)]), south, R0).state, b = step(lv([u0('wrap'), foe(1, 1, 2)]), south, R0).state;
  assert.equal(hashState(a), hashState(b));
  assert.notEqual(hashState(a), hashState(step(lv([u0('plain'), foe(1, 1, 2)]), south, R0).state));
  const c = cloneState(a); c.units[1].trap!.turns = 9;
  assert.equal(at(a, 1).trap.turns, 2);
});

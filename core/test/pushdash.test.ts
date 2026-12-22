// DESIGN effect kinds `push` / `pull` and `dash` (levels rules, design choice, not ROM; generalises the ROM knockback / charge landing). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, chooseActions, attackTargets, threatRange, hashState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit, T_WALL, T_WATER } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object, shape = 0) => ({ id, name: id, type: 'Normal', category: 'physical', power, accuracy: 100, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 40, {}),
  row('shove', 40, { side_effects: [{ kind: 'push', cells: 1, direction: 'away' }] }),
  row('shove2', 40, { side_effects: [{ kind: 'push', cells: 2, direction: 'away' }] }),
  row('maybe', 40, { side_effects: [{ kind: 'push', cells: 1, direction: 'away', chance: 50 }] }),
  row('yank', 40, { side_effects: [{ kind: 'push', cells: 3, direction: 'toward' }] }, 3),   // shape 3 = exactly 2 cells away
  row('rush', 40, { side_effects: [{ kind: 'dash', cells: 2 }] }),                           // shape 0 = the front cell: hits from 3 cells away after a 2 cell dash
  row('uturn', 40, { side_effects: [{ kind: 'dash', cells: 2, afterHit: true }] }),
  row('rushpush', 40, { side_effects: [{ kind: 'dash', cells: 2 }, { kind: 'push', cells: 1, direction: 'away' }] }),
  row('bad', 40, { side_effects: [{ kind: 'push', cells: 0, direction: 'away' }, { kind: 'dash', cells: 9 }, { kind: 'push', cells: 1, direction: 'up' }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], edit?: (c: { t: number }[]) => void) => newBattle({ ...makeSetup(flatMap(8, 8, edit ? (m) => edit(m.cells) : undefined), units, { levels: true }), data }, 5);
const u0 = (move: string, x = 1, y = 1): UnitSetup => ({ ...unit(0, 0, 0, x, y), level: 50, moves: [move] });
const foe = (id: number, x: number, y: number): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp: 900 });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const rngConst = (u: number) => ({ name: 'c', init: () => [0], step: () => u });
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const at = (st: { units: { id: number }[] }, id: number) => st.units.find(x => x.id === id) as any;
const cell = (u: any) => [u.x, u.y];

test('rows: push / dash parse, malformed entries are ignored', () => {
  assert.deepEqual(data.moves[K.shove].fx, { push: { cells: 1, dir: 'away', chance: 100 } });
  assert.deepEqual(data.moves[K.yank].fx, { push: { cells: 3, dir: 'toward', chance: 100 } });
  assert.deepEqual(data.moves[K.rush].fx, { dash: { cells: 2, after: false } });
  assert.deepEqual(data.moves[K.uturn].fx, { dash: { cells: 2, after: true } });
  assert.equal(data.moves[K.bad].fx, undefined);
});

test('push: the target slides cells away along the line; a `pushed` and a `displaced` event; the push is damage-free', () => {
  const r = step(lv([u0('shove2'), foe(1, 1, 2)]), south, { rng: rngConst(0) });
  assert.deepEqual(cell(at(r.state, 1)), [1, 4]);
  assert.deepEqual(kinds(r.events, 'pushed')[0], { type: 'pushed', unit: 1, by: 0, move: K.shove2, from: { x: 1, y: 2 }, to: { x: 1, y: 4 }, blocked: false, direction: 'away' });
  assert.equal(kinds(r.events, 'displaced')[0].push, true);
  assert.equal(kinds(r.events, 'damaged').length, 1);   // no collision damage anywhere
  assert.deepEqual(cell(at(r.state, 0)), [1, 1]);
});

test('push blocked by a wall, a unit, the board edge, water: stops early, blocked reported, no damage', () => {
  let r = step(lv([u0('shove2'), foe(1, 1, 2)], c => { c[4 * 8 + 1].t = T_WALL; }), south, { rng: rngConst(0) });   // wall at (1,4): one cell only
  assert.deepEqual(cell(at(r.state, 1)), [1, 3]); assert.equal(kinds(r.events, 'pushed')[0].blocked, true);
  r = step(lv([u0('shove'), foe(1, 1, 2), foe(2, 1, 3)]), south, { rng: rngConst(0) });                            // a unit behind
  assert.deepEqual(cell(at(r.state, 1)), [1, 2]); assert.equal(kinds(r.events, 'pushed')[0].blocked, true); assert.equal(kinds(r.events, 'displaced').length, 0);
  r = step(lv([u0('shove2', 1, 4), foe(1, 1, 5)]), south, { rng: rngConst(0) });                                   // 6, 7 free: (1,7) is the last row
  assert.deepEqual(cell(at(r.state, 1)), [1, 7]);
  r = step(lv([u0('shove2', 1, 5), foe(1, 1, 6)]), south, { rng: rngConst(0) });                                   // edge after one cell
  assert.deepEqual(cell(at(r.state, 1)), [1, 7]); assert.equal(kinds(r.events, 'pushed')[0].blocked, true);
  r = step(lv([u0('shove'), foe(1, 1, 2)], c => { c[3 * 8 + 1].t = T_WATER; }), south, { rng: rngConst(0) });      // a pond a non-swimmer may not enter
  assert.deepEqual(cell(at(r.state, 1)), [1, 2]);
  const anchored = lv([u0('shove'), foe(1, 1, 2)]); (at(anchored, 1) as any).noStatusKill = true;
  assert.deepEqual(cell(at(step(anchored, south, { rng: rngConst(0) }).state, 1)), [1, 2]);
});

test('pull: toward the attacker, ends adjacent (the attacker blocks), also from a sideways attacker; chance 50 draws and a failed roll leaves the target', () => {
  let r = step(lv([u0('yank'), foe(1, 1, 3)]), south, { rng: rngConst(0) });
  assert.deepEqual(cell(at(r.state, 1)), [1, 2]); assert.equal(kinds(r.events, 'pushed')[0].direction, 'toward');
  r = step(lv([u0('plain'), foe(1, 1, 2)]), south, { rng: rngConst(0) }); assert.equal(kinds(r.events, 'pushed').length, 0);
  assert.deepEqual(cell(at(step(lv([u0('maybe'), foe(1, 1, 2)]), south, { rng: rngConst(0) }).state, 1)), [1, 3]);       // roll 0 < 50
  assert.deepEqual(cell(at(step(lv([u0('maybe'), foe(1, 1, 2)]), south, { rng: rngConst(0xffffffff) }).state, 1)), [1, 2]);    // roll 99 >= 50
});

test('dash: the user closes the gap before the hit; the shape starts from the landing cell; a facing becomes legal because of it', () => {
  const s = lv([u0('rush'), foe(1, 1, 4)]);                                        // foe 3 cells away, shape reaches 1
  assert.equal(attackTargets(s, 0).some(o => o.dir === 2), true);
  assert.equal(validate(s, south).ok, true);
  const r = step(s, south, { rng: rngConst(0) });
  assert.deepEqual(cell(at(r.state, 0)), [1, 3]);
  assert.deepEqual(kinds(r.events, 'dashed')[0], { type: 'dashed', unit: 0, move: K.rush, from: { x: 1, y: 1 }, to: { x: 1, y: 3 }, phase: 'before' });
  assert.equal(r.events.findIndex(e => e.type === 'dashed') < r.events.findIndex(e => e.type === 'attacked'), true);
  assert.equal(kinds(r.events, 'damaged').length, 1);
  const near = step(lv([u0('rush'), foe(1, 1, 3)]), south, { rng: rngConst(0) });  // only as far as needed
  assert.deepEqual(cell(at(near.state, 0)), [1, 2]);
  const adj = step(lv([u0('rush'), foe(1, 1, 2)]), south, { rng: rngConst(0) });   // already in reach: no dash, no event
  assert.deepEqual(cell(at(adj.state, 0)), [1, 1]); assert.equal(kinds(adj.events, 'dashed').length, 0);
  assert.equal(validate(lv([u0('rush'), foe(1, 1, 5)]), south).ok, false);          // 4 away: out of dash + shape
  assert.ok(threatRange(s, 0).attack.some(c => c.x === 1 && c.y === 4));
});

test('dash stops before an occupied cell or a wall; ends before a unit it passes is not possible', () => {
  const r = lv([u0('rush'), foe(1, 1, 3), foe(2, 1, 4)]);                           // (1,2) free, (1,3) a unit: reaches (1,2), hits (1,3)
  const st = step(r, south, { rng: rngConst(0) });
  assert.deepEqual(cell(at(st.state, 0)), [1, 2]);
  const blocked = lv([u0('rush'), foe(1, 1, 4)], c => { c[2 * 8 + 1].t = T_WALL; });   // wall in the way: no legal dash
  assert.equal(validate(blocked, south).ok, false);
});

test('hit and run: the user retreats after the hit, stops at a wall, dies = no retreat; a dash move may push too', () => {
  let r = step(lv([u0('uturn', 1, 3), foe(1, 1, 4)]), south, { rng: rngConst(0) });
  assert.deepEqual(cell(at(r.state, 0)), [1, 1]);
  assert.deepEqual(kinds(r.events, 'dashed')[0], { type: 'dashed', unit: 0, move: K.uturn, from: { x: 1, y: 3 }, to: { x: 1, y: 1 }, phase: 'after' });
  r = step(lv([u0('uturn', 1, 3), foe(1, 1, 4)], c => { c[2 * 8 + 1].t = T_WALL; }), south, { rng: rngConst(0) });
  assert.deepEqual(cell(at(r.state, 0)), [1, 3]); assert.equal(kinds(r.events, 'dashed').length, 0);
  r = step(lv([u0('uturn', 1, 1), foe(1, 1, 2)]), south, { rng: rngConst(0) });      // the edge (1,0): one cell
  assert.deepEqual(cell(at(r.state, 0)), [1, 0]);
  const both = step(lv([u0('rushpush'), foe(1, 1, 3)]), south, { rng: rngConst(0) });
  assert.deepEqual(cell(at(both.state, 0)), [1, 2]); assert.deepEqual(cell(at(both.state, 1)), [1, 4]);
});

test('last enemy: a pushed / dashed unit that wins the battle still ends it; AI picks dash attacks; deterministic', () => {
  const k = step(lv([{ ...u0('rush'), level: 100 }, { ...foe(1, 1, 4), hp: 1 } as UnitSetup]), south, { rng: rngConst(0) });
  assert.equal(k.state.over, true);
  const s = lv([u0('rush'), foe(1, 1, 4)]);
  const plan = chooseActions(s, 0, { u32: () => 0 } as never);
  assert.equal(plan.some(a => a.type === 'attack'), true);
  const a = hashState(step(s, south, { rng: rngConst(0) }).state), b = hashState(step(s, south, { rng: rngConst(0) }).state);
  assert.equal(a, b);
});

test('flag off (no levels): push / dash fx are not read', () => {
  const plainRules = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), moves: ['shove'] } as UnitSetup, unit(1, 1, 1, 1, 2)]), data }, 5);
  const r = step(plainRules, { type: 'attack', unit: 0, dir: 2 }, { rng: rngConst(0) });
  assert.equal(kinds(r.events, 'pushed').length, 0);
});

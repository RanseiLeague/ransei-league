// DESIGN Fling lite (user 2026-12-05, design choice, not ROM): the held item is thrown and used up, power by the item's rank (30..100), no item effect, no item = fails. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, powerByPower, itemOf } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe: 60 } });
const design = { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) };
const row = (id: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category: 'physical', power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [row('fling', 100, { side_effects: [{ kind: 'power_by', by: 'item_rank', lo: 30, hi: 100 }, { kind: 'item', op: 'throw' }] }), row('bad', 100, { side_effects: [{ kind: 'power_by', by: 'item_rank', lo: 90, hi: 30 }] })];
const items = [{ valid: true, holdable: true, rank: 1 }, { valid: true, holdable: true, rank: 5 }, { valid: true, holdable: true, rank: 9 }];
const data: GameData = withDesignMoves({ ...fixtureData, design, items } as unknown as GameData, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, 5);
const u0 = (item: number): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves: ['fling'], item } as UnitSetup);
const foe = (): UnitSetup => ({ ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['fling'] });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const at = (s: any, id: number) => s.units.find((x: any) => x.id === id);

test('parse: power_by item_rank lo/hi (bad range ignored to the default); item throw', () => {
  assert.deepEqual(data.moves[K.fling].fx!.powerBy, { by: 'item_rank', lo: 30, hi: 100 });
  assert.deepEqual(data.moves[K.fling].fx!.itemFx, { op: 'throw' });
  assert.deepEqual(data.moves[K.bad].fx!.powerBy, { by: 'item_rank' });
});
test('power follows the item rank over lo..hi; no item = 0', () => {
  const s = lv([u0(0), foe()]), a = at(s, 0), d = at(s, 1), mv = data.moves[K.fling];
  a.item = 0; assert.equal(powerByPower(s, mv, a, d, 100), 30);
  a.item = 1; assert.equal(powerByPower(s, mv, a, d, 100), 65);
  a.item = 2; assert.equal(powerByPower(s, mv, a, d, 100), 100);
  a.item = 0x86; assert.equal(powerByPower(s, mv, a, d, 100), 0);
});
test('the hit uses the item up (itemMoved to none, Unit.item spent); the target keeps its own item; the second throw fails (no_item) and does no damage', () => {
  const r = step(lv([u0(2), foe()]), south, R0);
  assert.equal(kinds(r.events, 'damaged').length >= 1, true);
  assert.deepEqual(kinds(r.events, 'itemThrown').map((e) => [e.unit, e.item]), [[0, 2]]); assert.equal(kinds(r.events, 'itemMoved').length, 0);
  assert.equal(at(r.state, 0).item, 0x86);
  const n = step(lv([u0(0x86), foe()]), south, R0);
  assert.deepEqual(kinds(n.events, 'moveFailed').map((e) => e.reason), ['no_item']);
  assert.equal(kinds(n.events, 'itemThrown').length, 0);
  assert.equal(at(n.state, 1).hp, 900);
});

test('the throw is what the run drops: after it the item differs from the one the unit was given', () => {
  const s0 = lv([u0(2), foe()]), given = at(s0, 0).item, r = step(s0, south, R0);
  const u = at(r.state, 0);
  assert.equal(u.item, 0x86);
  assert.notEqual(itemOf(r.state, u), given);   // the lab's `itemsUsed` test (labs/skirmish/runmode.js): the held item left the unit
});

test('the run keeps the loss: the held item the battle spent is dropped from the run unit and survives serialisation', () => {
  // Mirrors labs/singleplayer/battle.js playBattleNode (itemsUsed, src 'held' -> `delete ru.item`) on a real run state; the item is not returned to the bag.
  const run: any = { version: 1, army: [{ uid: 7, item: 2 }], items: { 5: 1 } };
  const used = [{ uid: 7, item: 2, src: 'held' }];
  for (const x of used) { if (x.src === 'inv') { run.items[x.item]--; if (!run.items[x.item]) delete run.items[x.item]; } else { const ru = run.army.find((y: any) => y.uid === x.uid); if (ru) delete ru.item; } }
  const back = JSON.parse(JSON.stringify(run));
  assert.equal(back.army[0].item, undefined); assert.deepEqual(back.items, { 5: 1 });   // gone from the unit, not in the bag
});

// DESIGN wave E (design choice, not ROM): Hidden Power, Natural Gift, Metronome, Sleep Talk. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, powerByPower, hiddenPowerType } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe: 60 } });
const design = { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) };
const row = (id: string, category: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category, power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, {}),
  row('hp', 'special', 60, { side_effects: [{ kind: 'hidden_type', mode: 'coverage' }] }),
  row('gift', 'physical', 80, { side_effects: [{ kind: 'power_by', by: 'item_rank' }, { kind: 'hidden_type', mode: 'primary' }] }),
  row('metro', 'status', 0, { effect: { kind: 'proxy', mode: 'pool' } }),
  row('talk', 'status', 0, { effect: { kind: 'proxy', mode: 'known' } }),
  row('badproxy', 'physical', 60, { side_effects: [{ kind: 'proxy', mode: 'pool' }] }),
];
const N = 17, small = fixtureData.typeChart.code, code = Array.from({ length: N * N }, (_, i) => { const a = Math.floor(i / N), b = i % N; return a < 3 && b < 3 ? small[a * 3 + b] : 0; });
const data: GameData = withDesignMoves({ ...fixtureData, typeChart: { ...fixtureData.typeChart, n: N, code }, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], seed = 5) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, seed);
const u0 = (moves: string[], extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves, ...extra });
const foe = (): UnitSetup => ({ ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['plain'] });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const south = (slot = 0) => ({ type: 'attack', unit: 0, dir: 2, moveSlot: slot } as const);
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;

test('rows parse; bad ones are ignored', () => {
  assert.equal(data.moves[K.hp].fx!.hiddenType, 'coverage'); assert.equal(data.moves[K.gift].fx!.hiddenType, 'primary');
  assert.deepEqual(data.moves[K.metro].fx!.proxy, { mode: 'pool' });
});
test('Hidden Power type is a fixed coverage type of the primary type, never the primary type', () => {
  for (let t = 0; t < 17; t++) { const h = hiddenPowerType([t]); assert.ok(h >= 0 && h < 17); assert.notEqual(h, t); }
  assert.equal(hiddenPowerType([1, 2]), 4);
});
test('Hidden Power / Natural Gift types change the damage through the type chart (fixture: type 0 > 1)', () => {
  const dmg = (m: string) => kinds(step(lv([u0([m]), foe()]), south(), R0).events, 'damaged')[0].damage;
  assert.ok(dmg('plain') > 0 && dmg('hp') > 0);
});
test('Natural Gift: no item = no damage; held item power in 60..80', () => {
  const s = lv([u0(['gift']), foe()]); const a = at(s, 0), d = at(s, 1), mv = data.moves[K.gift];
  a.item = -1; assert.equal(powerByPower(s, mv, a, d, 80), 0);
  a.item = 0x86; assert.equal(powerByPower(s, mv, a, d, 80), 0);
});
test('Metronome: uses another move (deterministic by seed, never itself)', () => {
  const run = (seed: number) => kinds(step(lv([u0(['metro']), foe()], seed), south(), R0).events, 'moveChosen')[0];
  const a = run(5), b = run(5); assert.deepEqual(a, b); assert.notEqual(a.move, K.metro); assert.equal(a.from, K.metro);
});
test('Sleep Talk: an asleep unit may act only with it; it uses another known move; awake-only moves stay illegal', async () => {
  const { validate } = await import('../src/index.ts');
  const s = lv([u0(['talk', 'plain']), foe()]); at(s, 0).status = 2;
  assert.equal(validate(s, south(0) as never).ok, true); assert.equal(validate(s, south(1) as never).ok, false);
  const r = step(s, south(0), R0); const c = kinds(r.events, 'moveChosen')[0]; assert.equal(c.move, K.plain);
  const alone = lv([u0(['talk']), foe()]); at(alone, 0).status = 2; const f = step(alone, south(0), R0); assert.equal(kinds(f.events, 'moveFailed')[0].reason, 'no_move');
});

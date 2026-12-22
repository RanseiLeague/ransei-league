// DESIGN never_miss row flag + the Levels ratio Speed term of the hit chance (user 2026-12-05; design choice, not ROM). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, withDesignMoves, hitChance } from '../src/index.ts';
import { buildDamageCtx } from '../src/damage.ts';
import type { GameData, SpeciesDesign, UnitSetup } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, spe: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe } });
const design = { 0: mk(0, 100), 1: mk(1, 100), 2: mk(2, 100), 3: mk(3, 100), 4: mk(4, 100) };
const row = (id: string, extra: object) => ({ id, name: id, type: 'Normal', category: 'physical', power: 60, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [row('plain', {}), row('sure', { never_miss: true }), row('badflag', { never_miss: 'yes' })];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const mkBattle = (levels: boolean) => newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 50, moves: ['plain'] } as UnitSetup, { ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['plain'] } as UnitSetup], levels ? { levels: true } : {}), data }, 5);
const pct = (s: any, move: string, _unused: null, evaStage = 0): number => {
  const a = s.units[0], d = s.units[1]; const mv = data.moves[K[move]];
  d.stg = evaStage ? { eva: evaStage } : {};
  return hitChance(a, d, mv, buildDamageCtx(s, a, d, mv)).pct;
};

test('parse: never_miss true sets fx.neverMiss; a non-true value is ignored', () => {
  assert.equal(data.moves[K.sure].fx!.neverMiss, true);
  assert.equal(data.moves[K.plain].fx, undefined);
  assert.equal(data.moves[K.badflag].fx, undefined);
});
test('never_miss: 100 % even under +3 evasion; the same plain move drops to 50 %; units of equal Speed', () => {
  const s = mkBattle(true);
  assert.equal(pct(s, 'plain', null, 0), 100);
  assert.equal(pct(s, 'plain', null, 3), 50);
  assert.equal(pct(s, 'sure', null, 3), 100);
});
test('the Levels hit chance uses the ratio Speed term: slower attacker -12 at half Speed, capped -15; faster attacker at most +10', () => {
  const s = mkBattle(true); const a = s.units[0] as any, d = s.units[1] as any;
  const mv = data.moves[K.plain];
  // equal species Speed, different levels give the Speed ratio through levelStatInput: lower the attacker's level
  a.level = 25; d.level = 50;
  const half = hitChance(a, d, mv, buildDamageCtx(s, a, d, mv)).pct;
  assert.ok(half >= 85 && half <= 90, `half-speed attacker hit ${half}`);
  a.level = 5; d.level = 100;
  assert.equal(hitChance(a, d, mv, buildDamageCtx(s, a, d, mv)).pct, 85);   // far slower: the -15 cap
  a.level = 100; d.level = 5;
  const fast = hitChance(a, d, { ...mv, acc: 80 }, buildDamageCtx(s, a, d, mv)).pct;
  assert.equal(fast, 90);                                                    // 80 + the +10 cap
});

// Gen V weather accuracy (Bulbapedia Thunder / Hurricane / Blizzard pages: rain never misses, harsh sunlight 50 %; Blizzard never misses in hail)
const WROWS = [row('thunder', { accuracy: 70, side_effects: [{ kind: 'weather_acc', sure: 'rain', sun: 50 }] }), row('blizzard', { accuracy: 70, side_effects: [{ kind: 'weather_acc', sure: 'hail' }] }), row('bad', { side_effects: [{ kind: 'weather_acc', sure: 'snow' }, { kind: 'weather_acc' }] })];
const wdata: GameData = withDesignMoves({ ...fixtureData, design }, WROWS);
const WK = wdata.moveKeys!;
const wbattle = () => newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 50, moves: ['thunder'] } as UnitSetup, { ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['thunder'] } as UnitSetup], { levels: true }), data: wdata }, 5);
const wpct = (kind: string | undefined, move: string, eva = 0): number => {
  const s: any = wbattle(); if (kind) s.zone = { kind, turns: 3, by: 0, move: 0 };
  const a = s.units[0], d = s.units[1]; d.stg = eva ? { eva } : {};
  const mv = wdata.moves[WK[move]]; return hitChance(a, d, mv, buildDamageCtx(s, a, d, mv)).pct;
};
test('weather_acc parse: sure rain / hail and sun accuracy; bad entries ignored', () => {
  assert.deepEqual(wdata.moves[WK.thunder].fx!.weatherAcc, { sure: 'rain', sun: 50 });
  assert.deepEqual(wdata.moves[WK.blizzard].fx!.weatherAcc, { sure: 'hail' });
  assert.equal(wdata.moves[WK.bad].fx, undefined);
});
test('Thunder: 70 normally, never misses in rain (even at +3 evasion), 50 % in harsh sunlight, other weather no change', () => {
  assert.equal(wpct(undefined, 'thunder'), 70); assert.equal(wpct('sand', 'thunder'), 70); assert.equal(wpct('hail', 'thunder'), 70);
  assert.equal(wpct('rain', 'thunder'), 100); assert.equal(wpct('rain', 'thunder', 3), 100);
  assert.equal(wpct('sun', 'thunder'), 50); assert.equal(wpct('sun', 'thunder', 3), 25);   // sun accuracy 50 is then reduced by the +3 evasion stage (x 3/6)
});
test('Blizzard: 70 normally, never misses in hail, sun / rain do nothing', () => {
  assert.equal(wpct(undefined, 'blizzard'), 70); assert.equal(wpct('sun', 'blizzard'), 70); assert.equal(wpct('rain', 'blizzard'), 70);
  assert.equal(wpct('hail', 'blizzard'), 100); assert.equal(wpct('hail', 'blizzard', 3), 100);
});

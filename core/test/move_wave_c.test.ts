// DESIGN wave C (design choice, not ROM): Mist (screen stats), Lucky Chant (screen crit), Defog evasion drop. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe: 60 } });
const design = { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) };
const row = (id: string, category: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category, power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, {}),
  row('mist', 'status', 0, { effect: { kind: 'screen', screen: 'stats', turns: 5 } }),
  row('chant', 'status', 0, { effect: { kind: 'screen', screen: 'crit', turns: 5 } }),
  row('drop', 'physical', 60, { side_effects: [{ kind: 'stat_stage', stat: 'def', stages: -1, target: 'enemy', chance: 100 }] }),
  row('crit', 'physical', 60, { side_effects: [{ kind: 'crit', stages: 4 }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, 5);
const u0 = (move: string): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves: [move] });
const foe = (): UnitSetup => ({ ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['plain'] });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const END = { type: "endTurn" } as const;
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;
const withScreen = (s: BattleState, kind: string, side: number) => { s.screens = [{ side, kind, turns: 5, by: 9, move: 0, reduction: [1, 3] } as never]; return s; };

test('rows parse: stats / crit screens', () => {
  assert.equal(data.moves[data.moveKeys!.mist].fx!.screen!.screen, 'stats');
  assert.equal(data.moves[data.moveKeys!.chant].fx!.screen!.screen, 'crit');
});
test('Mist blocks an enemy stat drop on the screened side only', () => {
  const free = step(lv([u0('drop'), foe()]), south, R0); assert.equal(at(free.state, 1).stg?.def, -1);
  const blocked = step(withScreen(lv([u0('drop'), foe()]), 'stats', 1), south, R0); assert.equal(at(blocked.state, 1).stg?.def ?? 0, 0);
  assert.equal(kinds(blocked.events, 'statusBlocked')[0].reason, 'mist');
  const other = step(withScreen(lv([u0('drop'), foe()]), 'stats', 0), south, R0); assert.equal(at(other.state, 1).stg?.def, -1);
});
test('Lucky Chant: a guaranteed crit stage hits without crit on the screened side', () => {
  const crit = (s: BattleState) => kinds(step(s, south, R0).events, 'damaged')[0].crit;
  assert.equal(crit(lv([u0('crit'), foe()])), true);
  assert.equal(crit(withScreen(lv([u0('crit'), foe()]), 'crit', 1)), false);
});
test('Mist and Lucky Chant set the screen for the user side', () => {
  for (const m of ['mist', 'chant']) { const r = step(lv([u0(m), foe()]), { type: 'attack', unit: 0, dir: 0, moveSlot: 0 } as never, R0); assert.equal(kinds(r.events, 'screenStarted').length, 1); assert.equal(at(r.state, 0) && r.state.screens![0].side, 0); }
});

// Stockpile family (9.58)
const SROWS = [
  row('stock', 'status', 0, { effect: { kind: 'stat_stage', changes: [{ stat: 'def', stages: 1 }, { stat: 'spd', stages: 1 }], target: 'user', chance: 100 }, side_effects: [{ kind: 'stockpile', op: 'add' }] }),
  row('swallow', 'status', 0, { effect: { kind: 'stockpile', op: 'swallow' } }),
  row('spit', 'special', 70, { side_effects: [{ kind: 'power_by', by: 'stock' }, { kind: 'stockpile', op: 'spit' }] }),
];
const data2: GameData = withDesignMoves({ ...fixtureData, design }, SROWS);
const lv2 = (m: string, f: (s: BattleState) => void = () => {}) => { const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0(m), foe()], { levels: true }), data: data2 }, 5); f(s); return s; };
const self0 = { type: 'attack', unit: 0, dir: 0, moveSlot: 0 } as const;
test('Stockpile: stacks to 3 with Def / Sp. Def +1 each, fails at 3 without more stages', () => {
  let s = lv2('stock'); let r = step(s, self0, R0); assert.equal(at(r.state, 0).stock, 1); assert.equal(at(r.state, 0).stg.def, 1);
  const full = lv2('stock', (x) => { at(x, 0).stock = 3; at(x, 0).stg = { def: 3, sdf: 3 }; });
  r = step(full, self0, R0); assert.equal(at(r.state, 0).stock, 3); assert.equal(at(r.state, 0).stg.def, 3); assert.equal(kinds(r.events, 'moveFailed')[0].reason, 'already'); void s;
});
test('Swallow: heals 1/4, 1/2, all by stacks, drops the stacked stages; fails with none', () => {
  for (const [n, frac] of [[1, 0.25], [2, 0.5], [3, 1]] as const) {
    const s = lv2('swallow', (x) => { const u = at(x, 0); u.stock = n; u.stg = { def: n, sdf: n }; u.hp = 1; });
    const mhp = at(s, 0).maxHp; const r = step(s, self0, R0);
    assert.equal(at(r.state, 0).hp, Math.min(mhp, 1 + Math.floor(mhp * frac))); assert.equal(at(r.state, 0).stock, undefined); assert.equal(at(r.state, 0).stg.def, 0);
  }
  assert.equal(kinds(step(lv2('swallow'), self0, R0).events, 'moveFailed')[0].reason, 'no_stock');
});
test('Spit Up: power 100 per stack, then the stock is lost; no stack = no damage', () => {
  const hit = (n: number) => { const s = lv2('spit', (x) => { if (n) at(x, 0).stock = n; }); const r = step(s, south, R0); return { d: kinds(r.events, 'damaged')[0]?.damage ?? 0, left: at(r.state, 0).stock }; };
  const [a, b, c] = [hit(1), hit(2), hit(3)]; assert.ok(a.d > 0 && b.d > a.d && c.d > b.d); assert.equal(a.left, undefined); assert.equal(hit(0).d, 0);
});

test('Bide: stores for 2 uses (no damage, locked in), then releases double the damage taken', () => {
  const B = withDesignMoves({ ...fixtureData, design }, [row('bide', 'physical', 120, { side_effects: [{ kind: 'bide' }] }), row('plain', 'physical', 60, {})]);
  const s0 = newBattle({ ...makeSetup(flatMap(8, 8), [u0('bide'), foe()], { levels: true }), data: B }, 5);
  let r = step(s0, south, R0); assert.equal(kinds(r.events, 'bideStarted').length, 1); assert.equal(at(r.state, 1).hp, 900);
  assert.ok(at(r.state, 0).locks.some((l: any) => l.lock === 'rampage'));
  at(r.state, 0).bide.dmg = 50;   // damage taken while storing
  for (let i = 0; i < 2; i++) { r = step(step(r.state, END, R0).state, END, R0); r = step(r.state, south, R0); if (i === 0) assert.equal(at(r.state, 1).hp, 900); }
  assert.equal(kinds(r.events, 'bideReleased')[0].damage, 100); assert.equal(at(r.state, 1).hp, 800); assert.equal(at(r.state, 0).bide, undefined);
});

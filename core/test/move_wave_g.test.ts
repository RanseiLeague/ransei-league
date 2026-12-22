// DESIGN wave G (design choice, not ROM): Provoked (After You / Rage Powder), Snatch, Copycat. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, validate, legalActions } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe: 60 } });
const design = { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) };
const row = (id: string, category: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category, power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, {}),
  row('prov', 'status', 0, { effect: { kind: 'provoke' } }),
  row('snatch', 'status', 0, { effect: { kind: 'snatch' } }),
  row('buff', 'status', 0, { effect: { kind: 'stat_stage', stat: 'atk', stages: 1, target: 'user', chance: 100 } }),
  row('heal', 'status', 0, { effect: { kind: 'heal', fraction: [1, 2], target: 'user' } }),
  row('burn', 'status', 0, { effect: { kind: 'ailment', status: 'burn', chance: 100, target: 'enemy' } }),
  row('drop', 'status', 0, { effect: { kind: 'stat_stage', stat: 'def', stages: -1, target: 'enemy', chance: 100 } }),
  row('copy', 'status', 0, { effect: { kind: 'proxy', mode: 'last' } }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (foeAt: [number, number]) => newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 50, moves: ['prov'] }, { ...unit(1, 1, 1, foeAt[0], foeAt[1]), level: 50, hp: 900, moves: ['plain'] }], { levels: true }), data }, 5);
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const END = { type: 'endTurn' } as const;
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;

test('rows parse', () => { assert.equal(data.moves[K.prov].fx!.provoke, true); });
test('Provoked: with an enemy in range the unit may not move or wait; it attacks, then may move; cleared at its phase end', () => {
  let r = step(lv([1, 2]), { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as never, R0);
  assert.equal(at(r.state, 1).provoked, true); assert.equal(kinds(r.events, 'provoked').length, 1);
  r = step(r.state, END, R0);   // the foe's army acts
  const s = r.state;
  assert.equal(validate(s, { type: 'move', unit: 1, to: { x: 4, y: 4 } } as never).ok, false);
  assert.equal(validate(s, { type: 'wait', unit: 1 } as never).ok, false);
  assert.ok(!legalActions(s).some((a) => (a.type === 'move' || a.type === 'wait') && (a as any).unit === 1));
  const atk = legalActions(s).find((a) => a.type === 'attack' && (a as any).unit === 1); assert.ok(atk);
  const t = step(s, atk as never, R0); assert.equal(kinds(t.events, 'afterMoveReady').length, 1);
  assert.ok(legalActions(t.state).some((a) => a.type === 'move' && (a as any).unit === 1));
  const u = step(t.state, END, R0); assert.equal(at(u.state, 1).provoked, undefined);
});
test('Provoked with nothing in range: moving is fine', () => {
  const b = lv([6, 6]); at(b, 1).provoked = true; const r = step(b, END, R0);
  assert.ok(legalActions(r.state).some((a) => a.type === 'move' && (a as any).unit === 1));
});

const lv3 = (a: string, b: string, c = 'plain', bx = 2) => newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 50, moves: [a] }, { ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: [b] }, { ...unit(2, 0, 3, bx, 1), level: 50, moves: [c] }], { levels: true }), data }, 5);
const atk = (unitId: number, dir = 2) => ({ type: 'attack', unit: unitId, dir, moveSlot: 0 } as never);
test('Snatch: the shield is set, cleared when its army next starts', () => {
  const r = step(lv3('snatch', 'plain'), atk(0, 0), R0); assert.equal(at(r.state, 0).snatch, true);
  const t = step(step(r.state, END, R0).state, END, R0); assert.equal(at(t.state, 0).snatch, undefined);
});
test('Snatch reflects an enemy burn and an enemy stat drop onto the applier', () => {
  const b = lv3('plain', 'burn'); at(b, 0).snatch = true; const r = step(step(b, END, R0).state, atk(1, 0), R0);
  assert.equal(at(r.state, 0).status ?? 0, 0); assert.ok(kinds(r.events, 'snatchReflected').length >= 1);
  const d = lv3('plain', 'drop'); at(d, 0).snatch = true; const q = step(step(d, END, R0).state, atk(1, 0), R0);
  assert.equal(at(q.state, 1).stg.def, -1); assert.equal(at(q.state, 0).stg?.def ?? 0, 0);
});
test('Snatch mirrors a nearby buff and heal (5x5), not a far one', () => {
  const near = lv3('plain', 'plain', 'buff', 2); at(near, 0).snatch = true; const r = step(near, atk(2, 0), R0);
  assert.equal(at(r.state, 0).stg.atk, 1); assert.equal(kinds(r.events, 'snatchMirrored')[0].what, 'stat');
  const far = lv3('plain', 'plain', 'buff', 6); at(far, 0).snatch = true; assert.equal(at(step(far, atk(2, 0), R0).state, 0).stg?.atk ?? 0, 0);
  const h = lv3('plain', 'plain', 'heal', 2); at(h, 0).snatch = true; at(h, 0).hp = 1; at(h, 2).hp = 1; const q = step(h, atk(2, 0), R0);
  assert.ok(at(q.state, 0).hp > 1);
});
test('Copycat repeats the last move used by anyone; fails when none', () => {
  const none = step(lv3('copy', 'plain'), atk(0, 0), R0); assert.equal(kinds(none.events, 'moveFailed')[0].reason, 'no_move');
  const b = lv3('copy', 'plain'); b.lastUsed = data.moveKeys!.plain; const r = step(b, atk(0, 2), R0);
  assert.equal(kinds(r.events, 'moveChosen')[0].move, data.moveKeys!.plain); assert.ok(kinds(r.events, 'damaged').length >= 1);
  const via = step(lv3('plain', 'copy'), atk(0, 2), R0); assert.equal(via.state.lastUsed, data.moveKeys!.plain);
});

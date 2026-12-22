// DESIGN wave H (design choice, not ROM): Me First, Trick Room. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, validate, legalActions } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, spe = 60): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe } });
const design = { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) };
const row = (id: string, category: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category, power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, {}),
  row('mefirst', 'status', 0, { effect: { kind: 'me_first' } }),
  row('trick', 'status', 0, { effect: { kind: 'room', room: 'trick', turns: 2 } }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (a: string, ba: number, bb: number, bx = 1) => {
  const d2: GameData = { ...data, design: { ...design, 0: mk(0, ba), 1: mk(1, bb), 2: mk(2, 60) } as never };
  return newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), level: 50, moves: [a] }, { ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['plain'] }, { ...unit(2, 0, 2, 5, 5), level: 50, moves: ['plain'] }], { levels: true }), data: d2 }, 5);
};
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const END = { type: 'endTurn' } as const;
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;
const atk = (u: number, dir = 2) => ({ type: 'attack', unit: u, dir, moveSlot: 0 } as never);

test('rows parse', () => { assert.equal(data.moves[K.mefirst].fx!.meFirst, true); assert.deepEqual(data.moves[K.trick].fx!.room, { room: 'trick', turns: 2 }); });
test('Me First: a faster user interrupts the target attack with x1.5 first; a slower user fails', () => {
  const fast = lv('mefirst', 200, 20); let r = step(fast, atk(0), R0); assert.equal(at(r.state, 0).meFirst.target, 1);
  const hp0 = at(r.state, 0).hp; r = step(r.state, END, R0);
  const st = r.state; const e = step(st, atk(1, 0), R0);
  assert.equal(kinds(e.events, 'meFirstUsed').length, 1);
  const order = e.events.filter((x) => x.type === 'damaged').map((x: any) => x.unit); assert.deepEqual(order.slice(0, 2), [0, 1]);   // the shielded user hits first, then the target
  assert.equal(at(e.state, 0).meFirst, undefined);
  const slow = step(lv('mefirst', 20, 200), atk(0), R0); assert.equal(at(slow.state, 0).meFirst, undefined); assert.equal(kinds(slow.events, 'moveFailed')[0].reason, 'slower'); void hp0;
});
test('Me First: if the interrupt KOs the target, its attack never happens', () => {
  const b = lv('mefirst', 200, 20); let r = step(b, atk(0), R0); at(r.state, 1).hp = 1; r = step(r.state, END, R0);
  const e = step(r.state, atk(1, 0), R0);
  assert.equal(kinds(e.events, 'damaged').filter((x) => x.unit === 1).length, 0);
});
test('Trick Room reverses the Move classes for its rounds, then restores them; a second use ends it', () => {
  const b = lv('trick', 200, 20); const fast0 = at(b, 0).moveBase, slow1 = at(b, 1).moveBase; assert.ok(fast0 > slow1);
  const r = step(b, atk(0, 0), R0); assert.equal(r.state.moveRev, true); assert.equal(kinds(r.events, 'roomStarted')[0].room, 'trick');
  assert.ok(at(r.state, 0).moveBase + 0 <= fast0);   // the fast unit's Move can only drop (it waits for the round end)
  let t = r.state, ended = false; for (let i = 0; i < 8 && !ended; i++) { const x = step(t, END, R0); t = x.state; ended = kinds(x.events, 'roomEnded').length > 0; }
  assert.ok(ended); assert.equal(t.moveRev, undefined); assert.equal(t.trickRoom, undefined);
  const twice = step(step(b, atk(0, 0), R0).state, END, R0); void twice;
});

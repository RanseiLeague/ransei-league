// Lab UI rules for the new action flow (labs/skirmish/levelsbattle.js): the post-priority move step, 'moves last' greyed with its reason until the army has acted, and locked moves greyed with the core's reason.
// Run: cd core && node --test test/priority_ui.test.ts   (the engine side is locks.test.ts)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../src/index.ts';
import { newBattle, step, withDesignMoves, afterMoveCells, canMove, canCommand } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';
// @ts-ignore: plain lab module
import { slotStates, lockChips, lockReason, LOCK_REASON } from '../../labs/skirmish/levelsbattle.js';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30) };
const row = (id: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category: power ? 'physical' : 'status', power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, effects: [], drawbacks: [], ...extra });
const E = (e: object) => ({ effect: { ...e } });
const ROWS = [row('plain', 40, {}), row('quick', 40, { side_effects: [{ kind: 'priority', after_move: 2 }] }), row('slow', 40, { side_effects: [{ kind: 'priority', last: true }] }),
  row('buff', 0, E({ kind: 'stat_stage', stat: 'atk', stages: 1, target: 'user' })), row('taunt', 0, E({ kind: 'lock', lock: 'taunt', turns: 2 }))];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(10, 10), units, { levels: true }), data }, 5);
const mkU = (id: number, side: number, x: number, y: number, moves: string[]): UnitSetup => ({ ...unit(id, side, 0, x, y), level: 50, hp: 900, moves });
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;
const slots = (s: BattleState, id: number) => slotStates(core, {}, s, at(s, id));
// the lab's own predicate (Game.pendingMove): acted + afterMove + not moved + commandable + can move
const pending = (s: BattleState, id: number) => { const u = at(s, id); return u.hasActed && !!u.afterMove && !u.hasMoved && canCommand(s, u) && canMove(s, u); };

test('after a priority attack the unit offers the move step (cells <= afterMove) and not after moving', () => {
  let s = lv([mkU(0, 0, 3, 3, ['quick']), mkU(1, 1, 3, 4, ['plain'])]);
  s = step(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 0 }, R0).state;
  assert.equal(pending(s, 0), true);
  const cells = afterMoveCells(s, at(s, 0)); assert.ok(cells.length > 1 && cells.every((c) => c.cost <= 2));
  assert.ok(slots(s, 0).filter((x: any) => x.id != null).every((x: any) => !x.ok && /move or Wait/.test(x.reason)), 'closed ' + JSON.stringify(slots(s, 0).map((x: any) => [x.ok, x.reason])));
  s = step(s, { type: 'move', unit: 0, to: { x: cells.find((c) => c.cost > 0)!.x, y: cells.find((c) => c.cost > 0)!.y } }, R0).state;
  assert.equal(pending(s, 0), false);
  // moved first: a priority attack leaves no extra move
  let t = lv([mkU(0, 0, 3, 3, ['quick']), mkU(1, 1, 4, 4, ['plain'])]);
  t = step(t, { type: 'move', unit: 0, to: { x: 3, y: 4 } }, R0).state; t = step(t, { type: 'attack', unit: 0, dir: 1, moveSlot: 0 }, R0).state;
  assert.equal(pending(t, 0), false);
});

test("'moves last' is greyed with the reason until the rest of the army has acted", () => {
  let s = lv([mkU(0, 0, 1, 1, ['slow']), mkU(1, 1, 1, 2, ['plain']), mkU(2, 0, 8, 8, ['plain'])]);
  const g = slots(s, 0)[0]; assert.equal(g.ok, false); assert.equal(g.reason, LOCK_REASON.last); assert.equal(g.lock, 'last');
  s = step(s, { type: 'wait', unit: 2 }, R0).state;
  assert.equal(slots(s, 0)[0].ok, true);
});

test('a taunted unit: status moves greyed (reason), damaging ones usable; chips show the lock and its turns', () => {
  let s = lv([mkU(0, 0, 1, 1, ['taunt']), mkU(1, 1, 1, 2, ['buff', 'plain'])]);
  s = step(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 0 }, R0).state;
  s = step(s, { type: 'endTurn' }, R0).state;   // the foe's phase
  const sl = slots(s, 1);
  assert.equal(sl[0].ok, false); assert.equal(sl[0].reason, lockReason('taunt')); assert.equal(sl[1].ok, true);
  assert.deepEqual(lockChips(at(s, 1)).map((c: any) => [c.lock, c.turns > 0]), [['taunt', true]]);
});

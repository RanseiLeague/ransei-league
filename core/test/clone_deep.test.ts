// cloneState must deep-copy every object a unit carries: step works on a clone, so a shared nested object is mutated in the caller's state (found by a local fuzz run, seeds 241 / 366 / 500 / 664 / 835 of the default sweep).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, cloneState } from '../src/index.ts';
import { skirmishSetup } from './fixture.ts';

test('cloneState: no nested object of a unit is shared with the original (regen, yawn, attract, trap, locks, ...)', () => {
  const s = newBattle(skirmishSetup(), 3);
  const u = s.units[0] as any;
  Object.assign(u, {
    regen: { fraction: [1, 8], turns: 3, delay: 1, by: 1, move: 2 }, yawn: { turns: 2, by: 1, move: 2 }, attract: { by: 1, move: 2 },
    trap: { by: 1, move: 2, turns: 2, fraction: [1, 8] }, locks: [{ lock: 'taunt', turns: 2, by: 1, move: 2 }], charging: { move: 1, dir: 0 },
    prot: { move: 1, variant: 'block', blocks: 'all', only: 'any' }, guard: { move: 1, against: 'any', mult: [2, 1] }, stg: { atk: 1 }, moves: [1, 2], relations: [{ from: 1, kind: 0, value: 1 }],
    skillCounters: [{ from: 1, skill: 2, turns: 3 }], gimmickSlots: [{ obj: 1, value: 2 }],
  });
  const c = cloneState(s), v = c.units[0] as any;
  for (const k of Object.keys(u)) if (u[k] && typeof u[k] === 'object') assert.notEqual(v[k], u[k], `unit.${k} is shared between the clone and the original`);
  for (const k of ['regen', 'yawn', 'attract', 'trap', 'prot', 'guard']) { for (const f of Object.keys(u[k])) if (u[k][f] && typeof u[k][f] === 'object') assert.notEqual(v[k][f], u[k][f], `unit.${k}.${f} shared`); }
});

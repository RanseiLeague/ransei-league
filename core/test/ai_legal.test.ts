// AI never plans an illegal action (regression: cellSlot / the tutorial stat move ignored Torment and the other move locks -> 'move_locked' thrown from the enemy turn). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, chooseActions, aiStats, hashState, reduce } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';
import { defaultRng, streamOf } from '../src/rng.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object, shape: object = { kind: 'rom', id: 0 }) => ({ id, name: id, type: 'Normal', category: power ? 'physical' : 'status', power, accuracy: 100, shape, rom_move: null, effects: [], drawbacks: [], ...extra });
const E = (e: object) => ({ effect: { ...e } });
const C = (cell: string, extra: object = {}) => E({ kind: 'cell_effect', cell, at: 'front', radius: 1, ...extra });
const ROWS = [
  row('plain', 40, {}), row('plain2', 60, {}), row('buff', 0, E({ kind: 'stat_stage', stat: 'atk', stages: 1, target: 'user' })), row('drop', 0, E({ kind: 'stat_stage', stat: 'atk', stages: -1, target: 'enemy' })),
  row('taunt', 0, E({ kind: 'lock', lock: 'taunt', turns: 3 })), row('encore', 0, E({ kind: 'lock', lock: 'encore', turns: 3 })), row('disable', 0, E({ kind: 'lock', lock: 'disable', turns: 3 })),
  row('torment', 0, E({ kind: 'lock', lock: 'torment', turns: 4 })), row('imprison', 0, E({ kind: 'lock', lock: 'imprison', turns: 3 })), row('hblock', 0, E({ kind: 'lock', lock: 'heal_block', turns: 3 })),
  row('heal', 0, E({ kind: 'heal', fraction: [1, 2], target: 'user' })), row('quick', 40, { side_effects: [{ kind: 'priority', after_move: 2 }] }), row('slow', 40, { side_effects: [{ kind: 'priority', last: true }] }),
  row('roar', 20, { side_effects: [{ kind: 'scatter', radius: 5, target: 'enemy' }] }), row('sleepy', 0, E({ kind: 'ailment', status: 'sleep' })),
  row('rocks', 0, C('stealth_rock')), row('spikes', 0, C('spikes')), row('sun', 0, C('sun_field', { at: 'user' })), row('rocks_u', 0, C('stealth_rock', { at: 'user' })),
  row('protect', 0, E({ kind: 'protect', variant: 'block' })), row('sub', 0, E({ kind: 'substitute' })), row('counter', 0, E({ kind: 'counter', against: 'physical' })), row('reflect', 0, E({ kind: 'screen', screen: 'physical' })),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const NAMES = ROWS.map((r) => r.id);
const lv = (units: UnitSetup[], extra: object = {}) => newBattle({ ...makeSetup(flatMap(10, 10), units, { levels: true, ...extra }), data }, 5);
const mkU = (id: number, side: number, x: number, y: number, moves: string[], hp = 900): UnitSetup => ({ ...unit(id, side, id % 5, x, y), level: 50, hp, moves });
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };

test('regression: a Tormented unit whose last move was a cell-effect move is not planned to repeat it', () => {
  let s = lv([mkU(0, 0, 1, 1, ['rocks_u', 'heal', 'plain']), mkU(1, 1, 3, 7, ["torment", "plain"])]);
  const u = s.units[0] as any; u.lastMove = (data.moveKeys as any).rocks_u; u.locks = [{ lock: 'torment', turns: 4, by: 1, move: (data.moveKeys as any).torment }];
  const algo = defaultRng, rng = streamOf(algo, algo.init(1));
  const acts = chooseActions(s, 0, rng);
  for (const a of acts) assert.ok(validate(s, a).ok, JSON.stringify(a)), s = reduce(s, a);
  assert.equal(aiStats.dropped, 0);
});

test('fuzz: the AI plays every side of random lock / cell / guard / priority battles and never plans a rejected action', () => {
  aiStats.dropped = 0;
  let seed = 12345;
  const rnd = (n: number): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
  let turns = 0;
  for (let b = 0; b < 400; b++) {
    const units: UnitSetup[] = [], taken = new Set<number>(); let id = 0;
    for (let side = 0; side < 2; side++) for (let k = 0, n = 2 + rnd(3); k < n; k++) {
      let x: number, y: number; do { x = 1 + rnd(8); y = side === 0 ? 1 + rnd(4) : 5 + rnd(4); } while (taken.has(y * 10 + x)); taken.add(y * 10 + x);
      const moves = [0, 1, 2, 3].map(() => NAMES[rnd(NAMES.length)]).filter((m, i, a) => a.indexOf(m) === i);
      units.push(mkU(id++, side, x, y, moves, 200 + rnd(400)));
    }
    let s: BattleState = lv(units, b % 3 === 0 ? { tutorialSide: 1 } : {});
    const algo = defaultRng, rng = streamOf(algo, algo.init(b + 1));
    for (let t = 0; t < 40 && !s.over; t++) {
      const acts = chooseActions(s, s.side, rng);
      for (const a of acts) { assert.ok(validate(s, a).ok, `battle ${b} turn ${t}: ${JSON.stringify(a)}`); s = reduce(s, a); if (s.over) break; }
      turns++;
    }
  }
  assert.ok(turns > 2000);
  assert.equal(aiStats.dropped, 0, 'the planner picked an action the reducer would reject (the safety net had to drop it)');
});

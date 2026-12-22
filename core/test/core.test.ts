import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Action, BattleState, Dir } from '../src/index.ts';
import {
  attackCells, attackTargets, rangeCells, shapeOffsets, chooseActions, hashState, legalActions, mapFromGrid, newBattle,
  reachableCells, reduce, replay, rotateOffset, sfc32, mathRand, simulateAI, streamOf, step, validate, calcDamage,
  buildDamageCtx, reachPath, canStep,
} from '../src/index.ts';
import { T_WALL, T_WATER, T_ROUGH, flatMap, makeSetup, skirmishSetup, unit, fixtureData } from './fixture.ts';

const keys = (cs: { x: number; y: number }[]): string[] => cs.map((c) => c.x + ',' + c.y).sort();

// ---------------- movement ----------------

test('BFS respects the range limit', () => {
  const s = newBattle(makeSetup(flatMap(9, 9), [unit(0, 0, 0, 4, 4), unit(1, 1, 1, 0, 0)]), 1); // mov 4
  const cells = reachableCells(s, 0);
  assert.equal(cells.length, 41); // diamond radius 4
  for (const c of cells) assert.ok(Math.abs(c.x - 4) + Math.abs(c.y - 4) <= 4);
  assert.ok(cells.some((c) => c.x === 4 && c.y === 4 && c.cost === 0));
});

test('reachPath: a legal step-by-step route to every reachable cell, length = cost', () => {
  const map = flatMap(7, 7, (m) => { m.cells[3 * 7 + 2].t = T_WALL; m.cells[2 * 7 + 3].t = T_WALL; m.cells[3 * 7 + 4].h = 900; });
  const s = newBattle(makeSetup(map, [unit(0, 0, 0, 3, 3), unit(1, 1, 1, 0, 0)]), 1);
  for (const c of reachableCells(s, 0)) {
    const p = reachPath(s, 0, c)!;
    assert.ok(p, c.x + ',' + c.y);
    assert.equal(p.length - 1, c.cost);
    assert.deepEqual(p[0], { x: 3, y: 3 });
    for (let i = 1; i < p.length; i++) assert.ok(canStep(s, s.units[0], p[i - 1].x, p[i - 1].y, p[i].x, p[i].y));
  }
  assert.equal(reachPath(s, 0, { x: 2, y: 3 }), null);   // wall
  assert.equal(reachPath(s, 0, { x: 0, y: 0 }), null);   // enemy-occupied / out of range
});

test('every step costs 1: terrain no longer changes the cost', () => {
  const map = flatMap(9, 1, (m) => { m.cells[1].t = T_ROUGH; });
  const s = newBattle(makeSetup(map, [unit(0, 0, 1, 0, 0), unit(1, 1, 0, 8, 0)]), 1); // mov 3
  assert.deepEqual(keys(reachableCells(s, 0)), ['0,0', '1,0', '2,0', '3,0']);
  assert.deepEqual(reachableCells(s, 0).map((c) => c.cost), [0, 1, 2, 3]);
});

test('impassable terrain and water', () => {
  const map = flatMap(5, 3, (m) => { m.cells[1 * 5 + 1].t = T_WALL; m.cells[1 * 5 + 3].t = T_WATER; });
  const s = newBattle(makeSetup(map, [unit(0, 0, 0, 0, 1), unit(1, 1, 3, 4, 1), unit(2, 1, 0, 4, 2)]), 1);
  const walker = keys(reachableCells(s, 0));
  assert.ok(!walker.includes('1,1'));
  assert.ok(walker.includes('1,0') && walker.includes('2,0'));
  assert.ok(!keys(reachableCells(s, 2)).includes('3,1')); // Testmon cannot swim
  assert.ok(keys(reachableCells(s, 1)).includes('3,1'));  // Swimmon can
});

test('enemies block movement, allies are passable but not endable', () => {
  const line = flatMap(6, 1);
  let s = newBattle(makeSetup(line, [unit(0, 0, 0, 0, 0), unit(1, 1, 0, 2, 0)]), 1);
  assert.deepEqual(keys(reachableCells(s, 0)), ['0,0', '1,0']);
  s = newBattle(makeSetup(line, [unit(0, 0, 0, 0, 0), unit(1, 0, 0, 2, 0), unit(2, 1, 0, 5, 0)]), 1);
  assert.deepEqual(keys(reachableCells(s, 0)), ['0,0', '1,0', '3,0', '4,0']);
  s = newBattle(makeSetup(line, [unit(0, 0, 0, 0, 0), unit(1, 0, 0, 2, 0), unit(2, 1, 0, 5, 0)], { passThroughAllies: false }), 1);
  assert.deepEqual(keys(reachableCells(s, 0)), ['0,0', '1,0']);
});

// ---------------- shapes ----------------

test('range shape rotation for all 4 directions', () => {
  const s = newBattle(makeSetup(flatMap(11, 11), [unit(0, 0, 2, 5, 5), unit(1, 1, 0, 0, 0)]), 1); // Foomon: arc
  const u = s.units[0];
  const exp: Record<number, string[]> = {
    0: ['4,4', '5,4', '6,4'],
    1: ['6,4', '6,5', '6,6'],
    2: ['4,6', '5,6', '6,6'],
    3: ['4,4', '4,5', '4,6'],
  };
  for (const d of [0, 1, 2, 3]) assert.deepEqual(keys(attackCells(s, u, 5, 5, d as Dir)), exp[d]);
  assert.deepEqual(rotateOffset({ dx: 0, dy: -2 }, 1), { dx: 2, dy: 0 });
  assert.deepEqual(rotateOffset({ dx: 0, dy: -2 }, 2), { dx: 0, dy: 2 });
  assert.deepEqual(rotateOffset({ dx: 0, dy: -2 }, 3), { dx: -2, dy: 0 });
});

test('attackTargets: every unit in the area is hit, allies included (ROM: no side test)', () => {
  const m = flatMap(9, 9);
  // Dummymon Zap (line of 2): both enemies in the two cells north are hit
  let s = newBattle(makeSetup(m, [unit(0, 0, 1, 4, 6), unit(1, 1, 0, 4, 5), unit(2, 1, 0, 4, 4)]), 1);
  assert.deepEqual(attackTargets(s, 0).map((o) => [o.dir, o.targets]), [[0, [1, 2]]]);
  // Swimmon Bolt (distance 2) only hits the cell 2 away; the ray passes the (non-shape) adjacent cell
  s = newBattle(makeSetup(m, [unit(0, 0, 3, 4, 6), unit(1, 1, 0, 4, 5), unit(2, 1, 0, 4, 4)]), 1);
  assert.deepEqual(attackTargets(s, 0).map((o) => [o.dir, o.targets]), [[0, [2]]]);
  // Boommon Blast hits all 4 neighbours, listed once, in cell-table order; the ally on the west cell is hit too
  s = newBattle(makeSetup(m, [unit(0, 0, 4, 4, 4), unit(1, 1, 0, 4, 3), unit(2, 1, 0, 5, 4), unit(3, 0, 0, 3, 4)]), 1);
  const opts = attackTargets(s, 0);
  assert.equal(opts.length, 4);                       // the area is the same for every facing, so every facing is offered
  assert.deepEqual(opts[0].targets, [1, 2, 3]);
  assert.deepEqual(opts[0].enemies, [1, 2]);
  const dmg = reduce(s, { type: 'attack', unit: 0, dir: 0 });
  const ally = dmg.units.find((u) => u.id === 3);
  assert.ok(!ally || ally.hp < ally.maxHp, 'ally damaged (or knocked out)');
  // the modern option: allies skipped
  const s2 = newBattle(makeSetup(m, [unit(0, 0, 4, 4, 4), unit(1, 1, 0, 4, 3), unit(3, 0, 0, 3, 4)], { friendlyFire: false }), 1);
  assert.deepEqual(attackTargets(s2, 0)[0].targets, [1]);
});

test('a facing needs an enemy in its area; allies alone do not make it selectable', () => {
  const m = flatMap(9, 9);
  const s = newBattle(makeSetup(m, [unit(0, 0, 0, 4, 4), unit(1, 0, 0, 4, 3), unit(2, 1, 0, 8, 8)]), 1);
  assert.deepEqual(attackTargets(s, 0), []);
  assert.equal(validate(s, { type: 'attack', unit: 0, dir: 0 }).ok, false);
});

test('seed rule: candidate cells farther than 2 steps from a seed cell are dropped', () => {
  // Sweep arc with the front cell removed from the shape: no seed in the shape -> nothing is marked
  const d = { ...fixtureData, shapes: [...fixtureData.shapes.slice(0, 2), { id: 2, mask: (1 << 2) | (1 << 8) }, ...fixtureData.shapes.slice(3)] };
  const s = newBattle({ ...makeSetup(flatMap(9, 9), [unit(0, 0, 2, 4, 4), unit(1, 1, 0, 8, 8)]), data: d }, 1);
  assert.deepEqual(attackCells(s, s.units[0], 4, 4, 0), []);
  // the east neighbour is a seed (mode 1 row): (1,-1) is 1 step from it, so a shape of {east, north-east} survives
  const d2 = { ...fixtureData, shapes: [...fixtureData.shapes.slice(0, 2), { id: 2, mask: (1 << 3) | (1 << 2) }, ...fixtureData.shapes.slice(3)] };
  const s2 = newBattle({ ...makeSetup(flatMap(9, 9), [unit(0, 0, 2, 4, 4), unit(1, 1, 0, 8, 8)]), data: d2 }, 1);
  assert.deepEqual(keys(attackCells(s2, s2.units[0], 4, 4, 0)), ['5,3', '5,4']);
});

test('line of fire: a target cell more than the height limit above (or below) the attacker is out', () => {
  const m = flatMap(9, 9, (mm) => { mm.cells[3 * 9 + 4].h = 301; mm.cells[5 * 9 + 4].h = -301; });
  const s = newBattle(makeSetup(m, [unit(0, 0, 0, 4, 4), unit(1, 1, 0, 4, 3), unit(2, 1, 0, 4, 5)]), 1);
  const u = s.units[0];
  assert.deepEqual(attackCells(s, u, 4, 4, 0), []);     // north cell 3.01 higher
  assert.deepEqual(attackCells(s, u, 4, 4, 2), []);     // south cell 3.01 lower
  const ok = flatMap(9, 9, (mm) => { mm.cells[3 * 9 + 4].h = 300; });
  const s2 = newBattle(makeSetup(ok, [unit(0, 0, 0, 4, 4), unit(1, 1, 0, 4, 3)]), 1);
  assert.deepEqual(keys(attackCells(s2, s2.units[0], 4, 4, 0)), ['4,3']);   // exactly 3.0: allowed
  // a blocked ray cell stops the ray: distance-2 shape behind a too-high adjacent cell is not reached either
  const wall = flatMap(9, 9, (mm) => { mm.cells[3 * 9 + 4].h = 400; });
  const s3 = newBattle(makeSetup(wall, [unit(0, 0, 3, 4, 4), unit(1, 1, 0, 4, 2)]), 1);
  assert.deepEqual(attackCells(s3, s3.units[0], 4, 4, 0), []);
});

test('moves that need no target are always offered', () => {
  const d = { ...fixtureData, range: { ...fixtureData.range, alwaysAllowedMoves: [0] } };
  const s = newBattle({ ...makeSetup(flatMap(5, 5), [unit(0, 0, 0, 2, 2), unit(1, 1, 0, 4, 4)]), data: d }, 1);
  assert.equal(attackTargets(s, 0).length, 1);
  assert.equal(validate(s, { type: 'attack', unit: 0, dir: 0 }).ok, true);
});

// ---------------- validate ----------------

function duel(): BattleState {
  return newBattle(makeSetup(flatMap(8, 8), [unit(0, 0, 0, 2, 2), unit(1, 0, 0, 2, 3), unit(2, 1, 0, 5, 5), unit(3, 1, 0, 2, 1)]), 7);
}

test('validate rejects illegal actions', () => {
  const s = duel();
  const why = (a: Action): string => { const v = validate(s, a); return v.ok ? 'ok' : v.reason; };
  assert.equal(why({ type: 'move', unit: 0, to: { x: 3, y: 2 } }), 'ok');
  assert.equal(why({ type: 'move', unit: 0, to: { x: 7, y: 7 } }), 'out_of_range');
  assert.equal(why({ type: 'move', unit: 0, to: { x: 2, y: 2 } }), 'no_movement');
  assert.equal(why({ type: 'move', unit: 0, to: { x: 5, y: 5 } }), 'out_of_range'); // enemy cell
  assert.equal(why({ type: 'move', unit: 0, to: { x: 2, y: 3 } }), 'out_of_range'); // ally cell
  assert.equal(why({ type: 'move', unit: 2, to: { x: 5, y: 4 } }), 'wrong_turn');
  assert.equal(why({ type: 'wait', unit: 2 }), 'wrong_turn');
  assert.equal(why({ type: 'wait', unit: 99 }), 'unknown_unit');
  assert.equal(why({ type: 'attack', unit: 0, dir: 2 }), 'no_target'); // friendly south
  assert.equal(why({ type: 'attack', unit: 0, dir: 3 }), 'no_target'); // empty
  assert.equal(why({ type: 'attack', unit: 0, dir: 0 }), 'ok');         // enemy north
  assert.equal(why({ type: 'attack', unit: 0, dir: 0, target: { x: 9, y: 9 } }), 'bad_target');
  assert.equal(why({ type: 'attack', unit: 0, dir: 0, target: { x: 2, y: 1 } }), 'ok');
  assert.equal(why({ type: 'attack', unit: 0, dir: 7 as Dir }), 'bad_dir');
  assert.equal(why({ type: 'bogus' } as unknown as Action), 'bad_action');
  // moving twice
  const s2 = reduce(s, { type: 'move', unit: 0, to: { x: 3, y: 2 } });
  assert.equal(validate(s2, { type: 'move', unit: 0, to: { x: 4, y: 2 } }).ok, false);
  // acting twice
  const s3 = reduce(s2, { type: 'wait', unit: 0 });
  assert.equal(validate(s3, { type: 'wait', unit: 0 }).ok, false);
  assert.equal(validate(s3, { type: 'move', unit: 0, to: { x: 4, y: 2 } }).ok, false);
  assert.throws(() => reduce(s3, { type: 'wait', unit: 0 }), /illegal action/);
});

test('reduce is pure and legalActions are all valid', () => {
  const s = duel();
  const h = hashState(s);
  const acts = legalActions(s);
  assert.ok(acts.length > 10);
  for (const a of acts) { assert.equal(validate(s, a).ok, true); reduce(s, a); }
  assert.equal(hashState(s), h);
});

test('empty/friendly attacks can be allowed by rules', () => {
  const s = newBattle(makeSetup(flatMap(8, 8), [unit(0, 0, 0, 2, 2), unit(1, 0, 0, 2, 3), unit(2, 1, 0, 5, 5)],
    { allowEmptyAttack: true, friendlyFire: true }), 1);
  assert.equal(validate(s, { type: 'attack', unit: 0, dir: 3 }).ok, true);
  const s2 = reduce(s, { type: 'attack', unit: 0, dir: 2 });
  assert.ok(s2.units.find((u) => u.id === 1)!.hp < 60);
});

// ---------------- turns / victory ----------------

test('turn flow, flags reset, turn limit', () => {
  let s = newBattle(makeSetup(flatMap(8, 8), [unit(0, 0, 0, 0, 0), unit(1, 1, 0, 7, 7)], { turnLimit: 2 }), 1);
  s = reduce(s, { type: 'wait', unit: 0 });
  s = reduce(s, { type: 'endTurn' });
  assert.equal(s.side, 1); assert.equal(s.turn, 1);
  s = reduce(s, { type: 'endTurn' });
  assert.equal(s.side, 0); assert.equal(s.turn, 2);
  assert.equal(s.units[0].hasActed, false);
  s = reduce(s, { type: 'endTurn' });
  // ROM rule: time-up right after slot 0's last (2nd) phase, before the enemy's second phase
  assert.equal(s.over, true);
  assert.equal(s.winner, 1); // attacker (side 0) loses on timeout
  assert.equal(legalActions(s).length, 0);
  assert.equal(validate(s, { type: 'endTurn' }).ok, false);
});

test('KO removes unit and annihilation ends the battle', () => {
  const s0 = newBattle(makeSetup(flatMap(4, 4), [unit(0, 0, 0, 1, 1), unit(1, 1, 0, 1, 0)]), 3);
  s0.units[1].hp = 1;
  const r = step(s0, { type: 'attack', unit: 0, dir: 0 });
  assert.equal(r.state.units.length, 1);
  assert.equal(r.state.over, true);
  assert.equal(r.state.winner, 0);
  assert.ok(r.events.some((e) => e.type === 'ko'));
  assert.equal(r.events.filter((e) => e.type === 'battleEnd').length, 1);
});

// ---------------- determinism ----------------

function scripted(seed: number): { actions: Action[]; state: BattleState } {
  let s = newBattle(makeSetup(flatMap(8, 8), [unit(0, 0, 1, 2, 2), unit(1, 1, 1, 2, 1)]), seed);
  const actions: Action[] = [{ type: 'attack', unit: 0, dir: 0 }, { type: 'endTurn' }, { type: 'attack', unit: 1, dir: 2 }];
  for (const a of actions) s = reduce(s, a);
  return { actions, state: s };
}

test('same seed + actions => same hash; different seed differs; JSON round-trips', () => {
  const a = scripted(42), b = scripted(42);
  assert.equal(hashState(a.state), hashState(b.state));
  const hashes = new Set<string>();
  for (let seed = 1; seed <= 8; seed++) hashes.add(hashState(scripted(seed).state));
  assert.ok(hashes.size > 1, 'randomness should influence outcomes');
  assert.notEqual(hashState(scripted(1).state), hashState(scripted(2).state));
  const rt = JSON.parse(JSON.stringify(a.state)) as BattleState;
  assert.equal(hashState(rt), hashState(a.state));
  // a round-tripped state keeps evolving identically
  const next: Action = { type: 'endTurn' };
  assert.equal(hashState(reduce(rt, next)), hashState(reduce(a.state, next)));
  // actions are serialisable
  const acts = JSON.parse(JSON.stringify(a.actions)) as Action[];
  assert.deepEqual(acts, a.actions);
});

test('rng: both algorithms are reproducible and the default (mathRand) drives battles', () => {
  for (const algo of [sfc32, mathRand]) {
    const r1 = streamOf(algo, algo.init(5)), r2 = streamOf(algo, algo.init(5));
    for (let i = 0; i < 20; i++) assert.equal(r1.u32(), r2.u32());
  }
  const st = newBattle(makeSetup(flatMap(4, 4), [unit(0, 0, 0, 1, 1), unit(1, 1, 1, 1, 0)]), 1);
  assert.equal(st.rngState.length, 2); // mathRand state is [lo, hi]
  const [a, d] = st.units;
  const rr = streamOf(mathRand, st.rngState.slice());
  const res = calcDamage(a, d, fixtureData.moves[0], buildDamageCtx(st, a, d, fixtureData.moves[0]), rr);
  assert.equal(res.effectiveness, 200);
  assert.equal(res.crit, false);
  assert.ok(res.damage >= 1);
});

test('mapFromGrid: 3x3 vertex heights -> centre + edge midpoints in 1/100 units', () => {
  const m = mapFromGrid({ w: 2, h: 1, cells: [
    { x: 1, y: 0, top: 150, terrain: 2 },
    { x: 0, y: 0, top: 0, terrain: 0, h: [0, 25, 50, 75, 100, 125, 150, 175, 62.5] },
  ] });
  // centre h[4]=100 -> 400; N=h[1]=25 -> 100; E=h[5]=125 -> 500; S=h[7]=175 -> 700; W=h[3]=75 -> 300
  assert.deepEqual(m.cells[0], { h: 400, t: 0, e: [100, 500, 700, 300] });
  assert.deepEqual(m.cells[1], { h: 600, t: 2, e: [600, 600, 600, 600] }); // no h[]: top is the centre
  assert.equal(mapFromGrid({ w: 1, h: 1, cells: [{ x: 0, y: 0, top: 62.5, terrain: 0 }] }).cells[0].h, 250);
});

// ---------------- replay / AI ----------------

test('replay reproduces the final state', () => {
  const setup = skirmishSetup();
  const { state, actions } = simulateAI(setup, 123);
  const again = replay(setup, 123, JSON.parse(JSON.stringify(actions)));
  assert.equal(hashState(again), hashState(state));
  assert.deepEqual(again.units, state.units);
  // wrong seed diverges
  let diverged = false;
  try { diverged = hashState(replay(setup, 124, actions)) !== hashState(state); } catch { diverged = true; }
  assert.ok(diverged);
});

test('AI vs AI on the fixture map finishes with a winner, deterministically', () => {
  const setup = skirmishSetup();
  const a = simulateAI(setup, 77), b = simulateAI(setup, 77);
  assert.equal(a.state.over, true);
  assert.ok(a.state.winner === 0 || a.state.winner === 1);
  assert.ok(a.state.turn <= setup.rules.turnLimit + 1);
  assert.deepEqual(a.actions, b.actions);
  assert.equal(hashState(a.state), hashState(b.state));
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = simulateAI(setup, seed);
    assert.equal(r.state.over, true);
    assert.ok(r.state.winner === 0 || r.state.winner === 1, 'seed ' + seed);
  }
});

test('AI takes a KO when available and every planned action is legal', () => {
  const s = newBattle(makeSetup(flatMap(8, 8), [unit(0, 0, 0, 2, 2), unit(1, 1, 0, 2, 1), unit(2, 1, 0, 6, 6)]), 5);
  s.units[1].hp = 1;
  const acts = chooseActions(s, 0, streamOf(sfc32, sfc32.init(1)));
  // it may reposition first (flank bonus changes the estimate) but must attack and finish the target
  assert.equal(acts.filter((a) => a.type === 'attack').length, 1);
  let cur = s;
  for (const a of acts) { assert.equal(validate(cur, a).ok, true); cur = reduce(cur, a); }
  assert.equal(cur.units.some((u) => u.id === 1), false);
});

test('surrender ends the battle: the acting side loses, deterministic', () => {
  const setup = makeSetup(flatMap(5, 5), [unit(0, 0, 0, 0, 0), unit(1, 1, 1, 4, 4)]);
  const a = step(newBattle(setup, 1), { type: 'surrender' });
  assert.equal(a.state.over, true);
  assert.equal(a.state.winner, 1);
  assert.deepEqual(a.events.filter((e) => e.type === 'battleEnd'), [{ type: 'battleEnd', winner: 1, reason: 'surrender' }]);
  assert.equal(hashState(a.state), hashState(step(newBattle(setup, 1), { type: 'surrender' }).state));
  assert.equal(validate(a.state, { type: 'endTurn' }).ok, false);
});

// node --test labs/singleplayer/homegraph.test.mjs : HOME as the first area: two Routes (starter pick, the opening rival fight = engine stage 0 node 0), the run's state machine
// (inHome / areaNow / atEntry / worldDue) from the starter pick through the opening rival fight into Gym 1, and the home area laid out on every possible home place's road.
import test from 'node:test'; import assert from 'node:assert/strict';
import { generateRouteMap, HOME_PLACES, pickWorld } from '../../core/src/index.ts';
import { homeNodes, homeGraph, starterDone, HOME_NODES } from './homegraph.js';
import { inHome, areaNow, atEntry, worldDue, HOME_AREA } from './worldgate.js';
import { layoutArea } from './arealayout.js';
import { AREA_ROAD } from './arearoads.js';
const mk = (seed, phase = 'starter') => { const nodes = generateRouteMap(seed); return { seed, phase, status: 'active', stage: 0, node: 0, nodes, trail: nodes.map(() => []) }; };

test('two Routes in a row: starter pick, then the engine\'s stage 0 node 0 (the rival), in the shape of runGraph', () => {
  for (const seed of [1, 7, 99, 1234]) {
    const r = mk(seed), ns = homeNodes(r); assert.equal(ns.length, HOME_NODES);
    assert.equal(ns[0].type, 'starter'); assert.equal(ns[1].rival, 0, 'the opening rival meeting (tutorial rival, meeting 0)'); assert.equal(ns[1].seed, r.nodes[0][0].seed, 'the same engine node');
    assert.deepEqual(ns.map(n => [n.id, n.rank, n.lane]), [[0, 0, 0], [1, 1, 0]]); assert.deepEqual(ns[0].next, [1]); assert.deepEqual(ns[1].next, []);
    const g = homeGraph(r); assert.deepEqual([g.current, g.visited, g.options, g.ranks, g.edges], [0, [], [], 2, [[0, 1]]]);
    const g2 = homeGraph({ ...r, phase: 'map' }); assert.deepEqual([g2.current, g2.visited], [1, [0]]);
  }
});

test('state machine: home from the starter pick to the opening rival fight, then Gym 1 (its node 0 is not walked again)', () => {
  const r = mk(5); assert.ok(inHome(r) && areaNow(r) === HOME_AREA && atEntry(r) && worldDue(r, undefined));
  r.phase = 'warrior'; assert.ok(inHome(r) && !starterDone(r)); r.phase = 'map'; assert.ok(inHome(r) && starterDone(r), 'after the picks the rival Route is next');
  assert.ok(!worldDue(r, { run: r, area: HOME_AREA }) && worldDue(r, { run: r, area: 0 }), 'entering home closes the gate; another area does not');
  const after = { ...r, node: 1, trail: [[0], ...r.trail.slice(1)] };   // the rival fight won: the engine stands on stage 0 node 1
  assert.ok(!inHome(after) && areaNow(after) === 0 && atEntry(after) && worldDue(after, { run: after, area: HOME_AREA }) && !worldDue(after, { run: after, area: 0 }));
  const mid = { ...after, node: 2, trail: [[0, 1], ...r.trail.slice(1)] }; assert.ok(!atEntry(mid) && !worldDue(mid, undefined), 'mid Gym 1: no world screen');
  assert.ok(!inHome({ ...r, phase: 'over' }));
  assert.ok(atEntry({ ...r, stage: 3, node: 0 }) && !inHome({ ...r, stage: 3, node: 0 }), 'later stages: unchanged (entry = node 0, nothing walked)');
});

test('the 2-node home area lays out on the road of every possible home place, inside the 272 x 208 picture', () => {
  for (let seed = 1; seed <= 60; seed++) assert.ok(HOME_PLACES.includes(pickWorld(seed).home));
  for (const place of HOME_PLACES) {
    assert.ok(AREA_ROAD[place], 'a road for place ' + place);
    const { pos } = layoutArea({ nodes: homeNodes(mk(3)).map(n => ({ id: n.id, rank: n.rank, lane: 0, next: n.next })), ranks: 2, road: AREA_ROAD[place], w: 272, h: 208, minGap: 116, laneStep: 130, margin: { l: 0, t: 0, r: 0, b: 0 } });
    assert.equal(pos.length, 2); pos.forEach(q => assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y)));
  }
});

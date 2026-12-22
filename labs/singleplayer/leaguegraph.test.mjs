// node --test labs/singleplayer/leaguegraph.test.mjs : the League as ONE area (step 8): five boss nodes in a row from engine stages 8..12, in the shape of core.runGraph, laid out on the League picture's road.
import test from 'node:test'; import assert from 'node:assert/strict';
import { generateRouteMap } from '../../core/src/index.ts';
import { leagueNodes, leagueGraph, isLeagueStage, ELITE_NAMES, LEAGUE_STAGE } from './leaguegraph.js';
import { layoutArea, cameraFor, roadToScreen } from './arealayout.js';
import { AREA_ROAD } from './arearoads.js';
const runAt = (seed, stage) => { const nodes = generateRouteMap(seed); return { seed, stage, node: 0, nodes, trail: nodes.map(() => []) }; };

test('five boss nodes, one chain, types elite x4 then champion', () => {
  for (const seed of [1, 7, 99]) {
    const ns = leagueNodes(runAt(seed, 8));
    assert.equal(ns.length, 5); assert.deepEqual(ns.map(n => n.type), ['elite', 'elite', 'elite', 'elite', 'champion']);
    ns.forEach((n, i) => { assert.equal(n.id, i); assert.equal(n.rank, i); assert.equal(n.lane, 0); assert.deepEqual(n.next, i < 4 ? [i + 1] : []); });
  }
  assert.equal(ELITE_NAMES.length, 5); assert.ok(isLeagueStage(8) && isLeagueStage(12) && !isLeagueStage(7));
});
test('leagueGraph follows the engine stage: current boss, the earlier ones are the trail, no open choices', () => {
  for (let st = 8; st <= 12; st++) {
    const g = leagueGraph(runAt(5, st));
    assert.equal(g.current, st - LEAGUE_STAGE); assert.deepEqual(g.visited, Array.from({ length: st - 8 }, (_, i) => i)); assert.deepEqual(g.options, []); assert.equal(g.ranks, 5);
    assert.deepEqual(g.edges, [[0, 1], [1, 2], [2, 3], [3, 4]]); assert.deepEqual(g.next, st < 12 ? [st - 7] : []);
  }
});
test('the five ranks lay out along AREA_ROAD[14], in order, inside the picture', () => {
  const g = leagueGraph(runAt(3, 8)), cam = cameraFor(AREA_ROAD[14], 860, 720), out = layoutArea({ nodes: g.nodes, ranks: g.ranks, road: roadToScreen(AREA_ROAD[14], cam), w: 860, h: 720, minGap: 116, margin: { l: 54, t: 70, r: 54, b: 70 } });
  assert.equal(out.pos.length, 5);
  for (const p of out.pos) assert.ok(p.x >= 0 && p.x <= 860 && p.y >= 0 && p.y <= 720);
  for (let i = 1; i < 5; i++) assert.ok(Math.hypot(out.pos[i].x - out.pos[i - 1].x, out.pos[i].y - out.pos[i - 1].y) >= 100, 'rank ' + i + ' apart');
});

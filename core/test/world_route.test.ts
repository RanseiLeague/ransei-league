// WORLD ROUTE (design choice, not ROM): the 160 generated routes, the seed pick, legs along roads through visited places only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import * as core from '../src/index.ts';

const routes = core.worldRoutes(), HOMES = core.HOME_PLACES, key = (a: number, b: number) => (a < b ? a + '-' + b : b + '-' + a);
const ROADS = new Set(core.ROAD_DEFS.map(r => key(r[0], r[1])));
const same = (p: core.Pt, q: core.Pt) => p[0] === q[0] && p[1] === q[1];

test('9 possible homes (every traced place but the League seat), 160 routes each, generation is fast and deterministic, all distinct', () => {
  assert.deepEqual([...HOMES].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 11, 12]); assert.ok(!HOMES.includes(core.WORLD_LEAGUE));
  assert.ok(routes.length > 0 && routes.length <= 160); assert.ok(routes.every(r => r.home === core.WORLD_HOME));   // the real road network (2026-12-06) gives fewer than 160 routes for some homes
  for (const h of HOMES) {
    const rs = core.worldRoutes(h), t = Date.now(), again = core.generateRoutes(h); assert.ok(Date.now() - t < 200, 'generation time');
    assert.ok(rs.length >= 20 && rs.length <= 160, 'home ' + h + ' has ' + rs.length); assert.deepEqual(again, rs);
    assert.equal(new Set(rs.map(r => r.order.join(','))).size, rs.length);
    for (let i = 1; i < rs.length; i++) assert.ok(rs[i].score >= rs[i - 1].score, 'ranked shortest first');
  }
});

test('every route starts at its home, visits the other 8 places once (kingdom 0 is a Gym place unless it is home), then the League; legs follow roads through visited places only', () => {
  for (const r of HOMES.flatMap(h => core.worldRoutes(h))) {
    assert.deepEqual([...r.order].sort((a, b) => a - b), HOMES.filter(k => k !== r.home).sort((a, b) => a - b));
    assert.ok(r.home === 0 ? !r.order.includes(0) : r.order.includes(0), 'kingdom 0 hosts a Gym exactly when it is not home');
    assert.equal(r.legs.length, 9);
    const stops = [r.home, ...r.order, core.WORLD_LEAGUE], visited = new Set<number>([r.home]);
    let retraced = 0; const used = new Set<string>();
    r.legs.forEach((l, i) => {
      assert.equal(l.from, stops[i]); assert.equal(l.to, stops[i + 1]);
      assert.ok(same(l.pts[0], core.WORLD_POS[l.from]) && same(l.pts[l.pts.length - 1], core.WORLD_POS[l.to]), 'leg joins its places');
      // recover the places the polyline passes through: every waypoint equal to a place position
      const through = l.pts.map(p => Number(Object.keys(core.WORLD_POS).find(k => same(core.WORLD_POS[Number(k)], p)) ?? -1)).filter(k => k >= 0).filter((k, j, a) => j === 0 || k !== a[j - 1]);
      assert.equal(through[0], l.from); assert.equal(through[through.length - 1], l.to);
      assert.ok(through.length - 1 <= 4, 'at most 4 road pieces per leg');
      for (let j = 0; j + 1 < through.length; j++) {
        assert.ok(ROADS.has(key(through[j], through[j + 1])), 'a painted road joins ' + through[j] + ' and ' + through[j + 1]);
        if (j + 1 < through.length - 1) assert.ok(visited.has(through[j + 1]) || core.PASS_PLACES.includes(through[j + 1]), 'passes only through visited or pass-only places');
        const k = key(through[j], through[j + 1]); if (used.has(k)) retraced++; used.add(k);
      }
      visited.add(l.to);
    });
    assert.ok(retraced <= 4, 'at most 4 retraced pieces');
    assert.equal(visited.size, 10);
  }
});

test('pickWorld: deterministic, home and route on their own streams, the 4000-seed distribution covers every home without bias', () => {
  const homes = new Map<number, number>();
  for (let s = 0; s < 4000; s++) {
    const w = core.pickWorld(s); assert.deepEqual(w, core.pickWorld(s)); assert.ok(HOMES.includes(w.home)); assert.ok(w.route >= 0 && w.route < core.worldRoutes(w.home).length);
    assert.equal(core.pickRoute(s), core.worldRoutes(w.home)[w.route]); assert.equal(core.pickRoute(s).home, w.home); homes.set(w.home, (homes.get(w.home) ?? 0) + 1);
  }
  assert.equal(homes.size, 9); for (const [h, n] of homes) assert.ok(n > 330 && n < 570, `home ${h} drawn ${n} times (expected 444)`);
  // the route index inside a home is the ORIGINAL route stream: a seed that draws home 0 keeps the route it had before the home draw existed (old pickRouteIndex)
  const hit = new Array(160).fill(0); let n0 = 0;
  for (let s = 0; s < 20000; s++) { const w = core.pickWorld(s); if (w.home === 0) { hit[w.route]++; n0++; } }
  assert.ok(hit.filter(x => x > 0).length >= routes.length - 5, 'most routes used: ' + hit.filter(x => x > 0).length + ' over ' + n0);
  for (let pos = 0; pos < 7; pos++) assert.equal(   // the last Gym is (nearly) always kingdom 5 now: the real network joins the League seat to the rest through kingdom 5's side
    new Set(Array.from({ length: 2000 }, (_, s) => core.pickRoute(s).order[pos])).size >= 4, true);
  // kingdom 0 hosts a Gym on every seed whose home is not kingdom 0
  for (let s = 0; s < 500; s++) { const r = core.pickRoute(s); assert.equal(r.order.includes(0), r.home !== 0); }
});

test('the route never changes the leader types (decoupled places, decision Q1)', () => {
  assert.equal(core.drawLeaderTypes.length, 1, 'the draw takes the seed only');
  const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/leaders.ts'), 'utf8');
  assert.ok(!/world_route|worldRoute|pickRoute/.test(src), 'leaders.ts does not know the route');
  for (let s = 0; s < 200; s++) { const a = core.drawLeaderTypes(s); core.pickRoute(s); assert.deepEqual(core.drawLeaderTypes(s), a); }
});

test('placeOfStage / worldRoute: Gym stages sit on the route order, Elite + Champion at the League seat', () => {
  const run = { seed: 12345, world: { home: 0, route: 7 } }, r = routes[7];
  assert.equal(core.worldRoute(run), r); assert.equal(core.homeOf(run), 0);
  const run6 = { seed: 1, world: { home: 6, route: 3 } }; assert.equal(core.worldRoute(run6), core.worldRoutes(6)[3]); assert.equal(core.homeOf(run6), 6); assert.equal(core.placeOfStage(run6, 0), core.worldRoutes(6)[3].order[0]);
  for (let s = 0; s < 8; s++) assert.equal(core.placeOfStage(run, s), r.order[s]);
  for (let s = 8; s < 13; s++) assert.equal(core.placeOfStage(run, s), 14);
  assert.equal(core.worldRoute({ seed: 99 }), core.pickRoute(99));
});

// node --test labs/singleplayer/townlayout.test.mjs : castle-town decoration (townlayout.js) over the player's own castletown.json (tools/castletown.py). Skipped when _out/ has not been built.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { decorFor, crowded, extraSpots, sideOf, distToPaths, EXTRA_MAX, CLEAR } from './townlayout.js';
import { AREA_ROAD } from './arearoads.js';
const F = new URL('../../_out/viewer/castletown/castletown.json', import.meta.url), have = fs.existsSync(F), doc = have ? JSON.parse(fs.readFileSync(F)) : null;
test('synthetic: buildings without a place and buildings whose icon is in use are left out', () => {
  const d = { kingdoms: [{ buildings: [{ i: 0, name: 'Shop', fn: 0, icons: [21, 22, 23], x: 10, y: 20 }, { i: 1, name: 'Farm', fn: 9, icons: [55, 56, 57], x: 30, y: 40 }, { i: 2, name: 'dummy', fn: 0, icons: [47, 47, 47], x: null, y: null }] }] };
  assert.deepEqual(decorFor(d, 0).map(b => b.name), ['Shop', 'Farm']);
  assert.deepEqual(decorFor(d, 0, new Set([21])).map(b => b.name), ['Farm']);
  assert.deepEqual(decorFor(d, 5), []); assert.deepEqual(decorFor(null, 0), []);
});
test('ROM table: 17 kingdoms x 7 buildings, every spot inside the 272 x 208 picture, no two spots of a kingdom closer than 16 px', { skip: !have }, () => {
  assert.equal(doc.kingdoms.length, 17); let placed = 0;
  for (const k of doc.kingdoms) {
    assert.equal(k.buildings.length, 7, k.name); const pts = k.buildings.filter(b => b.x != null);
    for (const b of pts) { placed++; assert.ok(b.x >= 0 && b.x < doc.picture[0] && b.y >= 0 && b.y < doc.picture[1], `${k.name} ${b.name}`); assert.equal(b.icons.length, 3); }
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) assert.ok(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) >= 16, `${k.name} ${pts[i].name}/${pts[j].name}`);
  }
  assert.equal(placed, 110);   // 119 records, 9 'dummy' without a place
  assert.deepEqual(doc.kingdoms[0].buildings.map(b => [b.i, b.x, b.y]).slice(0, 2), [[0, 204, 86], [1, 190, 120]]);
});
test('crowded: 1.5 node icons from the path (edge to path), and never over a node rectangle', () => {
  const o = { sx: 100, sy: 100, W: 32, H: 32, px: 64 };
  assert.ok(crowded({ ...o, dist: 16 + 96 - 1 })); assert.ok(!crowded({ ...o, dist: 16 + 96 + 1 }));
  assert.ok(crowded({ ...o, dist: 1e9, rects: [[110, 90, 200, 140]] })); assert.ok(!crowded({ ...o, dist: 1e9, rects: [[130, 90, 200, 140]] }));
});
test('extras: every used place balances left / right of its road, keeps CLEAR from the road and nodes, deterministic per seed, distinct unused icons', { skip: !have }, () => {
  for (const place of [0, 4, 1, 11, 2, 3, 12, 6, 5, 14]) {
    const road = AREA_ROAD[place], rom = decorFor(doc, place), pts = [road[0], road[road.length - 1]];
    const side = list => [list.filter(b => sideOf(road, [b.x, b.y]) < 0).length, list.filter(b => sideOf(road, [b.x, b.y]) > 0).length];
    for (const seed of [1, 7, 12345]) {
      const ex = extraSpots({ doc, place, romItems: rom, road, pts, seed }), again = extraSpots({ doc, place, romItems: rom, road, pts, seed });
      assert.deepEqual(ex, again, 'deterministic'); assert.ok(ex.length <= EXTRA_MAX);
      const [l0, r0] = side(rom), [l1, r1] = side([...rom, ...ex]); assert.ok(Math.abs(l1 - r1) <= Math.abs(l0 - r0), `${place} balance ${l0}/${r0} -> ${l1}/${r1}`);
      if (Math.abs(l0 - r0) > 0 && ex.length) assert.ok(Math.abs(l1 - r1) < Math.abs(l0 - r0));
      for (const e of ex) { assert.ok(distToPaths([road], [e.x, e.y]) >= CLEAR, 'road clearance'); assert.ok(pts.every(q => Math.hypot(q[0] - e.x, q[1] - e.y) >= CLEAR * 0.9)); }
      assert.equal(new Set(ex.map(e => e.icon)).size, ex.length);
      assert.ok(ex.every(e => !rom.some(b => b.icon === e.icon)));
    }
  }
  const outs = new Set([1, 2, 3, 4, 5, 6].map(sd => JSON.stringify(extraSpots({ doc, place: 5, romItems: decorFor(doc, 5), road: AREA_ROAD[5], seed: sd })))); assert.ok(outs.size > 1, 'the seed changes the placement');
});

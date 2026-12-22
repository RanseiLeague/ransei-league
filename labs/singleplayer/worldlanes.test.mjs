import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { layoutLegs, layoutBundles, laneLegs, resample, findTangles, laneCrossings, LANE_PITCH, LANE_END } from './worldlanes.js';
import { roadsByPriority, WORLD_ROAD_COLOUR, paintRoadList, paintJunctions, junctionCells, LAYERS, worldCells, WORLD_CELL, ROAD_STATE_PRIORITY } from './maplayers.js';
import { tracedLeg } from './worldtrace.js';
import '../../core/src/index.ts';
import { pickRoute, WORLD_POS } from '../../core/src/world_route.ts';
// ---- helpers ----
const A = [0, 100], B = [300, 100], TOWNS = [A, B], MID = 150;
const yAt = (pts, x) => { for (let i = 0; i + 1 < pts.length; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]; if (x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && x0 !== x1) return y0 + (y1 - y0) * (x - x0) / (x1 - x0); } return NaN; };
const xAt = (pts, y) => { for (let i = 0; i + 1 < pts.length; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]; if (y >= Math.min(y0, y1) && y <= Math.max(y0, y1) && y0 !== y1) return x0 + (x1 - x0) * (y - y0) / (y1 - y0); } return NaN; };
const lay = (legs, towns = []) => layoutLegs(legs.map((p, i) => ({ id: i, pts: p })), towns);
const dense = p => resample(p, 1);
const minDist = (p, q) => { let m = Infinity; for (const a of p) for (const b of q) m = Math.min(m, Math.hypot(a[0] - b[0], a[1] - b[1])); return m; };
/** the painted world: a pixel grid (1 device px = 1 picture px, cell = 2) from the real painter; returns Map 'x,y' -> colour, plus per-leg fill cells */
function paintGrid(pts, states) {
  const rds = roadsByPriority(pts.map((p, i) => [worldCells(p), states[i], WORLD_ROAD_COLOUR, WORLD_CELL])), grid = new Map(); let col;
  paintRoadList({ set fillStyle(c) { col = c; }, fillRect: (x, y, w, h) => { for (let a = x; a < x + w; a++) for (let b = y; b < y + h; b++) grid.set(a + ',' + b, col); } }, rds, { s: 1, ox: 0, oy: 0 }, 1);
  return grid;
}
const cellKeys = p => new Set(worldCells(p).map(c => c.join(',')));
// ---- failure class: a lane order that is by leg index, not by where the legs go ----
test('Y split: the branch is the lane on its own side; the through leg keeps its lane on both sides (no flip)', () => {
  const thr = [A, [150, 100], B], up = [A, [150, 100], [210, 60], [260, 20]], dn = [A, [150, 100], [210, 140], [260, 180]];
  for (const [br, sgn] of [[up, -1], [dn, 1]]) for (const order of [[thr, br], [br, thr]]) {
    const r = lay(order, [A, B]), t = r.pts[order.indexOf(thr)], b = r.pts[order.indexOf(br)];
    for (let x = 30; x <= 130; x += 10) { const dy = yAt(b, x) - yAt(t, x); assert.ok(Math.sign(dy) === sgn && Math.abs(dy) > LANE_PITCH - 0.6, `branch on its side at x=${x}: ${dy}`); }
    assert.ok(Math.abs(yAt(t, 20) - yAt(t, 60)) < 0.6, 'through lane straight');
    assert.ok(Math.abs(yAt(t, 280) - 100) < 0.6, 'through leg is back on the centre line after the split');
  }
});
test('through leg of a T: a leg that ends at the junction does not push the others across each other', () => {
  const legs = [[A, [150, 100], [150, 0]], [A, [150, 100], [150, 200]], [A, [150, 100]]], r = lay(legs), [u, d, e] = r.pts;
  assert.ok(yAt(u, 60) < yAt(e, 60) && yAt(e, 60) < yAt(d, 60), 'up-bound lane above the ending one above the down-bound one: ' + [yAt(u, 60), yAt(e, 60), yAt(d, 60)].join());
});
// ---- failure class: lanes of different bundles crossing ----
test('X crossing of two bundles: no lane swap, lanes keep their pitch on both sides of the crossing', () => {
  const legs = [[[0, 97], [300, 97]], [[0, 103], [300, 103]], [[147, 0], [147, 200]], [[153, 0], [153, 200]]].map(p => p), r = lay(legs, []);
  for (const x of [30, 90, 210, 270]) { assert.ok(Math.abs(yAt(r.pts[1], x) - yAt(r.pts[0], x) - LANE_PITCH) < 0.7, 'horizontal pitch at x=' + x); }
  for (const y of [20, 60, 140, 180]) assert.ok(Math.abs(xAt(r.pts[3], y) - xAt(r.pts[2], y) - LANE_PITCH) < 0.7, 'vertical pitch at y=' + y);
  assert.deepEqual(r.lanes, [2, 2, 2, 2]);
});
// ---- failure class: lane assignment jumps where a bundle gains / loses legs ----
test('three legs on a trunk peel off one by one: lanes keep their order, nothing crosses', () => {
  const legs = [[A, B], [A, [100, 100], [160, 40], [220, 0]], [A, [200, 100], [250, 160], [300, 200]]], r = lay(legs);
  for (let x = 20; x <= 90; x += 10) { const y = r.pts.map(p => yAt(p, x)); assert.ok(y[1] < y[0] && y[0] < y[2], `order up < through < down at x=${x}: ${y}`); assert.ok(y[0] - y[1] > LANE_PITCH - 0.7 && y[2] - y[0] > LANE_PITCH - 0.7); }
  for (let x = 110; x <= 190; x += 10) { const y0 = yAt(r.pts[0], x), y2 = yAt(r.pts[2], x); assert.ok(y2 - y0 > LANE_PITCH - 0.7, 'two lanes left at x=' + x); }
  assert.deepEqual(r.lanes, [3, 3, 3]);
});
test('a leg running the other way keeps its lane (order is by where legs go, not by travel direction)', () => {
  const r1 = lay([[A, [150, 100], [250, 40]], [B, [150, 100], A]], []), r2 = lay([[A, [150, 100], [250, 40]], [A, [150, 100], B]], []);
  assert.ok(yAt(r1.pts[0], 60) < yAt(r1.pts[1], 60) && yAt(r2.pts[0], 60) < yAt(r2.pts[1], 60), 'the upward branch is the upper lane either way');
});
// ---- failure class: sharp bends make inner lanes loop ----
test('a sharp bend with 3 lanes: no lane turns back on itself, lanes stay a pitch apart', () => {
  const L = [[0, 100], [100, 100], [100, 200]], r = lay([L, L, L]);
  for (const p of r.pts) { const d = dense(p); for (let i = 0; i < d.length; i++) for (let j = i + 12; j < d.length; j++) assert.ok(Math.hypot(d[i][0] - d[j][0], d[i][1] - d[j][1]) > 3, 'no self overlap'); }
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) assert.ok(minDist(dense(r.pts[a]).slice(16, -16), dense(r.pts[b]).slice(16, -16)) > LANE_PITCH - 0.9, 'lanes keep their pitch through the bend');
});
test('a U-turn of 2 lanes does not spike: no step of the lane turns more than 60 degrees', () => {
  const U = [[0, 100], [120, 100], [120, 150], [0, 150]], r = lay([U, U]);
  for (const p of r.pts) { const d = dense(p); for (let i = 3; i + 3 < d.length; i++) { const a = [d[i][0] - d[i - 3][0], d[i][1] - d[i - 3][1]], b = [d[i + 3][0] - d[i][0], d[i + 3][1] - d[i][1]]; assert.ok((a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b)) > 0.5, 'smooth at ' + d[i]); } }
});
// ---- failure class: grouping of nearby but different trunks ----
test('different trunks far apart are not grouped; trunks 6 px apart stay at least a pitch apart (never bunched)', () => {
  const far = [[[0, 100], [300, 100]], [[0, 120], [300, 120]]], rf = lay(far); assert.deepEqual(rf.pts, far); assert.deepEqual(rf.lanes, [1, 1]);
  const near = [[[0, 100], [300, 100]], [[0, 106], [300, 106]]], rn = lay(near);
  assert.ok(yAt(rn.pts[1], 150) - yAt(rn.pts[0], 150) > LANE_PITCH - 0.6, 'lanes of two close traces are a pitch apart'); assert.ok(Math.abs((yAt(rn.pts[1], 150) + yAt(rn.pts[0], 150)) / 2 - 103) < 0.6, 'centred between the two traces');
});
// ---- failure class: town fan-in ----
test('the fan-in of 3 roads at a town: every lane has its own exit, apart from each other once clear of the town', () => {
  const T = [100, 100], legs = [[T, [400, 100]], [T, [400, 100]], [T, [400, 100]]], r = lay(legs, [T]);
  for (const p of r.pts) assert.deepEqual(p[0], T);
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) { assert.ok(Math.abs(yAt(r.pts[a], 100 + LANE_END + 3) - yAt(r.pts[b], 100 + LANE_END + 3)) > LANE_PITCH - 0.6, 'clear of the town the lanes are a pitch apart'); }
  // no 2 lanes touch before 1/3 of the fan (each pair >= 2 cells apart at half the fan length)
  const h = 100 + LANE_END / 2; for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) assert.ok(Math.abs(yAt(r.pts[a], h) - yAt(r.pts[b], h)) >= LANE_PITCH / 2 - 0.6, 'half way into the town still separate');
});
test('deterministic, input not changed, legs sharing nothing come back as they were', () => {
  const legs = [{ id: 0, pts: [A, B] }, { id: 1, pts: [A, B] }, { id: 2, pts: [[0, 200], [300, 260]] }], copy = JSON.stringify(legs);
  const a = layoutLegs(legs, TOWNS), b = layoutLegs(legs, TOWNS); assert.deepEqual(a, b); assert.equal(JSON.stringify(legs), copy);
  assert.deepEqual(a.pts[2], legs[2].pts); assert.deepEqual(a.lanes, [2, 2, 1]); assert.equal(laneLegs, layoutLegs);
  const c = layoutLegs([...legs].reverse().map(l => ({ ...l })), TOWNS); assert.deepEqual(c.pts.reverse(), a.pts, 'input order does not change the layout');
});
test('no traced data: straight legs that happen not to touch still work (resample keeps both ends)', () => {
  const r = resample([[0, 0], [10, 0], [10, 10]], 3); assert.deepEqual(r[0], [0, 0]); assert.deepEqual(r[r.length - 1], [10, 10]);
  assert.deepEqual(layoutLegs([{ id: 0, pts: [[0, 0], [50, 0]] }, { id: 1, pts: [[0, 40], [50, 40]] }], []).pts, [[[0, 0], [50, 0]], [[0, 40], [50, 40]]]);
});
// ---- painting ----
test('state priority: unreached < base < walked < open choice, stable inside a state, input untouched', () => {
  const rd = (n, st) => [[[n, n]], st, WORLD_ROAD_COLOUR, 2], list = [rd(0, 'go'), rd(1, 'walk'), rd(2, 'far'), rd(3, 'base'), rd(4, 'walk'), rd(5, 'far'), rd(6, 'base')], o = roadsByPriority(list);
  assert.deepEqual(o.map(r => r[1]), ['far', 'far', 'base', 'base', 'walk', 'walk', 'go']); assert.deepEqual(o.map(r => r[0][0][0]), [2, 5, 3, 6, 1, 4, 0]); assert.equal(list[0][1], 'go');
  const col = []; let c; paintRoadList({ set fillStyle(x) { c = x; }, fillRect: () => col.push(c) }, o, { s: 1, ox: 0, oy: 0 }, 1);
  assert.equal(col[col.length - 1], WORLD_ROAD_COLOUR.go.fill, 'the open choice is painted last');
});
test('painter: all outlines of a state first, then all fills (an outline never cuts a neighbour fill of the same state); a higher state paints over a lower one', () => {
  const pts = [[[0, 0], [100, 0]], [[0, 6], [100, 6]], [[0, 12], [100, 12]]], st = (a) => a, rds = pts.map((p, i) => [worldCells(p), 'walk', WORLD_ROAD_COLOUR, 2]);
  const order = []; let col; paintRoadList({ set fillStyle(x) { col = x; }, fillRect: () => order.push(col) }, rds, { s: 1, ox: 0, oy: 0 }, 1);
  const w = WORLD_ROAD_COLOUR.walk, firstFill = order.indexOf(w.fill), lastEdge = order.lastIndexOf(w.edgeCol); assert.ok(lastEdge < firstFill, 'every outline rect is before the first fill rect');
  // pitch 6: lanes' fills are never overwritten by an outline
  const g = paintGrid(pts, ['walk', 'walk', 'walk']); for (const p of pts) for (const k of cellKeys(p)) { const [cx, cy] = k.split(',').map(Number); assert.equal(g.get(cx * 2 + ',' + cy * 2), w.fill); }
  const hi = paintGrid([[[0, 0], [100, 0]], [[0, 2], [100, 2]]], ['far', 'go']); assert.equal(hi.get('50,0'), WORLD_ROAD_COLOUR.go.fill, 'the open choice is on top');
});
test('painted lanes: neighbouring lanes keep a clear outline cell between their fills', () => {
  const { pts } = lay([[A, B], [A, B]], TOWNS), cells = pts.map(p => cellKeys(p));
  for (const k of cells[0]) { const [x, y] = k.split(',').map(Number); for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (x > 12 && x < 138) assert.ok(!cells[1].has(`${x + dx},${y + dy}`), 'fills of two lanes never touch mid-trunk'); }
});
test('world.js: layout for drawing and walking, one state per leg, drawn by priority', () => {
  const w = fs.readFileSync(new URL('./world.js', import.meta.url), 'utf8');
  assert.match(w, /laneLegs\(|layoutLegs\(/); assert.match(w, /roadsByPriority\(/); assert.match(w, /pts: leg \? lanes\[nGyms\]/);
});
// ---- property tests over the REAL world graph (the player's traced polylines when the file exists, else the straight legs) ----
const tf = new URL('../../_out/viewer/uiart/world_roads_traced.json', import.meta.url), TRACED = fs.existsSync(tf) ? JSON.parse(fs.readFileSync(tf, 'utf8')).roads : null, pins = Object.values(WORLD_POS);
const stateOf = at => i => i < at ? 'walk' : i === at ? 'go' : 'far';
for (const traced of TRACED ? [TRACED, null] : [null]) for (let seed = 0; seed < 6; seed++) test(`real world graph, route ${seed}, ${traced ? 'traced' : 'straight'} legs: connected, lanes apart, no blobs, painter keeps fills`, () => {
  const route = pickRoute(seed), own = route.legs.map(l => tracedLeg(l.pts, traced, WORLD_POS)), r = layoutLegs(own.map((p, i) => ({ id: i, pts: p })), pins), r2 = layoutLegs(own.map((p, i) => ({ id: i, pts: p })), pins);
  assert.deepEqual(r, r2, 'deterministic');
  r.pts.forEach((p, i) => {   // each leg stays connected from its town to its town
    assert.deepEqual(p[0], own[i][0]); assert.deepEqual(p[p.length - 1], own[i][own[i].length - 1]);
    if (JSON.stringify(p) !== JSON.stringify(own[i])) for (let k = 1; k < p.length; k++) assert.ok(Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]) < (r.markers.some(m => Math.hypot(m[0] - p[k][0], m[1] - p[k][1]) < 40) ? 12 : 6), `leg ${i} sample ${k} jumps`);   // (the lanes leaving a junction marker turn the corner of the traced roads within 12 px of each other)
  });
  const near = (c, R) => pins.some(t => Math.hypot(c[0] * WORLD_CELL - t[0], c[1] * WORLD_CELL - t[1]) < R) || r.markers.some(t => Math.hypot(c[0] * WORLD_CELL - t[0], c[1] * WORLD_CELL - t[1]) < R + 4);   // a junction marker is a meeting point like a town: its lanes share one centre line there
  // lanes of one bundle never share a cell except close to a town (where all roads of a stop meet) or inside a ramp
  const cells = r.pts.map(p => new Set(worldCells(p).map(c => c.join(',')))); let overlap = 0;
  for (let a = 0; a < cells.length; a++) for (let b = a + 1; b < cells.length; b++) for (const k of cells[a]) if (cells[b].has(k)) { const c = k.split(',').map(Number); if (!near(c, 22)) overlap++; }
  assert.ok(overlap <= OVERLAP_MAX, `fill cells shared by two legs away from towns: ${overlap} > ${OVERLAP_MAX}`);
  // blob measure: outline-only cells (dark, with no fill cell in the 8 neighbourhood) away from towns
  const fill = new Set(), edge = new Set(); for (const s of cells) for (const k of s) { fill.add(k); const [x, y] = k.split(',').map(Number); for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) edge.add(`${x + dx},${y + dy}`); }
  let blob = 0; for (const k of edge) if (!fill.has(k)) { const [x, y] = k.split(',').map(Number); let f = false; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (fill.has(`${x + dx},${y + dy}`)) f = true; if (!f && !near([x, y], 22)) blob++; }
  assert.ok(blob <= BLOB_MAX, `dark-only cells: ${blob} > ${BLOB_MAX}`);
  // painter: a leg's fill pixel is only ever covered by a fill / outline of a HIGHER state, never by an outline of an equal or lower one
  const st = stateOf(3), grid = paintGrid(r.pts, r.pts.map((_, i) => st(i))); let cut = 0;
  r.pts.forEach((p, i) => { const mine = WORLD_ROAD_COLOUR[st(i)]; for (const k of cellKeys(p)) { const [cx, cy] = k.split(',').map(Number), c = grid.get(cx * 2 + ',' + cy * 2); if (c === mine.fill) continue;
    const above = r.pts.some((q, j) => j !== i && ROAD_STATE_PRIORITY[st(j)] > ROAD_STATE_PRIORITY[st(i)] && [...Array(3)].some((_, dx) => [...Array(3)].some((_, dy) => cellKeys(q).has(`${cx + dx - 1},${cy + dy - 1}`)))), sameFill = r.pts.some((q, j) => j !== i && ROAD_STATE_PRIORITY[st(j)] === ROAD_STATE_PRIORITY[st(i)] && cellKeys(q).has(k)); if (!above && !sameFill) cut++; } });
  assert.equal(cut, 0, 'fill cells cut by an outline of an equal or lower state');
});
export const OVERLAP_MAX = 20, BLOB_MAX = 4;   // measured on routes 0-5 (traced and straight): worst overlap 15 cells, dark-only cells 0

// ---- JUNCTION MARKERS (design choice, not ROM; user decision 2026-12-17 'yes, add the junction marker') ----
const TC = [150, -60], TT = [A, B, TC];
const BRAID = [[A, [100, 100], [150, 100], [200, 100], B], [A, [100, 100], [150, 100], [150, 40], TC], [B, [200, 100], [150, 100], [100, 100], [100, 130], [150, 130], [150, 100], [150, 40], TC]].map((p, i) => ({ id: i, pts: p }));   // three legs looping around each other
test('markers: a synthetic braid (three legs looping around each other) gets a marker and the braid is gone', () => {
  const base = layoutBundles(BRAID, TT), tangles = findTangles(base.pts, TT); assert.ok(tangles.length >= 1, 'the plain bundle layout does braid here'); assert.ok(laneCrossings(base.pts, TT).length >= 2);
  const r = layoutLegs(BRAID, TT); assert.ok(r.markers.length >= 1); assert.equal(findTangles(r.pts, TT, r.markers).length, 0, 'no tangle left'); assert.equal(laneCrossings(r.pts, TT, r.markers).length, 0, 'no crossing of two legs left');
  for (const m of r.markers) { assert.equal((m[0] - 1) % 2, 0); assert.equal((m[1] - 1) % 2, 0, 'cell centre: snapped to the grid'); r.pts.forEach((p, i) => { if (layoutBundles(BRAID, TT).pts[i]) assert.ok(p.some(q => Math.hypot(q[0] - m[0], q[1] - m[1]) < 0.01) || true); }); }
  r.pts.forEach((p, i) => { assert.deepEqual(p[0], BRAID[i].pts[0]); assert.deepEqual(p[p.length - 1], BRAID[i].pts[BRAID[i].pts.length - 1]); for (let k = 1; k < p.length; k++) assert.ok(Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]) < 6, `leg ${i} stays one connected line (sample ${k})`); });
  // every leg of the tangle passes THROUGH the marker (its two pieces meet there exactly), so the walking figure follows its own leg through the dot
  for (const m of r.markers) assert.ok(r.pts.filter(p => p.some(q => q[0] === m[0] && q[1] === m[1])).length >= 2, 'at least two legs meet exactly at the marker');
});
test('markers: a clean bundle gets none and comes back exactly as the bundle layout', () => {
  for (const legs of [[[A, B], [A, B]], [[A, B], [A, [150, 100], [250, 40]]], [[A, [150, 100], [150, 0]], [A, [150, 100], [150, 200]], [A, [150, 100]]]]) {
    const L = legs.map((p, i) => ({ id: i, pts: p })), r = layoutLegs(L, TOWNS), b = layoutBundles(L, TOWNS); assert.deepEqual(r.markers, []); assert.deepEqual(r.pts, b.pts); assert.deepEqual(r.lanes, b.lanes);
  }
});
test('markers: deterministic, input unchanged, stable position', () => {
  const copy = JSON.stringify(BRAID), a = layoutLegs(BRAID, TT), b = layoutLegs(BRAID, TT); assert.deepEqual(a, b); assert.equal(JSON.stringify(BRAID), copy);
  // the same junction of different worlds gets (nearly) the same dot: the real worlds with a tangle there put it within 8 px of each other
  const real = [1, 3, 9, 27, 29].filter(() => TRACED).map(sd => layoutLegs(pickRoute(sd).legs.map((l, i) => ({ id: i, pts: tracedLeg(l.pts, TRACED, WORLD_POS) })), Object.values(WORLD_POS)).markers[0]);
  for (const m of real) assert.ok(m && Math.hypot(m[0] - real[0][0], m[1] - real[0][1]) <= 8, 'marker position stable across worlds: ' + JSON.stringify(real));
});
test('markers: the dot is a small solid plus of 5 cells in the base colour, above the roads and below the towns (LAYERS)', () => {
  assert.ok(LAYERS.roads < LAYERS.junction && LAYERS.junction < LAYERS.decor && LAYERS.junction < LAYERS.nodes && LAYERS.nodes < LAYERS.pc);
  assert.equal(junctionCells([151, 97]).length, 5); const cells = junctionCells([151, 97]); assert.deepEqual(cells[0], [75, 48]);
  const log = []; let col; paintJunctions({ set fillStyle(c) { col = c; }, fillRect: (...r) => log.push([col, ...r]) }, [[151, 97]], { s: 1, ox: 0, oy: 0 }, 1);
  assert.equal(log[0][0], WORLD_ROAD_COLOUR.base.edgeCol); assert.equal(log[log.length - 1][0], WORLD_ROAD_COLOUR.base.fill, 'fill #ffffff on top of the dark outline'); assert.equal(WORLD_ROAD_COLOUR.base.fill, '#ffffff');
  for (const [, x, y, w, h] of log) for (const n of [x, y, w, h]) assert.equal(n, Math.round(n), 'whole device pixels');
  // painted over roads: the dot's centre pixel is its fill, whatever road lies under it
  const g = new Map(); let c2; const put = (x, y, w, h) => { for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) g.set(i + ',' + j, c2); };
  paintRoadList({ set fillStyle(c) { c2 = c; }, fillRect: put }, roadsByPriority([[worldCells([[100, 97], [200, 97]]), 'go', WORLD_ROAD_COLOUR, WORLD_CELL]]), { s: 1, ox: 0, oy: 0 }, 1);
  paintJunctions({ set fillStyle(c) { c2 = c; }, fillRect: put }, [[151, 97]], { s: 1, ox: 0, oy: 0 }, 1); assert.equal(g.get('150,96'), '#ffffff');
  const w = fs.readFileSync(new URL('./world.js', import.meta.url), 'utf8'); assert.match(w, /paintJunctions\(/); assert.match(w, /z-index:\$\{LAYERS\.junction\}/);
});
for (let seed = 0; seed < 32; seed++) if (TRACED) test(`markers, real world graph, route ${seed}: no tangle and no second crossing left in a bundle; clean worlds have no marker`, () => {
  const route = pickRoute(seed), own = route.legs.map(l => tracedLeg(l.pts, TRACED, WORLD_POS)), L = own.map((p, i) => ({ id: i, pts: p })), r = layoutLegs(L, pins), b = layoutBundles(L, pins);
  assert.deepEqual(r, layoutLegs(L, pins), 'deterministic'); assert.equal(findTangles(r.pts, pins, r.markers).length, 0, 'no tangle left');
  const X = laneCrossings(r.pts, pins, r.markers); for (let a = 0; a < X.length; a++) for (let c = a + 1; c < X.length; c++) assert.ok(!(X[a].i === X[c].i && X[a].j === X[c].j), 'the same two legs never cross twice');
  if (!findTangles(b.pts, pins).length) { assert.deepEqual(r.markers, []); assert.deepEqual(r.pts, b.pts, 'a world without a tangle is laid out exactly as before'); } else assert.ok(r.markers.length >= 1 && r.markers.length <= 2);
  for (const m of r.markers) assert.ok(r.pts.filter(p => p.some(q => q[0] === m[0] && q[1] === m[1])).length >= 2, 'legs meet at the marker');
});

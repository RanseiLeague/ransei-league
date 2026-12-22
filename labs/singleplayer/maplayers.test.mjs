import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LAYERS, LAYER_ORDER, ROAD_LINE, ROAD_GO, ROAD_PALETTE, WORLD_ROAD_COLOUR, roadColourOfRegion, roadCells, roadRects } from './maplayers.js';
const src = f => readFileSync(new URL(f, import.meta.url), 'utf8');

test('draw order: ground, roads, junction markers, decor, nodes (buildings + labels), then ui, and the PC is last', () => {
  assert.deepEqual(LAYER_ORDER.slice(0, 5), ['ground', 'roads', 'junction', 'decor', 'nodes']);
  assert.equal(LAYER_ORDER.at(-1), 'pc');
  const zs = LAYER_ORDER.map(n => LAYERS[n]); assert.deepEqual(zs, [...zs].sort((a, b) => a - b)); assert.equal(new Set(zs).size, zs.length);
  for (const n of LAYER_ORDER.slice(0, -1)) assert.ok(LAYERS[n] < LAYERS.pc, n);
});
test('areamap.js / mapcam.js take every z-index of the map from LAYERS (no literal z-index)', () => {
  for (const f of ['areamap.js', 'mapcam.js']) { const s = src(f); const lits = s.match(/z-index:\s*\d+/g) ?? []; assert.deepEqual(lits, [], f); }
  const am = src('areamap.js');
  assert.match(am, /\.am \.token\{z-index:\$\{LAYERS\.pc\}/); assert.match(am, /\.anode\{z-index:\$\{LAYERS\.nodes\}/); assert.match(am, /canvas\.roads\{[^}]*z-index:\$\{LAYERS\.roads\}/); assert.match(am, /\.decor\{z-index:\$\{LAYERS\.decor\}/); assert.match(am, /\.mapimg\{z-index:\$\{LAYERS\.ground\}/);
});
test('buildings are opaque: no opacity on a node icon or silhouette, the silhouette alpha is thresholded', () => {
  const am = src('areamap.js');
  assert.doesNotMatch(am, /\.future \.ico\{[^}]*opacity/); assert.doesNotMatch(am, /class', 'sil'|'sil'\); sl\.style\.cssText = `[^`]*opacity/);
  assert.doesNotMatch(am, /\.sil\{[^}]*opacity/); assert.match(am, /feFuncA type="discrete" tableValues="0 1"/); assert.match(am, /\.am \.sil\{filter:url\(#amsil\)\}/);
  assert.doesNotMatch(am, /mix-blend-mode/);
  assert.match(src('castletown.js'), /cell 2|facilityCell\(it\.icon, 2\)/);
  assert.doesNotMatch(src('castletown.js'), /opacity/);
});
test('road cells: 4-connected, both ends included, deterministic', () => {
  for (const [a, b] of [[[10, 10], [60, 40]], [[100, 20], [20, 90]], [[5, 5], [5, 60]]]) {
    const c = roadCells(a, b, 4); assert.deepEqual(c, roadCells(a, b, 4));
    for (let i = 1; i < c.length; i++) assert.equal(Math.abs(c[i][0] - c[i - 1][0]) + Math.abs(c[i][1] - c[i - 1][1]), 1, 'step ' + i);
    assert.deepEqual(c[0], [Math.floor(a[0]), Math.floor(a[1])]); assert.deepEqual(c.at(-1), [Math.floor(b[0]), Math.floor(b[1])]);
  }
});
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), dist = (p, q) => Math.hypot(...hex(p).map((v, i) => v - hex(q)[i])), lum = h => { const [r, g, b] = hex(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const isGreen = h => { const [r, g, b] = hex(h); return g > r + 20 && g > b + 20; };
test('one road style only (solid line, no dash / dots, no ?road= switch, no option plumbing); every state is one gap-free run, no phase / skip; rects sit on whole device pixels', () => {
  for (const f of ['areamap.js', 'maplayers.js', 'world.js']) assert.doesNotMatch(src(f), /road=|URLSearchParams|roadStyleName|DEFAULT_ROAD|'dots'|\bdots:|\bdash\b:|'dash'|ROAD_STYLES|STYLE_NAMES|roadStyleOfRegion|WORLD_ROAD_STYLE/, f);
  assert.deepEqual({ ...ROAD_LINE }, { edge: 1 });
  const cells = roadCells([0, 0], [80, 0], 0);
  for (const f of ['areamap.js', 'maplayers.js', 'world.js']) assert.doesNotMatch(src(f), /rtimer|litCells|\bphase\b.*march|skip: \d|setLineDash|dasharray/, f);
  for (let i = 1; i < cells.length; i++) assert.ok(Math.max(Math.abs(cells[i][0] - cells[i - 1][0]), Math.abs(cells[i][1] - cells[i - 1][1])) <= 1, 'contiguous cells');
  for (const c of [...ROAD_PALETTE, WORLD_ROAD_COLOUR]) for (const st of ['base', 'walk', 'far', 'go']) {   // every state paints one fill rect per cell, none skipped
    assert.equal(c[st].skip, undefined, c.name + ' ' + st + ' has no skip'); const rs = []; paintRoadList({ set fillStyle(_) {}, fillRect: (...r) => rs.push(r) }, [[cells, st, c]], { s: 1, ox: 0, oy: 0 }, 1);
    assert.equal(rs.length, cells.length * 2, c.name + ' ' + st + ' paints every cell (edge + fill)');
  }
  for (const dpr of [1, 2]) { const { fill, edge } = roadRects(cells, { s: 4.37, ox: 3.3, oy: 1.9 }, ROAD_PALETTE[1].base, dpr); for (const r of [...fill.rects, ...edge.rects]) for (const x of r) assert.equal(x * dpr, Math.round(x * dpr)); assert.equal(edge.rects.length, fill.rects.length); }
});
test('palette: ~6 distinct colours + the world colour; none is a green, none equals the open-choice green; walked / base / far clearly different in every colour (contrast check)', () => {
  assert.equal(ROAD_PALETTE.length, 6); const all = [...ROAD_PALETTE, WORLD_ROAD_COLOUR];
  assert.equal(new Set(all.map(c => c.base.fill)).size, all.length, 'distinct base colours'); assert.equal(new Set(all.map(c => c.name)).size, all.length);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.ok(dist(all[i].base.fill, all[j].base.fill) >= 40, `${all[i].name} / ${all[j].name} base colours differ`);
  for (const c of all) {
    assert.ok(!isGreen(c.base.fill) && !isGreen(c.walk.fill) && !isGreen(c.far.fill), c.name + ' has no green');
    for (const k of ['base', 'walk', 'far']) assert.ok(dist(c[k].fill, ROAD_GO.fill) >= 60, `${c.name} ${k} vs the open-choice green`);
    assert.equal(c.go, ROAD_GO);
    for (const k of ['base', 'walk', 'far']) assert.ok(dist(c.go.fill, c[k].fill) >= 60, `${c.name} open choice vs ${k}`);
    assert.ok(lum(ROAD_GO.fill) > lum(c.far.fill) , c.name + ' open choice is bright');
    assert.ok(dist(c.base.fill, c.walk.fill) >= 50, c.name + ' walked vs base'); assert.ok(dist(c.base.fill, c.far.fill) >= 50, c.name + ' far vs base'); assert.ok(dist(c.walk.fill, c.far.fill) >= 50, c.name + ' walked vs far');
    assert.ok(lum(c.far.fill) < lum(c.base.fill), c.name + ' far is dimmer'); assert.ok(lum(c.far.fill) > lum(c.far.edgeCol) + 60, c.name + ' far stays visible');
    for (const k of ['base', 'walk', 'far']) assert.ok(lum(c[k].edgeCol) < lum(c[k].fill) - 60, `${c.name} ${k} outline is darker than its fill`);
  }
  assert.ok(lum(WORLD_ROAD_COLOUR.base.fill) > lum(WORLD_ROAD_COLOUR.far.fill));
  for (const c of ROAD_PALETTE.slice(1)) assert.ok(lum(c.walk.fill) > lum(c.base.fill), c.name + ' walked is brighter');
});
test('roadColourOfRegion: one colour per region, deterministic, consecutive regions differ, home is khaki, the world has its own fixed colour', () => {
  assert.equal(ROAD_PALETTE[0].base.fill, '#fff0c0');
  for (const seed of [0, 1, 7, 99, 2 ** 31 + 5]) {
    const run = Array.from({ length: 24 }, (_, o) => roadColourOfRegion(seed, (o * 5) % 17, o));
    assert.deepEqual(run, Array.from({ length: 24 }, (_, o) => roadColourOfRegion(seed, (o * 5) % 17, o)), 'deterministic');
    for (const v of run) assert.ok(ROAD_PALETTE.includes(v));
    for (let i = 1; i < run.length; i++) assert.notEqual(run[i], run[i - 1], `regions ${i - 1}, ${i} differ (seed ${seed})`);
    assert.equal(run[0], ROAD_PALETTE[0]); for (let i = 1; i < run.length; i++) assert.notEqual(run[i], ROAD_PALETTE[0], 'khaki only at home');
    assert.equal(new Set(run.slice(0, 10)).size, 6, 'home + 8 stages use all six colours');
    for (let p = 0; p < 6; p++) assert.equal(roadColourOfRegion(seed, p), roadColourOfRegion(seed, p, p), 'fallback = place');
  }
  for (const sd of [0, 3, 99]) for (const pl of [0, 1, 3, 16]) assert.equal(roadColourOfRegion(sd, pl, 0), ROAD_PALETTE[0], 'home (order 0) is always khaki');
  assert.ok(!ROAD_PALETTE.includes(WORLD_ROAD_COLOUR));
  const m = src('maplayers.js'), am = src('areamap.js'); assert.doesNotMatch(m.slice(m.indexOf('export function roadColourOfRegion')), /Math\.random|Date\.now|performance\.now/);
  assert.match(am, /roadColourOfRegion\(base\.seed, place, home \? 0 : stage \+ 1\)/); assert.match(am, /colOf = \(\) => rcol/);
});
import { worldCells, paintRoadList, WORLD_CELL } from './maplayers.js';
test('world map: ONE road colour of its own, same rasteriser and pixel rules as the region roads, 4-connected, whole device pixels', () => {
  assert.equal(WORLD_ROAD_COLOUR.base.fill, '#ffffff');
  const c = worldCells([[100, 100], [140, 90], [180, 130], [200, 200]]); assert.ok(c.length > 20); assert.deepEqual(c, worldCells([[100, 100], [140, 90], [180, 130], [200, 200]]));
  for (let i = 1; i < c.length; i++) assert.equal(Math.abs(c[i][0] - c[i - 1][0]) + Math.abs(c[i][1] - c[i - 1][1]), 1, 'step ' + i);
  assert.deepEqual(c[0], [50, 50]); assert.deepEqual(c.at(-1), [100, 100]);
  for (const dpr of [1, 2]) { const rs = []; paintRoadList({ set fillStyle(_) {}, fillRect: (...r) => rs.push(r) }, [[c, 'base', WORLD_ROAD_COLOUR, WORLD_CELL], [c, 'go', WORLD_ROAD_COLOUR, WORLD_CELL]], { s: 1.37, ox: 3.3, oy: 1.1 }, dpr); assert.ok(rs.length); for (const r of rs) for (const x of r) assert.equal(x * dpr, Math.round(x * dpr)); }
});
test('every screen that draws roads goes through the ONE painter, one line style and one colour per screen (world.js, areamap.js); no SVG / CSS road, no second style table', () => {
  const w = src('world.js'), am = src('areamap.js');
  for (const [n, s] of [['world.js', w], ['areamap.js', am]]) { assert.match(s, /paintRoadList\(/, n); assert.doesNotMatch(s, /stroke-dasharray|stroke:#|\.rd\b|class', 'roads'|drop-shadow\(0 0 [47]px #(ffc83a|fff)\)|smooth\(/, n); assert.doesNotMatch(s, /fillRect|roadRects\(/, n + ' paints through paintRoadList only'); }
  assert.match(w, /WORLD_ROAD_COLOUR, WORLD_CELL/); assert.doesNotMatch(w, /roadColourOfRegion/); assert.doesNotMatch(am, /WORLD_ROAD_COLOUR/);
  // every road of a screen takes that screen's one style: the world rows are all WORLD_ROAD_STYLE, the region rows all one colour
  const rows = w.match(/\[c, [^\]]*WORLD_CELL\]/g) ?? []; assert.equal(rows.length, (w.match(/WORLD_CELL\]/g) ?? []).length); assert.ok(rows.length >= 1); for (const m of rows) assert.match(m, /WORLD_ROAD_COLOUR/);   // one entry per leg, drawn through roadsByPriority (worldlanes.test.mjs)
  assert.doesNotMatch(am, /rds\.push\(\[cellsOf\(a, b\), [^,]+, (?!colOf\(a, b\))/);
  // draw order on the world screen comes from LAYERS (roads below the stops, the PC last)
  assert.match(w, /canvas\.roads\{[^}]*z-index:\$\{LAYERS\.roads\}/); assert.match(w, /\.stop\{z-index:\$\{LAYERS\.nodes\}/); assert.match(w, /\.token\{z-index:\$\{LAYERS\.pc\}/); assert.doesNotMatch(w, /z-index:\s*\d+/);
  // other road drawers: leaderfog.js and arealayout.js draw nothing; mapui.stageGraph is only the archived map lab's graph (no road)
  for (const f of ['leaderfog.js', 'arealayout.js', 'areafigure.js']) assert.doesNotMatch(src(f), /fillRect|createElementNS|<path|stroke/, f);
});

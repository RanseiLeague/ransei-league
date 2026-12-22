// Map Builder: layout measurement (labs/mapbuilder/measure.js) and the generator's walking graph (gen.js walkGraph). Synthetic maps only (no ROM data needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { measure, UPL, DNL } from '../../labs/mapbuilder/measure.js';
// @ts-ignore
import { walkGraph } from '../../labs/mapbuilder/gen.js';

const flat = (h: number) => Array(9).fill(h);
const cell = (h = 0, t = 27, extra: object = {}) => ({ play: true, t, h9: flat(h), surf: 'a', tone: 'green', sig: `s${h}${t}`, prop: false, ...extra });
/** w x h grid; f(x, y) -> cell */
const layout = (w: number, h: number, f: (x: number, y: number) => any, zoneA: number[], zoneB: number[]) => ({ w, h, cells: Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w))), zones: [zoneA, zoneB], objects: [] });

test('limits are the core limits in grid units (25 = 1.0 game unit)', () => {
  assert.equal(UPL, 75); assert.equal(DNL, 100);
});

test('open flat 6x4 board: connected, no relief, lanes and path', () => {
  const L = layout(6, 4, () => cell(0), [0, 6, 12, 18], [5, 11, 17, 23]);
  const M = measure(L);
  assert.equal(M.playable, 24); assert.equal(M.connected, true); assert.equal(M.pathLen, 5); assert.equal(M.lanes, 4);
  assert.equal(M.hLevels, 1); assert.equal(M.cliffFrac, 0); assert.equal(M.deadCells, 0);
});

test('a wall of water across the middle leaves the zones disconnected', () => {
  const L = layout(6, 4, x => x === 3 ? cell(0, 2) : cell(0), [0, 6, 12, 18], [5, 11, 17, 23]);
  const M = measure(L);
  assert.equal(M.connected, false); assert.equal(M.waterBodies, 1);
});

test('a 3.0 step is walkable, a 3.5 step is a cliff (not walkable up, walkable down within 4.0)', () => {
  const mk = (dh: number) => layout(4, 1, x => cell(x >= 2 ? dh : 0), [0], [3]);
  assert.equal(measure(mk(75)).connected, true);
  assert.equal(measure(mk(88)).connected, false);        // 3.5 up from zone 0 side: cliff
  assert.equal(measure(mk(75)).cliffFrac, 0);
  assert.ok(measure(mk(88)).cliffFrac > 0);
});

test('down limit is 4.0: a 4.0 drop walks down, the reverse climb does not', () => {
  const L = layout(4, 1, x => cell(x >= 2 ? -100 : 0), [0], [3]);
  const M = measure(L);
  assert.equal(M.connected, true);                       // zone 0 (high) to zone 1 (low): down 4.0
  const R = layout(4, 1, x => cell(x >= 2 ? 100 : 0), [0], [3]);
  assert.equal(measure(R).connected, false);             // up 4.0 > 3.0
});

test('single-cell choke is counted', () => {
  const L = layout(5, 3, (x, y) => x === 2 && y !== 1 ? cell(0, 26, { play: false }) : cell(0), [0, 5, 10], [4, 9, 14]);
  const M = measure(L);
  assert.equal(M.connected, true); assert.equal(M.lanes, 1); assert.ok(M.chokeCells >= 1);
});

test('walkGraph: 12-unit cliff (300 grid units) is no longer walkable', () => {
  const mk = (id: string, h: number) => ({ id, margin: [0], terrain: [27], cls: 'clean', h9: [flat(h)] });
  const tiles: Record<string, any> = { a: mk('a', 0), b: mk('b', 300), c: mk('c', 75) };
  const ctx = { T: (id: string) => tiles[id] };
  const g1 = walkGraph(ctx, [['a', 'b']], 2, 1);
  assert.equal(g1.adj[0].length, 0);                     // 0 -> 300 is 12 units: blocked (was walkable with the old 300 limit)
  const g2 = walkGraph(ctx, [['a', 'c']], 2, 1);
  assert.equal(g2.adj[0].length, 1);                     // 3.0 up: allowed
  assert.equal(walkGraph(ctx, [['c', 'a']], 2, 1).adj[0].length, 1);
});

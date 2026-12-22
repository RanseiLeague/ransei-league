// Map Builder layout layer (labs/mapbuilder/layout.js): deterministic, self-checked layouts that stay inside the ROM's observed ranges. No ROM data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { generateLayout } from '../../labs/mapbuilder/layout.js';

test('same seed, same layout; different seeds differ', () => {
  const a = generateLayout({ seed: 5, size: 11 }), b = generateLayout({ seed: 5, size: 11 }), c = generateLayout({ seed: 6, size: 11 });
  assert.deepEqual(a.cells, b.cells); assert.deepEqual(a.zones, b.zones);
  assert.notDeepEqual(a.cells, c.cells);
});

test('60 layouts over sizes 9..11: all ok, connected, two 6-cell zones on playable cells, path 4..7, no dead cells', () => {
  for (let i = 0; i < 60; i++) {
    const size = 9 + (i % 3), g = generateLayout({ seed: 100 + i, size });
    assert.equal(g.ok, true, `seed ${100 + i}`);
    assert.equal(g.zones[0].length, 6); assert.equal(g.zones[1].length, 6);
    for (const z of g.zones) for (const k of z) assert.equal(g.cells[k].play, true);
    const M = g.M; assert.equal(M.connected, true); assert.equal(M.deadCells, 0); assert.ok(M.pathLen >= 4 && M.pathLen <= 7);
    assert.ok(M.playable >= 41 && M.playable <= (size - 2) ** 2); assert.ok(M.rimMin >= 1);
    assert.ok(M.zoneSymBest[1] < 1);                     // never an exact mirror pair
  }
});

test('lane count is the drawn one (walls with gaps) or open (5..6), and the mix has corridor maps and open maps', () => {
  let corridor = 0, open = 0;
  for (let i = 0; i < 80; i++) { const g = generateLayout({ seed: 500 + i, size: 11 }); if (g.M.lanes <= 2) corridor++; if (g.M.lanes >= 5) open++; }
  assert.ok(corridor >= 12 && open >= 12, `corridor ${corridor} open ${open}`);
});

test('generateLayout with water: false has no water cells (a family whose water the solver cannot place)', () => {
  for (let s = 1; s <= 40; s++) { const lay = generateLayout({ seed: s, size: 11, water: false }); assert.ok(!lay.cells.some((c: any) => c.role === 'water')); }
  assert.ok([...Array(40).keys()].some(s => generateLayout({ seed: s + 1, size: 11 }).cells.some((c: any) => c.role === 'water')), 'with water allowed some layouts have water');
});

// Map Builder relief layer (labs/mapbuilder/relief.js): donor height-profile index and plateau generator on a synthetic donor set (no ROM data).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { buildReliefIndex, generateRelief, realisable } from '../../labs/mapbuilder/relief.js';
// @ts-ignore
import { generateLayout } from '../../labs/mapbuilder/layout.js';

/** 12x12 donor map of 2x2 blocks at levels 0 / 3 / 6 / 9 (units), some blocks water at levels 0 and 3, plus one ramp tile 0 -> 3 (north to south). */
function donors() {
  const lv = [0, 3, 6, 9], tiles: any[] = [];
  for (let cy = 0; cy < 12; cy++) for (let cx = 0; cx < 12; cx++) {
    const level = lv[((cx >> 1) + 2 * (cy >> 1)) % 4 + 0 === 0 ? (cx >> 1) % 4 : ((cx >> 1) + (cy >> 1) * 3) % 4], h = level * 25, water = (cx + cy) % 7 === 0 && level <= 3;
    tiles.push({ map: 'd', cx, cy, margin: [0], terrain: [water ? 2 : 27], cls: 'clean', h9: [Array(9).fill(h)] });
  }
  const t = tiles[5 * 12 + 5]; t.h9 = [[0, 0, 0, 37, 37, 37, 75, 75, 75]];   // a ramp: north edge 0, south edge 3 units, cross-axis edges 1.5
  return tiles;
}

test('index: levels, steps between source-adjacent flat tiles, ramps', () => {
  const idx = buildReliefIndex(donors());
  assert.ok(idx.usable.length >= 3); assert.ok(idx.flat.get(0).n >= 3);
  assert.ok(idx.steps.size > 0); assert.ok(idx.step('E', 0, 3) + idx.step('E', 3, 0) + idx.step('E', 3, 6) + idx.step('E', 6, 3) > 0);
  assert.ok(idx.waterLevels.size >= 1);
});

test('generateRelief: levels come from the donors, in the ROM bands, connected, >= 90 % realisable, deterministic', () => {
  const idx = buildReliefIndex(donors()); let ok = 0;
  for (let i = 0; i < 12; i++) {
    const lay = generateLayout({ seed: 20 + i, size: 11 }), a = generateRelief(lay, idx, { seed: 20 + i, attempts: 200 }), b = generateRelief(lay, idx, { seed: 20 + i, attempts: 200 });
    assert.deepEqual(a.level, b.level);
    if (!a.ok) continue; ok++;
    assert.ok(a.realisable >= 0.9); assert.equal(a.M.connected, true); assert.equal(a.M.deadCells, 0);
    assert.ok(a.M.hLevels >= 4 && a.M.hRange >= 3 && a.M.plateauMaxFrac <= 0.67);
    for (let k = 0; k < lay.cells.length; k++) if (lay.cells[k].play && a.kind[k] !== 'ramp') assert.ok(idx.flat.has(a.level[k]), 'level exists in the donors');
    assert.ok(Math.abs(realisable(lay, a, idx) - a.realisable) < 1e-9);
  }
  assert.ok(ok >= 6, `only ${ok}/12 layouts got a relief`);
});

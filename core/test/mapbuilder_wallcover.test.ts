// Wall pieces must be full rectangular faces (user bug 2026-12-05: notched / slanted pieces of the enlarged skirt catalogue left holes the clear colour showed through).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab module (three.js is a dependency of the lab, not of the ROM)
import { rectCoverage, COVER_MIN } from '../../labs/mapbuilder/wallcheck.js';
const mk = (quads: number[][][]) => { const pos: number[] = [], tris: any[] = []; for (const t of quads) { tris.push({ i: pos.length / 3 }); for (const [x, y] of t) pos.push(x, y, 0); } return { tm: { pos }, tris }; };
test('rectCoverage: a full quad is covered, a notched or slanted face is not', () => {
  const full = mk([[[0, 0], [100, 0], [100, 200]], [[0, 0], [100, 200], [0, 200]]]);
  assert.ok(rectCoverage(full.tm, full.tris, 0, 0, 100, 0, 200) >= COVER_MIN);
  const notch = mk([[[0, 0], [100, 0], [100, 150]], [[0, 0], [100, 150], [0, 200]]]);   // the top-right corner triangle is missing (slanted top)
  assert.ok(rectCoverage(notch.tm, notch.tris, 0, 0, 100, 0, 200) < COVER_MIN);
  const overlap = mk([[[0, 0], [100, 0], [100, 200]], [[0, 0], [100, 200], [0, 200]], [[0, 0], [100, 0], [100, 200]]]);   // summed area exceeds the box yet nothing is missing
  assert.ok(rectCoverage(overlap.tm, overlap.tris, 0, 0, 100, 0, 200) >= COVER_MIN);
  const holey = mk([[[0, 0], [100, 0], [100, 100]], [[0, 0], [100, 100], [0, 100]], [[0, 100], [100, 100], [100, 200]], [[0, 100], [100, 200], [0, 200]], [[0, 0], [100, 0], [100, 100]]]);   // double-counted lower half, but still full
  assert.ok(rectCoverage(holey.tm, holey.tris, 0, 0, 100, 0, 200) >= COVER_MIN);
  const hollow = mk([[[0, 0], [100, 0], [100, 100]], [[0, 0], [100, 100], [0, 100]], [[0, 0], [100, 0], [100, 100]], [[0, 0], [100, 100], [0, 100]]]);   // 2x the lower half: area looks like a full box, the upper half is missing
  assert.ok(rectCoverage(hollow.tm, hollow.tris, 0, 0, 100, 0, 200) < COVER_MIN);
});

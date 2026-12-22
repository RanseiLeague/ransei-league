// Crystal wall pieces (labs/mapbuilder/cwall.js): full rectangular faces (no holes), flat borders (neighbours, rim line and stacked copies meet), outward only, deterministic, flat when amp = 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { crystalPieces, wallStats, depthAt, valueNoise, COLS } from '../../labs/mapbuilder/cwall.js';
// @ts-ignore
import { rectCoverage, COVER_MIN } from '../../labs/mapbuilder/wallcheck.js';
const stats = { mtl: 'map34_00_03', shape: 14, uvPerUnit: 0.0048, depthSigma: 24.5, feature: 53 };
test('crystal pieces: full coverage, outward winding, flat at the borders, depth outward only', () => {
  for (const amp of [0, 49]) {
    const { tm, entries } = crystalPieces(stats, { amp });
    assert.equal(entries.length, 6);
    for (const e of entries) {
      assert.ok(rectCoverage(tm, e.tris, 0, 0, 100, e.y0, e.y1) >= COVER_MIN, 'no holes');
      let maxDepth = 0;
      for (const { i } of e.tris) {
        const P = [0, 1, 2].map(q => [tm.pos[(i + q) * 3], tm.pos[(i + q) * 3 + 1], tm.pos[(i + q) * 3 + 2]]), a = P[1].map((v, k) => v - P[0][k]), b = P[2].map((v, k) => v - P[0][k]);
        assert.ok(a[0] * b[1] - a[1] * b[0] < 0, 'winding like the ROM N skirts (n_z < 0)'); for (const p of P) { assert.ok(p[2] <= 1e-9, 'outward (-z) only'); maxDepth = Math.max(maxDepth, -p[2]); if (p[0] === 0 || p[0] === 100 || p[1] === e.y0 || Math.abs(p[1] - e.y1) < 1e-6) assert.equal(Math.abs(p[2]), 0, 'borders flat'); }
      }
      if (amp === 0) assert.equal(maxDepth, 0); else assert.ok(maxDepth > 5 && maxDepth <= amp + 1e-6, `depth ${maxDepth}`);
    }
  }
});
test('crystal pieces: deterministic, variants differ, stacked heights equal within a variant group', () => {
  const a = crystalPieces(stats, { amp: 49 }), b = crystalPieces(stats, { amp: 49 });
  assert.deepEqual(Array.from(a.tm.pos), Array.from(b.tm.pos));
  assert.notDeepEqual(Array.from(a.tm.pos.slice(0, 60)), Array.from(a.tm.pos.slice(a.tm.pos.length / 2, a.tm.pos.length / 2 + 60)));
  const h = a.entries.map((e: any) => e.y1 - e.y0); assert.equal(new Set(h).size, 2); assert.equal(COLS, 8);
  const n = valueNoise(3, 50); for (let k = 0; k < 200; k++) { const v = n(k * 7.3, k * 3.1); assert.ok(v >= 0 && v <= 1); }
  assert.equal(depthAt(0, 50, -87, 150, n, 49), 0); assert.equal(depthAt(50, 150, -87, 150, n, 49), 0);
});
test('wallStats: dominant near-vertical rock material and its measured numbers', () => {
  const pos = [0, 0, 0, 0, 100, 0, 100, 0, 0, 100, 0, 0, 0, 100, 0, 100, 100, 0], uv = [0, 0, 0, 0.5, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0.5], tm = { pos: Float32Array.from(pos), uv: Float32Array.from(uv), nor: new Int16Array(18), meta: { id: 't', tiles: [{ mesh: { groups: [{ shape: 1, mtl: 'm', v0: 0, n: 6 }] } }] } };
  const s = wallStats([tm]); assert.equal(s.mtl, 'm'); assert.ok(Math.abs(s.uvPerUnit - 0.005) < 1e-6);
});

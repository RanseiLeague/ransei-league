// gimmick 54 (labs/mapbuilder/mechobjects.js): a ferry on a 5..7 water lane with ground at both ends; Frostland boards >= 11 only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { placeMechanics, DRIFT_ICE } from '../../labs/mapbuilder/mechobjects.js';
const board = (W: number, H: number, water: (x: number, y: number) => boolean) => ({ W, H, cells: Array.from({ length: W * H }, (_, i) => { const x = i % W, y = (i - x) / W; return { play: true, t: water(x, y) ? 2 : 27, h9: Array(9).fill(0), prop: false }; }) });
const zonesOf = (W: number, H: number) => [[W + 1, W + 2, 2 * W + 1, 2 * W + 2], [(H - 3) * W + W - 3, (H - 3) * W + W - 2, (H - 2) * W + W - 3, (H - 2) * W + W - 2]];
const floe = (r: any) => r.objects.filter((o: any) => o.type === DRIFT_ICE.type);
test('gimmick 54: one floe on a 5..7 water lane with ground at both ends, deterministic', () => {
  const W = 13, b = board(W, W, (x, y) => x >= 4 && x <= 8 && y === 6 || (x === 6 && y >= 3 && y <= 9)), zones = zonesOf(W, W);   // a water cross
  for (let seed = 1; seed <= 20; seed++) {
    const r = placeMechanics({ ...b, zones, seed, themes: ['37'] }), f = floe(r); assert.deepEqual(r.objects, placeMechanics({ ...b, zones, seed, themes: ['37'] }).objects);
    assert.equal(f.length, 1, `seed ${seed}`); const o = f[0]; assert.equal(o.mode, 2); assert.ok(o.cells.length >= 5 && o.cells.length <= 7); assert.deepEqual({ x: o.x, y: o.y }, o.cells[0]);
    for (let k = 0; k < o.cells.length; k++) { assert.equal(b.cells[o.cells[k].y * W + o.cells[k].x].t, 2); if (k) assert.equal(Math.abs(o.cells[k].x - o.cells[k - 1].x) + Math.abs(o.cells[k].y - o.cells[k - 1].y), 1); }
    const bank = (c: any) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const x = c.x + dx, y = c.y + dy; return x >= 0 && y >= 0 && x < W && y < W && b.cells[y * W + x].t !== 2 && !o.cells.some((q: any) => q.x === x && q.y === y); });
    assert.ok(bank(o.cells[0]) && bank(o.cells[o.cells.length - 1]), 'ground at both ends');
  }
});
test('gimmick 54: not on other themes, small boards or boards without a lane', () => {
  const W = 13, wet = board(W, W, (x, y) => y === 6 && x >= 3 && x <= 9), dry = board(W, W, () => false), zones = zonesOf(W, W);
  assert.equal(floe(placeMechanics({ ...wet, zones, seed: 1, themes: ['33'] })).length, 0);
  assert.equal(floe(placeMechanics({ ...dry, zones, seed: 1, themes: ['37'] })).length, 0);
  const s = board(9, 9, (x, y) => y === 4 && x >= 2 && x <= 6); assert.equal(floe(placeMechanics({ ...s, zones: zonesOf(9, 9), seed: 1, themes: ['37'] })).length, 0);
});

// gimmick 51 (labs/mapbuilder/mechobjects.js): Frostland only, clusters of 2..4 touching cells, cluster count by size, broken ice (blocked set) keeps a route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { placeMechanics, GIMMICK_51 } from '../../labs/mapbuilder/mechobjects.js';
// @ts-ignore
import { walkGraph, stats } from '../../labs/mapbuilder/objects.js';
const board = (W: number, H: number, wall: (x: number, y: number) => boolean = () => false) => ({ W, H, cells: Array.from({ length: W * H }, (_, i) => { const x = i % W, y = (i - x) / W; return { play: true, t: wall(x, y) ? 26 : 27, h9: Array(9).fill(0), prop: false }; }) });
const zonesOf = (W: number, H: number) => [[W + 1, W + 2, 2 * W + 1, 2 * W + 2], [(H - 3) * W + W - 3, (H - 3) * W + W - 2, (H - 2) * W + W - 3, (H - 2) * W + W - 2]];
const ice = (r: any) => r.objects.filter((o: any) => o.type === GIMMICK_51.type);
test('gimmick 51: Frostland only, 2..4 cells per cluster, 1-3 clusters, deterministic', () => {
  for (const s of [9, 11, 13, 15]) { const b = board(s, s), zones = zonesOf(s, s); let any = 0;
    for (let seed = 1; seed <= 12; seed++) { const r = placeMechanics({ ...b, zones, seed, themes: ['37'] }), n = ice(r).length; assert.deepEqual(r.objects, placeMechanics({ ...b, zones, seed, themes: ['37'] }).objects); assert.ok(n >= 0 && n <= 12); if (n >= 2) any++; }
    assert.ok(any >= 10, `size ${s}: ${any}/12 boards got ice`); }
  assert.equal(ice(placeMechanics({ ...board(11, 11), zones: zonesOf(11, 11), seed: 3, themes: ['33'] })).length, 0);
});
test('gimmick 51: clusters touch, broken ice never closes a one-wide corridor, zone gap kept', () => {
  const W = 13, b = board(W, W), zones = zonesOf(W, W);
  for (let seed = 1; seed <= 20; seed++) { const o = ice(placeMechanics({ ...b, zones, seed, themes: ['37'] })); for (const a of o) assert.ok(o.some((c: any) => c !== a && Math.abs(c.x - a.x) + Math.abs(c.y - a.y) === 1), 'cell without a neighbour'); }
  const cw = 15, ch = 7, cb = board(cw, ch, (x, y) => y !== 3 && x > 2 && x < 12), cz = [[3 * cw, 3 * cw + 1], [3 * cw + 13, 3 * cw + 14]], g = walkGraph(cw, ch, cb.cells);
  for (let seed = 1; seed <= 40; seed++) { const o = ice(placeMechanics({ ...cb, zones: cz, seed, themes: ['37'] })), s = stats(g, cw * ch, cz, new Set<number>(o.map((q: any) => q.y * cw + q.x))); assert.ok(s.connected && s.dead === 0, `seed ${seed}`); for (const q of o) for (const z of cz.flat()) assert.ok(Math.max(Math.abs(z % cw - q.x), Math.abs(Math.floor(z / cw) - q.y)) > 2); }
});

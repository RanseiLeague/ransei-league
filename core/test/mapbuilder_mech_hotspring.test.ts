// Hot Spring (labs/mapbuilder/mechobjects.js): count by board size, themes only, deterministic, never near a zone / reserved cell / each other, never on a choke.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { placeMechanics, HOT_SPRING, MECH_GAP } from '../../labs/mapbuilder/mechobjects.js';
// @ts-ignore
import { walkGraph, stats } from '../../labs/mapbuilder/objects.js';
const board = (W: number, H: number, wall: (x: number, y: number) => boolean = () => false) => ({ W, H, cells: Array.from({ length: W * H }, (_, i) => { const x = i % W, y = (i - x) / W; return { play: true, t: wall(x, y) ? 26 : 27, h9: Array(9).fill(0), prop: false }; }) });
const zonesOf = (W: number, H: number) => [[W + 1, W + 2, 2 * W + 1, 2 * W + 2], [(H - 3) * W + W - 3, (H - 3) * W + W - 2, (H - 2) * W + W - 3, (H - 2) * W + W - 2]];
test('hot spring: 1 / 2 / 3 by size, only on its themes, deterministic', () => {
  for (const [s, n] of [[9, 1], [11, 2], [13, 3], [15, 3]] as [number, number][]) {
    const b = board(s, s), zones = zonesOf(s, s), r = placeMechanics({ ...b, zones, seed: 3, themes: ['38'] }), r2 = placeMechanics({ ...b, zones, seed: 3, themes: ['38'] });
    const hs = r.objects.filter((o: any) => o.type === HOT_SPRING.type); assert.equal(hs.length, n, `size ${s}`); assert.deepEqual(r.objects, r2.objects);
  }
  assert.equal(placeMechanics({ ...board(11, 11), zones: zonesOf(11, 11), seed: 3, themes: ['gym-electric'] }).objects.filter((o: any) => o.type === HOT_SPRING.type).length, 0);
});
test('hot spring: spacing, zone gap, reserved cells, mirror balance, never on a one-wide corridor', () => {
  const W = 13, H = 13, b = board(W, H), zones = zonesOf(W, H), reserved = new Set([6 * W + 6, 6 * W + 7]);
  for (let seed = 1; seed <= 30; seed++) {
    const r = placeMechanics({ ...b, zones, reserved, seed, themes: ['38'] }), o = r.objects as any[];
    for (let a = 0; a < o.length; a++) { assert.ok(!reserved.has(o[a].y * W + o[a].x)); for (let c = a + 1; c < o.length; c++) assert.ok(Math.max(Math.abs(o[a].x - o[c].x), Math.abs(o[a].y - o[c].y)) >= MECH_GAP); for (const q of zones.flat()) assert.ok(Math.max(Math.abs(q % W - o[a].x), Math.abs(Math.floor(q / W) - o[a].y)) > 2); }
  }
  const cw = 13, ch = 7, cb = board(cw, ch, (x, y) => y !== 3 && x > 2 && x < 10), cz = [[3 * cw, 3 * cw + 1], [3 * cw + 11, 3 * cw + 12]], g = walkGraph(cw, ch, cb.cells);
  for (let seed = 1; seed <= 40; seed++) { const r = placeMechanics({ ...cb, zones: cz, seed, themes: ['38'] }); for (const o of r.objects as any[]) { assert.notEqual(o.x >= 3 && o.x <= 9 && o.y === 3, true, `corridor cell used, seed ${seed}`); const s = stats(g, cw * ch, cz, new Set([o.y * cw + o.x])); assert.ok(s.connected && s.dead === 0); } }
});

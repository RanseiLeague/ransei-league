// Fire pillar gimmick, types 25 / 26 (labs/mapbuilder/mechobjects.js): groups of 3 in a line, themes only, deterministic, zone gap, group blocked set keeps the invariants even unburnt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { placeMechanics, PILLAR } from '../../labs/mapbuilder/mechobjects.js';
// @ts-ignore
import { walkGraph, stats } from '../../labs/mapbuilder/objects.js';
const board = (W: number, H: number, wall: (x: number, y: number) => boolean = () => false) => ({ W, H, cells: Array.from({ length: W * H }, (_, i) => { const x = i % W, y = (i - x) / W; return { play: true, t: wall(x, y) ? 26 : 27, h9: Array(9).fill(0), prop: false }; }) });
const zonesOf = (W: number, H: number) => [[W + 1, W + 2, 2 * W + 1, 2 * W + 2], [(H - 3) * W + W - 3, (H - 3) * W + W - 2, (H - 2) * W + W - 3, (H - 2) * W + W - 2]];
const pil = (r: any) => r.objects.filter((o: any) => o.type === PILLAR.type);
test('gimmick 25: groups of 3 in a line, 1 group <= 12, 2 groups >= 13, only on its themes, deterministic', () => {
  for (const [s, n] of [[9, 3], [11, 3], [13, 6], [15, 6]] as [number, number][]) {
    let hit = 0; for (let seed = 1; seed <= 12; seed++) { const b = board(s, s), zones = zonesOf(s, s), r = placeMechanics({ ...b, zones, seed, themes: ['33'] }); assert.deepEqual(r.objects, placeMechanics({ ...b, zones, seed, themes: ['33'] }).objects); if (pil(r).length === n) hit++; assert.equal(pil(r).length % 3, 0);
      const ps = pil(r); for (let g0 = 0; g0 < ps.length; g0 += 3) { const grp = ps.slice(g0, g0 + 3), xs = new Set(grp.map((o: any) => o.x)), ys = new Set(grp.map((o: any) => o.y)); assert.ok(xs.size === 1 || ys.size === 1, 'line'); } }
    assert.ok(hit >= 10, `size ${s}: ${hit}/12 reach ${n}`);
  }
  assert.equal(pil(placeMechanics({ ...board(11, 11), zones: zonesOf(11, 11), seed: 3, themes: ['35'] })).length, 0);
});
test('gimmick 25: whole group blocked never closes a one-wide corridor and keeps the zone gap', () => {
  const cw = 15, ch = 7, cb = board(cw, ch, (x, y) => y !== 3 && x > 2 && x < 12), cz = [[3 * cw, 3 * cw + 1], [3 * cw + 13, 3 * cw + 14]], g = walkGraph(cw, ch, cb.cells);
  for (let seed = 1; seed <= 40; seed++) { const r = placeMechanics({ ...cb, zones: cz, seed, themes: ['gym-volcano'] }), blocked = new Set<number>(pil(r).map((o: any) => o.y * cw + o.x)); const s = stats(g, cw * ch, cz, blocked); assert.ok(s.connected && s.dead === 0, `seed ${seed}`); for (const o of pil(r)) for (const q of cz.flat()) assert.ok(Math.max(Math.abs(q % cw - o.x), Math.abs(Math.floor(q / cw) - o.y)) > 2); }
});

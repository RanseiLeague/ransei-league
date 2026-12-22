// Warp pairs on generated maps (labs/mapbuilder/mechobjects.js WARP): same-type pairs, one colour per pair, spacing, reachability, determinism, scoring invariants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { placeMechanics, WARP, MECH_GAP } from '../../labs/mapbuilder/mechobjects.js';
// @ts-ignore
import { walkGraph, stats } from '../../labs/mapbuilder/objects.js';
const board = (W: number, H: number) => ({ W, H, cells: Array.from({ length: W * H }, () => ({ play: true, t: 27, h9: Array(9).fill(0), prop: false })) });
const zonesOf = (W: number, H: number) => [[W + 1, W + 2, 2 * W + 1, 2 * W + 2], [(H - 3) * W + W - 3, (H - 3) * W + W - 2, (H - 2) * W + W - 3, (H - 2) * W + W - 2]];
const cheb = (a: any, b: any) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
test('warps: 1 pair on small boards, 1..2 on larger, pairs of one type, one colour per pair, never Green', () => {
  const seen = new Set<number>();
  for (const s of [9, 11, 13, 15]) for (let seed = 1; seed <= 30; seed++) {
    const b = board(s, s), zones = zonesOf(s, s), r = placeMechanics({ ...b, zones, seed, themes: ['gym-electric'] }), w = (r.objects as any[]).filter(o => o.kind === 'warp');
    assert.ok(w.length === 2 || w.length === 4, `size ${s} seed ${seed}: ${w.length}`); if (s <= 9) assert.equal(w.length, 2);
    for (const t of new Set(w.map(o => o.type))) { assert.ok([79, 80].includes(t as number)); assert.equal(w.filter(o => o.type === t).length, 2, 'pair'); }
    for (const o of w) assert.deepEqual(o.params, [o.type === 79 ? 0 : 1]);
    w.forEach(o => seen.add(o.type));
    const cells = w.map(o => o.y * s + o.x); assert.equal(new Set(cells).size, cells.length, 'no shared cell');
    for (const t of [79, 80]) { const p = w.filter(o => o.type === t); if (p.length === 2) assert.ok(cheb(p[0], p[1]) >= WARP.minCheb); }
    for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) assert.ok(cheb(w[i], w[j]) >= MECH_GAP);
    for (const o of w) for (const q of zones.flat()) assert.ok(Math.max(Math.abs(q % s - o.x), Math.abs(Math.floor(q / s) - o.y)) > 2, 'off zones');
  }
  assert.deepEqual([...seen].sort(), [79, 80]);
});
test('warps: deterministic, reachable ground, scoring invariants hold with and without the shortcut', () => {
  const W = 12, H = 12, b = board(W, H), zones = zonesOf(W, H), g = walkGraph(W, H, b.cells), base = stats(g, W * H, zones, new Set());
  for (let seed = 1; seed <= 25; seed++) {
    const r = placeMechanics({ ...b, zones, seed, themes: ['38'] }), r2 = placeMechanics({ ...b, zones, seed, themes: ['38'] }); assert.deepEqual(r.objects, r2.objects);
    const w = (r.objects as any[]).filter(o => o.kind === 'warp'); assert.ok(w.length >= 2);
    const ex = new Map<number, number[]>(); const nb = (i: number) => { const x = i % W, y = (i - x) / W, o: number[] = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if ((dx || dy) && nx >= 0 && ny >= 0 && nx < W && ny < H) o.push(ny * W + nx); } return o; };
    for (const t of [79, 80]) { const p = w.filter(o => o.type === t).map(o => o.y * W + o.x); if (p.length === 2) { ex.set(p[0], nb(p[1])); ex.set(p[1], nb(p[0])); } }
    const g2 = { walk: g.walk, adj: g.adj.map((a: number[], i: number) => ex.has(i) ? a.concat(ex.get(i)!) : a) }, s2 = stats(g2, W * H, zones, new Set());
    assert.ok(s2.connected && s2.dead <= base.dead && s2.ratio >= base.ratio - 0.05 && s2.path >= Math.ceil(base.path * WARP.minPathFrac), `seed ${seed}`);
    const s1 = stats(g, W * H, zones, new Set(w.map(o => o.y * W + o.x))); assert.ok(s1.connected);   // even walled off, the board is connected: warps are never required
    for (const o of w) assert.ok(r.cells.has(o.y * W + o.x));
  }
});

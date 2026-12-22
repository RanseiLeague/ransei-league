// Map Builder wish-driven tile solve (labs/mapbuilder/tilesolve.js) on synthetic donor tiles (no ROM data).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { solveLayout, mismatches } from '../../labs/mapbuilder/tilesolve.js';
// @ts-ignore
import { generateLayout } from '../../labs/mapbuilder/layout.js';
// @ts-ignore
import { mulberry } from '../../labs/mapbuilder/gen.js';

function ctx() {
  const tiles: any[] = [], z = Array(9).fill(0), nul = Array(9).fill(null), edge = { N: z, S: z, W: z, E: z };
  for (let i = 0; i < 12; i++) tiles.push({ id: `d:${i},0`, map: 'd', cx: i, cy: 0, margin: [0], terrain: [27], cls: 'clean', h9: [Array(9).fill(0)], meshEdge: edge, surface: 'g' });
  for (let i = 0; i < 4; i++) tiles.push({ id: `d:${i},9`, map: 'd', cx: i, cy: 9, margin: [1], terrain: [26], cls: 'empty', h9: [Array(9).fill(0)], meshEdge: { N: nul, S: nul, W: nul, E: nul } });
  const by = new Map(tiles.map(t => [t.id, t]));
  return { tileById: by, T: (id: string) => (id ? by.get(id) : null), graph: { brushes: [] } };
}

test('solveLayout fills a flat relief: playable cells get ground tiles, the rest void tiles, no border mismatches, deterministic', () => {
  const c = ctx();
  for (let s = 1; s <= 6; s++) {
    const lay = generateLayout({ seed: s, size: 11 }), N = lay.W * lay.H;
    const rel = { level: Array(N).fill(0), kind: Array(N).fill('flat'), rampKey: Array(N).fill(''), h9: Array(N).fill(Array(9).fill(0)), region: Array(N).fill(0) };
    lay.cells.forEach((cell: any) => { if (cell.role === 'water') cell.role = 'floor'; });
    const a = solveLayout(c, lay, rel, mulberry(s), { soft: false }), b = solveLayout(c, lay, rel, mulberry(s), { soft: false });
    assert.ok(!a.fail, a.fail); assert.deepEqual(a.board, b.board);
    for (let i = 0; i < N; i++) { const t = c.T(a.board[Math.floor(i / lay.W)][i % lay.W]); assert.equal(!t.margin[0], lay.cells[i].play); }
    assert.equal(mismatches(c, a.board, lay.W, lay.H), 0);
  }
});

test('solveLayout reports a cell wish no donor can meet', () => {
  const c = ctx(), lay = generateLayout({ seed: 1, size: 11 }), N = lay.W * lay.H;
  const rel = { level: Array(N).fill(7), kind: Array(N).fill('flat'), rampKey: Array(N).fill(''), h9: Array(N).fill(Array(9).fill(7 * 25)), region: Array(N).fill(0) };
  lay.cells.forEach((cell: any) => { if (cell.role === 'water') cell.role = 'floor'; });
  const r = solveLayout(c, lay, rel, mulberry(1), { soft: false }); assert.ok(r.fail); assert.ok(r.stuck);
});

test('borrowPool lends a source-adjacent step pair (and its neighbours) that the primary family lacks', async () => {
  // @ts-ignore
  const { borrowPool } = await import('../../labs/mapbuilder/tilesolve.js');
  const z = (v: number) => Array(9).fill(v * 25), edge = (v: number) => ({ N: z(v), S: z(v), W: z(v), E: z(v) });
  const mk = (map: string, cx: number, cy: number, lv: number) => ({ id: `${map}:${cx},${cy}`, map, cx, cy, margin: [0], terrain: [27], cls: 'clean', h9: [z(lv)], meshEdge: edge(lv), surface: 'g' });
  const prim = [0, 1, 2].map(i => mk('p', i, 0, 0)), lend = [mk('q', 0, 0, 0), mk('q', 0, 1, 3), mk('q', 1, 0, 0)];   // q: level 0 above level 3 = step S:0>3
  const all = [...prim, ...lend], by = new Map(all.map(t => [t.id, t])), wide: any = { tileById: by, T: (id: string) => by.get(id), graph: { brushes: [] } };
  const pm = new Map(prim.map(t => [t.id, t])), primary: any = { tileById: pm, T: (id: string) => pm.get(id), graph: { brushes: [{ surface: 'g' }] } };
  // @ts-ignore
  const { generateLayout } = await import('../../labs/mapbuilder/layout.js'); const lay = generateLayout({ seed: 3, size: 9 }), N = lay.W * lay.H;
  const level = Array(N).fill(0), kind = Array(N).fill('flat'); const play = lay.cells.map((c: any, i: number) => (c.play ? i : -1)).filter((i: number) => i >= 0);
  // a south neighbour pair of playable cells: the lower cell is wished at level 3
  const s = play.find((i: number) => lay.cells[i + lay.W]?.play); level[s + lay.W] = 3;
  const rel: any = { level, kind, rampKey: Array(N).fill(''), region: Array(N).fill(0) };
  const pool = borrowPool(primary, wide, rel, lay, () => 0.5);
  assert.ok(pool.tileById.has('q:0,0') && pool.tileById.has('q:0,1'), 'the step pair was lent');
  assert.ok(pool.tileById.has('p:0,0'), 'the primary tiles stay');
});

test('groundClass: unknown textures are ground, locked families set prop / cliff / water', async () => {
  const { setGrounds, groundClass } = await import('../../labs/mapbuilder/tilesolve.js');
  setGrounds({ families: { a: { locked: true, textures: { aa: { cls: 'prop' }, bb: { cls: 'cliff' } } }, b: { locked: false, textures: { cc: { cls: 'prop' } } } } });
  assert.equal(groundClass('aa'), 'prop'); assert.equal(groundClass('bb'), 'cliff'); assert.equal(groundClass('cc'), 'ground'); assert.equal(groundClass('zz'), 'ground'); assert.equal(groundClass(undefined), 'ground');
  setGrounds(null);
});

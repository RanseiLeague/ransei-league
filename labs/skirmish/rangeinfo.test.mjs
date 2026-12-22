// The range grid shown for a move (battle attack card: levelsbattle.js shapeCells) lists every cell of the shape the engine uses: no clipping to the 14 plate cells
// (Pin Missile's 4-cell line used to show 3). Design data only (data/design), no ROM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const rd = p => JSON.parse(readFileSync(new URL('../../data/design/' + p, import.meta.url), 'utf8'));
const { shapeCells } = await import('./levelsbattle.js').catch(() => ({}));
const shapes = rd('shapes.json').data, mv = rd('moves.json'), moves = Array.isArray(mv) ? mv : mv.data;
const OFFS = [[0, 0], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -2], [1, -2], [2, -2], [2, -1], [2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [-1, 2], [-2, 2], [-2, 1], [-2, 0], [-2, -1], [-2, -2], [-1, -2], [0, -3], [1, -3], [2, -3], [-2, -3], [-1, -3]];   // the public 30-cell grid (same as tools/build_viewer_data.py FOOT_OFFSETS)
const rng = { offsets: OFFS.map(([dx, dy]) => ({ dx, dy })) };
test('shapeCells = the authored cells for every authored-shape move (sweep); Pin Missile shows 4', { skip: !shapeCells }, () => {
  const S = { data: { range: rng, shapes: shapes.map((s, i) => ({ id: i, mask: 0, cells: s.cells.map(([dx, dy]) => ({ dx, dy })), custom: s.id })) } };
  let n = 0;
  for (const m of moves) {
    if (m.shape?.kind !== 'new') continue;
    const i = shapes.findIndex(s => s.id === m.shape.id), def = shapes[i]; if (!def || def.needs_engine) continue;
    assert.deepEqual(shapeCells(S, { shape: i }).map(c => c.join(',')).sort(), def.cells.map(c => c.join(',')).sort(), m.id); n++;
  }
  assert.ok(n > 100);
  assert.equal(shapeCells(S, { shape: shapes.findIndex(s => s.id === 'line4-pierce') }).length, 4);
});
test('a ROM mask shape keeps its plate cells and drops the own cell', { skip: !shapeCells }, () => {
  const S = { data: { range: rng, shapes: [{ id: 0, mask: 1 }, { id: 1, mask: (1 << 1) | (1 << 9) | (1 << 25) }] } };
  assert.deepEqual(shapeCells(S, { shape: 0 }), []);
  assert.deepEqual(shapeCells(S, { shape: 1 }), [[0, -1], [0, -2], [0, -3]]);
});

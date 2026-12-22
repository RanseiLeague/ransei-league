// DESIGN-ONLY custom move shapes: authored `{kind:'new', id}` shapes resolve to ShapeDefs, rotate by facing like ROM shapes. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDesignMoves, rangeCells, candidateCells, shapeOffsets, turnOffset, customShapeDef } from '../src/index.ts';
import { fixtureData, flatMap } from './fixture.ts';

const mv = (id: string, shape: object) => ({ id, name: id, type: 'Normal', category: 'physical', power: 40, accuracy: 100, shape, rom_move: null });
const SH = { data: [
  { id: 'hook', kind: 'custom', name: 'Hook', cells: [[0, -1], [1, -2]] },                 // (1,-2) is not in the invented 10-cell table -> explicit cells
  { id: 'inside', kind: 'custom', name: 'Inside', cells: [[0, -1], [0, -2]] },              // both in the table -> plain mask
  { id: 'free', name: 'Free', cells: [[0, -1]], needs_engine: true, aim: 'free' },          // needs a new engine step -> skipped
  { id: 'far', kind: 'custom', name: 'Far', cells: [[0, -9]] },                             // outside the +-4 range -> skipped
] };
const d = withDesignMoves(fixtureData, [mv('m-hook', { kind: 'new', id: 'hook' }), mv('m-in', { kind: 'new', id: 'inside' }), mv('m-in2', { kind: 'new', id: 'inside' }), mv('m-free', { kind: 'new', id: 'free' }), mv('m-far', { kind: 'new', id: 'far' }), mv('m-none', { kind: 'new', id: 'nope' })], SH);

test('authored shapes become ShapeDefs once per slug; unsupported ones leave the move out', () => {
  const K = d.moveKeys!;
  assert.ok(K['m-hook'] !== undefined && K['m-in'] !== undefined && K['m-in2'] !== undefined);
  assert.equal(K['m-free'], undefined); assert.equal(K['m-far'], undefined); assert.equal(K['m-none'], undefined);
  assert.equal(d.shapes.length, fixtureData.shapes.length + 3);   // two authored shapes + the Struggle plus (9.73)
  assert.equal(d.moves[K['m-in']].shape, d.moves[K['m-in2']].shape);
  const hook = d.shapes[d.moves[K['m-hook']].shape], inside = d.shapes[d.moves[K['m-in']].shape];
  assert.deepEqual(hook.cells, [{ dx: 0, dy: -1 }, { dx: 1, dy: -2 }]); assert.equal(hook.mask, 0); assert.equal(hook.custom, 'hook');
  assert.equal(inside.cells, undefined); assert.equal(inside.mask, (1 << 1) | (1 << 9));
  assert.equal(fixtureData.shapes.length, 5);   // the input is untouched
  assert.equal(withDesignMoves(d, [mv('m-hook', { kind: 'new', id: 'hook' })], SH).shapes.length, d.shapes.length);   // idempotent
});

test('a custom shape inside the ROM table covers exactly what the equivalent mask does (same code path)', () => {
  const m = flatMap(9, 9), id = d.moves[d.moveKeys!['m-in']].shape;
  for (const dir of [0, 1, 2, 3] as const) assert.deepEqual(rangeCells(d, m, 4, 4, dir, id), rangeCells(d, m, 4, 4, dir, 1));
});

test('explicit cells rotate by the four ROM transforms and are clipped to the board', () => {
  const m = flatMap(9, 9), id = d.moves[d.moveKeys!['m-hook']].shape;
  const at = (x: number, y: number, dir: 0 | 1 | 2 | 3) => rangeCells(d, m, x, y, dir, id).map((c) => `${c.x},${c.y}`).sort();
  assert.deepEqual(at(4, 4, 0), ['4,3', '5,2']);
  assert.deepEqual(at(4, 4, 1), ['5,4', '6,5']);   // (a,b) -> (-b,a): (0,-1) -> (1,0), (1,-2) -> (2,1)
  assert.deepEqual(at(4, 4, 3), ['2,3', '3,4']);   // (a,b) -> (b,-a)
  assert.deepEqual(shapeOffsets(d, id), [{ dx: 0, dy: -1 }, { dx: 1, dy: -2 }]);
  assert.deepEqual(candidateCells(d, m, 0, 0, 0, id), []);   // north of the top edge: off the board
  assert.deepEqual(turnOffset(1, -2, 1), { dx: 2, dy: 1 }); assert.deepEqual(turnOffset(1, -2, 2), { dx: 1, dy: 2 }); assert.deepEqual(turnOffset(1, -2, 3), { dx: -2, dy: -1 });
});

test('explicit cells honour the height limit', () => {
  const m = flatMap(9, 9, (mm) => { mm.cells[2 * mm.w + 5].h = 999; }), id = d.moves[d.moveKeys!['m-hook']].shape;
  assert.deepEqual(rangeCells(d, m, 4, 4, 0, id).map((c) => `${c.x},${c.y}`), ['4,3']);   // (5,2) is far above the attacker
});

test('customShapeDef rejects malformed shapes', () => {
  for (const cells of [[], [[0]], [[0.5, 1]], [[5, 0]], 'x'] as unknown[]) assert.equal(customShapeDef(fixtureData, { id: 'x', cells }, 9), null);
  assert.equal(customShapeDef(fixtureData, { id: 'x', cells: [[0, -1]], aim: 'free' }, 9), null);
});

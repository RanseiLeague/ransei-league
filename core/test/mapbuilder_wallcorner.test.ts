// Wall seam regression: two perpendicular walls of one cell (a plateau's outside corner) must each get a 2-unit corner sliver, for perimeter walls and step walls alike, else the clear colour shows through at the corner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab module
import { wallCornerPairs } from '../../labs/mapbuilder/wallcheck.js';
const pk = (side: string) => ({ sk: {}, rot: 0, off: [0, 0], side });
test('outside corner: N+W walls of one cell give two slivers (one per wall)', () => {
  const picks = new Map<string, any>([['3,4N', pk('N')], ['3,4W', pk('W')]]);
  const r = wallCornerPairs(picks);
  assert.equal(r.length, 2);
  assert.deepEqual(r.map((q: any) => q.a1 + q.b1).sort(), ['NW', 'WN']);
});
test('step walls registered like perimeter walls: S+E corner is found, straight runs and other cells are not', () => {
  const picks = new Map<string, any>([['1,1S', pk('S')], ['1,1E', pk('E')], ['2,1S', pk('S')], ['5,5N', pk('N')]]);
  const r = wallCornerPairs(picks);
  assert.equal(r.length, 2);
  assert.ok(r.every((q: any) => q.x === 1 && q.y === 1));
});
test('no corner without a perpendicular wall of the same cell', () => {
  assert.equal(wallCornerPairs(new Map([['0,0N', pk('N')], ['0,0S', pk('S')]])).length, 0);
});

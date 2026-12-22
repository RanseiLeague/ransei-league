// Range sweep (design shapes, levels mode): the cells the engine allows from an open flat board are exactly the authored shape's cells (data/design/shapes.json), and
// Pin Missile (shape line4-pierce, 4 cells) lands at 4 cells and not at 5. The info surfaces (labs/skirmish/levelsbattle.js shapeCells, tip grid) read the same cells: labs/skirmish/rangeinfo.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rangeCells, shapeOffsets, withDesignMoves } from '../src/index.ts';
import type { GameData, MapDef } from '../src/index.ts';
import { fixtureData } from './fixture.ts';

const read = (p: string) => JSON.parse(readFileSync(new URL('../../data/design/' + p, import.meta.url), 'utf8'));
const shapes = (read('shapes.json').data as any[]);
const moves = (Array.isArray(read('moves.json')) ? read('moves.json') : read('moves.json').data) as any[];
// a one-cell ROM table: every authored shape takes the explicit-cells path (the path all cells outside the ROM table use); the ROM ray path is not what is measured here
const base: GameData = { ...fixtureData, range: { ...fixtureData.range, offsets: [{ dx: 0, dy: 0 }], seedCounts: [], seedRows: [] }, shapes: [] };
const data: GameData = withDesignMoves(base, moves, shapes);
const flat = (n: number): MapDef => ({ w: n, h: n, cells: Array.from({ length: n * n }, () => ({ h: 0, t: 0 })) } as MapDef);
const moveShape = (m: any): number => data.shapes.findIndex(s => s.custom === m.shape.id);

test('every design move with an authored shape: engine cells on a flat open board = the shape cells', () => {
  let n = 0;
  for (const m of moves) {
    if (m.shape?.kind !== 'new') continue;
    const def = shapes.find(s => s.id === m.shape.id); if (!def || def.needs_engine || def.aim === 'free') continue;
    const id = moveShape(m); assert.ok(id >= 0, `${m.id}: shape ${m.shape.id} not built`);
    const want = new Set(def.cells.map((c: number[]) => c.join(',')));
    const got = new Set(shapeOffsets(data, id).map(o => o.dx + ',' + o.dy));
    assert.deepEqual([...got].sort(), [...want].sort(), `${m.id}: shapeOffsets differs from the authored cells`);
    const cells = rangeCells(data, flat(15), 7, 7, 0, id);
    assert.deepEqual(cells.map(c => (c.x - 7) + ',' + (c.y - 7)).sort(), [...want].sort(), `${m.id}: engine cells differ from the authored cells`);
    n++;
  }
  assert.ok(n > 100, 'sweep covered ' + n);
});

test('Pin Missile: line4-pierce reaches exactly 4 cells straight ahead', () => {
  const m = moves.find(x => x.id === 'pin-missile'), id = moveShape(m);
  const cells = rangeCells(data, flat(15), 7, 7, 0, id);   // facing North
  assert.deepEqual(cells.map(c => c.y).sort((a, b) => a - b), [3, 4, 5, 6]);
  assert.ok(cells.every(c => c.x === 7));
});

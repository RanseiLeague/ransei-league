// Enclosed void holes: filled with water when only water borders them; ground-bordered chasms stay (the viewer floors them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab module
import { enclosedVoids, fillEnclosedWater } from '../../labs/mapbuilder/voidfill.js';
const mk = (rows: string[]) => { const H = rows.length, W = rows[0].length; return { W, H, cells: rows.join('').split('').map(ch => ({ play: ch !== '.', role: ch === 'w' ? 'water' : ch === '#' ? 'floor' : 'rim' })) }; };
test('a void slot inside a water ring is filled with water', () => {
  const lay = mk(['.......', '.wwwww.', '.w...w.', '.w...w.', '.wwwww.', '.......']);
  assert.equal(enclosedVoids(lay).length, 1); assert.equal(fillEnclosedWater(lay), 6); assert.equal(enclosedVoids(lay).length, 0); for (const [x, y] of [[2, 2], [3, 2], [4, 2], [2, 3], [3, 3], [4, 3]]) assert.ok(lay.cells[y * 7 + x].play && lay.cells[y * 7 + x].role === 'water');
});
test('a chasm bordered by ground, a mixed hole and the open outside stay as they are', () => {
  const ground = mk(['.......', '.#####.', '.#...#.', '.#####.', '.......']), mixed = mk(['.......', '.#www#.', '.#...#.', '.#www#.', '.......']), open = mk(['.......', '.wwwww.', '.w.....', '.wwwww.', '.......']);
  for (const l of [ground, mixed, open]) { const before = JSON.stringify(l.cells); assert.equal(fillEnclosedWater(l), 0); assert.equal(JSON.stringify(l.cells), before); }
});

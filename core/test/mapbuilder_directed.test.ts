// Map Builder: DIRECTED walkability (user bug 2026-12-07: a generated cliff units can jump DOWN but not climb UP). Ground units walk up 3.0 / down 4.0 per step (core movement.ts heightOk, mode 1):
// a board is only legal when both zones reach each other AND no cell is a one-way trap. Synthetic maps only (no ROM data needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { measure } from '../../labs/mapbuilder/measure.js';
// @ts-ignore
import { walkGraph, stats } from '../../labs/mapbuilder/objects.js';

const flat = (h: number) => Array(9).fill(h);
const cell = (h = 0, t = 27, extra: object = {}) => ({ play: true, t, h9: flat(h), surf: 'a', tone: 'green', sig: `s${h}${t}`, prop: false, ...extra });
const layout = (w: number, h: number, f: (x: number, y: number) => any, zoneA: number[], zoneB: number[]) => ({ w, h, cells: Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w))), zones: [zoneA, zoneB], objects: [] });

test('a 4.0 drop between the zones: reachable one way only, the board is NOT directedOk', () => {
  const M = measure(layout(4, 1, x => cell(x >= 2 ? -100 : 0), [0], [3]));
  assert.equal(M.connected, true); assert.equal(M.connectedBack, false); assert.equal(M.directedOk, false);
});

test('a symmetric 3.0 step (up 3.0 one way, down 3.0 the other) passes', () => {
  const M = measure(layout(4, 1, x => cell(x >= 2 ? 75 : 0), [0], [3]));
  assert.equal(M.connected, true); assert.equal(M.connectedBack, true); assert.equal(M.trapCells, 0); assert.equal(M.directedOk, true);
});

test('a pit 4.0 deep inside an otherwise open board is a trap cell (enterable, not leavable)', () => {
  const L = layout(3, 3, (x, y) => (x === 1 && y === 0 ? cell(-100) : cell(0)), [0, 3, 6], [2, 5, 8]);
  const M = measure(L);
  assert.equal(M.connected, true); assert.equal(M.connectedBack, true); assert.equal(M.deadCells, 0);   // the old test saw nothing wrong
  assert.equal(M.trapCells, 1); assert.equal(M.directedOk, false);
});

test('a pit only 3.0 deep is fine (the climb back is within 3.0)', () => {
  const M = measure(layout(3, 3, (x, y) => (x === 1 && y === 0 ? cell(-75) : cell(0)), [0, 3, 6], [2, 5, 8]));
  assert.equal(M.trapCells, 0); assert.equal(M.directedOk, true);
});

test('prop placement stats: a blocker that leaves a cell only enterable counts as a dead cell', () => {
  // row of 3 flat cells at the top, a pit (4.0 down) below the middle one: the pit is left only upward (4.0 > 3.0) - already a trap in the base board
  const W = 3, H = 2, cells = Array.from({ length: W * H }, (_, i) => cell(i === 4 ? -100 : 0));
  const g = walkGraph(W, H, cells), s = stats(g, W * H, [[0, 3], [2, 5]], new Set());
  assert.ok(s.dead >= 1);
});

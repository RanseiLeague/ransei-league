import test from 'node:test';
import assert from 'node:assert/strict';
import { placeLabels } from './labelplace.js';
const view = { w: 600, h: 400 }, node = (id, x, y, prio) => ({ id, prio, icon: { x, y, w: 40, h: 40 }, plate: { x: x + 20 - 50, y: y + 42, w: 100, h: 28 } });
test('a lone label keeps its default spot below the icon', () => { const r = placeLabels([node('a', 250, 100)], view); assert.deepEqual(r.get('a'), { dx: 0, dy: 0, clear: true }); });
test('two close nodes: the second label leaves the first label and every icon', () => {
  const items = [node('a', 200, 100), node('b', 240, 110)], r = placeLabels(items, view), rect = it => { const o = r.get(it.id); return { x: it.plate.x + o.dx, y: it.plate.y + o.dy, w: it.plate.w, h: it.plate.h }; };
  const hit = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 2 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 2;
  assert.ok(!hit(rect(items[0]), rect(items[1])), 'plates overlap'); for (const it of items) for (const o of items) assert.ok(!hit(rect(it), o.icon), 'plate covers an icon');
  assert.ok([...r.values()].every(v => v.clear));
});
test('priority: the selected node keeps its default label, the other one moves', () => {
  const r = placeLabels([node('a', 200, 100, 2), node('b', 240, 110, 0)], view); assert.deepEqual(r.get('b'), { dx: 0, dy: 0, clear: true }); assert.notDeepEqual([r.get('a').dx, r.get('a').dy], [0, 0]);
});
test('a label never leaves the view sideways', () => { const r = placeLabels([node('a', 2, 100)], view), n = node('a', 2, 100); assert.ok(n.plate.x + r.get('a').dx >= 4); });
test('no free slot: the least bad one is taken and clear is false', () => {
  const items = Array.from({ length: 12 }, (_, i) => node('n' + i, 100 + i * 14, 100)), r = placeLabels(items, { w: 300, h: 100 }); assert.ok([...r.values()].some(v => !v.clear));
});

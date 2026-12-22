import test from 'node:test'; import assert from 'node:assert/strict';
import { slopDS, nearestSloppy } from './hit.js';
test('slopDS: zero on desktop and for big controls, grows for small ones', () => {
  assert.equal(slopDS(27, 2, 1, 0), 0); assert.equal(slopDS(27, 2, 1, 44), 0);   // 27 DS * 2 = 54 css >= 44
  assert.equal(slopDS(20, 2, 3, 70), (70 * 3 / 2 - 20) / 2);   // phone: --hit 70 layout px, dpr 3
});
test('nearestSloppy: only touch pointers widen, nearest centre wins', () => {
  globalThis.addEventListener = (t, f) => { globalThis.__f = f; };
  return import('./hit.js?t').then(m => {
    const rects = [{ id: 'a', x: 0, y: 0, w: 20, h: 20 }, { id: 'b', x: 30, y: 0, w: 20, h: 20 }];
    assert.equal(m.nearestSloppy(rects, 24, 10, 2, 3, 70), null);   // default pointer type is mouse
    globalThis.__f({ pointerType: 'touch' });
    assert.equal(m.nearestSloppy(rects, 24, 10, 2, 3, 70), 'a'); assert.equal(m.nearestSloppy(rects, 27, 10, 2, 3, 70), 'b'); assert.equal(m.nearestSloppy(rects, 500, 10, 2, 3, 70), null);
  });
});

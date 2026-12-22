import test from 'node:test'; import assert from 'node:assert/strict';
import { dsUnit, phoneLayout, isPortrait, MIN_W, MIN_H } from './fitscale.js';
test('dsUnit: whole numbers 1..3 at every size', () => {
  for (let w = 300; w <= 3000; w += 37) for (let h = 200; h <= 2000; h += 41) assert.ok([1, 2, 3].includes(dsUnit(w, h)));
  assert.equal(dsUnit(1920, 1080), 3); assert.equal(dsUnit(1499, 1000), 2); assert.equal(dsUnit(1024, 600), 2); assert.equal(dsUnit(800, 560), 2);
  assert.equal(dsUnit(799, 600), 1); assert.equal(dsUnit(667, 375), 1);
});
test('dsUnit never grows when the window shrinks', () => { for (let w = 3000; w > 300; w -= 50) assert.ok(dsUnit(w - 50, 1000) <= dsUnit(w, 1000)); });
test('phoneLayout: phones get a layout of at least MIN_W x MIN_H with the device aspect', () => {
  for (const [w, h] of [[667, 375], [736, 414], [812, 375], [844, 390], [932, 430], [915, 412], [960, 540], [1024, 768], [1180, 820]]) {
    const L = phoneLayout(w, h);
    if (w >= MIN_W && h >= MIN_H) { assert.equal(L, null); continue; }
    const lh = L.width * h / w; assert.ok(L.width >= MIN_W && lh >= MIN_H - 1, `${w}x${h} -> ${L.width}x${lh}`); assert.ok(L.scale <= 1 && Math.abs(L.scale - w / L.width) < 1e-9);
  }
  assert.equal(phoneLayout(667, 375).width, 1067); assert.equal(phoneLayout(375, 667).width, 1067);   // orientation-agnostic
});
test('portrait detection', () => { assert.ok(isPortrait(375, 667)); assert.ok(!isPortrait(667, 375)); });

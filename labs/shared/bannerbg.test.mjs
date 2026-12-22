import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bannerAlpha, extensionSpans, BANNER_DIM_ALPHA, BANNER_BG } from './bannerbg.js';
import { byId, readSetting, writeSetting } from './settingsdef.js';
const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) }; };

test('alpha: original / unknown = opaque ROM band; dim = see-through', () => {
  assert.equal(bannerAlpha('original'), 1); assert.equal(bannerAlpha('bogus'), 1); assert.equal(bannerAlpha(undefined), 1);
  assert.equal(bannerAlpha('dim'), BANNER_DIM_ALPHA); assert.ok(BANNER_DIM_ALPHA > 0 && BANNER_DIM_ALPHA < 1);
});
test('extension spans never overlap the ROM cell (no double-dark seam)', () => {
  assert.deepEqual(extensionSpans(-100, 400, 0, 256), [[-100, 0], [256, 400]]);
  assert.deepEqual(extensionSpans(0, 256, 0, 256), []);                 // window = cell: nothing to add
  assert.deepEqual(extensionSpans(-50, 300, -200, 20), [[20, 300]]);    // cell covers the left edge
  assert.deepEqual(extensionSpans(10, 100, 200, 300), [[10, 100]]);     // cell outside the window
});
test('banner background is fixed to Dim (the setting was removed 2026-12-21); a stored value is ignored', () => {
  assert.equal(byId('opt-bannerbg'), undefined); assert.equal(BANNER_BG, 'dim'); assert.equal(bannerAlpha(BANNER_BG), BANNER_DIM_ALPHA);
});

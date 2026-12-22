// node --test labs/skirmish/btnlabel.test.mjs: the centring maths of button labels (btnlabel.js) for every box size the buttons can see, at 1x-4x DS scale.
// The in-browser pixel audit with the real ROM font is window.__btnAudit() (cmdpanel.js; run it in a battle page, expect bad = []).
import test from 'node:test';
import assert from 'node:assert/strict';
import { inkBox, labelOrigin } from './btnlabel.js';

const bitmap = (w, h, x0, x1, y0, y1) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d[(y * w + x) * 4 + 3] = 255; return d; };

test('inkBox is the bbox of the alpha pixels (exclusive right / bottom), null when empty', () => {
  assert.deepEqual(inkBox(bitmap(20, 13, 3, 11, 2, 9), 20, 13), { l: 3, t: 2, r: 11, b: 9 });
  assert.equal(inkBox(new Uint8ClampedArray(20 * 13 * 4), 20, 13), null);
});

test('labelOrigin centres the ink box in the button rect at 1x-4x within one DS px (left/right and top/bottom)', () => {
  const rects = [[0, 0, 52, 15], [290, -1, 52, 15], [7, 33, 42, 15], [100, 50, 25, 15]];
  for (const [rx, ry, rw, rh] of rects) for (let inkW = 6; inkW <= Math.min(46, rw - 4); inkW++) for (const inkH of [7, 8, 9, 10]) for (const l of [1, 2]) for (const t of [1, 2, 3]) {
    const box = { l, t, r: l + inkW, b: t + inkH };
    for (const k of [1, 2, 3, 4]) {
      const [x, y] = labelOrigin(box, [rx, ry, rw, rh]);   // drawText puts canvas pixel q at round((x - 1) * k) + q * k device px
      const left = Math.round((x - 1) * k) + box.l * k - rx * k, right = (rx + rw) * k - (Math.round((x - 1) * k) + box.r * k);
      const top = Math.round((y - 1) * k) + box.t * k - ry * k, bottom = (ry + rh) * k - (Math.round((y - 1) * k) + box.b * k);
      assert.ok(Math.abs(left - right) <= k, `h-centre rect ${rw}x${rh} ink ${inkW} k${k}: ${left} / ${right}`);
      assert.ok(Math.abs(top - bottom) <= k, `v-centre rect ${rw}x${rh} ink ${inkH} k${k}: ${top} / ${bottom}`);
    }
  }
});

test('advance-width centring is NOT enough (why the ink box is measured): a glyph box with side bearing drifts', () => {
  const box = { l: 3, t: 2, r: 20, b: 10 }, advance = 24, rect = [0, 0, 52, 15];   // advance 24 with ink at 3..20: the ink sits 3 px left-heavy inside its advance box
  const xAdv = rect[2] / 2 - advance / 2, [xInk] = labelOrigin(box, rect);
  assert.notEqual(xAdv, xInk);
});

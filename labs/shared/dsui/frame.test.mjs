// Shared ROM window frame (art audit item 4, B1 + B2): the 9-slice draw calls, whole-number scale, and the no-atlas fallback. With the pack present, also checks the facts the slicing relies on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { drawFrame, frameReady, paintWindow, installDomFrame, CAP, FRAME_CELL, FILL_CELL } from './frame.js';
const cells = []; cells[FRAME_CELL] = [466, 240, 232, 32, -116, 64]; cells[FILL_CELL] = [699, 240, 232, 32, -116, 64];
const atlas = { cells, img: {}, has: i => !!cells[i] };
const rec = () => { const calls = []; return { calls, imageSmoothingEnabled: true, drawImage: (...a) => calls.push(a), fillRect: (...a) => calls.push(['fill', ...a]), set fillStyle(v) {} }; };
test('frameReady needs both cells; no atlas draws nothing', () => {
  assert.equal(frameReady(null), false); assert.equal(frameReady({ cells: [], has: () => false }), false); assert.equal(frameReady(atlas), true);
  const c = rec(); assert.equal(drawFrame(c, null, 0, 0, 100, 60, 2), false); assert.equal(c.calls.length, 0);
  assert.equal(paintWindow(c, null, 100, 60, 2, '#000'), false); assert.equal(c.calls.length, 0);
});
test('9-slice: 4 corners + 4 edges from the frame cell, whole-number device sizes, no smoothing', () => {
  const c = rec(); assert.equal(drawFrame(c, atlas, 10, 20, 100, 60, 3), true);
  assert.equal(c.calls.length, 8); assert.equal(c.imageSmoothingEnabled, false);
  for (const a of c.calls) { assert.ok([a[5], a[6], a[7], a[8]].every(Number.isInteger)); assert.ok(a[1] >= 466 && a[2] >= 240 && a[1] + a[3] <= 466 + 232 && a[2] + a[4] <= 240 + 32); }
  const [tl, tr, bl, br, top, bot, left, right] = c.calls;
  assert.deepEqual(tl.slice(5), [30, 60, CAP * 3, CAP * 3]); assert.deepEqual(tr.slice(5), [30 + 97 * 3, 60, 9, 9]); assert.deepEqual(bl.slice(5), [30, 60 + 57 * 3, 9, 9]); assert.deepEqual(br.slice(5), [30 + 97 * 3, 60 + 57 * 3, 9, 9]);
  assert.deepEqual(top.slice(5), [30 + 9, 60, 94 * 3, 9]); assert.deepEqual(bot.slice(5), [39, 60 + 57 * 3, 282, 9]); assert.deepEqual(left.slice(5), [30, 69, 9, 54 * 3]); assert.deepEqual(right.slice(5), [30 + 97 * 3, 69, 9, 162]);
});
test('a window smaller than two caps is not drawn; paintWindow fills the interior then frames', () => {
  const c = rec(); assert.equal(drawFrame(c, atlas, 0, 0, 5, 40, 2), false);
  const d = rec(); assert.equal(paintWindow(d, atlas, 50, 30, 2, '#123456'), true); assert.deepEqual(d.calls[0], ['fill', 0, 0, 100, 60]); assert.equal(d.calls.length, 9);
});
test('installDomFrame: without an atlas the page keeps its CSS look; with one it sets the vars at a whole k', () => {
  const props = {}, cls = new Set(), doc = { documentElement: { style: { setProperty: (k, v) => { props[k] = v; } }, classList: { add: x => cls.add(x) } }, createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: () => ({ data: [255, 246, 246, 255] }) }), toDataURL: () => 'data:image/png;' + 'base' + '64,' + Buffer.from([0, 0]).toString('base64') }) };
  assert.equal(installDomFrame(null, doc, 2), false); assert.equal(cls.size, 0); assert.deepEqual(props, {});
  assert.equal(installDomFrame(atlas, doc, 2), true); assert.ok(cls.has('ds-frame')); assert.equal(props['--ds-fslice'], '6'); assert.equal(props['--ds-fw'], '3px'); assert.equal(props['--ds-fill'], '#fff6f6');
  const p2 = {}; installDomFrame(atlas, { ...doc, documentElement: { ...doc.documentElement, style: { setProperty: (k, v) => { p2[k] = v; } } } }, 1.5); assert.equal(p2['--ds-fslice'], '6');   // dpr 1.5 -> k 2
});
const PNG = new URL('../../../_out/viewer/uiart/msgwin.png', import.meta.url), JSON_ = new URL('../../../_out/viewer/uiart/uiart.json', import.meta.url);
test('pack facts (skipped without the pack): cells 4 / 5 are a frame / fill pair, the 3 px cap and the cream fill', { skip: !existsSync(JSON_) }, () => {
  const m = JSON.parse(readFileSync(JSON_, 'utf8')).atlases.msgwin; assert.ok(m, 'msgwin atlas'); assert.equal(m.cells[FRAME_CELL][2], m.cells[FILL_CELL][2]); assert.equal(m.cells[FRAME_CELL][3], m.cells[FILL_CELL][3]);
  assert.ok(m.cells[FRAME_CELL][2] > 2 * CAP && m.cells[FRAME_CELL][3] > 2 * CAP); assert.ok(existsSync(PNG));
});

import test from 'node:test'; import assert from 'node:assert/strict';
import { longPress } from './longpress.js';
const ev = (type, o = {}) => Object.assign(new Event(type), { pointerType: 'touch', isPrimary: true, clientX: 0, clientY: 0 }, o);
const wait = ms => new Promise(r => setTimeout(r, ms));
test('touch hold fires once, click after it is flagged', async () => {
  const el = new EventTarget(); let n = 0; const lp = longPress(el, () => n++, { ms: 20 });
  el.dispatchEvent(ev('pointerdown')); await wait(40); assert.equal(n, 1); assert.ok(lp.fired()); el.dispatchEvent(ev('pointerup')); lp.reset(); assert.ok(!lp.fired());
});
test('release, move or mouse cancel it', async () => {
  const el = new EventTarget(); let n = 0; longPress(el, () => n++, { ms: 20, slop: 10 });
  el.dispatchEvent(ev('pointerdown')); el.dispatchEvent(ev('pointerup')); await wait(40);
  el.dispatchEvent(ev('pointerdown')); el.dispatchEvent(ev('pointermove', { clientX: 30 })); await wait(40);
  el.dispatchEvent(ev('pointerdown', { pointerType: 'mouse' })); await wait(40);
  assert.equal(n, 0);
});

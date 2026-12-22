// node --test labs/shared/safecapture.test.mjs: Firefox throws NotFoundError from releasePointerCapture / setPointerCapture for unknown ids.
// A fake element mimics that; OrbitControls' onPointerUp shape (remove pointer, release, end drag) must still end the drag.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tolerantCapture, safeSetCapture, safeReleaseCapture } from './safecapture.js';

const nf = () => Object.assign(new Error('Invalid pointer id'), { name: 'NotFoundError', code: 8 });
const fakeEl = () => {
  const held = new Set();
  return { held,
    setPointerCapture(id) { if (id !== 1 && id !== 2) throw nf(); held.add(id); },
    releasePointerCapture(id) { if (!held.has(id)) throw nf(); held.delete(id); },
    hasPointerCapture: id => held.has(id) };
};
// the shape of OrbitControls.onPointerUp (three 0.160): the release is unguarded and precedes ending the state
const orbitUp = (el, id, st) => { st.pointers = st.pointers.filter(p => p !== id); if (!st.pointers.length) el.releasePointerCapture(id); st.state = 'NONE'; };

test('unwrapped element reproduces the Firefox throw and a stuck orbit', () => {
  const el = fakeEl(), st = { pointers: [1], state: 'ROTATE' };
  assert.throws(() => orbitUp(el, 1, st), { name: 'NotFoundError' });
  assert.equal(st.state, 'ROTATE');
});

test('tolerantCapture: release of an unknown / already released id does not throw and the drag ends', () => {
  const el = tolerantCapture(fakeEl()); el.setPointerCapture(1);
  for (const id of [1, 1, 7]) { const st = { pointers: [id], state: 'ROTATE' }; assert.doesNotThrow(() => orbitUp(el, id, st)); assert.equal(st.state, 'NONE'); }
  assert.doesNotThrow(() => el.setPointerCapture(99));
});

test('tolerantCapture swallows NotFoundError only, and is idempotent', () => {
  const el = fakeEl(); el.releasePointerCapture = () => { throw new TypeError('boom'); };
  tolerantCapture(el); assert.throws(() => el.releasePointerCapture(1), TypeError);
  const e2 = tolerantCapture(fakeEl()), f = e2.releasePointerCapture; tolerantCapture(e2); assert.equal(e2.releasePointerCapture, f);
});

test('multi-touch: each pointer id releases independently; helpers tolerate unknown ids', () => {
  const el = tolerantCapture(fakeEl()); el.setPointerCapture(1); el.setPointerCapture(2);
  const st = { pointers: [1, 2], state: 'DOLLY_PAN' };
  orbitUp(el, 2, st); assert.equal(st.state, 'NONE'); orbitUp(el, 1, st); assert.equal(st.pointers.length, 0);
  const raw = fakeEl(); assert.doesNotThrow(() => { safeSetCapture(raw, 5); safeReleaseCapture(raw, 5); });
});

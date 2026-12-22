import test from 'node:test'; import assert from 'node:assert/strict';
import { guardStaleDeletes, watchContext, releaseRenderer, markTexturesDirty } from './glrecover.js';
const fakeGl = () => { const deleted = []; const gl = { deleted };
  for (const k of ['Buffer', 'VertexArray', 'Texture']) { gl['create' + k] = () => ({ k }); gl['delete' + k] = o => deleted.push(o); } return gl; };
const fakeCanvas = () => { const h = {}; return { addEventListener: (t, f) => (h[t] ||= []).push(f), removeEventListener: (t, f) => { h[t] = (h[t] || []).filter(x => x !== f); }, fire: (t, e = { preventDefault() { this.p = true; } }) => { (h[t] || []).forEach(f => f(e)); return e; }, h }; };
test('delete of an object from before a loss is skipped, a new one is deleted', () => {
  const gl = fakeGl(), g = guardStaleDeletes(gl), a = gl.createVertexArray(); gl.deleteVertexArray(a); assert.equal(gl.deleted.length, 1);
  const b = gl.createVertexArray(); g.bump(); gl.deleteVertexArray(b); assert.equal(gl.deleted.length, 1); assert.equal(g.skipped(), 1);
  const c = gl.createVertexArray(); gl.deleteVertexArray(c); assert.equal(gl.deleted.length, 2);
});
test('an object made before the guard counts as generation 0', () => {
  const gl = fakeGl(), old = gl.createBuffer(), g = guardStaleDeletes(gl); gl.deleteBuffer(old); assert.equal(gl.deleted.length, 1); g.bump(); gl.deleteBuffer(old); assert.equal(gl.deleted.length, 1);
});
test('guard is idempotent and null-safe', () => { const gl = fakeGl(); assert.equal(guardStaleDeletes(gl), guardStaleDeletes(gl)); assert.equal(guardStaleDeletes(null), null); gl.deleteBuffer(null); });
test('watchContext: lost is prevented and counted, restored calls back', () => {
  const cv = fakeCanvas(), gl = fakeGl(), seen = []; const w = watchContext(cv, gl, { onLost: n => seen.push('L' + n), onRestored: n => seen.push('R' + n) });
  const e = cv.fire('webglcontextlost'); assert.equal(e.p, true); assert.equal(w.lost(), true); cv.fire('webglcontextrestored', {}); assert.equal(w.lost(), false);
  cv.fire('webglcontextlost'); cv.fire('webglcontextrestored', {}); assert.deepEqual(seen, ['L1', 'R1', 'L2', 'R2']); assert.equal(w.guard.gen(), 2);
  w.off(); cv.fire('webglcontextlost'); assert.equal(seen.length, 4);
});
test('a throwing callback does not break the watcher', () => { const cv = fakeCanvas(), logs = []; watchContext(cv, fakeGl(), { onRestored() { throw new Error('x'); }, log: s => logs.push(s) }); cv.fire('webglcontextrestored', {}); assert.ok(logs.some(s => /onRestored failed/.test(s))); });
test('releaseRenderer disposes, forces the loss and removes the canvas once', () => {
  const calls = []; const r = { dispose: () => calls.push('d'), forceContextLoss: () => calls.push('f'), domElement: { remove: () => calls.push('r') } };
  assert.equal(releaseRenderer(r), true); assert.equal(releaseRenderer(r), false); assert.deepEqual(calls, ['d', 'f', 'r']);
  assert.equal(releaseRenderer({ dispose() { throw 1; }, forceContextLoss() { throw 2; } }), true); assert.equal(releaseRenderer(null), false);
});
test('markTexturesDirty flags each texture once', () => {
  const t = { isTexture: true, needsUpdate: false }, m = { map: t, emissiveMap: t }, scene = { traverse: f => { f({ material: m }); f({ material: [m, {}] }); f({}); } };
  assert.equal(markTexturesDirty(scene), 1); assert.equal(t.needsUpdate, true);
});

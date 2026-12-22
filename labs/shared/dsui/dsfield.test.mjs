// Regression: dsInput's `.onchange` is a STRING callback (called on every input), but the native control's own `change` event (blur / Enter after typing) bubbles to the box, where `.onchange` is also the DOM
// handler property: it used to be called with an Event (labs/dex: st.q.moves became an Event and toString().toLowerCase() threw). Tiny fake DOM with real bubbling / stopPropagation semantics.
import test from 'node:test';
import assert from 'node:assert/strict';
class El {
  constructor(tag) { this.tag = tag; this.style = {}; this.dataset = {}; this.children = []; this.l = {}; this.parent = null; this.value = ''; this.isConnected = true; }
  addEventListener(t, f) { (this.l[t] ||= []).push(f); }
  setAttribute() {} append(...c) { for (const x of c) { x.parent = this; this.children.push(x); } } getContext() { return new Proxy({}, { get: () => () => {}, set: () => true }); }
  dispatch(type) {   // target phase, then bubble; the property handler (onchange) runs at the box like the DOM would
    const ev = { type, target: this, stopped: false, stopPropagation() { this.stopped = true; } };
    for (let n = this; n && !ev.stopped; n = n.parent) { for (const f of n.l[type] || []) f(ev); if (!ev.stopped && n['on' + type]) n['on' + type](ev); }
  }
}
globalThis.document = { createElement: t => new El(t), getElementById: () => null, head: new El('head'), activeElement: null };
globalThis.requestAnimationFrame = () => 0; globalThis.setTimeout = globalThis.setTimeout;
const { dsInput } = await import('./dsField.js');
const font = { h: 7, width: () => 0, draw: () => ({ width: 1, height: 1 }) };
test('onchange only ever receives strings (typing, then the native change on blur / Enter)', () => {
  const box = dsInput({ font }), got = [];
  box.onchange = v => got.push(v);
  const nat = box.native; nat.value = 'sur'; nat.dispatch('input'); nat.value = 'surf'; nat.dispatch('input');
  nat.dispatch('change');   // blur / Enter
  assert.deepEqual(got, ['sur', 'surf']);
  assert.ok(got.every(v => typeof v === 'string'));
});

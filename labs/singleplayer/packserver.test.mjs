// node --test labs/singleplayer/packserver.test.mjs : the reload-once guard for a page the service worker does not control (packserver.js). One "tab" =
// one sessionStorage shared by several page loads.
import test from 'node:test'; import assert from 'node:assert/strict';
import { waitForPackServer, RELOAD_KEY } from './packserver.js';

const mkStore = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
/** One page load. Returns how many times it asked for a reload. */
async function load(sessionStorage, { controlled = false, claims = false, host = 'ranseileague.com' } = {}) {
  let reloads = 0;
  const sw = { controller: controlled ? {} : null, ready: Promise.resolve(), addEventListener: (type, f) => { if (claims) { sw.controller = {}; f(); } else queueMicrotask(f); } };
  await waitForPackServer(() => () => {}, { sessionStorage, navigator: { serviceWorker: sw }, location: { hostname: host, reload: () => reloads++ } });
  return reloads;
}

test('every hard reload in one tab gets its reload: the flag is cleared once a page is controlled', async () => {
  const tab = mkStore();
  for (let i = 0; i < 3; i++) {
    assert.equal(await load(tab), 1);                        // hard reload: not controlled
    assert.equal(await load(tab, { controlled: true }), 0);  // the reload it asked for
    assert.equal(tab.getItem(RELOAD_KEY), null);
  }
});
test('no reload loop: a reload that does not bring control is not repeated', async () => {
  const tab = mkStore();
  assert.equal(await load(tab), 1); assert.equal(await load(tab), 0); assert.equal(await load(tab), 0);
});
test('a worker that claims the page while it waits (first visit): no reload, flag cleared', async () => {
  const tab = mkStore(); tab.setItem(RELOAD_KEY, '1');
  assert.equal(await load(tab, { claims: true }), 0); assert.equal(tab.getItem(RELOAD_KEY), null);
});
test('storage blocked: never reload (nothing could stop a loop)', async () => {
  const fail = () => { throw new Error('SecurityError'); };
  assert.equal(await load({ getItem: fail, setItem: fail, removeItem: fail }), 0);
  assert.equal(await load({ getItem: () => null, setItem: fail, removeItem: fail }), 0);
});
test('local dev server: nothing happens', async () => { assert.equal(await load(mkStore(), { host: 'localhost' }), 0); });

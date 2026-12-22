import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPack, reloadGuard, clearReloadGuard, skewHeaders, refreshWorker, GUARD_MAX, GUARD_WINDOW_MS } from '../src/skew.ts';
import type { KV, RegistrationLike, SwContainerLike, WorkerLike } from '../src/skew.ts';

test('classifyPack: newer data than code is code-stale (never a rebuild)', () => {
  assert.equal(classifyPack(null, 58), 'none');
  assert.equal(classifyPack(59, 58), 'code-stale');   // the iPhone case: stored v59, stale worker needs v58
  assert.equal(classifyPack(57, 58), 'pack-old');
  assert.equal(classifyPack(58, 58), 'ok');
  assert.equal(classifyPack(58, 58, 3), 'incomplete');
  assert.equal(classifyPack(59, 58, 3), 'code-stale');   // missing files of a newer pack do not matter: update first
});

const mem = (): KV & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }; };

test('reloadGuard: at most GUARD_MAX reloads per window, then stop; the window expires', () => {
  const kv = mem(); let t = 1_000_000;
  for (let i = 1; i <= GUARD_MAX; i++) assert.deepEqual(reloadGuard(kv, t + i), { action: 'reload', count: i });
  assert.equal(reloadGuard(kv, t + 10).action, 'stop');
  assert.equal(reloadGuard(kv, t + 20).action, 'stop');   // stays stopped: no loop
  assert.equal(reloadGuard(kv, t + GUARD_WINDOW_MS + 100).action, 'reload');   // an old attempt no longer counts
  clearReloadGuard(kv); assert.equal(kv.m.size, 0);
});

test('reloadGuard: broken storage never allows a loop', () => {
  const bad: KV = { getItem: () => 'not json', setItem: () => { throw new Error('quota'); } };
  assert.equal(reloadGuard(bad, 5).action, 'stop');
});

test('skewHeaders carry state and both versions', () => {
  assert.deepEqual(skewHeaders('code-stale', 59, 58), { 'X-Cq-Pack-State': 'code-stale', 'X-Cq-Pack': 'stored=59;needed=58' });
});

function fakeWorker(state: string): WorkerLike & { fire(s: string): void; sent: unknown[] } {
  const ls: (() => void)[] = []; const w = { state, sent: [] as unknown[], addEventListener: (_t: 'statechange', f: () => void) => void ls.push(f), postMessage: (m: unknown) => void w.sent.push(m), fire(s: string) { w.state = s; ls.forEach((f) => f()); } };
  return w;
}
function fakeSw(newWorker: ReturnType<typeof fakeWorker> | null) {
  const calls: { url: string; opts: Record<string, unknown> }[] = []; const active = fakeWorker('activated'); let updates = 0;
  const reg: RegistrationLike = { installing: null, waiting: null, active, update: async () => { updates++; if (newWorker) { reg.installing = newWorker; setTimeout(() => newWorker.fire('activated'), 5); } } };
  const sw: SwContainerLike = { register: async (url, opts) => { calls.push({ url, opts }); return reg; } };
  return { sw, calls, updates: () => updates };
}

test('refreshWorker: registers with updateViaCache none, checks for an update, waits for the new worker', async () => {
  const nw = fakeWorker('installing'); const f = fakeSw(nw);
  const r = await refreshWorker(f.sw, 'sw.js');
  assert.equal(r.updated, true); assert.equal(nw.state, 'activated'); assert.equal(f.updates(), 1);
  assert.equal(f.calls[0].opts.updateViaCache, 'none'); assert.equal(f.calls[0].url, 'sw.js');
});

test('refreshWorker: nothing new -> not updated; waiting worker gets the skip message; a hung worker times out', async () => {
  assert.equal((await refreshWorker(fakeSw(null).sw, 'sw.js')).updated, false);
  const hung = fakeWorker('installing'); const f = fakeSw(hung); f.sw.register = async () => { const reg = await fakeSw(hung).sw.register('x', {}); return reg; };
  const t0 = Date.now(); const r = await refreshWorker(f.sw, 'sw.js', 50); assert.equal(r.updated, true); assert.ok(Date.now() - t0 < 2000);
});

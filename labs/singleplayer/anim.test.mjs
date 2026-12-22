// node --test labs/singleplayer/anim.test.mjs : the animation helper (pure): duration scaling, point along a path, skip, reduce motion, chains.
import test from 'node:test'; import assert from 'node:assert/strict';
import { polylineLength, walkMs, pointAlong, zoomFrame, CURTAIN_FROM, runAnim, runChain, bindSkip, WALK_MIN_MS, WALK_MAX_MS } from './anim.js';

const clock = () => { let t = 0, q = []; return { now: () => t, raf: f => q.push(f), advance(ms) { t += ms; const f = q; q = []; f.forEach(x => x()); }, pending: () => q.length }; };
test('duration scales with the path length and is clamped', () => {
  assert.equal(walkMs(0), WALK_MIN_MS); assert.equal(walkMs(380), 1000); assert.equal(walkMs(1900), 2500); assert.equal(walkMs(100000), WALK_MAX_MS);
  assert.ok(walkMs(500) < walkMs(800)); assert.equal(polylineLength([[0, 0], [3, 4], [3, 10]]), 11);
});
test('pointAlong follows the LENGTH of a multi-piece path', () => {
  const p = [[0, 0], [10, 0], [10, 30]];   // 40 long: t .25 = (10, 0), t .5 = (10, 10)
  assert.deepEqual(pointAlong(p, 0), [0, 0]); assert.deepEqual(pointAlong(p, 0.25), [10, 0]); assert.deepEqual(pointAlong(p, 0.5), [10, 10]); assert.deepEqual(pointAlong(p, 1), [10, 30]); assert.deepEqual(pointAlong([[5, 5]], .7), [5, 5]);
});
test('runAnim runs 0..1 over its duration, then done once', () => {
  const c = clock(), ts = []; let done = 0; const a = runAnim({ ms: 1000, step: t => ts.push(t), done: () => done++, raf: c.raf, now: c.now });
  c.advance(500); c.advance(400); assert.equal(done, 0); c.advance(300); assert.equal(done, 1); assert.equal(ts[0], 0); assert.equal(ts.at(-1), 1); assert.ok(a.finished); c.advance(100); assert.equal(done, 1); assert.equal(c.pending(), 0);
});
test('skip jumps to the end state once; later frames do nothing', () => {
  const c = clock(), ts = []; let done = 0; const a = runAnim({ ms: 1000, step: t => ts.push(t), done: () => done++, raf: c.raf, now: c.now });
  c.advance(100); a.skip(); a.skip(); assert.equal(done, 1); assert.equal(ts.at(-1), 1); const n = ts.length; c.advance(500); assert.equal(ts.length, n);
});
test('reduce motion: the end state at once, no frames scheduled', () => {
  const c = clock(), ts = []; let done = 0; runAnim({ ms: 2000, step: t => ts.push(t), done: () => done++, reduce: true, raf: c.raf, now: c.now }); assert.deepEqual(ts, [1]); assert.equal(done, 1); assert.equal(c.pending(), 0);
});
test('chain: phases in order; skip finishes the rest at once and never replays', () => {
  const c = clock(), log = []; let done = 0; const ch = runChain([{ ms: 100, step: t => log.push('a' + t) }, { ms: 100, step: t => log.push('b' + t) }], { done: () => done++, raf: c.raf, now: c.now });
  c.advance(100); c.advance(1); assert.ok(log.includes('a1') && log.includes('b0')); ch.skip(); assert.equal(done, 1); assert.equal(log.at(-1), 'b1'); c.advance(500); assert.equal(done, 1);
  const c2 = clock(), l2 = []; let d2 = 0; runChain([{ ms: 100, step: t => l2.push(t) }, { ms: 100, step: t => l2.push(t) }], { reduce: true, done: () => d2++, raf: c2.raf, now: c2.now }); assert.equal(d2, 1); assert.deepEqual(l2, [1, 1]);
});
test('bindSkip: Enter / Esc / Space / pointer skip, other keys do not, remover detaches', () => {
  const ls = {}, doc = { addEventListener: (t, f) => (ls[t] = f), removeEventListener: t => delete ls[t] }; let n = 0; const off = bindSkip(doc, () => n++);
  ls.keydown({ key: 'a' }); assert.equal(n, 0); for (const key of ['Enter', 'Escape', ' ']) ls.keydown({ key }); ls.pointerdown(); assert.equal(n, 4); off(); assert.equal(ls.keydown, undefined);
});
test('zoom frames: opacity never rises through the fade and ends at 0 (no full-opacity flash before the screen change), skip lands there too', () => {
  const c = clock(), ops = []; const step = t => ops.push(zoomFrame(t).opacity); const a = runAnim({ ms: 450, step, raf: c.raf, now: c.now });
  for (let i = 0; i < 40; i++) c.advance(16);
  assert.ok(ops.length > 5); for (let i = 1; i < ops.length; i++) assert.ok(ops[i] <= ops[i - 1], 'opacity monotonic at frame ' + i); assert.equal(ops.at(-1), 0);
  const s = []; const b = runChain([{ ms: 450, step: t => s.push(zoomFrame(t).opacity) }], { raf: c.raf, now: c.now }); b.skip(); assert.equal(s.at(-1), 0);
});
test('world -> area hand-off: the zoom ends fully faded (layer 0) onto the dark and the curtain starts fully opaque, so no frame shows the bare new backdrop', () => {
  assert.equal(zoomFrame(1).opacity, 0); assert.equal(CURTAIN_FROM, 1);
});

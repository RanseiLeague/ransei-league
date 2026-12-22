import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTraced, tracedLeg } from './worldtrace.js';
const POS = { 0: [10, 10], 1: [50, 10], 2: [50, 50] };
const roads = { '0-1': [[10, 10], [30, 4], [50, 10]] };
test('tracedLeg: a road with a polyline is replaced (oriented), others stay straight, shared joints once', () => {
  assert.deepEqual(tracedLeg([[10, 10], [50, 10], [50, 50]], roads, POS), [[10, 10], [30, 4], [50, 10], [50, 50]]);
  assert.deepEqual(tracedLeg([[50, 50], [50, 10], [10, 10]], roads, POS), [[50, 50], [50, 10], [30, 4], [10, 10]]);
  assert.deepEqual(tracedLeg([[10, 10], [50, 10], [50, 50]], roads, POS), tracedLeg([[10, 10], [50, 10], [50, 50]], roads, POS));
});
test('tracedLeg: no traced data = the leg unchanged (copy)', () => {
  const l = [[10, 10], [50, 10]]; const o = tracedLeg(l, null, POS); assert.deepEqual(o, l); assert.notEqual(o[0], l[0]);
});
test('loadTraced: file ok, missing, wrong shape and a throwing fetch all end in a table or null, never an exception', async () => {
  const ok = body => async () => ({ ok: true, json: async () => body });
  assert.deepEqual(await loadTraced('x', ok({ version: 1, roads })), roads);
  assert.equal(await loadTraced('x', async () => ({ ok: false })), null);
  assert.equal(await loadTraced('x', ok({ version: 2, roads })), null);
  assert.equal(await loadTraced('x', async () => { throw new Error('offline'); }), null);
});
test('world.js uses the traced legs for the drawn roads AND the walking figure, and falls back (source level)', () => {
  const w = fs.readFileSync(new URL('./world.js', import.meta.url), 'utf8');
  assert.match(w, /tracedLeg\(l\.pts, TRACED, core\.WORLD_POS\)/); assert.match(w, /uiart\/world_roads_traced\.json/);
  assert.match(w, /pts: leg \? lanes\[nGyms\]/); assert.match(w, /paintRoadList\(/); assert.doesNotMatch(w, /core\/src\/world_route/);
});
test('loadTraced: the fetch is marked optional (error box stays silent on a missing file); missing = straight legs, present = traced legs', async () => {
  const seen = [];
  const f = (status, body) => async (u, init) => { seen.push(init); return { ok: status === 200, status, json: async () => body }; };
  const miss = await loadTraced('x', f(404)); assert.equal(miss, null);
  assert.deepEqual(tracedLeg([[10, 10], [50, 10]], miss, POS), [[10, 10], [50, 10]]);
  const have = await loadTraced('x', f(200, { version: 1, roads }));
  assert.deepEqual(tracedLeg([[10, 10], [50, 10]], have, POS), [[10, 10], [30, 4], [50, 10]]);
  assert.ok(seen.length === 2 && seen.every(i => i && i.optional === true));
});
test('errorbox: a fetch with init.optional reports nothing on 404 or network error (source level)', () => {
  const e = fs.readFileSync(new URL('../shared/errorbox.js', import.meta.url), 'utf8');
  assert.match(e, /optional = !!\(a\[1\] && a\[1\]\.optional\)/); assert.match(e, /!r\.ok && !optional/);
});

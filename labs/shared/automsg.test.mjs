import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoHoldMs, canAutoAdvance, AUTOMSG_MODES } from './automsg.js';
import { byId, readSetting, writeSetting } from './settingsdef.js';
import { MsgWindow } from './dsui/msgwin.js';
const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) }; };

test('delay: manual / unknown = null; grows with length; clamped; slower modes are longer', () => {
  assert.equal(autoHoldMs(20, 'manual'), null); assert.equal(autoHoldMs(20, 'bogus'), null);
  for (const k of Object.keys(AUTOMSG_MODES)) { const m = AUTOMSG_MODES[k]; assert.equal(autoHoldMs(0, k), m.min); assert.ok(autoHoldMs(40, k) > autoHoldMs(10, k)); assert.equal(autoHoldMs(5000, k), m.max); }
  assert.ok(autoHoldMs(30, 'fast') < autoHoldMs(30, 'normal') && autoHoldMs(30, 'normal') < autoHoldMs(30, 'slow'));
  assert.equal(autoHoldMs(30, 'normal'), 1250);
});
test('never auto-advance a question, choice or tutorial window', () => {
  assert.equal(canAutoAdvance({}), true); assert.equal(canAutoAdvance(), true);
  assert.equal(canAutoAdvance({ persist: true }), false); assert.equal(canAutoAdvance({ manual: true }), false);
});
test('setting: Manual by default, stored, bogus value falls back', () => {
  const st = mem(), s = byId('opt-automsg');
  assert.equal(s.tab, 'display'); assert.equal(readSetting(s, st), 'manual');
  writeSetting(s, 'fast', st); assert.equal(readSetting(s, st), 'fast'); st.setItem('skirmish.opt-automsg', 'bogus'); assert.equal(readSetting(s, st), 'manual');
});
test('message window: holds after typing, pauses, ignores persist, picks up a mode change', () => {
  globalThis.performance ??= { now: () => Date.now() };
  const font = { width: s => s.length * 5 }, lines = [[{ text: 'Pikachu used Thunderbolt!', col: null }]];
  let mode = 'manual', paused = false; const w = new MsgWindow();
  const open = o => { w.open(font, lines, { holdFn: chars => canAutoAdvance(o) ? autoHoldMs(chars, mode) : null, pausedFn: () => paused, ...o }); return w.cur; };
  let c = open({}), t = c.t0 + 5000; w.tick(t); w.tick(t + 400); assert.ok(w.active, 'manual never closes');
  mode = 'normal'; const hold = autoHoldMs(c.chars, 'normal');   // switched mid-message: applies at once
  w.tick(t + hold - 1); assert.ok(w.active); w.tick(t + hold + 1); assert.ok(!w.active);
  c = open({}); t = c.t0 + 5000; w.tick(t); paused = true; w.tick(t + 30000); paused = false; w.tick(t + 30001); assert.ok(w.active, 'time while paused does not count');
  w.tick(t + 30001 + hold + 2); assert.ok(!w.active);
  c = open({ persist: true }); w.tick(c.t0 + 5000); w.tick(c.t0 + 999999); assert.ok(w.active, 'question stays');
  w.close();
});
test('message window: time spent hidden (no frames, no ticks) does not count towards the hold; questions stay manual', () => {
  globalThis.performance ??= { now: () => Date.now() };
  const font = { width: s => s.length * 5 }, lines = [[{ text: 'Pikachu used Thunderbolt!', col: null }]], hold = autoHoldMs(25, 'normal');
  const w = new MsgWindow(), open = o => { w.open(font, lines, { holdFn: chars => canAutoAdvance(o) ? autoHoldMs(chars, 'normal') : null, ...o }); return w.cur; };
  let c = open({}), t = c.t0 + 5000; w.tick(t); assert.ok(c.doneAt);   // typed out, hold started at t
  w.suspend(t + 100); w.resume(t + 100 + 10000);   // tab hidden 10 s: no tick ran meanwhile
  w.tick(t + 10100 + 50); assert.ok(w.active, 'on return the hold has only run for ~150 ms');
  w.tick(t + 10000 + hold - 1); assert.ok(w.active); w.tick(t + 10000 + hold + 1); assert.ok(!w.active);
  c = open({}); const t0 = c.t0; w.suspend(t0 + 20); w.resume(t0 + 20 + 7000);   // hidden while still typing: the typing clock stops too
  assert.ok(w.shown(t0 + 7020) < c.chars, 'typing did not advance while hidden');
  c = open({ persist: true }); w.tick(c.t0 + 5000); w.suspend(c.t0 + 5001); w.resume(c.t0 + 99999); w.tick(c.t0 + 200000); assert.ok(w.active, 'question stays');
  w.resume(5); w.close();   // resume without suspend is a no-op
});

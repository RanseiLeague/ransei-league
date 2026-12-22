import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLoadMsg, LOAD_STEPS, LOAD_MSG_DELAY, arenaWaitText } from './loadmsg.js';
// fake clock: timers fire only when advance() is called, so the test proves nothing is awaited
const rig = () => { let now = 0, id = 0; const q = new Map(), log = [];
  const setT = (f, ms) => { q.set(++id, [now + ms, f]); return id; }, clearT = i => q.delete(i);
  const advance = ms => { now += ms; for (const [i, [at, f]] of [...q]) if (at <= now) { q.delete(i); f(); } };
  const m = createLoadMsg({ show: s => log.push('show:' + s), update: s => log.push('upd:' + s), hide: () => log.push('hide'), setT, clearT }); return { m, advance, log, q }; };
test('an instant load never shows anything', () => {
  const { m, advance, log, q } = rig(); m.step(LOAD_STEPS.data); m.step(LOAD_STEPS.board); advance(100); m.done(); advance(LOAD_MSG_DELAY * 4);
  assert.deepEqual(log, []); assert.equal(q.size, 0);   // the pending reveal is cancelled
});
test('a slow load shows the CURRENT stage after the delay, then follows each real stage', () => {
  const { m, advance, log } = rig(); m.step(LOAD_STEPS.data); advance(LOAD_MSG_DELAY); m.step(LOAD_STEPS.board); m.step(LOAD_STEPS.board); m.step(LOAD_STEPS.units); m.done();
  assert.deepEqual(log, ['show:Loading the game...', 'upd:Building the battleground...', 'upd:Placing the units...', 'hide']);
});
test('a stage that arrives before the reveal is what shows; done() twice and step() after done are harmless', () => {
  const { m, advance, log } = rig(); m.step(LOAD_STEPS.data); advance(200); m.step(LOAD_STEPS.board); advance(200); assert.deepEqual(log, ['show:Building the battleground...']);
  m.done(); m.done(); m.step(LOAD_STEPS.units); assert.deepEqual(log, ['show:Building the battleground...', 'hide']);
});
test('wording: plain, short, "battleground" is one word, no theme / map names', () => {
  for (const s of Object.values(LOAD_STEPS)) { assert.ok(s.length <= 32 && /\.\.\.$/.test(s)); assert.ok(!/battle ground|map|theme|stage \d/i.test(s)); }
  assert.ok(Object.values(LOAD_STEPS).some(s => s.includes('battleground')));
});
test('arena wait line follows the job state, theme-free', () => {
  assert.equal(arenaWaitText('queued'), 'Preparing the battleground...'); assert.equal(arenaWaitText('running'), LOAD_STEPS.board); assert.equal(arenaWaitText(undefined), 'Preparing the battleground...');
});

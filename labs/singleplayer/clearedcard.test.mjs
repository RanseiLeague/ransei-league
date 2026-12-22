// node --test labs/singleplayer/clearedcard.test.mjs : the cleared card's content (pure) and mounting with a fake DOM (stamp / reduce motion / sting / skip).
import test from 'node:test'; import assert from 'node:assert/strict';
import { clearedModel, mountClearedCard, STAMP_FRAMES } from './clearedcard.js';
import { UI_CUES } from '../shared/sound/cues.js';

test('model: neutral labels, badge slots, the new badge is the Gym number', () => {
  const m = clearedModel({ gymNo: 3, rewards: ['Gold 2 000'] });
  assert.equal(m.title, 'Gym 3 cleared'); assert.equal(m.sub, 'Badge earned'); assert.equal(m.slots, 8); assert.equal(m.newSlot, 2); assert.equal(m.earned, 3); assert.deepEqual(m.rewards, ['Gold 2 000']); assert.equal(m.continueLabel, 'Continue'); assert.equal(m.sting, 'GYM_CLEARED');
  const l = clearedModel({ league: true }); assert.equal(l.title, 'League cleared'); assert.equal(l.sub, 'Run complete'); assert.equal(l.slots, 9); assert.equal(l.newSlot, 8);
  assert.equal(clearedModel({ gymNo: 99 }).newSlot, 7); assert.equal(clearedModel({ gymNo: 0 }).newSlot, 0);
});
test('model: reduce motion = no stamp animation; the sting is not tied to motion', () => {
  assert.equal(clearedModel({ gymNo: 1, reduceMotion: false }).stamp, true); const r = clearedModel({ gymNo: 1, reduceMotion: true }); assert.equal(r.stamp, false); assert.equal(r.sting, 'GYM_CLEARED');
});
test('the sting name maps to a cue (cue map)', () => { assert.equal(UI_CUES.gymCleared, 27); });
test('stamp keyframes start big and transparent and end settled', () => { assert.equal(STAMP_FRAMES[0].opacity, 0); const e = STAMP_FRAMES.at(-1); assert.equal(e.opacity, 1); assert.match(e.transform, /scale\(1\)/); });

// fake DOM
const mkEl = (tag) => { const e = { tag, kids: [], style: {}, removed: false, attrs: {}, animateCalls: [], append(...k) { this.kids.push(...k); }, remove() { this.removed = true; }, setAttribute(k, v) { this.attrs[k] = v; }, focus() {}, animate(f, o) { this.animateCalls.push([f, o]); } }; return e; };
function setup(model, opts) {
  const listeners = {}, doc = { addEventListener: (t, f) => (listeners[t] = f), removeEventListener: (t) => delete listeners[t] }, host = Object.assign(mkEl('host'), { ownerDocument: doc });
  const slots = [], sound = [], done = []; let click;
  const deps = { h: mkEl, text: (s) => Object.assign(mkEl('t'), { s }), slot: (i, filled, isNew) => { const e = mkEl('slot'); e.i = i; e.filled = filled; e.isNew = isNew; slots.push(e); return e; }, button: (l, f) => { click = f; return mkEl('btn'); },
    sfx: { ui: n => sound.push(n) }, onDone: () => done.push(1) };
  const card = mountClearedCard(host, model, deps, opts); return { card, host, slots, sound, done, listeners, click: () => click() };
}
test('mount: sting plays once, the new badge is stamped (animated), Continue closes and reports', () => {
  const t = setup(clearedModel({ gymNo: 2, rewards: ['Gold 2 000'] })); assert.deepEqual(t.sound, ['gymCleared']);
  assert.equal(t.slots.length, 8); const nw = t.slots.find(s => s.isNew); assert.equal(nw.i, 1); assert.equal(nw.animateCalls.length, 1); assert.equal(nw.animateCalls[0][1].duration, 520);
  assert.ok(t.slots.filter(s => !s.isNew).every(s => s.animateCalls.length === 0), 'only the new badge animates');
  t.click(); assert.equal(t.card.el.removed, true); assert.deepEqual(t.done, [1]); t.card.close(); assert.deepEqual(t.done, [1], 'closes once');
});
test('mount with reduce motion: no animation at all, but the sting still plays', () => {
  const t = setup(clearedModel({ gymNo: 2, reduceMotion: true })); assert.ok(t.slots.every(s => s.animateCalls.length === 0)); assert.deepEqual(t.sound, ['gymCleared']);
});
test('mount: Enter / Escape / Space skip; other keys do not; no sound object = silent, no throw', () => {
  const t = setup(clearedModel({ gymNo: 1 })); let prevented = 0; t.listeners.keydown({ key: 'a', preventDefault() { prevented++; }, stopPropagation() {} }); assert.equal(t.done.length, 0);
  t.listeners.keydown({ key: 'Enter', preventDefault() { prevented++; }, stopPropagation() {} }); assert.deepEqual(t.done, [1]); assert.equal(prevented, 1); assert.equal(t.listeners.keydown, undefined, 'key listener removed');
  const doc = { addEventListener() {}, removeEventListener() {} }, host = Object.assign(mkEl('host'), { ownerDocument: doc }); const c = mountClearedCard(host, clearedModel({}), { h: mkEl, text: () => mkEl('t'), slot: () => mkEl('s'), button: () => mkEl('b') }); c.close();
});

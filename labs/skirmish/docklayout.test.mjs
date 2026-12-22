import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_LAYOUT, IDS, CAMERA_IDS, normalizeLayout, wantedIds, overlaps, spaceGroup, rectOf } from './docklayout.js';

test('the shipped JSON equals the default layout', () => {
  const j = JSON.parse(readFileSync(new URL('../../data/design/dock_layout.json', import.meta.url), 'utf8'));
  assert.deepEqual(normalizeLayout(j), DEFAULT_LAYOUT);
});
test('normalize survives garbage and clamps', () => {
  for (const bad of [null, 5, 'x', [], { buttons: 3 }, { buttons: { orbit: { x: 'a' } }, hidden: 'no', groups: 7 }]) assert.deepEqual(normalizeLayout(bad).buttons.orbit, DEFAULT_LAYOUT.buttons.orbit);
  const n = normalizeLayout({ buttons: { orbit: { x: 12.6, y: 99999 }, nope: { x: 1, y: 1 } }, hidden: ['orbit', 'orbit', 'zzz'] });
  assert.deepEqual(n.buttons.orbit, { x: 13, y: 800 }); assert.deepEqual(n.hidden, ['orbit']); assert.equal(n.buttons.nope, undefined);
});
test('the default layout has no overlapping buttons and all in 256 px', () => {
  assert.deepEqual(overlaps(DEFAULT_LAYOUT), []);
  for (const id of IDS) { const r = rectOf(DEFAULT_LAYOUT, id); assert.ok(r.x >= 0 && r.x + r.w <= 256, id); }
});
test('Auto battle shows camera buttons only; hidden ids stay off', () => {
  assert.deepEqual([...wantedIds({ mode: 'cam' })].sort(), [...CAMERA_IDS].sort());
  for (const m of ['free', 'sel', 'cmd']) for (const c of CAMERA_IDS) assert.ok(wantedIds({ mode: m }).has(c));
  assert.ok(!wantedIds({ mode: 'free', layout: { hidden: ['orbit'] } }).has('orbit'));
  assert.ok(!wantedIds({ mode: null }).size);
  assert.ok(wantedIds({ mode: 'sel', warrior: true }).has('warrior') && !wantedIds({ mode: 'cmd', warrior: true }).has('warrior') && !wantedIds({ mode: 'sel', warrior: true, levels: true }).has('warrior'));
});
test('spaceGroup lays ids out left to right with the gap', () => {
  const L = spaceGroup(DEFAULT_LAYOUT, ['ymag', 'yswap', 'orbit'], 5, 10);
  assert.deepEqual([L.buttons.ymag.x, L.buttons.yswap.x, L.buttons.orbit.x], [10, 43, 76]);
});

// mobileLayout: 8 DS px between neighbours, row inside the 256 px dock, desktop layout untouched
{
  const { mobileLayout, DEFAULT_LAYOUT, SIZES, normalizeLayout } = await import('./docklayout.js');
  const L = mobileLayout(DEFAULT_LAYOUT), chain = ['ymag', 'yswap', 'orbit', 'menu', 'end'];
  for (let i = 1; i < chain.length; i++) assert.equal(L.buttons[chain[i]].x - (L.buttons[chain[i - 1]].x + SIZES[chain[i - 1]][0]), 8, chain[i] + ' gap');
  assert.ok(L.buttons.end.x + SIZES.end[0] <= 256, 'row fits the dock');
  assert.equal(L.strip.dy, -43);
  assert.equal(L.buttons.end.x + L.strip.dx, DEFAULT_LAYOUT.buttons.end.x, 'strip keeps its right edge');
  assert.deepEqual(normalizeLayout(DEFAULT_LAYOUT).buttons, DEFAULT_LAYOUT.buttons, 'desktop normalise unchanged');
}

// node --test labs/shared/quality.test.mjs: the tier table (every switch of every tier), applyTier on the Look presets, the Auto controller with synthetic frame times, the setting row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, TIER_IDS, tierFor, applyTier, effectivePixelRatio, runThisFrame, dueFrame, AutoQuality, dropMessage } from './quality.js';
import { byId, readSetting, writeSetting } from './settingsdef.js';
import { readFileSync } from 'node:fs';
// fx/presets.js imports three (not available to node), so the Clarity / DS Original shapes are written out here and checked against the source text.
const clarity0 = { pixel: { mode: 'sharp', aniso: 16, renderScale: 1, aa: 'smaa' }, light: { enabled: true, shadows: true, spriteShadows: true, blobShadows: false, shadowRes: 4096 }, post: { bloom: false, cas: true } };
const ds0 = { pixel: { mode: 'nearest', aniso: 16, renderScale: 1, aa: 'none' }, light: { enabled: false, shadows: false, spriteShadows: false, blobShadows: false, shadowRes: 4096 }, post: { bloom: false, cas: false } };
const presetSettings = n => JSON.parse(JSON.stringify(n === 'Clarity' ? clarity0 : ds0));
test('fixtures match fx/presets.js', () => { const src = readFileSync(new URL('../../fx/presets.js', import.meta.url), 'utf8');
  for (const k of ["aniso: 16, renderScale: 1, aa: 'smaa'", 'shadows: true, shadowSoft: 1.5, shadowRes: 4096', 'spriteShadows: true', "post: { cas: true, casStrength: 0.5 }", "pixel: { mode: 'nearest', aa: 'none', renderScale: 1 }"]) assert.ok(src.includes(k), k); });

test('tier table: High is the current look, each lower tier only reduces', () => {
  assert.deepEqual(TIER_IDS, ['high', 'medium', 'low']);
  assert.deepEqual(TIERS.high, { label: 'High', dprCap: null, shadows: 'sun', shadowRes: 4096, smaa: true, cas: true, aniso: 16, mapAnimEvery: 1, hudEvery: 1, particleStep: 1, weather: 'full', fpsCap: null });
  assert.deepEqual(TIERS.medium, { label: 'Medium', dprCap: 1.5, shadows: 'sun', shadowRes: 2048, smaa: true, cas: false, aniso: 8, mapAnimEvery: 1, hudEvery: 1, particleStep: 1, weather: 'reduced', fpsCap: null });
  assert.deepEqual(TIERS.low, { label: 'Low', dprCap: 1, shadows: 'blob', shadowRes: 1024, smaa: false, cas: false, aniso: 2, mapAnimEvery: 2, hudEvery: 2, particleStep: 2, weather: 'reduced', fpsCap: 30 });
  for (const [a, b] of [['high', 'medium'], ['medium', 'low']]) { const x = TIERS[a], y = TIERS[b];
    assert.ok(y.dprCap < (x.dprCap ?? 9) && y.shadowRes <= x.shadowRes && y.aniso <= x.aniso && y.mapAnimEvery >= x.mapAnimEvery && y.hudEvery >= x.hudEvery && y.particleStep >= x.particleStep && (y.fpsCap ?? 999) <= (x.fpsCap ?? 999)); }
  assert.equal(tierFor('auto', 'low'), 'low'); assert.equal(tierFor('medium', 'low'), 'medium'); assert.equal(tierFor('junk'), 'high');
});

test('applyTier: High changes nothing; render scale caps the pixel ratio; Low swaps sun shadows for blobs', () => {
  const clarity = presetSettings('Clarity'), ds = presetSettings('DS Original');
  assert.deepEqual(applyTier(clarity, 'high', 2), clarity);
  assert.equal(effectivePixelRatio(applyTier(clarity, 'high', 2), 2), 2);
  assert.equal(effectivePixelRatio(applyTier(clarity, 'medium', 2), 2), 1.5);
  assert.equal(effectivePixelRatio(applyTier(clarity, 'low', 2), 2), 1);
  assert.equal(effectivePixelRatio(applyTier(clarity, 'medium', 1), 1), 1);        // never raised above the device
  const low = applyTier(clarity, 'low', 2);
  assert.deepEqual([low.pixel.aa, low.post.cas, low.light.shadows, low.light.spriteShadows, low.light.blobShadows, low.pixel.aniso], ['none', false, false, false, true, 2]);
  const med = applyTier(clarity, 'medium', 2); assert.deepEqual([med.light.shadowRes, med.post.cas, med.pixel.aa, med.light.spriteShadows], [2048, false, 'smaa', true]);
  assert.equal(clarity.light.spriteShadows, true, 'input untouched');
  const dl = applyTier(ds, 'low', 3); assert.equal(dl.light.blobShadows, false, 'DS Original has no light: stays off'); assert.equal(dl.pixel.mode, 'nearest');   // pixel mode is never changed by a tier
  assert.equal(applyTier(clarity, 'low', 2).pixel.mode, clarity.pixel.mode);
});

test('frame helpers', () => {
  assert.deepEqual([0, 1, 2, 3].map(n => runThisFrame(n, 2)), [true, false, true, false]); assert.ok([5, 6, 7].every(n => runThisFrame(n, 1)));
  assert.ok(dueFrame(0, null) && !dueFrame(10, 30) && dueFrame(32, 30));
});

const run = (ctl, ms, dt) => { let drops = []; for (let t = 0; t < ms; t += dt) { const d = ctl.feed(dt); if (d) drops.push(d); } return drops; };
test('Auto: stays High at 60 fps, drops one tier per sustained slow stretch, stops at Low, never raises', () => {
  const msgs = [], a = new AutoQuality({ onDrop: (t, p) => msgs.push([t, p]) });
  assert.equal(a.tier, 'high');
  assert.deepEqual(run(a, 30000, 16.7), [], '60 fps never drops');
  assert.deepEqual(run(a, 30000, 22), [], '45 fps is inside the budget');
  assert.deepEqual(run(a, 8000, 40), ['medium'], '25 fps drops exactly one tier, then warms up');
  assert.equal(a.tier, 'medium'); assert.deepEqual(msgs[0][0], 'medium');
  assert.deepEqual(run(a, 8000, 40), ['low']);
  assert.deepEqual(run(a, 60000, 40), [], 'nothing below Low'); assert.equal(a.tier, 'low');
  assert.deepEqual(run(a, 60000, 8), [], 'a fast display never raises it again'); assert.equal(a.tier, 'low');
  assert.match(dropMessage('low'), /Low/);
});
test('Auto: hysteresis (one bad window is not enough), stalls and warm-up are ignored, p95 not the mean', () => {
  const a = new AutoQuality();
  const mix = (n, slowEvery, slow = 60) => { const d = []; for (let i = 0; i < n; i++) d.push(i % slowEvery === 0 ? slow : 16); return d; };
  let drops = 0; for (const dt of [...Array(150).fill(16.7), ...Array(50).fill(40), ...Array(400).fill(16.7)]) if (a.feed(dt)) drops++;   // one slow window, then fine
  assert.equal(drops, 0, 'a single bad window is forgiven');
  const b = new AutoQuality(); for (let i = 0; i < 400; i++) b.feed(i % 400 === 0 ? 2000 : 16.7); assert.equal(b.tier, 'high', 'stalls (hidden tab, loading) do not count');
  const c = new AutoQuality(); let n = 0; for (const dt of mix(2000, 10)) if (c.feed(dt)) n++; assert.ok(n >= 1, '10 % slow frames put p95 over the budget');
  const d = new AutoQuality(); n = 0; for (const dt of mix(2000, 40)) if (d.feed(dt)) n++; assert.equal(n, 0, '2.5 % slow frames stay under the p95 line');
  const e = new AutoQuality(); e.feed(40); e.setTier('low'); assert.equal(e.tier, 'low');
  assert.equal(AutoQuality.p95([1, 2, 3, 4, 100]), 100); assert.equal(AutoQuality.p95([]), 0);
});

test('the Quality setting row: High by default, remembered, hint on the row, in Display', () => {
  const s = byId('opt-quality'), m = new Map(), st = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  assert.equal(s.tab, 'display'); assert.equal(s.def, 'high'); assert.match(s.desc, /Lower this if battles are choppy/);
  assert.deepEqual(s.options.map(o => o[0]), ['auto', 'high', 'medium', 'low']);
  assert.equal(readSetting(s, st), 'high'); writeSetting(s, 'low', st); assert.equal(readSetting(s, st), 'low'); assert.equal(m.get('skirmish.opt-quality'), 'low');
  assert.equal(byId('opt-fps').tab, 'debug');
});

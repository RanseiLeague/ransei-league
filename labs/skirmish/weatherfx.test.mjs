// weatherfx.js pure helpers + the setting. Run: node --test labs/skirmish/weatherfx.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { WEATHER_LOOK, FADE_MS, fadeStep, particleCount, WEATHER_MODES } from './weatherfx.js';
import { byId } from '../shared/settingsdef.js';
import { TIERS } from '../shared/quality.js';

test('one look per core weather kind', () => { assert.deepEqual(Object.keys(WEATHER_LOOK).sort(), ['hail', 'rain', 'sand', 'sun']); });
test('fade in and out takes FADE_MS and clamps', () => {
  assert.equal(fadeStep(0, 1, FADE_MS / 2), 0.5); assert.equal(fadeStep(0.9, 1, FADE_MS), 1); assert.equal(fadeStep(0.5, 0, FADE_MS / 4), 0.25); assert.equal(fadeStep(0.1, 0, FADE_MS), 0);
});
test('particle count scales with area, halves on Low, is capped', () => {
  assert.equal(particleCount('sand', 1280, 720), 120); assert.equal(particleCount('sand', 1280, 720, 2), 60);
  assert.ok(particleCount('rain', 7680, 4320) <= 220); assert.ok(particleCount('rain', 320, 200) >= 70); assert.equal(particleCount('none', 10, 10), 0);
});
test('Weather cost follows the Quality tier: High full, Medium / Low reduced; no separate setting', () => {
  assert.equal(byId('opt-weatherfx'), undefined);
  assert.equal(TIERS.high.weather, 'full'); assert.equal(TIERS.medium.weather, 'reduced'); assert.equal(TIERS.low.weather, 'reduced');
  assert.deepEqual(WEATHER_MODES.full, { hz: 0, scale: 1 }); assert.deepEqual(WEATHER_MODES.reduced, { hz: 15, scale: 0.5 });
});
test('lab weather overrides are setup-form controls, not player settings', () => { assert.equal(byId('opt-labweather'), undefined); assert.equal(byId('opt-labweatherfx'), undefined); });
test('setup screen: weather preview controls exist and reuse the shared layer', async () => {
  const { readFileSync } = await import('node:fs'); const m = readFileSync(new URL('./main.js', import.meta.url), 'utf8'), h = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  assert.match(h, /id="s-wprev"/); assert.match(h, /id="s-wnext"/); assert.match(h, /id="s-wlabel"/);
  assert.match(m, /stage\.weather\.set\(kind\)/); assert.ok(!/new WeatherFx/.test(m));
});

// Silent runs: isSilentRun over fake windows, and the engine's output is never connected when silent. Run: node labs/shared/sound/mute_test.mjs
import assert from 'node:assert/strict';
import { isSilentRun, muteQuery } from './mute.js';
import { SoundEngine } from './engine.js';
const store = (o = {}) => ({ getItem: (k) => o[k] ?? null });
const win = (x = {}) => ({ location: { search: x.q ?? '' }, navigator: { webdriver: x.wd, userAgent: x.ua ?? 'Mozilla/5.0 Chrome/120' }, localStorage: store(x.ls), sessionStorage: store(x.ss) });
assert.equal(isSilentRun(win()), false, 'normal visit');
assert.equal(isSilentRun(win({ q: '?run=1&data=x' })), false);
assert.equal(isSilentRun(win({ ls: { 'conquest.sound': '{"mute":false}' } })), false);
for (const q of ['?mute=1', '?silent=1', '?audio=off', '?a=1&e2e', '?mute=true']) assert.equal(isSilentRun(win({ q })), true, q);
assert.equal(isSilentRun(win({ q: '?mute=0' })), false);
assert.equal(isSilentRun(win({ wd: true })), true);
assert.equal(isSilentRun(win({ ua: 'Mozilla/5.0 HeadlessChrome/120' })), true);
assert.equal(isSilentRun(win({ ls: { 'cq.mute': '1' } })), true);
assert.equal(isSilentRun(win({ ss: { 'cq.mute': '1' } })), true);
assert.equal(isSilentRun(win({ ls: { 'cq.mute': '0' } })), false);
assert.equal(isSilentRun({ localStorage: { getItem() { throw new Error('denied'); } } }), false, 'storage errors never throw');
assert.equal(isSilentRun({}), false);
assert.equal(muteQuery(win({ q: '?mute=1' })), 'mute=1'); assert.equal(muteQuery(win()), '');
// engine: silent -> context created and running, but nothing reaches ctx.destination and master gain is 0
const connected = [];
const param = () => ({ value: 1, setValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
const node = (n, x = {}) => ({ n, connect(t) { connected.push([n, t?.n]); }, disconnect() {}, ...x });
class Ctx {
  constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = { n: 'dest' }; }
  addEventListener() {} resume() { this.state = 'running'; return Promise.resolve(); }
  createGain() { return node('gain', { gain: param() }); } createDynamicsCompressor() { return node('lim', { threshold: param(), ratio: param(), attack: param(), release: param() }); }
  createBuffer() { return {}; } createBufferSource() { return node('src', { start() {}, stop() {} }); }
}
for (const silent of [true, false]) {
  connected.length = 0;
  const e = new SoundEngine({ loader: async () => null, AudioContext: Ctx, storage: null, silent });
  assert.equal(e.unlock(), true); assert.equal(e.running, true, 'logic runs');
  const toDest = connected.some(([, t]) => t === 'dest');
  assert.equal(toDest, !silent, 'destination connected only when not silent');
  assert.equal(e.master.gain.value, 1); // mock param ignores setTarget; real gain target checked below
  if (silent) { let target; e.master.gain.setTargetAtTime = (v) => { target = v; }; e._applyGains(); assert.equal(target, 0, 'master gain target 0'); }
}
console.log('mute_test: ok');

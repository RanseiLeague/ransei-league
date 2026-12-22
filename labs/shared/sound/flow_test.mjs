// Node check of the battle music flow (boot.js createSfx with a mock AudioContext): node labs/shared/sound/flow_test.mjs  (needs _out/sound with bgm.json)
import fs from 'node:fs';
import { createSfx } from './boot.js';
const R = new URL('../../../_out/sound/', import.meta.url).pathname;
let bad = 0; const fail = (m) => { bad++; console.log('FAIL', m); };
const param = () => ({ value: 0, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; }, setValueCurveAtTime() {}, setTargetAtTime(v) { this.value = v; }, cancelScheduledValues() {} });
const node = (x = {}) => ({ connect() {}, disconnect() {}, ...x });
class Ctx {
  constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = node(); this.sampleRate = 44100; }
  addEventListener() {} resume() { this.state = 'running'; return Promise.resolve(); } suspend() { this.state = 'suspended'; return Promise.resolve(); }
  createGain() { return node({ gain: param() }); } createDynamicsCompressor() { return node({ threshold: param(), ratio: param(), attack: param(), release: param() }); }
  createStereoPanner() { return node({ pan: param() }); } createOscillator() { return node({ frequency: param(), start() {}, stop() {} }); }
  createConstantSource() { return node({ offset: param(), start() {}, stop() {} }); }
  createBuffer(c, n, r) { return { length: n, sampleRate: r, duration: n / r, copyToChannel() {} }; }
  createBufferSource() { return node({ playbackRate: param(), detune: param(), start() {}, stop() {} }); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const store = new Map(), storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
const sfx = createSfx({ loader: async (p) => new Uint8Array(fs.readFileSync(R + p)), AudioContext: Ctx, storage, bgmTimer: false });
await wait(500);
let s = sfx.status();
if (!s.pack || !s.bgmPack || s.context !== 'none (no gesture yet)') fail('status before unlock: ' + JSON.stringify(s));
const S = { battleConfig: 20, units: [{ hp: 5 }, { hp: 5 }, { hp: 5 }, { hp: 5 }] };   // a Map.dat record
const want = sfx.battleBgmId(20);
sfx.battleStart(S); await wait(300);
if (sfx.want?.id !== want) fail('the battle theme is remembered before the unlock: ' + sfx.want?.id);
sfx.unlock(); await wait(1500);   // iframe: unlock on the first gesture / at once when the page was already activated
s = sfx.status(); if (s.bgmId !== want || !s.tracks || !s.tracks.active.length || s.context !== 'running') fail('battle theme did not start: ' + JSON.stringify(s));
if (!(s.gains.bgm > 0 && s.gains.master > 0)) fail('buses silent: ' + JSON.stringify(s.gains));
// events: the fraction follows the units, no restart from a new state object
sfx.battle({ type: 'turnStart' }, { ...S, units: S.units.map((u) => ({ ...u })) }, false);
if (sfx.bgmId !== want) fail('state object change restarted the music');
// victory: jingle, then the battle theme continues with every track
const pl = sfx.bgm;
sfx.battle({ type: 'battleEnd', winner: 0 }, S, true); await wait(1500);
if (!sfx.jingle || sfx.bgmId !== 37) fail('victory jingle: ' + sfx.bgmId);
const j = sfx.bgm, ctx = sfx.ctx; for (let x = 0; x < 40; x += 0.05) { ctx.currentTime = x; j.tick(); }
await wait(1500);
if (sfx.jingle || sfx.bgmId !== want || !sfx.bgm || sfx.bgm.activeIds.length !== sfx.bgm.trackIds.length) fail('battle theme did not continue with all tracks after the jingle: ' + sfx.bgmId);
// defeat jingle id
sfx.battleStart(S); sfx.battle({ type: 'battleEnd', winner: 1 }, S, false); await wait(1200);
if (sfx.bgmId !== 38) fail('defeat jingle: ' + sfx.bgmId);
// leaving the battle fades out and forgets; scene music resumes in the parent
sfx.battleEnd(0); if (sfx.bgm || sfx.want) fail('battleEnd leaves music');
sfx.scene('map', {}); sfx.stopBGM({ fade: 0 }); sfx.resumeScene(); await wait(1500);
if (sfx.bgmId !== 5) fail('resumeScene: ' + sfx.bgmId);
// mute / volume from another frame (storage)
store.set('conquest.sound', JSON.stringify({ ...sfx.settings, mute: true })); sfx.reloadSettings(); if (sfx.bgm || !sfx.muted) fail('mute from storage');
store.set('conquest.sound', JSON.stringify({ ...sfx.settings, mute: false, bgm: 0.3 })); sfx.reloadSettings(); await wait(1500);
if (sfx.muted || sfx.getVolume('bgm') !== 0.3 || sfx.bgmId !== 5) fail('unmute / volume from storage: ' + sfx.bgmId);
console.log(bad ? bad + ' FAILED' : 'ALL OK'); process.exit(bad ? 1 : 0);

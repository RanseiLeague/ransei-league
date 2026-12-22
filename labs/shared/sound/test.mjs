// Node checks for the game's sound layer (needs _out/sound from tools/sound.py): node labs/shared/sound/test.mjs
import fs from 'node:fs';
import { parseSwar, parseSbnk, parseSsar } from './sdat.js';
import { SoundEngine } from './engine.js';
import { battleCues, CUE_COUNT } from './cues.js';
const R = new URL('../../../_out/sound/', import.meta.url).pathname;
const cat = JSON.parse(fs.readFileSync(R + 'catalog.json', 'utf8'));
let bad = 0; const fail = (m) => { bad++; console.log('FAIL', m); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) fail(m); };
// parsers equal the Python catalog
for (const a of cat.wavearcs.slice(0, 80)) { const w = parseSwar(new Uint8Array(fs.readFileSync(R + a.path))); a.waves.forEach((x, i) => { if (x) { const y = w[i]; for (const k of ['off', 'type', 'loop', 'rate', 'loopStart', 'loopLen', 'samples', 'bytes']) if (x[k] !== y[k]) fail(`swar ${a.id}/${i} ${k}`); } else if (w[i]) fail('swar null ' + a.id); }); }
for (const b of cat.banks.slice(0, 120)) { const p = parseSbnk(new Uint8Array(fs.readFileSync(R + b.path))); eq(p.instruments, b.parsed, 'sbnk ' + b.id); eq(Object.fromEntries(Object.entries(p.usedWaves).map(([k, v]) => [k, v.sort((x, y) => x - y)])), b.usedWaves, 'used ' + b.id); }
for (const a of cat.seqarcs) { const p = parseSsar(new Uint8Array(fs.readFileSync(R + a.path))); if (p.dataOff !== a.dataOff || p.entries.length !== a.entries.length) fail('ssar ' + a.id); a.entries.forEach((e, i) => { if (p.entries[i].off !== e.off || p.entries[i].bank !== e.bank) fail('ssar entry'); }); }
// mock AudioContext
const calls = { src: 0, started: 0, const: 0, constStopped: 0 };
const param = () => ({ value: 0, setValueAtTime() {}, setValueCurveAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
const node = (x = {}) => ({ connect() {}, disconnect() {}, ...x });
class Ctx {
  constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = node(); this.sampleRate = 44100; }
  addEventListener() {} resume() { this.state = 'running'; return Promise.resolve(); } suspend() { this.state = 'suspended'; return Promise.resolve(); }
  createGain() { return node({ gain: param() }); } createDynamicsCompressor() { return node({ threshold: param(), ratio: param(), attack: param(), release: param() }); }
  createStereoPanner() { return node({ pan: param() }); } createOscillator() { return node({ frequency: param(), start() {}, stop() {} }); }
  createConstantSource() { calls.const++; return node({ offset: param(), start() {}, stop() { calls.constStopped++; } }); }
  createBuffer(c, n, r) { return { length: n, sampleRate: r, duration: n / r, copyToChannel() {} }; }
  createBufferSource() { calls.src++; return node({ playbackRate: param(), detune: param(), start() { calls.started++; }, stop() {} }); }
}
const store = new Map(), storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
const eng = new SoundEngine({ loader: async (p) => new Uint8Array(fs.readFileSync(R + p)), AudioContext: Ctx, storage });
if (await eng.play(3)) fail('plays before the unlock');
if (!(await eng.load())) fail('engine.json'); if (eng.doc.cues.length !== CUE_COUNT) fail('cues');
eng.unlock(); if (!eng.running) fail('not running after unlock');
let ok = 0, silent = [];
for (let c = 0; c < CUE_COUNT; c++) { eng.stopAll(); const before = calls.started; const r = await eng.play(c); if (r && calls.started > before) ok++; else silent.push(c); }
console.log('cues that start voices', ok, '/', CUE_COUNT, 'no voices:', silent.join(','));
eng.setMute(true); if (await eng.play(3)) fail('plays while muted'); eng.setMute(false);
eng.setVolume('sfx', 0.3); if (JSON.parse(store.get('conquest.sound')).sfx !== 0.3) fail('persist');
eng.stopAll(); if (calls.const !== calls.constStopped) fail(`const sources leak ${calls.const} vs ${calls.constStopped}`);
eq(battleCues({ type: 'damaged', hit: false }), [145], 'miss'); eq(battleCues({ type: 'statChange', direction: 'fell', atLimit: false }), [46], 'stat');
console.log(bad ? bad + ' FAILED' : 'ALL OK'); process.exit(bad ? 1 : 0);

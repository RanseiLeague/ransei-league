// Sound step 4 checks (effect sounds, Pokemon voices, throttle): node labs/shared/sound/voices_test.mjs   (needs _out/sound from tools/sound.py and _out/viewer/effects/effects.json; skips without them)
import fs from 'node:fs';
import { createSfx } from './boot.js';
import { effectSoundByte, fxCue, typeFxCue, battleCues, battleVoices, FX_CUE_BASE, CUE_COUNT } from './cues.js';
const R = new URL('../../../_out/sound/', import.meta.url).pathname, E = new URL('../../../_out/viewer/effects/effects.json', import.meta.url).pathname, W = new URL('../../../_out/data/decoded/Waza.json', import.meta.url).pathname;
if (!fs.existsSync(R + 'voices.json') || !fs.existsSync(E)) { console.log('no _out/sound/voices.json or effects.json: skipped'); process.exit(0); }
let bad = 0; const fail = (m) => { bad++; console.log('FAIL', m); }; const ok = (c, m) => { if (!c) fail(m); };
// pure tables
const we = JSON.parse(fs.readFileSync(E, 'utf8')).wazaEffect, wz = fs.existsSync(W) ? JSON.parse(fs.readFileSync(W, 'utf8')) : null;
ok(we.length === 255, 'wazaEffect has 255 keys');
ok(effectSoundByte(we, we[0][0]) === we[0][1], 'first key of effect 0'); ok(effectSoundByte(we, 99999) === 0xFF && effectSoundByte(null, 1) === 0xFF, 'unknown effect = 0xFF');
const first = new Map(); for (const [id, snd] of we) if (!first.has(id)) first.set(id, snd);
for (const [id, snd] of first) ok(effectSoundByte(we, id) === snd, 'first match semantics for effect ' + id);
let withSound = 0, outside = 0; for (const [, snd] of first) { const c = fxCue(snd); if (c >= 0) withSound++; else if (snd !== 0xFF) outside++; }
ok(fxCue(0xFF) === -1 && fxCue(0) === FX_CUE_BASE && fxCue(CUE_COUNT - FX_CUE_BASE) === -1 && fxCue(CUE_COUNT - FX_CUE_BASE - 1) === CUE_COUNT - 1, 'fxCue bounds');
console.log(`effects with a sound: ${withSound} of ${first.size} (${outside} sound bytes beyond the 179 cues)`); ok(withSound > 100, 'most effects have a sound');
if (wz) { let n = 0; for (let t = 0; t < 18; t++) if (typeFxCue(t, wz, we) >= 0) n++; ok(n >= 15, 'a type fallback sound for nearly every type: ' + n); ok(typeFxCue(0, wz, we) === typeFxCue(0, wz, we), 'memoised'); }
// mock AudioContext + engine
const calls = { started: 0 };
const param = () => ({ value: 0, setValueAtTime() {}, setValueCurveAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, linearRampToValueAtTime() {} });
const node = (x = {}) => ({ connect() {}, disconnect() {}, ...x });
class Ctx {
  constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = node(); this.sampleRate = 44100; }
  addEventListener() {} resume() { this.state = 'running'; return Promise.resolve(); } suspend() { this.state = 'suspended'; return Promise.resolve(); }
  createGain() { return node({ gain: param() }); } createDynamicsCompressor() { return node({ threshold: param(), ratio: param(), attack: param(), release: param(), knee: param() }); }
  createStereoPanner() { return node({ pan: param() }); } createOscillator() { return node({ frequency: param(), start() {}, stop() {} }); }
  createConstantSource() { return node({ offset: param(), start() {}, stop() {} }); } createBuffer(c, n, r) { return { length: n, sampleRate: r, duration: n / r, copyToChannel() {} }; }
  createBufferSource() { return node({ playbackRate: param(), detune: param(), start() { calls.started++; }, stop() {} }); }
}
const store = new Map(), storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
const sfx = createSfx({ loader: async (p) => new Uint8Array(fs.readFileSync(R + p)), AudioContext: Ctx, storage });
await sfx.load(); sfx.unlock();
ok(await sfx.loadVoices(), 'voices.json loads'); ok(sfx.voiceDoc.table.length === 200 && new Set(sfx.voiceDoc.table).size === 200, 'voice table is a permutation');
// every species record has a voice that starts voices; one voice at a time
let started = 0;
for (let r = 0; r < 200; r++) { const b = calls.started; const res = await sfx.playVoice(r); if (res && calls.started > b) started++; else fail('voice ' + r + ' did not start'); ok([...sfx.playing.keys()].filter((k) => k === 'voice').length <= 1, 'one voice at a time'); }
console.log('voices that start:', started, '/ 200');
await sfx.playVoice(5); const n1 = sfx.playing.size; await sfx.playVoice(6); ok(sfx.playing.size === n1, 'a new voice replaces the previous one');
ok(!(await sfx.playVoice(-1)) && !(await sfx.playVoice(300)), 'bad record ignored'); sfx.cry('x'); sfx.cry({}); sfx.cry({ index: 999 });
sfx.setMute(true); ok(!(await sfx.playVoice(3)), 'muted voice'); sfx.setMute(false);
// effect sound + throttle: same cue twice = one sound (the ROM stops the same cue first), cue 0x22 + byte
sfx.stopAll();
const id = [...first.keys()].find((k) => fxCue(first.get(k)) >= 0), cue = sfx.effect(id, we); ok(cue === fxCue(first.get(id)), 'effect() returns the cue');
await new Promise((r) => setTimeout(r, 30)); sfx.effect(id, we); await new Promise((r) => setTimeout(r, 30)); ok([...sfx.playing.keys()].filter((k) => k === cue).length === 1, 'same cue retrigger replaces');
ok(sfx.effect(99999, we) === -1, 'unknown effect plays nothing');
// battle events: voices + placeholder hit suppression
const S = { units: [{ id: 1, species: 4, hp: 10 }, { id: 2, species: 5, hp: 10 }] }; sfx.speciesRecord = (sp) => sp; sfx.stopAll();
ok(JSON.stringify(battleVoices({ type: 'ko', unit: 1 })) === '[{"unit":1,"why":"faint"}]', 'ko voice'); ok(battleVoices({ type: 'damaged' }).length === 0, 'no voice for damage');
const st = {}; ok(battleCues({ type: 'damaged', hit: true, effectiveness: 100 }, st)[0] === 53, 'hit placeholder without an effect sound'); st.recentFx = true; ok(battleCues({ type: 'damaged', hit: true, effectiveness: 100 }, st).length === 0, 'hit placeholder suppressed after an effect sound'); ok(battleCues({ type: 'damaged', hit: false }, st)[0] === 145, 'miss kept');
let b = calls.started; sfx.battle({ type: 'ko', unit: 1 }, S); await new Promise((r) => setTimeout(r, 120)); ok(calls.started > b && sfx.playing.has('voice'), 'ko starts a voice and the fall cue');
sfx.stopAll(); b = calls.started; sfx.battle({ type: 'attacked', unit: 2, dir: 0, move: 1 }, S); await new Promise((r) => setTimeout(r, 120)); const after1 = calls.started; ok(after1 > b, 'attack starts a voice');
sfx.battle({ type: 'attacked', unit: 2, dir: 0, move: 1 }, S); await new Promise((r) => setTimeout(r, 120)); ok(calls.started === after1, 'attack voices are throttled (700 ms)');
sfx.stopAll(); process.exitCode = bad ? 1 : 0; console.log(bad ? bad + ' FAILED' : 'ALL OK'); setTimeout(() => process.exit(bad ? 1 : 0), 50);

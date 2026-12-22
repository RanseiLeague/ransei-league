// Node checks for the BGM layer (needs _out/sound with bgm.json: tools/sound.py): node labs/shared/sound/bgm_test.mjs
import fs from 'node:fs';
import { SoundEngine } from './engine.js';
import { compile } from './sseq.js';
const R = new URL('../../../_out/sound/', import.meta.url).pathname;
const cat = JSON.parse(fs.readFileSync(R + 'catalog.json', 'utf8'));
let bad = 0; const fail = (m) => { bad++; console.log('FAIL', m); };
// 1. loop detection in sseq.js equals the Python catalog (tools/sound.py parse_sseq) for every sequence
let loops = 0;
for (const s of cat.sequences) {
  const f = new Uint8Array(fs.readFileSync(R + s.path)), data = f.subarray(f[0x18] | f[0x19] << 8 | f[0x1A] << 16);
  const c = compile(data, { detectLoop: true, maxTick: 48 * 60 * 15 });
  if (!!c.loop !== !!s.loop) fail(`seq ${s.id}: loop ${!!c.loop} vs catalog ${!!s.loop}`);
  else if (c.loop) { loops++; if (c.loop.ts !== s.loop.tickStart || c.loop.te !== s.loop.tickEnd) fail(`seq ${s.id}: loop ${c.loop.ts}..${c.loop.te} vs ${s.loop.tickStart}..${s.loop.tickEnd}`); }
}
console.log('sequences with a loop equal to the catalog:', loops);
// 2. engine with a mock AudioContext and a fake clock
const st = { src: 0, started: 0, layerSet: [] };
const param = () => ({ value: 0, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; }, setValueCurveAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
const node = (x = {}) => ({ connect() {}, disconnect() {}, ...x });
class Ctx {
  constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = node(); this.sampleRate = 44100; }
  addEventListener() {} resume() { this.state = 'running'; return Promise.resolve(); } suspend() { this.state = 'suspended'; return Promise.resolve(); }
  createGain() { return node({ gain: param() }); } createDynamicsCompressor() { return node({ threshold: param(), ratio: param(), attack: param(), release: param() }); }
  createStereoPanner() { return node({ pan: param() }); } createOscillator() { return node({ frequency: param(), start() {}, stop() {} }); }
  createConstantSource() { return node({ offset: param(), start() {}, stop() {} }); }
  createBuffer(c, n, r) { return { length: n, sampleRate: r, duration: n / r, copyToChannel() {} }; }
  createBufferSource() { st.src++; return node({ playbackRate: param(), detune: param(), start() { st.started++; }, stop() {} }); }
}
const lcg = (s) => () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
const store = new Map(), storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
const eng = new SoundEngine({ loader: async (p) => new Uint8Array(fs.readFileSync(R + p)), AudioContext: Ctx, storage, rng: lcg(3), bgmTimer: false });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (await eng.playBGM(12)) fail('plays before the unlock');
if (eng.want?.id !== 12) fail('the wanted BGM is remembered before the unlock');
eng.unlock(); await wait(1200);   // unlock starts the wanted BGM (id 12 = BATTLE_NORMAL)
if (eng.bgmId !== 12 || !eng.bgm) fail('wanted BGM did not start on unlock');
const pl = eng.bgm, ctx = eng.ctx;
const stepTo = (t) => { for (let x = ctx.currentTime; x < t; x += 0.05) { ctx.currentTime = x; pl.tick(); } ctx.currentTime = t; pl.tick(); };
if (eng.bgmSeq(12) !== 8 || eng.bgmSeq(37) !== 32 || eng.bgmSeq(43) !== 0 || eng.bgmSeq(3) !== -1) fail('id table');
if (!pl.layered || pl.activeIds.length !== 1) fail('dynamic: starts with one track, has ' + pl.activeIds);
let before = st.started; stepTo(5); const n5 = st.started - before; if (n5 < 20) fail('few voices in 5 s: ' + n5);
const ids = pl.trackIds; if (ids.length < 8) fail('tracks ' + ids.length);
// the layered scheduler adds tracks and eventually plays them all; a full loop passes (loop 186 s music, jump after the loop point)
let maxActive = 1, minActive = 99, changes = 0, last = pl.activeIds.join();
for (let t = 5; t <= 400; t += 0.5) { stepTo(t); const a = pl.activeIds; maxActive = Math.max(maxActive, a.length); if (t > 150) minActive = Math.min(minActive, a.length); if (a.join() !== last) { changes++; last = a.join(); } if (!a.length) fail('silent at ' + t); }
if (maxActive !== ids.length) fail(`never all tracks (${maxActive}/${ids.length})`);
if (minActive < 2) fail('below 2 tracks late in the song: ' + minActive);
if (pl.pass < 1) fail('did not loop in 400 s (pass ' + pl.pass + ')');
console.log(`BGM 12: ${ids.length} tracks, foundation ${pl.picked.foundation}, ${changes} layer changes in 400 s, ${pl.pass} loop passes`);
// same id again: no restart; a different id replaces it
if (await eng.playBGM(12) !== true || eng.bgm !== pl) fail('same id restarted');
// 3. jingle interrupts and resumes the previous BGM from its start
const t0 = ctx.currentTime;
if (!(await eng.playJingle(39))) fail('evolution jingle did not start');
const jp = eng.bgm; if (!eng.jingle || jp === pl || !pl.stopped) fail('jingle state');
if (jp.layered) fail('jingle must play all tracks');
for (let x = t0; x < t0 + 12; x += 0.05) { ctx.currentTime = x; jp.tick(); }
await wait(1200);
if (eng.jingle || eng.bgmId !== 12 || eng.bgm === pl || !eng.bgm || eng.bgm.pass !== 0) fail('previous BGM did not resume after the jingle: ' + eng.bgmId);
// 4. mute stops it and unmute restarts the wanted BGM; dynamic off = every track
eng.setMute(true); if (eng.bgm) fail('mute leaves a player');
eng.setMute(false); await wait(1200); if (!eng.bgm || eng.bgmId !== 12) fail('unmute did not restart');
eng.setDynamic(false); if (eng.bgm.layered || eng.bgm.activeIds.length !== eng.bgm.trackIds.length) fail('dynamic off = all tracks');
eng.setDynamic(true); if (!eng.bgm.layered) fail('dynamic on again');
if (JSON.parse(store.get('conquest.sound')).dynamic !== true) fail('dynamic persisted');
// 5. battle coupling and victory
eng.bgm.setFraction(0.2); if (eng.bgm.activeIds.length > 3) fail('fraction caps the tracks');
eng.bgmVictory(); if (eng.bgm.activeIds.length !== eng.bgm.trackIds.length) fail('victory = all tracks');
// 6. stream ids and bad ids
if (await eng.playBGM(1)) fail('stream slot must not play yet'); 
eng.stopBGM({ fade: 0 }); if (eng.bgm || eng.want) fail('stopBGM');
// 7. every BGM id 5..43 prepares (loop for the 31 BGMs, none for the jingles) and plays voices
let ok = 0; eng.setDynamic(false);   // every track plays: checks that each song decodes and starts voices (a layered start may be sparse for 8 s)
for (let id = 5; id <= 43; id++) {
  const p = await eng.preparedBgm(id), jing = id >= 37 && id <= 42;
  if (!!p.comp.loop === jing) fail(`id ${id}: loop ${!!p.comp.loop}`);
  const b0 = st.started; const sp = id >= 37 && id <= 42 ? await eng.playJingle(id, { resume: false }) : await eng.playBGM(id, { fade: 0 });
  const pp = eng.bgm; if (!sp || !pp) { fail('id ' + id + ' did not start'); continue; }
  const c0 = ctx.currentTime; for (let x = c0; x < c0 + 8; x += 0.05) { ctx.currentTime = x; pp.tick(); }
  if (st.started - b0 < 5) fail(`id ${id}: no voices`); else ok++;
  eng.stopBGM({ fade: 0 });
}
console.log('BGM ids that start voices:', ok, '/ 39');
console.log(bad ? bad + ' FAILED' : 'ALL OK'); process.exit(bad ? 1 : 0);

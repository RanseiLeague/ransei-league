// SoundEngine: the game's sound layer (SFX; BGM = step 2). Plays the ROM's own SFX sequences through the shared decoder / sequencer / synth
// (labs/shared/sound/): PlaySE(cue) with the 179-entry cue table in the pack (`sound/engine.json`, builder/src/sound.ts), master / SFX / BGM buses, a soft limiter, mute.
// No sound code lives in core/: callers (labs/shared/sound/boot.js) subscribe to the battle events and the UI.
// Browsers keep an AudioContext suspended until a user gesture: nothing is created or played before `unlock()` (called from the first tap / key / click).
import { parseSwar, parseSbnk, parseSsar } from './sdat.js';
import { decodeWave } from './decode.js';
import { compile } from './sseq.js';
import { SeqSynth, mkBuf } from './synth.js';
import { CUE_COUNT, UI_CUES, effectSoundByte, fxCue, typeFxCue } from './cues.js';
import { BgmPlayer } from './bgm.js';
import { isSilentRun, announceSilent } from './mute.js';

export const DEFAULTS = { master: 0.6, sfx: 0.8, bgm: 0.7, mute: false, dynamic: true };   // dynamic = layered music (layers.js); false = the ROM's full arrangement   // modest by default (linear gains)
const SFX_MAX_SECONDS = 8;      // looping ambience cues (rain, wind: 156..160, 167, 171, 173, 176) are cut after this: loop scheduling arrives with the BGM sequencer (step 2)
const MAX_CUES = 24;            // simultaneous cues; the oldest is stopped (the DS has 16 channels, 8 for system SE)
const MAX_LATE_MS = 700;        // a cue whose banks were still loading when it should have started is dropped when it would arrive later than this
const BGM_COUNT = 44, BGM_CACHE = 4, JINGLE_IDS = new Set([37, 38, 39, 40, 41, 42]);   // PlayBGM id range < 0x2C; 0x25..0x2A = jingles
const pad4 = (n) => String(n).padStart(4, '0');

function safeStorage() { try { const s = globalThis.localStorage; s.getItem('x'); return s; } catch { return null; } }

export class SoundEngine {
  /**
   * opts.loader(path) -> Promise<Uint8Array | null>: reads a pack file relative to the sound root ('engine.json', 'raw/seqarc/0000.ssar'); null / throw = missing.
   * opts.AudioContext: constructor (default: the global one); opts.storage: localStorage-like (default: localStorage, tolerating its absence); opts.storageKey.
   */
  constructor(opts = {}) {
    this.loader = opts.loader; this.AC = opts.AudioContext ?? globalThis.AudioContext ?? globalThis.webkitAudioContext;
    this.storage = opts.storage === undefined ? safeStorage() : opts.storage; this.storageKey = opts.storageKey ?? 'conquest.sound';
    this.silent = opts.silent ?? isSilentRun();   // automated / `?mute=1` run: the context is created and everything runs, but nothing is connected to the speakers and the master gain stays 0 (mute.js)
    if (this.silent && opts.silent === undefined) announceSilent();
    this.settings = { ...DEFAULTS };
    try { const s = JSON.parse(this.storage?.getItem(this.storageKey) ?? 'null'); if (s) for (const k of Object.keys(DEFAULTS)) if (k in s && typeof s[k] === typeof DEFAULTS[k]) this.settings[k] = s[k]; } catch { /* corrupt: defaults */ }
    this.rng = opts.rng ?? Math.random; this.layerCfg = opts.layerCfg; this.bgmTimer = opts.bgmTimer; this.bgmCache = new Map(); this.bgmTok = 0; this.want = null; this.bgm = null; this._bgmId = null; this.jingle = false;
    this.ctx = null; this.doc = null; this.docTried = null; this.files = new Map(); this.banks = new Map(); this.cueCache = new Map(); this.playing = new Map(); this.listeners = new Set(); this.seq = 0;
    this.stats = { played: 0, dropped: 0, prepared: 0 };
  }

  // ---- state / settings ----
  get unlocked() { return !!this.ctx; }
  get running() { return !!this.ctx && this.ctx.state === 'running'; }
  /** Settings changed: persisted, buses updated, listeners (settings screens) called. */
  _changed() { this._applyGains(); try { this.storage?.setItem(this.storageKey, JSON.stringify(this.settings)); } catch { /* private mode */ } for (const f of this.listeners) { try { f(this.settings); } catch { /* ignore */ } } }
  /** Re-read the settings from storage (another frame changed them). */
  reloadSettings() {
    try { const s = JSON.parse(this.storage?.getItem(this.storageKey) ?? 'null'); if (!s) return; const was = this.settings.mute; for (const k of Object.keys(DEFAULTS)) if (k in s && typeof s[k] === typeof DEFAULTS[k]) this.settings[k] = s[k];
      this._applyGains(); this.bgm?.setDynamic(this.settings.dynamic); if (this.settings.mute && !was) { this.stopAll(); this._stopBgm(0.05); } else if (!this.settings.mute && was) this._startWanted();
      for (const f of this.listeners) { try { f(this.settings); } catch { /* ignore */ } } } catch { /* corrupt */ }
  }
  /** Runtime self-check (window.__soundStatus()): why is it silent? */
  status() {
    const b = this.bgm, g = (n) => { try { return n?.gain?.value; } catch { return undefined; } };
    return { pack: !!this.doc, bgmPack: !!this.bgmDoc, context: this.ctx ? this.ctx.state : 'none (no gesture yet)', unlocked: this.unlocked, running: this.running, muted: this.muted, settings: { ...this.settings },
      gains: this.ctx ? { master: g(this.master), sfx: g(this.sfxBus), bgm: g(this.bgmBus) } : null, bgmId: this.bgmId, seq: b?.seqNo ?? null, jingle: this.jingle, wanted: this.want ? { ...this.want } : null,
      tracks: b && !b.stopped ? { total: b.picked?.ids?.length ?? null, active: b.activeIds ? [...b.activeIds] : null } : null, stats: { ...this.stats }, frame: typeof window !== 'undefined' && window.parent !== window ? 'iframe' : 'top' };
  }
  onChange(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  /** kind: 'master' | 'sfx' | 'bgm', v 0..1. */
  setVolume(kind, v) { if (!(kind in DEFAULTS) || kind === 'mute' || kind === 'dynamic') return; this.settings[kind] = Math.max(0, Math.min(1, +v || 0)); this._changed(); }
  getVolume(kind) { return this.settings[kind]; }
  setMute(m) { this.settings.mute = !!m; if (m) { this.stopAll(); this._stopBgm(0.05); } this._changed(); if (!m) this._startWanted(); }
  /** Dynamic music on / off (Settings switch 'Dynamic music'). */
  setDynamic(on) { this.settings.dynamic = !!on; this._changed(); this.bgm?.setDynamic(!!on); }
  get dynamic() { return this.settings.dynamic; }
  get muted() { return this.settings.mute; }
  _applyGains() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, s = this.settings, set = (g, v) => { try { g.gain.cancelScheduledValues?.(t); g.gain.setTargetAtTime ? g.gain.setTargetAtTime(v, t, 0.02) : (g.gain.value = v); } catch { g.gain.value = v; } };
    set(this.master, s.mute || this.silent ? 0 : s.master); set(this.sfxBus, s.sfx); set(this.bgmBus, s.bgm);
  }

  // ---- context: created on the first user gesture ----
  /** Create / resume the AudioContext. MUST run inside a user gesture (tap, key, click). Safe to call again (resumes after an interruption). Returns true when a context exists. */
  unlock() {
    if (!this.AC) return false;
    if (!this.ctx) {
      let ctx;
      try { ctx = new this.AC({ latencyHint: 'interactive' }); } catch { try { ctx = new this.AC(); } catch { return false; } }
      this.ctx = ctx;
      this.master = ctx.createGain(); this.sfxBus = ctx.createGain(); this.bgmBus = ctx.createGain();
      this.limiter = ctx.createDynamicsCompressor();   // soft limiter on the master bus (the lab's settings)
      for (const [k, v] of [['threshold', -10], ['ratio', 6], ['attack', 0.003], ['release', 0.2]]) { try { this.limiter[k].value = v; } catch { /* mock */ } }
      this.sfxBus.connect(this.master); this.bgmBus.connect(this.master); this.master.connect(this.limiter); if (!this.silent) this.limiter.connect(ctx.destination);
      this._applyGains();
      ctx.addEventListener?.('statechange', () => this.onState?.(ctx.state));
    }
    // iOS: a silent buffer started inside the gesture really unlocks output (and routes it past the mute switch policy of the page)
    if (!this.silent) try { const b = this.ctx.createBuffer(1, 1, 22050), s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.ctx.destination); s.start(0); } catch { /* ignore */ }
    try { const p = this.ctx.resume?.(); p?.catch?.(() => {}); } catch { /* ignore */ }
    this.warm();
    this._startWanted();
    return true;
  }
  /** Tab hidden: suspend (saves CPU / battery; BGM pauses with it); visible: resume. */
  setHidden(hidden) { if (!this.ctx) return; try { (hidden ? this.ctx.suspend() : this.ctx.resume())?.catch?.(() => {}); } catch { /* ignore */ } }

  // ---- pack access ----
  async file(path) {
    let p = this.files.get(path);
    if (!p) { p = Promise.resolve().then(() => this.loader(path)).then((b) => { if (!b) throw new Error('missing ' + path); return b instanceof Uint8Array ? b : new Uint8Array(b); }); this.files.set(path, p); p.catch(() => this.files.delete(path)); }
    return p;
  }
  /** Load the cue table. Returns false when the pack has no sound (older pack: rebuild) so callers silently stay mute. */
  async load() {
    if (this.doc) return true;
    if (!this.docTried) this.docTried = this.file('engine.json').then((b) => { const d = JSON.parse(new TextDecoder().decode(b)); if (d.cues?.length !== CUE_COUNT) throw new Error('bad cue table'); this.doc = d; return true; }).catch(() => false);
    return this.docTried;
  }
  async bank(id) {
    let p = this.banks.get(id);
    if (!p) p = this.banks.set(id, this._loadBank(id).catch((e) => { this.banks.delete(id); throw e; })).get(id);
    return p;
  }
  async _loadBank(id) {
    const arcs = this.doc.banks[String(id)];
    if (!arcs) throw new Error('no bank ' + id);
    const bk = parseSbnk(await this.file(`raw/bank/${pad4(id)}.sbnk`)), waves = new Map();
    const archives = new Map();
    for (const [slot, list] of Object.entries(bk.usedWaves)) {
      const arc = arcs[+slot];
      if (arc === 0xFFFF || arc == null || !this.doc.wavearc.includes(arc)) continue;
      let a = archives.get(arc);
      if (!a) { const u8 = await this.file(`raw/wavearc/${pad4(arc)}.swar`); a = { u8, waves: parseSwar(u8) }; archives.set(arc, a); }
      for (const i of list) {
        const w = a.waves[i]; if (!w) continue;
        const d = decodeWave(a.u8, w), bi = mkBuf(d.data, d.rate, this.ctx);
        waves.set(slot + ':' + i, { ...bi, loop: d.loop, ls: d.loopStart / d.rate, le: d.loopEnd / d.rate, info: w });
      }
    }
    return { instruments: bk.instruments, waves };
  }
  /** Compiled sequence + bank of a cue (cached). */
  async prepared(cue) {
    let p = this.cueCache.get(cue);
    if (!p) {
      p = (async () => {
        if (!(await this.load())) throw new Error('no sound pack');
        const [ssar, , idx] = this.doc.cues[cue];
        return this._compileSsar(ssar, idx, SFX_MAX_SECONDS);
      })();
      this.cueCache.set(cue, p); p.catch(() => this.cueCache.delete(cue));
    }
    return p;
  }
  async _compileSsar(ssar, idx, maxSeconds) {
    const f = await this.file(`raw/seqarc/${pad4(ssar)}.ssar`), a = parseSsar(f), e = a.entries[idx];
    if (!e) throw new Error('missing entry');
    const comp = compile(f.subarray(a.dataOff), { maxTick: 48 * maxSeconds, start: e.off }), bank = await this.bank(e.bank);
    this.stats.prepared++;
    return { comp, bank, vol: e.vol, seconds: Math.min(maxSeconds, comp.seconds) };
  }
  _preparedSsar(key, ssar, idx, maxSeconds) {
    let p = this.cueCache.get(key);
    if (!p) { p = this._compileSsar(ssar, idx, maxSeconds); this.cueCache.set(key, p); p.catch(() => this.cueCache.delete(key)); }
    return p;
  }
  /** Decode the most used cues in the background after the unlock so the first play has no delay. */
  warm(list = [3, 1, 2, 10, 4, 8, 5, 6, 145, 147, 52, 53, 54, 45, 46, 36, 35, 7, 27]) {
    if (this._warming || !this.ctx) return; this._warming = true;
    (async () => { for (const c of list) { try { await this.prepared(c); } catch { /* missing pack: stay silent */ break; } await new Promise((r) => setTimeout(r, 0)); } })();
  }

  // ---- SFX ----
  /** PlaySE(cue, volume 0..127): like the ROM's PlaySE it first stops the same cue. Resolves true when it was started. Before the unlock / when muted it does nothing. */
  async play(cue, { volume = 127 } = {}) {
    if (!this.ctx || this.settings.mute || !(cue >= 0 && cue < CUE_COUNT)) return false;
    const t0 = Date.now();
    let p; try { p = await this.prepared(cue); } catch { this.stats.dropped++; return false; }
    if (this.settings.mute || !this.ctx || Date.now() - t0 > MAX_LATE_MS) { this.stats.dropped++; return false; }
    this.stop(cue);
    return this._start(cue, p, volume);
  }
  /** Start a prepared sequence under `key` on the SFX bus (the oldest sound is stopped beyond MAX_CUES). */
  _start(cue, p, volume) {
    while (this.playing.size >= MAX_CUES) this.stop(this.playing.keys().next().value);
    const ctx = this.ctx, when = ctx.currentTime + 0.02, id = ++this.seq;
    const syn = new SeqSynth(ctx, this.sfxBus, p.bank, Math.round(p.vol * Math.max(0, Math.min(127, volume)) / 127));
    for (const e of p.comp.events) { if (e.t > SFX_MAX_SECONDS) break; syn.handle(e, when + e.t); }
    const timer = setTimeout(() => { if (this.playing.get(cue)?.id === id) this.playing.delete(cue); try { syn.stopAll(); } catch { /* ignore */ } }, (p.seconds + 1.5) * 1000);
    this.playing.set(cue, { id, syn, timer, when });
    this.stats.played++;
    return true;
  }
  // ---- effect sounds and Pokemon voices (sound step 4) ----
  /** An effect spawn (ROM: every effect plays PlaySE(0x22 + its WazaEffect sound byte) as it starts). `we` = effects.json `wazaEffect`. Returns the cue or -1. */
  effect(effectId, we) { const c = fxCue(effectSoundByte(we, effectId)); if (c < 0) return -1; this.fxAt = Date.now(); this.fire(c); return c; }
  /** Impact sound of a move without a ROM scene (typed placeholder effect): see typeFxCue. */
  typeEffect(type, wz, we) { const c = typeFxCue(type, wz, we); if (c < 0) return -1; this.fxAt = Date.now(); this.fire(c); return c; }
  /** Pack voice table (null: older pack without voices; rebuild). */
  async loadVoices() {
    if (this.voiceDoc) return true;
    if (!this.voiceTried) this.voiceTried = (async () => {
      if (!(await this.load())) return false;
      const d = JSON.parse(new TextDecoder().decode(await this.file('voices.json')));
      if (!Array.isArray(d.table) || d.table.length !== 200) throw new Error('bad voice table');
      Object.assign(this.doc.banks, d.banks); this.doc.wavearc = [...new Set([...this.doc.wavearc, ...d.wavearc])];
      this.voiceDoc = d; return true;
    })().catch(() => false);
    return this.voiceTried;
  }
  async preparedVoice(record) {
    if (!(await this.loadVoices())) throw new Error('no voice pack');
    const o = this.voiceDoc.table[record]; if (o === undefined) throw new Error('no voice for species record ' + record);
    const ssar = this.voiceDoc.first + o;
    return this._preparedSsar('v' + ssar, ssar, 0, 2.5);
  }
  /** PlayVoice(species record, volume) [C]: SSAR 0x3D + table[record], entry 0, volume <= 0x7F; it stops the previous voice (one voice at a time). Resolves true when started. */
  async playVoice(record, { volume = 127 } = {}) {
    if (!this.ctx || this.settings.mute || !(record >= 0)) return false;
    const t0 = Date.now(); let p; try { p = await this.preparedVoice(record); } catch { this.stats.dropped++; return false; }
    if (this.settings.mute || !this.ctx || Date.now() - t0 > MAX_LATE_MS) { this.stats.dropped++; return false; }
    this.stop('voice'); return this._start('voice', p, volume);
  }
  /** Voice of a species record or a species object ({ index } = Pokemon.dat record, as D.species in the single-player pages); anything else is ignored. Never throws. */
  cry(x, opts) { const r = typeof x === 'number' ? x : x && typeof x === 'object' && Number.isInteger(x.index) ? x.index : -1; if (r >= 0 && r < 200) this.playVoice(r, opts).catch(() => {}); }
  /** Fire and forget for event handlers (never throws, never awaits). */
  fire(cue, opts) { this.play(cue, opts).catch(() => {}); }
  /** A UI action by name (UI_CUES). */
  ui(name) { const c = UI_CUES[name]; if (c !== undefined) this.fire(c); }
  stop(cue) { const c = this.playing.get(cue); if (!c) return; this.playing.delete(cue); clearTimeout(c.timer); try { c.syn.stopAll(); } catch { /* ignore */ } }
  stopAll() { for (const c of [...this.playing.keys()]) this.stop(c); }
  // ---- BGM ----
  // BGM ids are the ROM's own (PlayBGM): the id table in the pack (sound/bgm.json) names the SSEQ; ids 0..4 are stream slots (not packed yet: false),
  // 37..42 are jingles (win, lose, Pokemon evolution, warrior evolution, game over, evolution scene; they start without a fade and play once).
  get bgmId() { return this._bgmId ?? null; }
  get bgmPlayer() { return this.bgm ?? null; }
  /** Pack BGM table (null when the pack has no BGM: an older pack, rebuild). */
  async loadBgm() {
    if (this.bgmDoc) return true;
    if (!this.bgmTried) this.bgmTried = (async () => {
      if (!(await this.load())) return false;
      const d = JSON.parse(new TextDecoder().decode(await this.file('bgm.json')));
      if (!Array.isArray(d.ids) || d.ids.length !== BGM_COUNT) throw new Error('bad bgm table');
      Object.assign(this.doc.banks, d.banks); this.doc.wavearc = [...new Set([...this.doc.wavearc, ...d.wavearc])];
      this.bgmDoc = d; this.bgmBanks = new Set(Object.keys(d.banks).map(Number)); return true;
    })().catch(() => false);
    return this.bgmTried;
  }
  /** Sequence number of a BGM id (-1 = a stream slot / unknown). */
  bgmSeq(id) { return this.bgmDoc?.ids?.[id] ?? -1; }
  async preparedBgm(id) {
    if (!(await this.loadBgm())) throw new Error('no bgm pack');
    const q = this.bgmSeq(id); if (q < 0) throw new Error('stream / unknown BGM id');
    let p = this.bgmCache.get(q);
    if (!p) {
      p = (async () => {
        const f = await this.file(`raw/seq/${pad4(q)}.sseq`), data = f.subarray((f[0x18] | f[0x19] << 8 | f[0x1A] << 16 | f[0x1B] << 24) >>> 0);
        const comp = compile(data, { detectLoop: true, maxTick: 48 * 60 * 15 }), info = this.bgmDoc.seqs[String(q)];
        const bank = await this.bank(info.bank);
        this.stats.prepared++;
        return { comp, bank, vol: info.vol, bankId: info.bank, seq: q };
      })();
      this.bgmCache.set(q, p); p.catch(() => this.bgmCache.delete(q));
    } else { this.bgmCache.delete(q); this.bgmCache.set(q, p); }   // most recently used last
    const r = await p;
    const playing = this.bgm?.seqNo;
    for (const k of [...this.bgmCache.keys()]) {   // keep the last few songs; the decoded waves of older ones are dropped (a song's samples are 1.5-3 MB as floats)
      if (this.bgmCache.size <= BGM_CACHE) break;
      if (k === q || k === playing) continue;
      this.bgmCache.delete(k); this.banks.delete(this.bgmDoc.seqs[String(k)].bank);
    }
    return r;
  }
  /** PlayBGM(id): the same id again does nothing (like the ROM); otherwise the old track fades out and the new one fades in. Before the first gesture / while muted it is only remembered and starts on unlock / unmute. */
  async playBGM(id, { volume = 127, fade = 0.35, fraction = null } = {}) {
    if (JINGLE_IDS.has(id)) return this.playJingle(id, { volume });
    this.want = { id, volume, fraction };
    if (!this.ctx || this.settings.mute) return false;
    return this._startBgm(id, volume, fade, fraction);
  }
  async _startBgm(id, volume, fade, frac = null) {
    if (this._bgmId === id && this.bgm && !this.bgm.stopped && !this.jingle) return true;
    const tok = ++this.bgmTok;
    let p; try { p = await this.preparedBgm(id); } catch { this.stats.dropped++; return false; }
    if (tok !== this.bgmTok || !this.ctx || this.settings.mute) return false;
    this._frac = null; this.bgm?.stop(fade);
    const pl = new BgmPlayer(this.ctx, this.bgmBus, p.bank, p.comp, { vol: Math.round(p.vol * Math.max(0, Math.min(127, volume)) / 127), fadeIn: fade, dynamic: this.settings.dynamic, rng: this.rng, cfg: this.layerCfg, timer: this.bgmTimer });
    pl.seqNo = p.seq; this.bgm = pl; this._bgmId = id; this.jingle = false;
    pl.start(); if (frac != null) this.setBattleFraction(frac);
    if (this.want?.id === id && this.want.all) pl.setAll();
    this.onBgm?.(id, pl);
    return true;
  }
  /** A jingle (ids 37..42): the current BGM fades out (10 frames), the jingle plays once with every track; with `resume` the previous BGM then starts again from its beginning (the ROM's evolution
   *  jingle does this:), without it the music stays silent until the next scene sets one (win / lose). Resolves true when it was started. */
  async playJingle(id, { volume = 127, resume = true } = {}) {
    const back = resume ? (this.want ?? (this._bgmId != null && !this.jingle ? { id: this._bgmId, volume } : null)) : null;
    if (!resume) this.want = null;
    if (!this.ctx || this.settings.mute) return false;
    const tok = ++this.bgmTok;
    let p; try { p = await this.preparedBgm(id); } catch { this.stats.dropped++; return false; }
    if (tok !== this.bgmTok || !this.ctx || this.settings.mute) return false;
    this.bgm?.stop(10 / 60);
    const pl = new BgmPlayer(this.ctx, this.bgmBus, p.bank, p.comp, {
      vol: Math.round(p.vol * Math.max(0, Math.min(127, volume)) / 127), loop: false, dynamic: false, timer: this.bgmTimer,
      onEnd: () => { if (this.bgm !== pl) return; this.bgm = null; this._bgmId = null; this.jingle = false; this.onBgm?.(null, null); if (back && !this.settings.mute && this.want?.id === back.id) this._startBgm(back.id, back.volume ?? 127, 0.05, back.fraction ?? null); },
    });
    pl.seqNo = p.seq; this.bgm = pl; this._bgmId = id; this.jingle = true;
    pl.start(); this.onBgm?.(id, pl);
    return true;
  }
  /** StopBGM: fade out and forget (nothing restarts it). */
  stopBGM({ fade = 0.5 } = {}) { this.want = null; this.bgmTok++; this._stopBgm(fade); return true; }
  _stopBgm(fade) { const b = this.bgm; this.bgm = null; this._bgmId = null; this.jingle = false; if (b) { b.stop(fade); this.onBgm?.(null, null); } }
  _startWanted() { if (this.want && this.ctx && !this.settings.mute && !this.bgm) this._startBgm(this.want.id, this.want.volume ?? 127, 0.3, this.want.fraction ?? null); }
  /** Battle coupling of the layering: fraction of Pokemon still standing on both sides (0..1). */
  setBattleFraction(f) { this._frac = f; this.bgm?.setFraction(f); }
  /** Victory / result: every track plays and stays on. */
  bgmVictory() { if (this.want) this.want.all = true; this.bgm?.setAll(); }
  /** BGM id of a battle: Map.dat record `rec` (Setup.battleConfig) -> pack table `battle` (the record's override, else the kingdom's theme 12 + kingdom). Unknown record = BATTLE_NORMAL (12). */
  battleBgmId(rec) { return this.bgmDoc?.battle?.[rec] ?? 12; }
  fireBGM(id, opts) { this.playBGM(id, opts).catch(() => {}); }
}

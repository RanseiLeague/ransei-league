// WebAudio synth shared by the Sound Lab and the game's SoundEngine (labs/shared/sound/engine.js): plays compiled SSEQ events through SBNK instruments and SWAR waves.
// A model of the DS sound driver, not a bit-exact one (see "What is missing" in index.html): the ADSR follows the SDK attack / fall
// rate tables stepped at 192 Hz; volume is a square law; PSG / noise channels are plain pulse / noise buffers.

const STEP = 1 / 192;                      // envelope update rate
const LUT = [0x00, 0x01, 0x05, 0x0E, 0x1A, 0x26, 0x33, 0x3F, 0x49, 0x54, 0x5C, 0x64, 0x6D, 0x74, 0x7B, 0x7F, 0x84, 0x89, 0x8F];
const cnvAttack = (a) => a >= 0x6D ? LUT[0x7F - Math.min(127, a)] : 0xFF - a;
const cnvFall = (f) => f >= 0x7F ? 0xFFFF : f === 0x7E ? 0x3C00 : f < 0x32 ? f * 2 + 1 : Math.floor(0x1E00 / (0x7E - f));
const AMP0 = -92544, DBRANGE = 96;
const ampToGain = (a) => a <= AMP0 * 0.83 ? 0 : Math.pow(10, a / -AMP0 * DBRANGE / 20);
const gainToAmp = (g) => g <= 0 ? AMP0 : Math.max(AMP0, 20 * Math.log10(g) / DBRANGE * -AMP0);
const sq = (v) => (v / 127) * (v / 127);
/** Portamento glide of a note [L: SDK sweep-pitch semantics, not yet confirmed against a capture]: starts (from - key) semitones away and slides linearly to the key; time 0 = over the note length, else time^2 * |sweep in 1/64 semitone| / 2048 updates (192 Hz). Returns { semis, secs } or null. */
export function portamento(porta, key, dur) {
  if (!porta || porta.from === key) return null;
  const semis = porta.from - key, secs = porta.time === 0 ? dur : ((porta.time * porta.time * Math.abs(semis * 64)) >> 11) / 192;
  return secs > 0 ? { semis, secs } : null;
}
/** DS pan law [E: SFX / BGM captures, centre = -6 dB per side]: left = (127 - p) / 128, right = p / 128 (p 0..127, 64 = centre). A WebAudio StereoPanner is equal-power, so the same left / right ratio is made with the panner at angle atan2(r, l) and the missing level folded into the voice gain: k = hypot(l, r). Returns { pan: -1..1, k }. */
export function dsPan(p) { p = Math.max(0, Math.min(127, p)); const l = (127 - p) / 128, r = p / 128; return { pan: 4 * Math.atan2(r, l) / Math.PI - 1, k: Math.hypot(l, r) }; }
/** Output-level / PSG constants shared with render.js (the offline reference renderer). gain = the DS output scale relative to our float units [E: fitted on SFX + BGM captures, 0.55: SFX captures mean -0.8 dB sd 1.2 dB over 32 cues at 0.51, title BGM -0.4 dB; origin not traced: the game's player / master volume]; the browser applies makeup (2.57: a centred vol-127 PCM voice keeps the 0.707 level the equal-power panner gave before, the loudness the user already heard; Settings volume sliders handle the rest). psgHz = pulse frequency at key psgKey [E: confirmed vs captures: key 79 -> 784 Hz]; noiseHz = LFSR clock at key 60 (the PSG key map: key 69 = 3520 steps/s, so key 60 = 2093 Hz); amplitudes are the +-peak of the pulse / noise generators relative to a full-scale wave. */
export const VOICE_MODEL = { gain: 0.55, makeup: 2.57, psgHz: 440, psgKey: 69, psgAmp: 1.0, noiseHz: 2093, noiseAmp: 1.0, panLaw: 'linear', pVel: 2, pTrk: 2, pExpr: 2, pMaster: 2, seqVolLinear: true };

// Envelope: array of gains spaced by STEP for a note held `dur` seconds then released. a/d/s/r are SBNK indices.
export function envelope(a, d, s, r, dur, step = STEP) {
  const att = cnvAttack(a), dec = cnvFall(d), rel = cnvFall(r), sus = s >= 127 ? 0 : gainToAmp(sq(s));
  const out = []; let amp = AMP0, phase = 'A';
  for (let i = 0; i < 24000; i++) {
    const t = i * step;
    if (phase !== 'R' && t >= dur) phase = 'R';
    if (phase === 'A') { if (att === 0) amp = 0; else { amp = amp * att / 256; if (amp > -1) amp = 0; } if (amp >= 0) phase = 'D'; }
    else if (phase === 'D') { amp -= dec; if (amp <= sus) { amp = sus; phase = 'S'; } }
    else if (phase === 'R') amp -= rel;
    out.push(ampToGain(amp));
    if (phase === 'R' && amp <= AMP0 * 0.83) break;
  }
  out.push(0);
  return out;
}

// AudioBuffer from decoded samples (rates below 8 kHz are resampled by playbackRate). `ctx` optional: createBuffer works on any context (and on test mocks); without it the AudioBuffer constructor is used.
export const mkBuf = (data, rate, ctx = null) => {
  const br = Math.max(8000, rate), b = ctx ? ctx.createBuffer(1, data.length, br) : new AudioBuffer({ length: data.length, sampleRate: br, numberOfChannels: 1 });
  b.copyToChannel(data, 0); return { buf: b, rf: rate / br, rate: br };
};

// Instrument lookup: returns the region for a key (single / drumset / key split)
export function regionFor(ins, key) {
  if (!ins) return null;
  if (ins.type === 'drumset') return key >= ins.lo && key <= ins.hi ? ins.regions[key - ins.lo] : null;
  if (ins.type === 'split') return ins.regions.find((r) => key <= r.upto) || null;
  return ins.regions[0] || null;
}

/** The DS has 16 hardware channels shared by every sequence (BGM + SFX): PSG pulses only on 8..13 (6), noise on 14..15 (2) [C: GBATEK sound channels;]. When none is free the new note takes the channel of the
 *  lowest-priority sound (already released ones first, then oldest) if that is not higher than the new note, else the new note is dropped [L: SDK ssnd channel allocation; priority = track C6 value, default 64]. One pool per AudioContext. */
export class ChannelPool {
  constructor(max = 16, limits = { pcm: 16, psg: 6, noise: 2 }) { this.max = max; this.limits = limits; this.v = []; this.stats = { stolen: 0, dropped: 0 }; }
  /** Reserve a channel for a voice that sounds from `when` (held until `hold`, silent from `end`). `cut(when)` must silence it early. Returns false when the note must be dropped. */
  alloc(kind, prio, when, hold, end, cut, owner = null) {
    this.v = this.v.filter((x) => x.end > when);
    const sameKind = kind === 'pcm' ? [] : this.v.filter((x) => x.kind === kind);
    let pool = null;
    if (kind !== 'pcm' && sameKind.length >= this.limits[kind]) pool = sameKind; else if (this.v.length >= this.max) pool = this.v;
    if (pool) {
      let best = null, rank = 0;
      for (const x of pool) { const r = x.hold <= when ? -1 : x.prio; if (!best || r < rank || (r === rank && x.when < best.when)) { best = x; rank = r; } }
      if (!best || rank > prio) { this.stats.dropped++; return false; }
      try { best.cut(when); } catch (_) { /* node already gone */ }
      this.v.splice(this.v.indexOf(best), 1); this.stats.stolen++;
    }
    this.v.push({ kind, prio, when, hold, end, cut, owner });
    return true;
  }
  /** A stopped sequence frees its channels. */
  release(owner) { this.v = this.v.filter((x) => x.owner !== owner); }
  clear() { this.v = []; }
}
const pools = new WeakMap();
export const poolFor = (ctx) => { let p = pools.get(ctx); if (!p) pools.set(ctx, p = new ChannelPool()); return p; };

let noiseBuf = null;
function noiseBuffer(ctx) {
  if (noiseBuf) return noiseBuf;
  const steps = 4096, H = 16, d = new Float32Array(steps * H); let x = 0x7FFF;   // each LFSR step held H samples (zero-order hold like the DS channel); buffer rate = clock * H
  for (let i = 0; i < steps; i++) { const b = (x ^ x >> 1) & 1; x = x >> 1 | b << 14; d.fill(b ? -VOICE_MODEL.noiseAmp : VOICE_MODEL.noiseAmp, i * H, (i + 1) * H); }
  return noiseBuf = mkBuf(d, VOICE_MODEL.noiseHz * H, ctx);
}
const pulseBufs = new Map();
function pulseBuffer(duty, ctx) {
  if (pulseBufs.has(duty)) return pulseBufs.get(duty);
  const N = 64, d = new Float32Array(N), hi = Math.round(N * (duty + 1) / 8);
  for (let i = 0; i < N; i++) d[i] = (i < hi ? VOICE_MODEL.psgAmp : -VOICE_MODEL.psgAmp);
  const o = mkBuf(d, 8000, ctx); pulseBufs.set(duty, o); return o;
}

// One playing sequence: track buses + voice creation. `bank` = { instruments, waves: Map('swar:swav' -> {buf, rf, loop, ls, le}) }.
export class SeqSynth {
  constructor(ctx, dest, bank, vol = 127) {
    this.ctx = ctx; this.bank = bank; this.muted = new Set(); this.tracks = new Map(); this.voices = 0;
    this.out = ctx.createGain(); this.out.gain.value = vol / 127 * VOICE_MODEL.gain * VOICE_MODEL.makeup;   // SEQ volume is linear on the DS [E: SFX captures, vol 40..127]
    this.out.connect(dest); this.master = 127; this.maxVoices = 80; this.live = new Set();
    this.layers = new Map();   // track id -> { v, at, ramp }: dynamic music layering (labs/shared/sound/layers.js); a track whose layer is off and settled makes no voices at all
  }
  /** Layer gain of one track (0..1), ramped linearly over `ramp` seconds starting at `when`. Works before the track has played a note. */
  setLayer(id, v, when, ramp = 0.5, equalPower = false) {
    const t = this.tracks.get(id), from = t ? (t.lay.gain.value ?? (v ? 0 : 1)) : (this.layers.get(id)?.v ?? (v ? 0 : 1));
    this.layers.set(id, { v, at: when, ramp });
    if (t) this._ramp(t.lay, v, when, ramp, equalPower ? from : null);
  }
  _ramp(node, v, when, ramp, from = null) {
    const p = node.gain;
    if (from !== null && p.setValueCurveAtTime && from !== v) {   // equal-power fade between the current gain and v
      try { (p.cancelAndHoldAtTime ?? p.cancelScheduledValues)?.call(p, when); const N = 24, c = Float32Array.from({ length: N }, (_, i) => { const x = i / (N - 1); return v > from ? from + (v - from) * Math.sin(x * Math.PI / 2) : v + (from - v) * Math.cos(x * Math.PI / 2); }); p.setValueCurveAtTime(c, when, ramp); return; } catch { /* fall through */ }
    }
    try { (p.cancelAndHoldAtTime ?? p.cancelScheduledValues)?.call(p, when); p.setValueAtTime(p.value ?? v, when); p.linearRampToValueAtTime ? p.linearRampToValueAtTime(v, when + ramp) : (p.value = v); } catch { p.value = v; }
  }
  track(id) {
    let t = this.tracks.get(id);
    if (t) return t;
    const c = this.ctx, g = c.createGain(), p = c.createStereoPanner(), b = c.createConstantSource(), lay = c.createGain();
    g.connect(p); p.connect(lay); lay.connect(this.out); b.start();
    const L = this.layers.get(id); if (L) lay.gain.value = L.v;
    t = { g, p, b, lay, prog: 0, vol: 127, expr: 127, pan: 0, bend: 0, bendr: 2, a: -1, d: -1, s: -1, r: -1, prio: 64, md: 0, ms: 16, mr: 1, mt: 0, mdelay: 0 };
    this.tracks.set(id, t); return t;
  }
  trackGain(t, when) { t.g.gain.setValueAtTime(sq(t.vol) * sq(t.expr) * sq(this.master) * 1.0, when); }
  handle(e, when) {
    const tr = this.track(e.track ?? 0);
    if (e.k === 'note') return this.note(e, tr, when);
    if (e.k !== 'ctl' && e.k !== 'prog') return;
    if (e.k === 'prog') { tr.prog = e.v; return; }
    switch (e.c) {
      case 'vol': tr.vol = e.v; this.trackGain(tr, when); break;
      case 'expr': tr.expr = e.v; this.trackGain(tr, when); break;
      case 'prio': tr.prio = e.v; break;
      case 'master': this.master = e.v; for (const t of this.tracks.values()) this.trackGain(t, when); break;
      case 'pan': tr.pan = e.v - 64; break;   // applied to the notes that start after it (the DS also moves playing notes: not modelled)
      case 'bend': tr.bend = e.v; tr.b.offset.setValueAtTime(tr.bend / 127 * tr.bendr * 100, when); break;
      case 'bendr': tr.bendr = e.v; tr.b.offset.setValueAtTime(tr.bend / 127 * tr.bendr * 100, when); break;
      case 'attack': tr.a = e.v; break; case 'decay': tr.d = e.v; break; case 'sustain': tr.s = e.v; break; case 'release': tr.r = e.v; break;
      case 'moddepth': tr.md = e.v; break; case 'modspeed': tr.ms = e.v; break; case 'modrange': tr.mr = e.v; break;
      case 'modtype': tr.mt = e.v; break; case 'moddelay': tr.mdelay = e.v; break;
    }
  }
  note(e, tr, when) {
    if (this.muted.has(e.track)) return;
    const L = this.layers.get(e.track);
    if (L && L.v === 0 && when >= L.at + L.ramp) return;   // layered off and faded out: no voices (saves CPU)
    const reg = regionFor(this.bank.instruments[tr.prog], e.key);
    if (!reg || reg.t === 'null' || reg.t === 'empty') return;
    if (this.live.size >= this.maxVoices) return;
    const c = this.ctx, pool = this.pool ?? poolFor(c), dur = Math.max(0.01, e.t2 - e.t);
    let bufInfo, loop = true, ls = 0, le = 0, pr;
    if (reg.t === 'psg') { bufInfo = pulseBuffer(reg.swav, c); if (reg.swav >= 7) return; pr = Math.pow(2, (e.key - 69) / 12) * 440 * 64 / 8000; }
    else if (reg.t === 'noise') { bufInfo = noiseBuffer(c); pr = Math.pow(2, (e.key - 60) / 12); }
    else {
      const w = this.bank.waves.get(reg.swar + ':' + reg.swav);
      if (!w) return;
      bufInfo = w; loop = w.loop; ls = w.ls; le = w.le; pr = bufInfo.rf * Math.pow(2, (e.key - reg.note) / 12);
    }
    let hold = dur;
    if (e.oneShot) hold = Math.max(hold, loop ? 2.0 : bufInfo.buf.duration / pr);   // length-0 note: a one-shot plays out; a looped one runs until the game stops the cue (2 s here)
    const a = tr.a >= 0 ? tr.a : reg.a, d = tr.d >= 0 ? tr.d : reg.d, s = tr.s >= 0 ? tr.s : reg.s, r = tr.r >= 0 ? tr.r : reg.r;
    const env = envelope(a, d, s, r, hold), end = when + env.length * STEP + 0.03, dp = dsPan(tr.pan + reg.pan), vel = sq(e.vel) * dp.k;
    const g = c.createGain(), pan = c.createStereoPanner(), src = c.createBufferSource();
    src.buffer = bufInfo.buf; src.playbackRate.value = pr;
    if (loop) { src.loop = true; src.loopStart = ls; src.loopEnd = le > ls ? le : bufInfo.buf.duration; }
    pan.pan.value = dp.pan;
    const curve = Float32Array.from(env, (x) => x * vel);
    g.gain.setValueAtTime(0, when);
    g.gain.setValueCurveAtTime(curve, when, Math.max(STEP, (env.length - 1) * STEP));
    const cut = (at) => { try { g.gain.cancelScheduledValues(at); g.gain.setTargetAtTime(0, at, 0.004); src.stop(at + 0.03); } catch (_) { /* ended */ } };
    if (!pool.alloc(reg.t === 'psg' ? 'psg' : reg.t === 'noise' ? 'noise' : 'pcm', tr.prio, when, when + hold, end, cut, this)) return;
    const pt = portamento(e.porta, e.key, dur);
    if (pt) { src.detune.setValueAtTime(pt.semis * 100, when); src.detune.linearRampToValueAtTime?.(0, when + pt.secs); }
    tr.b.connect(src.detune);
    src.connect(g); g.connect(pan); pan.connect(tr.g);
    let lfo = null;
    if (tr.md > 0 && tr.mt === 0) {
      lfo = c.createOscillator(); const lg = c.createGain();
      lfo.frequency.value = Math.max(0.5, tr.ms * 0.375); lg.gain.value = 0;
      lg.gain.setValueAtTime(0, when); lg.gain.setValueAtTime(tr.md * tr.mr * 100 / 128, when + tr.mdelay * STEP * 4);
      lfo.connect(lg); lg.connect(src.detune); lfo.start(when);
      lfo.stop(when + env.length * STEP + 0.05);
    }
    src.start(when); src.stop(end);
    this.live.add(src);
    src.onended = () => { this.live.delete(src); try { tr.b.disconnect(src.detune); } catch (_) {} };
  }
  stopAll() {
    (this.pool ?? poolFor(this.ctx)).release(this);
    for (const s of this.live) { try { s.stop(); } catch (_) {} }
    this.live.clear();
    for (const t of this.tracks.values()) { try { t.b.stop(); t.b.disconnect(); } catch (_) {} }   // the per-track bend sources run until stopped (a leak for short effects otherwise)
    try { this.out.disconnect(); } catch (_) {}
  }
}


// BgmPlayer: one playing BGM / jingle. Schedules the compiled SSEQ events with a look-ahead timer, loops at the ROM loop point (the second visit of the
// loop jump, sseq.js detectLoop), fades with a gain node, and applies the dynamic layering (layers.js) to the per-track layer gains.
// Time base = ctx.currentTime, so a suspended context (hidden tab) pauses the music with no extra code. `tick()` is public so tests can drive it with a fake clock.
import { SeqSynth } from './synth.js';
import { LayerDirector, pickTracks } from './layers.js';

const LOOK = 0.4, TIMER_MS = 60;
const SAMPLES = 24;
/** Equal-power fade curve (cos / sin) from gain a to gain b over SAMPLES points: two overlapping fades keep a constant summed power. */
export function fadeCurve(a, b) { return Float32Array.from({ length: SAMPLES }, (_, i) => { const x = i / (SAMPLES - 1), up = Math.sin(x * Math.PI / 2), dn = Math.cos(x * Math.PI / 2); return b > a ? a + (b - a) * up : b + (a - b) * dn; }); }

/** Per-track facts for the layering heuristic: [{ id, notes, mean, drum }] from the compiled events and the bank (drum = the track's first program is a drum-kit instrument). */
export function analyzeTracks(comp, bank) {
  const m = new Map(), prog = new Map();
  for (const e of comp.events) {
    if (e.k === 'prog') { if (!prog.has(e.track)) prog.set(e.track, e.v); continue; }
    if (e.k !== 'note') continue;
    if (comp.loop && e.tick >= comp.loop.te) continue;
    let t = m.get(e.track); if (!t) m.set(e.track, t = { id: e.track, notes: 0, sum: 0, drum: false });
    t.notes++; t.sum += e.key;
  }
  return [...m.values()].map((t) => ({ id: t.id, notes: t.notes, mean: t.sum / t.notes, drum: bank?.instruments?.[prog.get(t.id) ?? 0]?.type === 'drumset' }));
}

export class BgmPlayer {
  /**
   * ctx, dest: AudioNode the music goes to (the BGM bus); bank: { instruments, waves }; comp: compile() result (loop from detectLoop);
   * opts: vol (SEQ volume 0..127), loop (default true when comp.loop), fadeIn (s), dynamic (bool: use a LayerDirector), rng, onEnd, battleFraction, cfg.
   */
  constructor(ctx, dest, bank, comp, opts = {}) {
    this.ctx = ctx; this.comp = comp; this.bank = bank; this.onEnd = opts.onEnd; this.opts = opts;
    this.loops = !!comp.loop && opts.loop !== false;
    this.out = ctx.createGain(); this.out.connect(dest);
    this.syn = new SeqSynth(ctx, this.out, bank, opts.vol ?? 127);
    this.info = analyzeTracks(comp, bank); this.picked = pickTracks(this.info);
    const body = comp.events.filter((e) => !comp.loop || e.tick < comp.loop.te);
    this.ev = body; this.L = comp.loop ? comp.loop.L : 0;
    // loop restart: the controller state at the loop start (every track's last volume / pan / program ... before the loop point) is re-sent at the start of each pass
    this.loopEv = [];
    if (this.loops) {
      const snap = new Map();
      for (const e of body) { if (e.tick >= comp.loop.ts) break; if (e.k === 'ctl' || e.k === 'prog') snap.set(e.track + ':' + (e.k === 'prog' ? 'prog' : e.c), e); }
      const t0 = comp.tm.time(comp.loop.ts);
      for (const e of snap.values()) this.loopEv.push({ ...e, t: t0, tick: comp.loop.ts });
      this.loopEv.push(...body.filter((e) => e.tick >= comp.loop.ts));
    }
    this.pass = 0; this.i = 0; this.t0 = null; this.started = false; this.stopped = false; this.endAt = null; this.dir = null;
    this.fadeTo(0, 0); if (opts.fadeIn) this.fadeTo(1, opts.fadeIn); else this.fadeTo(1, 0);
    this.onLayers = null;
  }
  get isLoop() { return this.loops; }
  get trackIds() { return this.picked.ids; }
  get layered() { return !!this.dir; }
  /** Active layer ids (all picked tracks when not layered). */
  get activeIds() { return this.dir ? this.dir.ids : this.picked.ids; }
  fadeTo(v, secs) {
    const p = this.out.gain, t = this.ctx.currentTime;
    try {
      p.cancelScheduledValues?.(t);
      if (secs > 0 && p.linearRampToValueAtTime) { p.setValueAtTime(p.value ?? 0, t); p.linearRampToValueAtTime(v, t + secs); } else p.value = v;
    } catch { p.value = v; }
  }
  /** Turn the dynamic layering on or off at run time (settings switch). Off = every track plays (the ROM's full arrangement). */
  setDynamic(on, now = this.ctx.currentTime) {
    if (on && !this.dir && this.picked.ids.length > 1 && this.loops) {
      this.dir = new LayerDirector({ tracks: this.picked.ids, foundation: this.picked.foundation, rng: this.opts.rng, cfg: this.opts.cfg, now });
      if (this._frac != null) this.dir.setFraction(this._frac, now);
      if (this._all) this.dir.setAll(now);
      this._applyLayers(now, true);
    } else if (!on && this.dir) { this.dir = null; this._applyLayers(now, true); }
  }
  /** Battle coupling: fraction of Pokemon still standing (both sides), 0..1. */
  setFraction(f) { this._frac = f; if (this.dir) { const now = this.ctx.currentTime; if (this.dir.setFraction(f, now)) this._applyLayers(now); } }
  /** Victory / result screen: every track on and kept. */
  setAll() { this._all = true; if (this.dir) { const now = this.ctx.currentTime; this.dir.setAll(now); this._applyLayers(now); } }
  /** Layer state for displays: [{ id, level 0..1 (linear fade position), to }] at the audio clock. */
  layerState() { const t = this.ctx.currentTime - (this.t0 ?? 0); return this.picked.ids.map((id) => ({ id, level: this.dir ? this.dir.level(id, t) : 1, to: this.dir ? (this.dir.active.has(id) ? 1 : 0) : 1 })); }
  _applyLayers(now, force = false) {
    const on = new Set(this.activeIds);
    if (force || !this.dir) {   // setup or layering off: jump to the state (a short ramp against clicks)
      for (const id of this.picked.ids) this.syn.setLayer(id, on.has(id) ? 1 : 0, now, 0.3);
      // tracks that pickTracks dropped (near-empty) play when not layered and are off when layered
      for (const t of this.info) if (!this.picked.ids.includes(t.id)) this.syn.setLayer(t.id, this.dir ? 0 : 1, now, 0.3);
    } else for (const c of this.dir.takeChanges()) this.syn.setLayer(c.id, c.to, now, c.dur, true);   // each change fades over its own 2..6 s (1 s for the victory)
    if (this.dir) this.dir.takeChanges();
    this.onLayers?.([...on].sort((a, b) => a - b), force);
  }
  start(when = this.ctx.currentTime + 0.05) {
    this.t0 = when; this.started = true;
    if (this.opts.dynamic) this.setDynamic(true, when);
    else this._applyLayers(when, true);
    this.tick();
    if (this.opts.timer !== false) this.timer = setInterval(() => this.tick(), TIMER_MS);
    return this;
  }
  tick() {
    if (this.stopped || !this.started) return;
    const ctx = this.ctx, now = ctx.currentTime;
    if (this.dir && this.dir.update(now - this.t0)) this._applyLayers(now);   // the director's clock = seconds since the start
    if (this.endAt !== null) { if (now >= this.endAt) this.stop(0, true); return; }
    const horizon = now + LOOK;
    for (let guard = 0; guard < 20000; guard++) {
      const list = this.pass === 0 ? this.ev : this.loopEv;
      if (this.i >= list.length) {
        if (!this.loops) { this.endAt = this.t0 + this.comp.seconds + 0.3; return; }
        this.pass++; this.i = 0; continue;
      }
      const e = list[this.i], when = this.t0 + e.t + this.pass * this.L;
      if (when > horizon) return;
      this.syn.handle(e, Math.max(when, now));
      this.i++;
    }
  }
  /** Seconds since the start, folded into the loop (for displays). */
  position() {
    if (this.t0 === null) return 0;
    const t = Math.max(0, this.ctx.currentTime - this.t0);
    if (!this.loops) return t;
    const a = this.comp.tm.time(this.comp.loop.ts), end = a + this.L;
    return t < end ? t : a + ((t - a) % this.L);
  }
  /** Fade out over `fade` seconds, then stop all voices. `ended` marks a natural end (jingle finished). */
  stop(fade = 0.3, ended = false) {
    if (this.stopped) return; this.stopped = true;
    clearInterval(this.timer);
    const done = () => { try { this.syn.stopAll(); } catch { /* ignore */ } try { this.out.disconnect(); } catch { /* ignore */ } };
    if (fade > 0) { this.fadeTo(0, fade); this.killer = setTimeout(done, fade * 1000 + 80); } else done();
    if (ended) this.onEnd?.();
  }
}

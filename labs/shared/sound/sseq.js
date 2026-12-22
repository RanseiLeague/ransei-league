// SSEQ interpreter for the Sound Lab: runs every track of a sequence and returns timed events.
// Pure logic (no WebAudio) so it can be tested in Node. 48 ticks per quarter note; the tempo (BPM) is global and can change on any track.
// Supported: notes, rests, program change, tracks, jump / call / return / loops, tempo, volume / expression / pan / transpose / bend,
// modulation parameters, ADSR overrides, note-wait, variables with random / variable / if prefixes (the usual SDK semantics).
// Not modelled: portamento / sweep pitch, tie legato, priorities, the 16-channel voice limit.
const PARAMS = (() => {
  const t = {};
  t[0x80] = ['vl']; t[0x81] = ['vl']; t[0x93] = ['u8', 'u24']; t[0x94] = ['u24']; t[0x95] = ['u24'];
  for (let c = 0xB0; c <= 0xBD; c++) t[c] = ['u8', 's16'];
  for (let c = 0xC0; c <= 0xD7; c++) t[c] = ['u8'];
  t[0xC3] = ['s8']; t[0xC4] = ['s8']; t[0xE0] = ['s16']; t[0xE1] = ['s16']; t[0xE3] = ['s16']; t[0xFE] = ['u16'];
  t[0xFC] = []; t[0xFD] = []; t[0xFF] = [];
  return t;
})();
const CTL = { 0xC0: 'pan', 0xC1: 'vol', 0xC2: 'master', 0xC3: 'transpose', 0xC4: 'bend', 0xC5: 'bendr', 0xC6: 'prio', 0xCA: 'moddepth', 0xCB: 'modspeed', 0xCC: 'modtype',
  0xCD: 'modrange', 0xD0: 'attack', 0xD1: 'decay', 0xD2: 'sustain', 0xD3: 'release', 0xD5: 'expr', 0xE0: 'moddelay' };

export class Seq {
  // data: Uint8Array starting at the first event of the sequence (track 0 at pc 0).
  constructor(data, start = 0, detectLoop = false) {
    this.d = data; this.detectLoop = detectLoop; this.loop = null;   // loop = { track, tickStart, tickEnd } of the first track that jumps back to an address it already passed (same rule as tools/sound.py parse_sseq)
    this.tracks = [this.newTrack(0, start, 0)];
    this.known = new Set([0]);
    this.gvars = new Int16Array(16);
    this.tick = 0;           // everything before this tick has been emitted
  }
  newTrack(id, pc, t) {
    return { id, pc, t, ended: false, stack: [], loops: [], notewait: true, tie: false, vars: new Int16Array(16), cond: true, portaOn: false, portaKey: 60, portaTime: 0, transpose: 0, steps: 0, visited: new Map() };
  }
  get done() { return this.tracks.every((t) => t.ended); }
  rd(tr, k) {
    const d = this.d; let v;
    switch (k) {
      case 'u8': return d[tr.pc++];
      case 's8': return d[tr.pc++] << 24 >> 24;
      case 'u16': v = d[tr.pc] | d[tr.pc + 1] << 8; tr.pc += 2; return v;
      case 's16': v = (d[tr.pc] | d[tr.pc + 1] << 8) << 16 >> 16; tr.pc += 2; return v;
      case 'u24': v = d[tr.pc] | d[tr.pc + 1] << 8 | d[tr.pc + 2] << 16; tr.pc += 3; return v;
      case 'vl': { v = 0; for (;;) { const c = d[tr.pc++]; v = v << 7 | c & 0x7F; if (!(c & 0x80)) return v; } }
    }
  }
  // Run every track until its next command lies at or after `toTick`; returns the events (unsorted).
  advance(toTick) {
    const out = [];
    for (let i = 0; i < this.tracks.length; i++) { // tracks may be appended while running
      const tr = this.tracks[i];
      while (!tr.ended && tr.t < toTick) {
        if (++tr.steps > 2000000) { tr.ended = true; break; }
        if (tr.pc >= this.d.length) { tr.ended = true; break; }
        this.step(tr, out);
      }
    }
    this.tick = toTick;
    return out;
  }
  // Loop detection (BGM): the second time a track passes the same jump / infinite-loop-end command at the same target, the span between the two visits is the loop of the sequence.
  note_loop(tr, key) {
    if (!this.detectLoop) return;
    if (tr.visited.has(key)) { if (!this.loop || (tr.id === 0 && this.loop.track !== 0)) this.loop = { track: tr.id, tickStart: tr.visited.get(key), tickEnd: tr.t }; }
    else tr.visited.set(key, tr.t);
  }
  step(tr, out) {
    const d = this.d;
    let c = d[tr.pc++], pre = null, test = false;
    if (c === 0xA0 || c === 0xA1) { pre = c; c = d[tr.pc++]; if (c === 0xA2) { test = true; c = d[tr.pc++]; } }
    else if (c === 0xA2) { test = true; c = d[tr.pc++]; if (c === 0xA0 || c === 0xA1) { pre = c; c = d[tr.pc++]; } }
    const spec = c < 0x80 ? ['u8', 'vl'] : PARAMS[c];
    if (!spec) return;               // unknown command: ignore (1 byte)
    const p = [];
    const n = spec.length;
    for (let i = 0; i < n; i++) {
      if (pre && i === n - 1) {
        if (pre === 0xA0) { const lo = this.rd(tr, 's16'), hi = this.rd(tr, 's16'); p.push(lo + Math.floor(Math.random() * (hi - lo + 1))); }
        else { const v = this.rd(tr, 'u8'); p.push(v < 16 ? tr.vars[v] : this.gvars[v - 16]); }
      } else p.push(this.rd(tr, spec[i]));
    }
    if (test && !tr.cond) {
      if (c < 0x80) { /* skipped note still consumes nothing */ }
      return;
    }
    const t = tr.t;
    if (c < 0x80) {            // note: key, velocity, duration
      out.push({ k: 'note', tick: t, track: tr.id, key: c + tr.transpose, vel: p[0], dur: p[1], tie: tr.tie, porta: tr.portaOn ? { from: tr.portaKey, time: tr.portaTime } : null });
      tr.portaKey = c + tr.transpose;   // dur 0 = play the whole sample (drum / one-shot)
      if (tr.notewait) tr.t += p[1];
      return;
    }
    if (c >= 0xB0 && c <= 0xBD) {
      const vi = p[0], v = p[1], get = () => vi < 16 ? tr.vars[vi] : this.gvars[vi - 16], set = (x) => { x = x << 16 >> 16; if (vi < 16) tr.vars[vi] = x; else this.gvars[vi - 16] = x; };
      switch (c) {
        case 0xB0: set(v); break; case 0xB1: set(get() + v); break; case 0xB2: set(get() - v); break; case 0xB3: set(get() * v); break;
        case 0xB4: if (v) set(Math.trunc(get() / v)); break; case 0xB5: set(v >= 0 ? get() << v : get() >> -v); break;
        case 0xB6: { const a = v < 0 ? v : 0, b = v < 0 ? 0 : v; set(a + Math.floor(Math.random() * (b - a + 1))); break; }
        case 0xB8: tr.cond = get() === v; break; case 0xB9: tr.cond = get() >= v; break; case 0xBA: tr.cond = get() > v; break;
        case 0xBB: tr.cond = get() <= v; break; case 0xBC: tr.cond = get() < v; break; case 0xBD: tr.cond = get() !== v; break;
      }
      return;
    }
    switch (c) {
      case 0x80: tr.t += p[0]; return;
      case 0x81: out.push({ k: 'prog', tick: t, track: tr.id, v: p[0] }); return;
      case 0x93: { const id = p[0]; if (!this.known.has(id)) { this.known.add(id); this.tracks.push(this.newTrack(id, p[1], t)); } return; }
      case 0x94: this.note_loop(tr, p[0]); tr.pc = p[0]; return;
      case 0x95: tr.stack.push(tr.pc); tr.pc = p[0]; return;
      case 0xFD: if (tr.stack.length) tr.pc = tr.stack.pop(); else tr.ended = true; return;
      case 0xD4: tr.loops.push({ n: p[0], pc: tr.pc }); return;
      case 0xFC: {
        const L = tr.loops[tr.loops.length - 1];
        if (!L) return;
        if (L.n === 0) { this.note_loop(tr, tr.pc); tr.pc = L.pc; }
        else { L.n--; if (L.n > 0) tr.pc = L.pc; else tr.loops.pop(); }
        return;
      }
      case 0xFF: tr.ended = true; return;
      case 0xC7: tr.notewait = p[0] !== 0; return;
      case 0xC8: tr.tie = p[0] !== 0; return;
      case 0xC9: tr.portaKey = p[0] + tr.transpose; tr.portaOn = true; return;      // portamento from this key (sets the start key and turns it on for the next note)
      case 0xCE: tr.portaOn = p[0] !== 0; return;
      case 0xCF: tr.portaTime = p[0]; return;
      case 0xC3: tr.transpose = p[0]; return;
      case 0xE1: out.push({ k: 'tempo', tick: t, v: p[0] }); return;
      default:
        if (CTL[c]) out.push({ k: 'ctl', tick: t, track: tr.id, c: CTL[c], v: p[0] });
    }
  }
}

// tick -> seconds with piecewise tempo
export class TempoMap {
  constructor(bpm = 120) { this.segs = [{ tick: 0, time: 0, bpm }]; }
  set(tick, bpm) {
    const l = this.segs[this.segs.length - 1];
    if (tick < l.tick) return;               // late tempo events from an earlier chunk are ignored
    if (tick === l.tick) { l.bpm = bpm; return; }
    this.segs.push({ tick, time: l.time + (tick - l.tick) * 60 / (l.bpm * 48), bpm });
  }
  time(tick) {
    let i = this.segs.length - 1;
    while (i > 0 && this.segs[i].tick > tick) i--;
    const s = this.segs[i];
    return s.time + (tick - s.tick) * 60 / (s.bpm * 48);
  }
  tickAt(time) {
    const s = this.segs[this.segs.length - 1];
    return s.tick + (time - s.time) * s.bpm * 48 / 60;
  }
}

// Compile a whole sequence to a flat event list with times in seconds.
// opts: maxTick (stop there), maxSeconds, start (first pc, for SSAR entries: offsets are relative to the archive data area). Infinite loops are cut at the limit. Returns { events, tracks, seconds, tempo, ticks }.
export function compile(data, opts = {}) {
  const seq = new Seq(data, opts.start || 0, !!opts.detectLoop), tm = new TempoMap(120), maxTick = opts.maxTick ?? 48 * 60 * 20, CH = 96;
  const events = [];
  let tick = 0, tempo0 = null;
  let maxT = maxTick;
  while (tick < maxT && !seq.done) {
    const evs = seq.advance(tick + CH);
    evs.sort((a, b) => a.tick - b.tick);
    for (const e of evs) {
      if (e.k === 'tempo') { tm.set(e.tick, e.v); if (tempo0 === null && e.tick === 0) tempo0 = e.v; }
      events.push(e);
    }
    tick += CH;
    if (seq.loop && seq.loop.track === 0) maxT = Math.min(maxT, seq.loop.tickEnd + 1);   // track 0's loop end bounds the compile: the other tracks keep unrolling their own loops up to it
    if (opts.maxSeconds && tm.time(tick) > opts.maxSeconds) break;
  }
  let end = 0;
  const lastOn = new Map(), lastEv = new Map();
  for (const e of events) {
    e.t = tm.time(e.tick);
    if (e.k === 'note') { e.t2 = tm.time(e.tick + e.dur); }
    if (e.track !== undefined) { lastEv.set(e.track, Math.max(lastEv.get(e.track) || 0, e.t)); }
  }
  // length-0 notes (one-shot samples, or notes ended by the next note / the end of their track): hold until the next note of the track
  const nextOn = new Map();
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.k !== 'note') continue;
    if (e.dur === 0) { const nx = nextOn.get(e.track); e.t2 = Math.max(e.t + 0.02, nx !== undefined ? nx : lastEv.get(e.track)); e.oneShot = true; }
    nextOn.set(e.track, e.t);
  }
  for (const e of events) end = Math.max(end, e.k === 'note' ? e.t2 : e.t);
  events.sort((a, b) => a.t - b.t || (a.k === 'note') - (b.k === 'note'));
  return { events, tm, tracks: seq.tracks.length, seconds: end, tempo: tempo0 ?? 120, ticks: tick, finished: seq.done, loop: seq.loop ? { ts: seq.loop.tickStart, te: seq.loop.tickEnd, track: seq.loop.track, L: tm.time(seq.loop.tickEnd) - tm.time(seq.loop.tickStart) } : null, trackIds: seq.tracks.map((t) => t.id) };
}

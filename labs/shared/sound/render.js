// Offline software renderer of the DS sound driver model (no WebAudio): the numeric reference for the fidelity pass (a development check compares it with reference recordings)
// and for unit tests. It shares every formula with synth.js (envelope, region lookup, square-law volumes) and adds what WebAudio cannot express exactly:
// the 16-channel limit with priority stealing, PSG / noise channel placement, per-frame (1/192 s) hold of the envelope, nearest / linear sample read.
import { compile } from './sseq.js';
import { envelope, regionFor, portamento, VOICE_MODEL } from './synth.js';

const sq = (v) => (v / 127) * (v / 127);
const SR = 32768, STEP = 1 / 192;

/**
 * Render a compiled sequence (or events) to stereo Float32 at `sr`.
 * bank = { instruments, waves: Map('swar:swav' -> { data, rate, loop, ls, le }) } (sample indices, not seconds).
 * opts: seconds, seqVol (INFO volume 0..127), channels (mask of usable DS channels, default all 16), interp ('nearest' | 'linear'), model (VOICE_MODEL overrides).
 */
export function renderSeq(comp, bank, opts = {}) {
  const sr = opts.sr || SR, secs = opts.seconds ?? Math.min(comp.seconds, 30), N = Math.ceil(secs * sr);
  const L = new Float32Array(N), R = new Float32Array(N);
  const model = { ...VOICE_MODEL, ...(opts.model || {}) };
  const ENVSTEP = opts.envStep || STEP, mask = opts.channels ?? 0xFFFF, seqVol = opts.seqVol ?? 127;
  const trk = new Map(), voices = [];            // voices: { ch, key, vel, reg, kind, env[], t0, t1, pos, prio, tr, rel }
  const T = (id) => { let t = trk.get(id); if (!t) trk.set(id, t = { prog: 0, vol: 127, expr: 127, pan: 64, bend: 0, bendr: 2, a: -1, d: -1, s: -1, r: -1, master: 127, prio: 64 }); return t; };
  let master = 127; const stats = { stolen: 0, dropped: 0, notes: 0 };
  const NCH = opts.nch || 16, chanOk = (c, kind) => (NCH > 16 || mask >> c & 1) && c < NCH && (NCH > 16 ? true : kind === 'psg' ? c >= 8 && c <= 13 : kind === 'noise' ? c >= 14 : true);
  const alloc = (kind, prio, now) => {
    const used = new Set(voices.filter((v) => v.t1 + v.relT > now || v.t1 === Infinity).map((v) => v.ch));
    const order = [...Array(NCH).keys()];
    for (const c of order) if (chanOk(c, kind) && !used.has(c)) return c;
    // no free channel: steal the live voice with the lowest priority (released voices first), if it is not higher than ours
    let best = null;
    for (const v of voices) {
      if (!chanOk(v.ch, kind) || !(v.t1 + v.relT > now)) continue;
      const rank = v.t1 <= now ? -1 : v.prio;   // already released = cheapest to steal
      if (!best || rank < best.rank || (rank === best.rank && v.t0 < best.v.t0)) best = { v, rank };
    }
    if (best && best.rank <= prio) { best.v.cut = now; best.v.t1 = Math.min(best.v.t1, now); best.v.relT = 0; stats.stolen++; return best.v.ch; }
    return -1;
  };
  const events = comp.events;
  const mkVoice = (e, now) => {
    const tr = T(e.track), reg = regionFor(bank.instruments[tr.prog], e.key);
    if (!reg || reg.t === 'null' || reg.t === 'empty') return;
    const kind = reg.t === 'psg' ? 'psg' : reg.t === 'noise' ? 'noise' : 'pcm';
    let w = null;
    if (kind === 'pcm') { w = bank.waves.get(reg.swar + ':' + reg.swav); if (!w) return; }
    const prio = tr.prio;
    const ch = alloc(kind, prio, now);
    if (ch < 0) { stats.dropped++; return; }
    const dur = Math.max(0.01, e.t2 - e.t), hold = e.oneShot ? Math.max(dur, w && !w.loop ? w.data.length / (w.rate * Math.pow(2, (e.key - reg.note) / 12)) : 2) : dur;
    const a = tr.a >= 0 ? tr.a : reg.a, d = tr.d >= 0 ? tr.d : reg.d, s = tr.s >= 0 ? tr.s : reg.s, r = tr.r >= 0 ? tr.r : reg.r;
    const env = envelope(a, d, s, r, hold, ENVSTEP);
    const relFrom = Math.min(env.length - 1, Math.floor(hold / ENVSTEP));
    stats.notes++;
    voices.push({ ch, key: e.key, vel: e.vel, reg, kind, w, env, t0: now, t1: now + hold, relT: (env.length - relFrom) * ENVSTEP, pos: 0, prio, tr, pt: portamento(e.porta, e.key, dur), duty: reg.swav, lfsr: 0x7FFF, nph: 0, cut: null });
  };
  // event timeline: render in blocks, applying events as time passes
  let ei = 0;
  const ctl = (e) => {
    const t = T(e.track ?? 0);
    if (e.k === 'prog') { t.prog = e.v; return; }
    if (e.k !== 'ctl') return;
    switch (e.c) {
      case 'vol': t.vol = e.v; break; case 'expr': t.expr = e.v; break; case 'master': master = e.v; break; case 'pan': t.pan = e.v; break;
      case 'bend': t.bend = e.v << 25 >> 25 === e.v ? e.v : e.v; break; case 'bendr': t.bendr = e.v; break; case 'prio': t.prio = e.v; break;
      case 'attack': t.a = e.v; break; case 'decay': t.d = e.v; break; case 'sustain': t.s = e.v; break; case 'release': t.r = e.v; break;
    }
  };
  const BLK = 64;
  for (let n0 = 0; n0 < N; n0 += BLK) {
    const now = n0 / sr;
    while (ei < events.length && events[ei].t <= now + 1e-9) { const e = events[ei++]; if (e.k === 'note') mkVoice(e, e.t); else ctl(e); }
    const n1 = Math.min(N, n0 + BLK);
    for (let vi = voices.length - 1; vi >= 0; vi--) {
      const v = voices[vi], end = v.cut ?? (v.t1 + v.relT);
      if (now > end + 0.02) { voices.splice(vi, 1); continue; }
      const tr = v.tr, bendSemi = tr.bend / 127 * tr.bendr;
      const pw = (x, p) => Math.pow(x / 127, p), gBase = pw(v.vel, model.pVel) * pw(tr.vol, model.pTrk) * pw(tr.expr, model.pExpr) * pw(master, model.pMaster) * (model.seqVolLinear ? seqVol / 127 : sq(seqVol)) * model.gain;
      const panRaw = Math.max(0, Math.min(127, tr.pan + (v.reg.pan - 64))), pan = panRaw / 127, gl = model.panLaw === 'equal' ? Math.cos(pan * Math.PI / 2) * Math.SQRT1_2 : (127 - panRaw) / 128, gr = model.panLaw === 'equal' ? Math.sin(pan * Math.PI / 2) * Math.SQRT1_2 : panRaw / 128;
      for (let n = n0; n < n1; n++) {
        const t = n / sr, since = t - v.t0;
        if (since < 0) continue;
        const k = since / ENVSTEP | 0;
        let g = k >= v.env.length ? 0 : v.env[k];
        if (v.cut !== null && t >= v.cut) g = 0;
        if (g === 0 && since > v.t1 - v.t0) continue;
        let s;
        const semis = v.key - (v.kind === 'pcm' ? v.reg.note : 0) + bendSemi + (v.pt && since < v.pt.secs ? v.pt.semis * (1 - since / v.pt.secs) : 0);
        if (v.kind === 'pcm') {
          const w = v.w, step = w.rate * Math.pow(2, semis / 12) / sr;
          let p = v.pos; v.pos += step;
          if (w.loop) { const ls = w.ls, le = w.le; if (p >= le) { p = ls + (p - ls) % (le - ls); v.pos = p + step; } }
          else if (p >= w.data.length - 1) continue;
          const i = p | 0, f = p - i;
          s = opts.interp === 'nearest' ? w.data[i] : w.data[i] + ((w.data[i + 1] ?? w.data[i]) - w.data[i]) * f;
        } else if (v.kind === 'psg') {
          // pulse: 8 steps per cycle, duty = swav + 1 high steps of 8 (DS: duty 0..6 = 1/8 .. 7/8); frequency of the key at model.psgBase
          const fq = model.psgHz * Math.pow(2, (v.key - model.psgKey + bendSemi) / 12);
          v.pos += fq / sr; const ph = v.pos % 1;
          s = ph < (v.duty + 1) / 8 ? model.psgAmp : -model.psgAmp;
        } else {
          const fq = model.noiseHz * Math.pow(2, (v.key - 60 + bendSemi) / 12);
          v.nph += fq / sr; while (v.nph >= 1) { v.nph -= 1; const b = (v.lfsr & 1); v.lfsr >>= 1; if (b) v.lfsr ^= 0x6000; v.out = b ? -1 : 1; }
          s = (v.out ?? 1) * model.noiseAmp;
        }
        const o = s * g * gBase;
        L[n] += o * gl; R[n] += o * gr;
      }
    }
  }
  return { L, R, sr, stats };
}

export { compile };

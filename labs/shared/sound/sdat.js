// Runtime parsers for the raw SDAT inner files the sound pack keeps: SWAR (wave archives), SBNK (instrument banks), SSAR (SFX archives).
// Port of tools/sound.py parse_swar / parse_sbnk / the SSAR entry table; same output shapes as _out/sound/catalog.json (tested in labs/shared/sound/test.mjs).
// Pure functions on Uint8Array: no DOM, no WebAudio.
const u8 = (f, o) => f[o];
const u16 = (f, o) => f[o] | f[o + 1] << 8;
const u32 = (f, o) => (f[o] | f[o + 1] << 8 | f[o + 2] << 16 | f[o + 3] << 24) >>> 0;
const WAVETYPE = ['PCM8', 'PCM16', 'ADPCM'];
const INSTR = { 0: 'empty', 1: 'pcm', 2: 'psg', 3: 'noise', 4: 'direct', 5: 'null' };
const magic = (f, m) => f[0] === m.charCodeAt(0) && f[1] === m.charCodeAt(1) && f[2] === m.charCodeAt(2) && f[3] === m.charCodeAt(3);

export function parseSwar(f) {
  if (!magic(f, 'SWAR')) throw new Error('not a SWAR');
  const n = u32(f, 0x38), offs = [];
  for (let i = 0; i < n; i++) offs.push(u32(f, 0x3C + i * 4));
  return offs.map((o, i) => {
    if (o === 0 || o >= f.length) return null;
    const wt = u8(f, o), loop = u8(f, o + 1), rate = u16(f, o + 2), ls = u16(f, o + 6), ln = u32(f, o + 8);
    let nxt = f.length; for (const x of offs) if (x > o && x < nxt) nxt = x;
    const words = ls + ln;
    let samples, lstart, llen;
    if (wt === 2) { samples = (words * 4 - 4) * 2; lstart = (ls * 4 - 4) * 2; llen = ln * 4 * 2; }   // ADPCM: loop start counts the 4 byte header
    else { const bps = wt === 0 ? 1 : 2; samples = Math.floor(words * 4 / bps); lstart = Math.floor(ls * 4 / bps); llen = Math.floor(ln * 4 / bps); }
    return { i, off: o, type: wt < 3 ? WAVETYPE[wt] : 'T' + wt, loop: !!loop, rate, loopStart: lstart, loopLen: llen, samples, bytes: nxt - o - 12 };
  });
}

export function parseSbnk(f) {
  if (!magic(f, 'SBNK')) throw new Error('not an SBNK');
  const n = u32(f, 0x38), instruments = [], used = new Set();
  const region = (o, t) => {
    const r = { t: INSTR[t] ?? 't' + t, swav: u16(f, o), swar: u16(f, o + 2), note: u8(f, o + 4), a: u8(f, o + 5), d: u8(f, o + 6), s: u8(f, o + 7), r: u8(f, o + 8), pan: u8(f, o + 9) };
    if (t === 1 || t === 4) used.add(r.swar + ':' + r.swav);
    return r;
  };
  for (let i = 0; i < n; i++) {
    const t = u8(f, 0x3C + i * 4), o = u16(f, 0x3C + i * 4 + 1);
    if (t === 0) { instruments.push(null); continue; }
    if (t >= 1 && t <= 5) instruments.push({ type: INSTR[t], regions: [region(o, t)] });
    else if (t === 16) {
      const lo = u8(f, o), hi = u8(f, o + 1), regions = [];
      for (let k = 0; k <= hi - lo; k++) { const ro = o + 2 + k * 12; regions.push({ ...region(ro + 2, u16(f, ro)), key: lo + k }); }
      instruments.push({ type: 'drumset', lo, hi, regions });
    } else if (t === 17) {
      const ends = Array.from(f.subarray(o, o + 8)), k = ends.filter((x) => x).length, regions = [];
      for (let m = 0; m < k; m++) { const ro = o + 8 + m * 12; regions.push({ ...region(ro + 2, u16(f, ro)), upto: ends[m] }); }
      instruments.push({ type: 'split', regions });
    } else instruments.push({ type: 't' + t, regions: [] });
  }
  // used waves as { swarSlot: [swav...] } like the catalog's usedWaves
  const usedWaves = {};
  for (const k of used) { const [s, w] = k.split(':').map(Number); (usedWaves[s] ||= []).push(w); }
  return { count: n, instruments, usedWaves };
}

/** Entries of an SSAR: { i, off, bank, vol, cpr, ppr, ply }; `dataOff` = start of the shared data area (track / jump offsets are relative to it; `off` is where track 0 starts). */
export function parseSsar(f) {
  if (!magic(f, 'SSAR')) throw new Error('not an SSAR');
  const n = u32(f, 0x1C), dataOff = u32(f, 0x18), entries = [];
  for (let k = 0; k < n; k++) { const o = 0x20 + k * 12; entries.push({ i: k, off: u32(f, o), bank: u16(f, o + 4), vol: u8(f, o + 6), cpr: u8(f, o + 7), ppr: u8(f, o + 8), ply: u8(f, o + 9) }); }
  return { dataOff, entries };
}

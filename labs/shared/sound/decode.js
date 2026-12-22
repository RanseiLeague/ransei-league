// Sound decoders for the Sound Lab. Pure functions: no DOM, no WebAudio (Node-testable).
// Input is raw SDAT inner files copied unchanged to _out/sound/raw by tools/sound.py; nothing is stored or shipped.
const IMA_STEP = [7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767];
const IMA_IDX = [-1,-1,-1,-1,2,4,6,8];

// IMA-ADPCM as used by the DS: 4 byte header (s16 predictor, u16 step index), then nibbles low-first. Returns Float32Array in -1..1.
export function adpcm(u8, off, end) {
  let pred = (u8[off] | u8[off + 1] << 8) << 16 >> 16, idx = Math.min(88, u8[off + 2] | u8[off + 3] << 8);
  const n = (end - off - 4) * 2, out = new Float32Array(n);
  let o = 0;
  for (let i = off + 4; i < end; i++) {
    for (let k = 0; k < 2; k++) {
      const nib = k ? u8[i] >> 4 : u8[i] & 15, step = IMA_STEP[idx];
      let diff = step >> 3;
      if (nib & 4) diff += step; if (nib & 2) diff += step >> 1; if (nib & 1) diff += step >> 2;
      pred = Math.max(-32768, Math.min(32767, nib & 8 ? pred - diff : pred + diff));
      idx = Math.max(0, Math.min(88, idx + IMA_IDX[nib & 7]));
      out[o++] = pred / 32768;
    }
  }
  return out;
}
export function pcm8(u8, off, end) { const o = new Float32Array(end - off); for (let i = 0; i < o.length; i++) o[i] = (u8[off + i] << 24 >> 24) / 128; return o; }
export function pcm16(u8, off, end) { const n = (end - off) >> 1, o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = ((u8[off + i * 2] | u8[off + i * 2 + 1] << 8) << 16 >> 16) / 32768; return o; }

const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const u16 = (b, o) => b[o] | b[o + 1] << 8;

// Decode one wave of a SWAR (u8 = the .swar bytes, w = the catalog entry {off,type,loop,rate,loopStart,loopLen,samples,bytes}).
// Returns { data: Float32Array, rate, loop, loopStart, loopEnd } (loop points in samples).
export function decodeWave(u8, w) {
  const a = w.off + 12, e = a + w.bytes;
  const data = w.type === 'ADPCM' ? adpcm(u8, a, e) : w.type === 'PCM16' ? pcm16(u8, a, e) : pcm8(u8, a, e);
  const ls = w.loopStart, le = w.loop ? Math.min(data.length, w.loopStart + w.loopLen) : data.length;
  return { data, rate: w.rate, loop: w.loop, loopStart: ls, loopEnd: le };
}

// STRM: PCM8 / PCM16 / ADPCM, channels stored one block after the other when blocks = 1 (this ROM) or interleaved per block.
export function decodeStrm(u8, s) {
  const ch = s.ch, bl = s.blockLen, nb = s.blocks;
  const chans = Array.from({ length: ch }, () => new Float32Array(s.samples));
  let pos = new Array(ch).fill(0);
  for (let b = 0; b < nb; b++) {
    const last = b === nb - 1, len = last ? s.lastBlockLen : bl;
    for (let c = 0; c < ch; c++) {
      const base = s.dataOff + b * bl * ch + c * len;
      const pcm = s.type === 'ADPCM' ? adpcm(u8, base, base + len) : s.type === 'PCM16' ? pcm16(u8, base, base + len) : pcm8(u8, base, base + len);
      chans[c].set(pcm.subarray(0, Math.min(pcm.length, s.samples - pos[c])), pos[c]); pos[c] += pcm.length;
    }
  }
  return { chans, rate: s.rate, loop: s.loop, loopStart: s.loopStart, loopEnd: s.samples };
}

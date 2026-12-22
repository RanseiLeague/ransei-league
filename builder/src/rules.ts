// Battle-rule constants read from the player's own ROM at build time (table locations of the supported ROM build).
// No ROM data is stored here: every number is read from the supplied ROM at build time.
import { u32 } from './bytes.ts';

export const ARM9_BASE = 0x02004000;
export const OV2_BASE = 0x020f5860;

/** BLZ (backward LZ) decompression; returns the input unchanged when the footer says it is not compressed. */
export function blz(src: Uint8Array): Uint8Array {
  const n = src.length;
  const w = u32(src, n - 8);
  const hdr = w >>> 24, clen = w & 0xffffff;
  const extra = u32(src, n - 4);
  if (hdr < 8 || hdr > 0xb || clen > n) return src;
  const total = n + extra;
  const out = new Uint8Array(total);
  out.set(src);
  let s = n - hdr, dst = total;
  const stop = n - clen;
  while (s > stop) {
    s--;
    let flags = out[s];
    for (let k = 0; k < 8; k++) {
      if (s <= stop) break;
      if (flags & 0x80) {
        s -= 2;
        const b0 = out[s], b1 = out[s + 1];
        const ln = (b1 >> 4) + 3;
        const disp = (((b1 & 15) << 8) | b0) + 3;
        for (let j = 0; j < ln; j++) { dst--; out[dst] = out[dst + disp]; }
      } else {
        s--; dst--; out[dst] = out[s];
      }
      flags = (flags << 1) & 0xff;
    }
  }
  return out;
}

export interface Arm {
  arm9: Uint8Array;
  base: number;
  overlays: Map<number, { bytes: Uint8Array; ram: number }>;
}

/** ARM9 (decompressed) and every overlay (decompressed when flagged). */
export function loadArm(rom: Uint8Array): Arm {
  const off = u32(rom, 0x20), size = u32(rom, 0x2c), base = u32(rom, 0x28);
  const arm9 = blz(rom.subarray(off, off + size));
  const fatOff = u32(rom, 0x48);
  const ot = u32(rom, 0x50), otSize = u32(rom, 0x54);
  const overlays = new Map<number, { bytes: Uint8Array; ram: number }>();
  for (let i = 0; i < Math.floor(otSize / 32); i++) {
    const v = Array.from({ length: 8 }, (_, k) => u32(rom, ot + i * 32 + k * 4));
    const s = u32(rom, fatOff + v[6] * 8), e = u32(rom, fatOff + v[6] * 8 + 4);
    let d = rom.subarray(s, e);
    if ((v[7] >>> 24) & 1) d = blz(d);
    overlays.set(v[0], { bytes: d, ram: v[1] });
  }
  return { arm9, base, overlays };
}

// ------------------------------------------------------------------ attack range geometry
const A_BUILDER = 0x020ffce8, A_BUILDER_END = 0x020ffe50, BUILDER_PUSH = 9, BUILDER_SUB = 0x14c, BUILDER_TABLE = 0x5c;
const A_FLOOD = 0x02128a7c, A_FLOOD_END = 0x02128be0, FLOOD_PUSH = 9, FLOOD_SUB = 0xfc, FLOOD_TABLE = 0x08;
const A_SEED_COUNTS = 0x02160284, A_SEED_ROWS = 0x02160298;
const N_CELLS = 30;

type Val = number | { sp: number } | null;   // integer constant | stack-relative address | unknown

/** Evaluate the straight-line stores that set up a table (mov / mvn / add / sub immediates, str, stm, push). */
function sim(d: Uint8Array, start: number, end: number): Map<number, Val> {
  const reg = new Map<number, Val>([[13, { sp: 0 }]]);
  const mem = new Map<number, Val>();
  const val = (r: number): Val => reg.get(r) ?? null;
  const hex = (x: number): string => (x >>> 0).toString(16).padStart(8, '0');
  for (let a = start; a < end; a += 4) {
    const w = u32(d, a - OV2_BASE);
    if (w >>> 28 !== 0xe) throw new Error(`range sim: conditional instruction ${hex(w)} at ${hex(a)}`);
    const kind = (w >>> 25) & 7;
    if (kind === 1) {
      const op = (w >>> 21) & 15, rn = (w >>> 16) & 15, rd = (w >>> 12) & 15;
      let imm = w & 0xff;
      const rot = ((w >>> 8) & 15) * 2;
      if (rot) imm = ((imm >>> rot) | (imm << (32 - rot))) >>> 0;
      if (op === 0xd) reg.set(rd, imm);
      else if (op === 0xf) reg.set(rd, ~imm >>> 0);
      else if (op === 4 || op === 2) {
        const s = val(rn), k = op === 4 ? imm : -imm;
        if (s !== null && typeof s === 'object') reg.set(rd, { sp: s.sp + k });
        else if (typeof s === 'number') reg.set(rd, (s + k) >>> 0);
        else reg.set(rd, null);
      } else throw new Error(`range sim: data op ${op} at ${hex(a)}`);
    } else if (kind === 0 && ((w >>> 21) & 15) === 0xd && !((w >>> 20) & 1) && (w & 0xff0) === 0) {
      reg.set((w >>> 12) & 15, val(w & 15));
    } else if (kind === 2 && (((w >>> 20) & 0x15) === 0x10)) {
      const rn = (w >>> 16) & 15, rd = (w >>> 12) & 15;
      let off = w & 0xfff;
      if (!((w >>> 23) & 1)) off = -off;
      const b = val(rn);
      if (b !== null && typeof b === 'object') mem.set(b.sp + off, val(rd));
    } else if (kind === 4) {
      const p = (w >>> 24) & 1, u = (w >>> 23) & 1, wb = (w >>> 21) & 1, l = (w >>> 20) & 1;
      const rn = (w >>> 16) & 15, rl = w & 0xffff;
      const regs: number[] = [];
      for (let i = 0; i < 16; i++) if ((rl >>> i) & 1) regs.push(i);
      if (l) throw new Error('range sim: ldm at ' + hex(a));
      const b = val(rn);
      if (b === null || typeof b !== 'object') continue;
      if (p === 1 && u === 0) {
        const base = b.sp - 4 * regs.length;
        regs.forEach((r, k) => mem.set(base + 4 * k, val(r)));
        if (wb) reg.set(rn, { sp: base });
      } else if (p === 0 && u === 1) {
        regs.forEach((r, k) => mem.set(b.sp + 4 * k, val(r)));
        if (wb) reg.set(rn, { sp: b.sp + 4 * regs.length });
      } else throw new Error(`range sim: stm form ${p}${u} at ${hex(a)}`);
    } else throw new Error(`range sim: unsupported instruction ${hex(w)} at ${hex(a)}`);
  }
  return mem;
}

function pairs(d: Uint8Array, start: number, end: number, npush: number, nsub: number, table: number): [number, number][] {
  const mem = sim(d, start, end);
  const sp = -(4 * npush + nsub);
  const out: [number, number][] = [];
  for (let k = 0; k < N_CELLS; k++) {
    const pr: number[] = [];
    for (const j of [0, 4]) {
      const v = mem.get(sp + table + 8 * k + j);
      if (typeof v !== 'number') throw new Error(`range geometry: cell ${k} is not a constant`);
      pr.push(v >>> 31 ? v - 2 ** 32 : v);
    }
    out.push([pr[0], pr[1]]);
  }
  return out;
}

export function rangeGeometry(ov2: Uint8Array, ram: number): Record<string, unknown> {
  if (ram !== OV2_BASE) throw new Error('overlay 2 is not at the expected address');
  const w32 = (a: number): number => u32(ov2, a - OV2_BASE);
  const offs = pairs(ov2, A_BUILDER, A_BUILDER_END, BUILDER_PUSH, BUILDER_SUB, BUILDER_TABLE);
  const offs2 = pairs(ov2, A_FLOOD, A_FLOOD_END, FLOOD_PUSH, FLOOD_SUB, FLOOD_TABLE);
  if (JSON.stringify(offs) !== JSON.stringify(offs2)) throw new Error('the two copies of the cell offset table differ');
  if (offs[0][0] !== 0 || offs[0][1] !== 0 || offs[1][0] !== 0 || offs[1][1] !== -1 || new Set(offs.map((o) => o.join(','))).size !== N_CELLS) throw new Error('range geometry: unexpected cell table');
  const counts = Array.from(ov2.subarray(A_SEED_COUNTS - OV2_BASE, A_SEED_COUNTS - OV2_BASE + 4));
  const rows = [0, 1, 2, 3].map((r) => Array.from(ov2.subarray(A_SEED_ROWS - OV2_BASE + 4 * r, A_SEED_ROWS - OV2_BASE + 4 * r + 4)));
  if (counts.join() !== '3,1,1,1' || rows[0].join() !== '0,1,9,25') throw new Error('range geometry: unexpected ray seeds');
  if (w32(0x020ff278) !== 0xe3550000 || w32(0x020ff27c) !== 0x1355004e) throw new Error('range geometry: Splash / Teleport test not found');
  if (w32(0x0210a2d0) !== 0xc3500a03 || w32(0x0210a2f4) !== 0xc3500a03) throw new Error('range geometry: height limit test not found');
  if ([0, 4, 8].map((o) => w32(0x02128e1c + o)).join() !== [0xe3550047, 0x1355004b, 0x13550055].join() || w32(0x02128e2c) !== 0x13550051) throw new Error('range geometry: object filter not found');
  return {
    offsets: offs.map((o) => [o[0], o[1]]),
    seedCounts: counts, seedRows: rows,
    heightLimit: 0x3000 / 4096,
    alwaysAllowedMoves: [0, 0x4e],
    objectFilterExempt: [0x47, 0x4b, 0x55, 0x51],
    source: 'overlay 2 0x020FFCE8 (cell table), 0x02128A7C (ray flood), 0x02160284/0x02160298 (ray seeds), 0x0210A224 (height test)',
  };
}

// ------------------------------------------------------------------ rules.json
export function buildRules(arm: Arm): Record<string, unknown> {
  const { arm9, base } = arm;
  if (base !== ARM9_BASE) throw new Error('ARM9 is not at the expected address');
  const u32s = (addr: number, n: number): number[] => Array.from({ length: n }, (_, i) => u32(arm9, addr - ARM9_BASE + 4 * i));
  const f32s = (addr: number, n: number): number[] => {
    const dv = new DataView(arm9.buffer, arm9.byteOffset, arm9.byteLength);
    return Array.from({ length: n }, (_, i) => dv.getFloat32(addr - ARM9_BASE + 4 * i, true));
  };
  const mat = (addr: number, rows: number, cols: number): number[][] => Array.from({ length: rows }, (_, r) => u32s(addr + r * cols * 4, cols));
  const pct = mat(0x020addc0, 17, 17), code = mat(0x020ae3e4, 17, 17);
  if (pct[0][12] !== 50 || pct[0][13] !== 0 || pct[0][16] !== 50) throw new Error('rules: type chart signature mismatch');
  const cm = [100, 0, 50, 200];
  for (let r = 0; r < 17; r++) for (let c = 0; c < 17; c++) if (cm[code[r][c]] !== pct[r][c]) throw new Error('rules: type chart tables disagree');
  const mult = f32s(0x020ae2f8, 7);
  if (mult.join() !== [1, 0, 0.5, 2, 4, 0, 0.25].join()) throw new Error('rules: multiplier table mismatch');
  const pairsOf = (a: number[]): number[][] => { const o: number[][] = []; for (let i = 0; i < a.length; i += 2) o.push(a.slice(i, i + 2)); return o; };
  const ov2 = arm.overlays.get(2);
  if (!ov2) throw new Error('rules: overlay 2 missing');
  const out = {
    typeChart: { n: 17, pct, code, codeMult: mult, dualCombine: mat(0x020ae3a4, 4, 4) },
    terrainAffinity: mat(0x020ae868, 17, 28),
    accuracyStage: { num: u32s(0x020ae314, 9), den: u32s(0x020ae338, 9), numDouble: u32s(0x020ae35c, 9), denDouble: u32s(0x020ae380, 9) },
    statStage: { normal: pairsOf(u32s(0x020add78, 18)), doubled: pairsOf(u32s(0x020add30, 18)) },
    multiStrike: { denominator: u32s(0x020ae2bc, 5), denominatorAbility46: u32s(0x020ae2e4, 5), thresholdAbility46: u32s(0x020ae2d0, 5) },
    rangeGeometry: rangeGeometry(ov2.bytes, ov2.ram),
    flankTables: Object.fromEntries([0x020ae26c, 0x020ae28c, 0x020ae29c, 0x020ae2ac].map((a) => ['0x' + a.toString(16), Array.from(arm9.subarray(a - ARM9_BASE, a - ARM9_BASE + 16))])),
  };
  if (out.statStage.normal[4].join() !== '1,1' || out.accuracyStage.num[4] !== 1) throw new Error('rules: stage tables signature mismatch');
  return out;
}

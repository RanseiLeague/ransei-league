// Pluggable RNG. An algorithm is stateless: its state is a plain number[] stored inside BattleState
// (so it is serialised and hashed). A bound `Rng` stream is what rule code consumes.
//
// Every random draw in the rules goes through randInt(rng, n), which has the game's exact
// Rand(n) semantics: floor(u32 * n / 2^32), and n == 0 returns 0 WITHOUT advancing the stream.

export interface RngAlgo {
  name: string;
  init(seed: number): number[];
  step(state: number[]): number; // mutates `state`, returns a uint32
}

export interface Rng { u32(): number }

// ---- 32x32 -> 64 multiply from 16-bit limbs (portable to C without 64-bit ints) -------------
// Returns [lo, hi] as uint32 values.
export function mul32x32(a: number, b: number): [number, number] {
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16;
  const p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1; // each < 2^32, exact
  const mid = (p00 >>> 16) + (p01 & 0xffff) + (p10 & 0xffff);        // < 3 * 2^16
  const lo = (((mid & 0xffff) << 16) | (p00 & 0xffff)) >>> 0;
  const hi = (p11 + (p01 >>> 16) + (p10 >>> 16) + (mid >>> 16)) >>> 0;
  return [lo, hi];
}

// ---- NitroSDK MATH_Rand 64-bit LCG (public SDK parameters) ----------------------------------
// State = state * 0x5D588B656C078965 + 0x269EC3 (mod 2^64); output = high 32 bits.
// State layout: [lo, hi].
const MUL_LO = 0x6c078965, MUL_HI = 0x5d588b65, ADD = 0x269ec3;

export const mathRand: RngAlgo = {
  name: 'mathRand',
  init(seed: number): number[] { return [seed >>> 0, 0]; },
  step(st: number[]): number {
    const lo = st[0] >>> 0, hi = st[1] >>> 0;
    const p = mul32x32(lo, MUL_LO);                                          // low x low, full 64 bits
    let nhi = (p[1] + Math.imul(lo, MUL_HI) + Math.imul(hi, MUL_LO)) >>> 0;  // cross terms, mod 2^32
    const nlo = (p[0] + ADD) >>> 0;
    if (nlo < p[0]) nhi = (nhi + 1) >>> 0;                                   // carry from the addend
    st[0] = nlo; st[1] = nhi;
    return nhi;
  },
};

// Sfc32 (public domain, Chris Doty-Humphrey). 4x uint32 state. Kept as an alternative algorithm.
export const sfc32: RngAlgo = {
  name: 'sfc32',
  init(seed: number): number[] {
    const st = [0x9e3779b9, 0x243f6a88, 0xb7e15162, seed >>> 0];
    for (let i = 0; i < 15; i++) sfc32.step(st);
    return st;
  },
  step(st: number[]): number {
    let a = st[0] | 0, b = st[1] | 0, c = st[2] | 0, d = st[3] | 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    st[0] = a >>> 0; st[1] = b >>> 0; st[2] = c >>> 0; st[3] = d >>> 0;
    return t >>> 0;
  },
};

/** The RNG used when no `deps.rng` is supplied: the game's own LCG. */
export const defaultRng: RngAlgo = mathRand;

export function streamOf(algo: RngAlgo, state: number[]): Rng {
  return { u32: () => algo.step(state) };
}

/** Game rand(n): floor(u32 * n / 2^32) in [0, n). n == 0 returns 0 and does not advance the stream. */
export function randInt(rng: Rng, n: number): number {
  if (n === 0) return 0;
  return mul32x32(rng.u32(), n >>> 0)[1];
}

// Scenario object-exclusion table (gimmick_exclusions.json), computed at build time from the supplied ROM: a tiny interpreter for the few ARM
// instructions involved evaluates the game's own exclusion routine for every rand(n) outcome. The browser has no disassembler library,
// so the instructions are decoded by hand here.
// Supported subset (anything else throws, so a different ROM build fails loudly instead of giving a wrong table):
//   data processing with cond: MOV / MVN (immediate or register, LSL by 0..31 immediate), CMP, ADD (the `addls pc, pc, rN, lsl #2` jump table)
//   LDR rd, [pc, #imm] (literal pool: only the RNG state address, never inspected), PUSH / POP {...} (POP with pc = return), B / Bcond, BL.
// BL targets are helper functions, answered by the host: ctx accessors (no-op), scenario key, rand, cell setter.
// No ROM data is stored here: the code is read from the supplied ROM at run time.
import { u32 } from './bytes.ts';

const FUNC = 0x02150e54;      // exclusion routine
const SETTER = 0x0210d774;    // sets the bit of cell (x, y)
const RAND = 0x0207175c;      // rand(&rng, n)
const FIELD = 0x02053958;     // battleState[4] & 0x7F
const CTX = [0x0204d90c, 0x0204d978];

export type Cell = [number, number];
interface RunResult { cells: Cell[]; draws: number[]; marks: number[] }

function condHolds(cc: number, n: number, z: number, c: number, v: number, pc: number): boolean {
  switch (cc) {
    case 0x0: return z === 1;                 // eq
    case 0x1: return z === 0;                 // ne
    case 0x2: return c === 1;                 // hs
    case 0x3: return c === 0;                 // lo
    case 0x4: return n === 1;                 // mi
    case 0x5: return n === 0;                 // pl
    case 0x8: return c === 1 && z === 0;      // hi
    case 0x9: return c === 0 || z === 1;      // ls
    case 0xa: return n === v;                 // ge
    case 0xb: return n !== v;                 // lt
    case 0xc: return z === 0 && n === v;      // gt
    case 0xd: return z === 1 || n !== v;      // le
    case 0xe: return true;                    // al
    default: throw new Error('unsupported condition ' + cc + ' at ' + pc.toString(16));
  }
}

export class ArmMachine {
  private d: Uint8Array;
  private base: number;
  constructor(d: Uint8Array, base: number) { this.d = d; this.base = base; }

  /** Execute FUNC for scenario key `field`; rand(n) calls return script[i] (clamped to n-1; 0 past the end). */
  run(field: number, script: number[]): RunResult {
    const r = new Array<number>(16).fill(0);
    let n = 0, z = 0, c = 0, v = 0;
    let pc = FUNC, si = 0, steps = 0;
    const cells: Cell[] = [], draws: number[] = [], marks: number[] = [];
    for (;;) {
      if (++steps > 20000) throw new Error('runaway');
      const w = u32(this.d, pc - this.base);
      const ok = condHolds(w >>> 28, n, z, c, v, pc);
      let npc = pc + 4;
      const reg = (i: number): number => (i === 15 ? pc + 8 : r[i]) >>> 0;
      const kind = (w >>> 25) & 7;
      if (kind === 0 || kind === 1) {
        // data processing
        const op = (w >>> 21) & 15, s = (w >>> 20) & 1, rn = (w >>> 16) & 15, rd = (w >>> 12) & 15;
        let b: number;
        if (kind === 1) { const rot = ((w >>> 8) & 15) * 2, i8 = w & 255; b = rot ? ((i8 >>> rot) | (i8 << (32 - rot))) >>> 0 : i8; }
        else {
          if ((w & 0x10) || (w & 0x60)) throw new Error('unsupported shifted operand at ' + pc.toString(16));   // register-specified shift, or LSR / ASR / ROR
          b = (reg(w & 15) << ((w >>> 7) & 31)) >>> 0;
        }
        if (op === 0xd || op === 0xf) {                   // MOV / MVN
          if (s || rn !== 0) throw new Error('unsupported MOV form at ' + pc.toString(16));
          if (rd === 15) throw new Error('MOV to pc at ' + pc.toString(16));
          if (ok) r[rd] = (op === 0xf ? ~b : b) >>> 0;
        } else if (op === 0xa) {                          // CMP
          if (!s || rd !== 0) throw new Error('unsupported CMP form at ' + pc.toString(16));
          if (ok) {
            const a = reg(rn), res = (a - b) >>> 0;
            n = res >>> 31; z = res === 0 ? 1 : 0; c = a >= b ? 1 : 0; v = (((a ^ b) & (a ^ res)) >>> 31) & 1;
          }
        } else if (op === 0x4 && rd === 15 && rn === 15 && !s) {   // ADD pc, pc, rm, lsl #n: jump table
          if (ok) npc = (reg(15) + b) >>> 0;
        } else throw new Error('unsupported data-processing op ' + op + ' at ' + pc.toString(16));
      } else if (kind === 2 || kind === 3) {
        // LDR rd, [pc, #+-imm] only (the literal pool)
        if (kind !== 2 || ((w >>> 20) & 0xff) !== 0x59 && ((w >>> 20) & 0xff) !== 0x51 || ((w >>> 16) & 15) !== 15) throw new Error('unsupported load/store at ' + pc.toString(16));
        if (ok) r[(w >>> 12) & 15] = 0xdead0000;       // the RNG state address: never inspected
      } else if (kind === 4) {
        const m = w & 0x0fff0000;
        if (m === 0x092d0000) { /* PUSH */ }
        else if (m === 0x08bd0000) { if (ok && (w & 0x8000)) return { cells, draws, marks }; }   // POP {.., pc} = return
        else throw new Error('unsupported block transfer at ' + pc.toString(16));
      } else if (kind === 5) {
        const off = ((w & 0xffffff) << 8) >> 6;           // signed 24 bit << 2
        const t = (pc + 8 + off) >>> 0;
        if (w & 0x01000000) {                              // BL
          if (ok) {
            if (CTX.includes(t)) { /* ctx accessors */ }
            else if (t === FIELD) r[0] = field;
            else if (t === RAND) {
              const nn = r[1], k = si < script.length ? script[si] : 0; si++;
              draws.push(nn); marks.push(cells.length); r[0] = k < nn ? k : nn - 1;
            } else if (t === SETTER) cells.push([r[0], r[1]]);
            else throw new Error('unexpected call ' + t.toString(16) + ' at ' + pc.toString(16));
          }
        } else if (ok) npc = t;
      } else throw new Error('unsupported instruction ' + w.toString(16) + ' at ' + pc.toString(16));
      pc = npc;
    }
  }
}

interface Outcome { script: number[]; draws: number[]; parts: Cell[][] }

/** All outcomes of one key. parts[i] are the cells set between draw i-1 and draw i (parts[0] before the first draw). */
function tree(m: ArmMachine, field: number): Outcome[] {
  const out: Outcome[] = [];
  const rec = (script: number[]): void => {
    const { cells, draws, marks } = m.run(field, script);
    if (script.length < draws.length) {
      for (let k = 0; k < draws[script.length]; k++) rec([...script, k]);
    } else {
      const bounds = [0, ...marks, cells.length];
      const parts: Cell[][] = [];
      for (let i = 0; i < bounds.length - 1; i++) parts.push(cells.slice(bounds[i], bounds[i + 1]));
      out.push({ script, draws, parts });
    }
  };
  rec([]);
  return out;
}

export interface Exclusions { [key: string]: { draws: number[]; fixed: number[][]; outcomes: number[][][][] } }

/** gimmick_exclusions.json from the decompressed battle code (bytes + load base). */
export function buildExclusions(ov2: Uint8Array, ram: number): Exclusions {
  const m = new ArmMachine(ov2, ram);
  const res: Exclusions = {};
  for (let field = 0; field < 128; field++) {
    const t = tree(m, field);
    const draws = t[0].draws;
    if (!draws.length && !t[0].parts[0].length) continue;
    if (t.some((x) => x.draws.join() !== draws.join())) throw new Error('draw counts depend on outcomes for key ' + field);
    const seg = new Map<string, Cell[]>();
    for (const o of t) {
      o.parts.forEach((pt, i) => {
        const key = i + ',' + (i > 0 ? o.script[i - 1] : 'n');
        const prev = seg.get(key);
        if (prev && JSON.stringify(prev) !== JSON.stringify(pt)) throw new Error('segment depends on earlier outcomes (key ' + field + ')');
        seg.set(key, pt);
      });
    }
    res[String(field)] = {
      draws: [...draws],
      fixed: seg.get('0,n')!.map((c) => [...c]),
      outcomes: draws.map((nn, p) => Array.from({ length: nn }, (_, k) => seg.get(p + 1 + ',' + k)!.map((c) => [...c]))),
    };
  }
  return res;
}

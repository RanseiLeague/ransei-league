// `tables`: gimmick type table, prop table, area masks, per-map placement, Log roll distances and item
// fallback tables. Field offsets are the game's own accessor bit ranges; no ROM data is stored here.
import { s32, u32 } from './bytes.ts';
import { parseMap } from './maps.ts';
import { rangeGeometry } from './rules.ts';
import type { Arm } from './rules.ts';
import type { MapObject, ParsedMap } from './maps.ts';

export const HEIGHT_SCALE = 25.0;

// [name, word offset, first bit, last bit]
const TYPE_FIELDS: [string, number, number, number][] = [
  ['uiModel', 0x10, 8, 15], ['elemA', 0x14, 0, 4], ['elemB', 0x14, 5, 9], ['w14_c', 0x14, 10, 10], ['objA', 0x14, 11, 17], ['objB', 0x14, 18, 24], ['w14_f', 0x14, 25, 31],
  ['initByte', 0x18, 0, 7], ['w18_b', 0x18, 8, 15], ['w18_c', 0x18, 16, 23], ['w18_d', 0x18, 24, 31],
  ['armyA', 0x1c, 0, 4], ['armyB', 0x1c, 5, 9], ['tagC', 0x1c, 10, 14], ['tagD', 0x1c, 15, 19], ['passClass', 0x1c, 20, 21], ['w1c_f', 0x1c, 22, 26], ['initState', 0x1c, 27, 30], ['w1c_h', 0x1c, 31, 31],
  ['w20_a', 0x20, 0, 7], ['w20_b', 0x20, 8, 15], ['w20_c', 0x20, 16, 18], ['w20_d', 0x20, 19, 23], ['category', 0x20, 24, 25], ['liftInit', 0x20, 26, 26],
  ['w24_a', 0x24, 0, 3], ['w24_b', 0x24, 4, 11], ['uiModel1', 0x24, 12, 19], ['uiModel2', 0x24, 20, 27],
];
const PROP_FIELDS: [string, number, number][] = [
  ['lift', 0, 4], ['p5', 5, 5], ['p6', 6, 7], ['p8', 8, 10], ['p11', 11, 12], ['p13', 13, 15], ['p16', 16, 17], ['p18', 18, 19], ['p20', 20, 24], ['p25', 25, 26],
];
const LIFT_PROPS = [0x48, 0x49, 0x4e, 0x51, 0x52, 0x53, 0x55, 0x59, 0x5e, 0x5a];
const ANIM_MODES = ['loop', 'loop', 'once', 'frozen'];
const ROLL_TABLE = 0x0215fc9c, DROP_THRESHOLDS = 0x02160354, DROP_WEIGHTS = 0x021603ac;

const bits = (w: number, lo: number, hi: number): number => (w >>> lo) & ((2 ** (hi - lo + 1)) - 1);

type Rec = Record<string, number | string | null>;

function decodeTypes(g: Uint8Array): Rec[] {
  const out: Rec[] = [];
  for (let k = 0; k < Math.floor(g.length / 40); k++) {
    const o = k * 40;
    let name = '';
    for (let i = 0; i < 16 && g[o + i] !== 0; i++) name += String.fromCharCode(g[o + i]);
    const d: Rec = { id: k, rawName: name, name: name !== 'dummy' ? name : 'gimmick' + k };
    for (const [f, off, lo, hi] of TYPE_FIELDS) d[f] = off === 0x10 ? g[o + 0x11] : bits(u32(g, o + off), lo, hi);
    out.push(d);
  }
  return out;
}

function decodeProps(b: Uint8Array): Rec[] {
  const out: Rec[] = [];
  for (let k = 0; k < Math.floor(b.length / 4); k++) {
    const w = u32(b, 4 * k);
    const d: Rec = { nnn: k, raw: w };
    for (const [f, lo, hi] of PROP_FIELDS) d[f] = bits(w, lo, hi);
    d.liftProp = LIFT_PROPS.includes(k) ? 1 : 0;
    d.animMode = ANIM_MODES[d.p6 as number];
    out.push(d);
  }
  return out;
}

/** Facing transform of an offset pair. */
const rot = (dx: number, dy: number, f: number): [number, number] => [[dx, dy], [-dy, dx], [dx, -dy], [dy, -dx]][f & 3] as [number, number];

/** Cells of the object's area: bit k of the GimmickRange mask = offset k, rotated by the facing, on the board. */
function areaCells(mask: number, offsets: number[][], x: number, y: number, facing: number, w: number, h: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let k = 0; k < 30; k++) {
    if ((mask >>> k) & 1) {
      const [dx, dy] = rot(offsets[k][0], offsets[k][1], facing);
      const cx = x + dx, cy = y + dy;
      if (cx >= 0 && cx < w && cy >= 0 && cy < h) out.push({ x: cx, y: cy });
    }
  }
  return out;
}

function decodeObjects(m: ParsedMap, types: Rec[], props: Rec[], rng: number[], offsets: number[][]): Record<string, unknown>[] {
  const res: Record<string, unknown>[] = [];
  m.objects.forEach((o: MapObject, i) => {
    const t = o.gimmick < types.length ? types[o.gimmick] : null;
    if (!t) return;
    const mode = o.kind;
    const d: Record<string, unknown> = {
      i, type: o.gimmick, name: t.name, x: o.x, y: o.y, facing: o.param < 4 ? o.param : null, mode,
      objA: t.objA, objB: t.objB, passClass: t.passClass, category: t.category,
    };
    if (mode === 2) d.cells = o.points.map((p) => ({ x: p[1], y: p[0] }));
    else d.params = o.points.map((p) => p[0] & 0xff);
    const pa = (t.objA as number) < props.length ? props[t.objA as number] : null;
    const wd = t.w20_d as number;
    d.area = areaCells(wd < rng.length ? rng[wd] : 1, offsets, o.x, o.y, o.param < 4 ? o.param : 0, m.width, m.height);
    d.liftH = 0;
    d.liftActive = t.liftInit;
    if (pa && pa.liftProp) d.liftH = pa.lift;
    res.push(d);
  });
  return res;
}

/** data/gimmicks.json. `get` / `paths` give the ROM files, `arm` the decompressed ARM9 / overlays. */
export function buildGimmicks(get: (p: string) => Uint8Array, mapPaths: string[], arm: Arm): Record<string, unknown> {
  const ov2 = arm.overlays.get(2);
  if (!ov2) throw new Error('gimmicks: overlay 2 missing');
  const d = ov2.bytes, b = ov2.ram;
  const types = decodeTypes(get('data/Gimmick.dat'));
  const props = decodeProps(get('data/GimmickObject.dat'));
  const rg = get('data/GimmickRange.dat');
  const rng = Array.from({ length: 30 }, (_, k) => u32(rg, 4 * k));
  const offsets = (rangeGeometry(d, b).offsets) as number[][];
  const rolls = Array.from({ length: 30 }, (_, r) => Array.from({ length: 5 }, (_, k) => s32(d, ROLL_TABLE - b + 0x14 * r + 4 * k)));
  const drops = {
    thresholds: Array.from({ length: 6 }, (_, k) => u32(d, DROP_THRESHOLDS - b + 4 * k)),
    weights: Array.from({ length: 7 }, (_, r) => Array.from(d.subarray(DROP_WEIGHTS - b + 5 * r, DROP_WEIGHTS - b + 5 * r + 5))),
  };
  const maps: Record<string, unknown> = {};
  for (const p of [...mapPaths].sort()) {
    const mid = p.slice(p.lastIndexOf('/') + 1).slice(3, -4);
    const m = parseMap(get(p));
    maps[mid] = { w: m.width, h: m.height, objects: decodeObjects(m, types, props, rng, offsets) };
  }
  return { doc: 'gimmick tables', heightScale: HEIGHT_SCALE, liftProps: LIFT_PROPS, types, props, ranges: rng, rollTable: rolls, dropTable: drops, maps };
}

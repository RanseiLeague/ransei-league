// MLSP battle map files (data/map/mapNN_MM.bin). 
import { u16, u32 } from './bytes.ts';

export interface MapStart { slot: number; x: number; y: number; side: number; flag: number }
export interface MapCell { heights: number[]; terrain: number; startSlot: number; marker: number; zone: number }
export interface MapObject { gimmick: number; x: number; y: number; param: number; kind: number; points: [number, number][]; size: number }
export interface ParsedMap {
  width: number; height: number; filesize: number; size16: number; gridOff: number; tailOff: number; nobj: number;
  starts: MapStart[]; cells: MapCell[]; objects: MapObject[];
}

export function parseMap(b: Uint8Array): ParsedMap {
  if (b[0] !== 0x4d || b[1] !== 0x4c || b[2] !== 0x53 || b[3] !== 0x50) throw new Error('MLSP: bad magic');
  const size16 = u16(b, 4);
  const w = b[6];
  const h = b[8];
  const gridOff = u16(b, 0x0a);
  const tailOff = u16(b, 0x0c);
  const nobj = u16(b, 0x0e);
  if (gridOff + w * h * 40 > b.length) throw new Error('MLSP: grid exceeds file');
  const starts: MapStart[] = [];
  for (let i = 0; i < 32; i++) {
    const x = b[0x10 + i * 4], y = b[0x11 + i * 4], side = b[0x12 + i * 4], flag = b[0x13 + i * 4];
    if (x || y || side || flag) starts.push({ slot: i, x, y, side, flag });
  }
  const cells: MapCell[] = [];
  for (let i = 0; i < w * h; i++) {
    const o = gridOff + i * 40;
    const heights: number[] = [];
    for (let k = 0; k < 9; k++) heights.push(u32(b, o + k * 4) / 4096); // unsigned, like the Python reference
    cells.push({ heights, terrain: b[o + 36], startSlot: b[o + 37], marker: b[o + 38], zone: b[o + 39] });
  }
  const offs: number[] = [];
  for (let i = 0; i < nobj; i++) offs.push(u32(b, tailOff + i * 4));
  offs.push(b.length - tailOff);
  const objects: MapObject[] = [];
  for (let i = 0; i < nobj; i++) {
    const a = tailOff + offs[i];
    const e = tailOff + offs[i + 1];
    const kind = u32(b, a + 4);
    const n = u32(b, a + 8);
    if (n > 4096 || a + 12 + 4 * n > b.length) throw new Error('MLSP: object record out of range');
    const points: [number, number][] = [];
    for (let k = 0; k < n; k++) points.push([u16(b, a + 12 + 4 * k), u16(b, a + 14 + 4 * k)]);
    objects.push({ gimmick: b[a], x: b[a + 1], y: b[a + 2], param: b[a + 3], kind, points, size: e - a });
  }
  return { width: w, height: h, filesize: b.length, size16, gridOff, tailOff, nobj, starts, cells, objects };
}

/** Gimmick.dat names (17-byte field); records the ROM calls "dummy" become "gimmick<N>". */
export function gimmickNames(g: Uint8Array): string[] {
  const out: string[] = [];
  for (let k = 0; k < Math.floor(g.length / 40); k++) {
    let s = '';
    for (let i = 0; i < 17 && g[k * 40 + i] !== 0; i++) s += String.fromCharCode(g[k * 40 + i]);
    out.push(s === 'dummy' ? 'gimmick' + k : s);
  }
  return out;
}

/** Battle prop model id (graphics/ikusa_obj/OBJnnn) per Gimmick.dat record; 0x94 = none. */
export function gimmickModels(g: Uint8Array): number[] {
  const out: number[] = [];
  for (let k = 0; k < Math.floor(g.length / 40); k++) out.push(g[k * 40 + 17]);
  return out;
}

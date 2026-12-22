// Battle minimap data (export): which minimap art each Map.dat record uses and the map grid size.
import { u32, u8 } from './bytes.ts';
import { jsonBytes } from './json.ts';
import type { BuildContext, PackFile } from './types.ts';

export const ORIGIN = [0x80, 0x54];   // pixel of the grid centre on the top screen
export const UNIT_OFS = [-3, -7];     // unit pawn position = cell pixel + this
export const MARK_OFS = [-4, -5];     // banner / camp marker position

export function buildMinimap(ctx: BuildContext): PackFile[] {
  const rec = ctx.get('data/Map.dat');
  const records = [];
  const two = (n: number): string => String(n).padStart(2, '0');
  for (let i = 0; i < Math.floor(rec.length / 24); i++) {
    const w0 = u32(rec, i * 24), w2 = u32(rec, i * 24 + 8);
    const nn = w0 & 0x3f, mm = (w0 >>> 6) & 7;
    const name = `data/map/map${two(nn)}_${two(mm)}.bin`;
    let W: number | null = null, H: number | null = null;
    if (ctx.has(name)) { const m = ctx.get(name); W = u8(m, 6); H = u8(m, 8); }
    records.push({ record: i, map: nn, variant: mm, minimap: (w2 >>> 13) & 31, w: W, h: H });
  }
  ctx.counts.minimapRecords = records.length;
  return [{ path: 'minimap/minimap.json', bytes: jsonBytes({ version: 1, origin: ORIGIN, unitOfs: UNIT_OFS, markOfs: MARK_OFS, records }) }];
}

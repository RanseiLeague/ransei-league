// Castle-town building layout: per kingdom the 7 buildings with their icon numbers
// (Building.dat) and the ROM's icon spot on the 272 x 208 castle-town picture (overlay 1 table, 119 x 16 bytes: s32 x, y, w, h).
// Read from the player's ROM; nothing is stored in the repo. Output: viewer/castletown/castletown.json (labs/singleplayer/castletown.js).
import { loadTable } from './tables.ts';
import { loadArm } from './rules.ts';
import { jsonBytes } from './json.ts';
import type { BuildContext, PackFile } from './types.ts';

const TABLE = 0x02138EF0, OVL = 1, N = 119;

export function buildCastletown(ctx: BuildContext, arm = loadArm(ctx.rom)): PackFile[] {
  const ov = arm.overlays.get(OVL);
  if (!ov) throw new Error('castletown: overlay 1 not found');
  const bld = loadTable(ctx, 'Building'), kuni = loadTable(ctx, 'Kuni');
  if (bld.length !== N) throw new Error('castletown: Building.dat has ' + bld.length + ' records, expected ' + N);
  const dv = new DataView(ov.bytes.buffer, ov.bytes.byteOffset, ov.bytes.byteLength);
  const kingdoms = kuni.map((k, ki) => ({
    k: ki, name: k.name,
    buildings: bld.filter((b) => b.kingdom === ki).map((b) => {
      const o = TABLE - ov.ram + (b.index as number) * 16, x = dv.getInt32(o, true), y = dv.getInt32(o + 4, true), w = dv.getInt32(o + 8, true), h = dv.getInt32(o + 12, true);
      return { i: b.index, name: b.name, fn: b.w20_e, icons: [b.w20_b, b.w20_c, b.w20_d], x: x < 0 ? null : x, y: x < 0 ? null : y, w: x < 0 ? null : w, h: x < 0 ? null : h };
    }),
  }));
  return [{ path: 'castletown/castletown.json', bytes: jsonBytes({ version: 1, picture: [272, 208], source: 'ov1 0x' + TABLE.toString(16).toUpperCase().padStart(8, '0'), kingdoms }) }];
}

// DS UI kit art: every 2D archive the battle / menu screens use, as atlases + manifest.
// Cell archives -> atlas of rendered cells + NANR animations; BG archives -> a plain tiles-in-file-order image. No ROM data here.
import { animsOf, bgr, chunk, loadArchive, packAtlas, parseNclr, parseNcer, parseNcgr, renderCell } from './cells.ts';
import type { Oam } from './cells.ts';
import { u16, u32 } from './bytes.ts';
import { jsonBytes } from './json.ts';
import { encodePng } from './png.ts';
import type { BuildContext, PackFile } from './types.ts';

const G = 'graphics/';
const ARCHIVES: [string, string][] = [
  ['cmn', G + 'common/10_02_parts_common_lo.G2DR'],
  ['msgwin', G + 'common/11_00_parts_sis_msgwin_up.G2DR'],
  ['usual_up', G + 'common/11_01_parts_usual_up.G2DR'],
  ['usual_lo', G + 'common/11_02_parts_usual_lo.G2DR'],
  ['start', G + 'ikusa/start/04_01_parts_ikusastart_lo.G2DR'],
  ['victory', G + 'ikusa/winlose/04_01_parts_victory_lo.G2DR'],
  ['defeat', G + 'ikusa/winlose/04_01_parts_defeat_lo.G2DR'],
  ['result', G + 'ikusa/result/04_01_parts_ikusaresult_lo.G2DR'],
  ['info_up', G + 'info/06_00_parts_bushopokemoninfo_up.G2DR'],
  ['info_lo', G + 'info/06_03_parts_bushopokemoninfo_lo.G2DR'],
  ['info_lo2', G + 'info/06_03_parts_bushopokemoninfo2_lo.G2DR'],
  ['info_list', G + 'info/06_04_parts_busholist_lo.G2DR'],
  ['config', G + 'config/07_01_parts_config_lo.G2DR'],
  ...Array.from({ length: 23 }, (_, n): [string, string] => ['minimap' + String(n).padStart(2, '0'), G + `ikusa/minimap/04_00_parts_minimap${String(n).padStart(2, '0')}_00up.G2DR`]),
];
const BGS: [string, string][] = [
  ['bg_ikusamap_up', G + 'ikusa/04_00_BG_ikusamap_up.G2DR'],
  ['bg_ikusamap_up_00', G + 'ikusa/04_00_BG_ikusamap_up_00.G2DR'],
  ['bg_usual_up', G + 'common/11_01_BG_usual_up.G2DR'],
  ['bg_usual_lo', G + 'common/11_02_BG_usual_lo.G2DR'],
  ['bg_result_up', G + 'ikusa/result/04_00_BG_ikusaresult_00_up.G2DR'],
  ['bg_result_lo', G + 'ikusa/result/04_01_BG_ikusaresult_lo.G2DR'],
  ['bg_info_up', G + 'info/06_00_BG_bushopokemoninfo_up.G2DR'],
  ['bg_info_lo', G + 'info/06_03_BG_bushopokemoninfo_lo.G2DR'],
  ['bg_list_lo', G + 'info/06_04_BG_busholist_lo.G2DR'],
  ['bg_typesearch_lo', G + 'info/06_06_BG_typesearch_lo.G2DR'],
];

/** World-map pictures (PACK_VERSION 61): the world (544 x 448) and the 17 castle-town pictures (272 x 208). Plain PNG files `uiart/<key>.png`, NOT in uiart.json
 * (only the browser-built pack has them; the golden compares them with the generic _out/png dump instead). */
export const WORLD_MAP_BGS: [string, string][] = [
  ['bg_ransemap_01_lo', G + 'strategy/03_01_BG_ransemap_01_lo.G2DR'],
  ...Array.from({ length: 17 }, (_, n): [string, string] => { const nn = String(n).padStart(2, '0'); return [`bg_castlemap_${nn}_lo`, G + `strategy/castlemap/03_05_BG_castlemap_${nn}_lo.G2DR`]; }),
];

/** Per-archive removal of the DS key-letter chips, each a separate OAM layer under / over the button body (the original asset layers are kept, never cropped). */
function dropChips(key: string, cells: Oam[][]): Oam[][] {
  const sz = (o: Oam, w: number, h: number): boolean => o.w === w && o.h === h;
  if (key === 'config') return cells.map((c, i) => c.filter((o) => !([0, 1].includes(i) && o.pal === 0 && o.tile === 0 && sz(o, 16, 16))));
  if (key === 'info_lo' || key === 'info_lo2') cells = cells.map((c) => c.filter((o) => !([89, 94].includes(o.tile) && [4, 5].includes(o.pal) && sz(o, 16, 16))));
  if (key === 'info_lo') cells = cells.map((c) => c.filter((o) => !(o.pal === 0 && o.y === 16 && o.h === 16 && [16, 32].includes(o.w) && [233, 255, 259, 263, 267].includes(o.tile))));
  if (key === 'result') cells = cells.map((c, i) => c.filter((o) => !([105, 106].includes(i) && o.tile === 144 && o.pal === 0 && sz(o, 16, 16))));
  if (key === 'info_list') cells = cells.map((c) => c.filter((o) => !(o.pal === 0 && o.y === 16 && [200, 226, 238].includes(o.tile))));
  return cells;
}

/** Cell archive -> atlas PNG `<dir>/<key>.png` + manifest entry. A missing part throws the Python KeyError text, e.g. `'nclr'`. */
export function exportCells(ctx: BuildContext, key: string, path: string, files: PackFile[], dir = 'uiart'): Record<string, unknown> {
  const r = loadArchive(ctx.get(path));
  for (const k of ['ncgr', 'nclr', 'ncer'] as const) if (!r[k]) throw new Error(`'${k}'`);
  const g = parseNcgr(r.ncgr!), pal = parseNclr(r.nclr!), parsed = parseNcer(r.ncer!);
  const cells = dropChips(key, parsed.cells);
  const at = packAtlas(cells.map((c) => (c.length ? renderCell(g, c, pal, parsed.shift) : null)));
  files.push({ path: `${dir}/${key}.png`, bytes: at.png });
  return { kind: 'cells', image: `${dir}/${key}.png`, w: at.w, h: at.h, cells: at.rects, anims: animsOf(r, true) };
}

function exportBg(ctx: BuildContext, key: string, path: string, files: PackFile[]): Record<string, unknown> {
  const r = loadArchive(ctx.get(path));
  const c = chunk(r.ncgr!, 'RAHC');
  const ty = u16(c, 8), tx = u16(c, 10), depth = u32(c, 12), data = c.subarray(0x20), pal = parseNclr(r.nclr!);
  const bpp8 = depth === 4, W = tx * 8, H = ty * 8, rgba = new Uint8Array(W * H * 4);
  for (let t = 0; t < ty * tx; t++) {
    const X0 = (t % tx) * 8, Y0 = Math.floor(t / tx) * 8;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const v = bpp8 ? data[t * 64 + y * 8 + x] : (data[t * 32 + y * 4 + (x >> 1)] >> (4 * (x & 1))) & 15;
        const [rr, gg, bb] = v < pal.length ? bgr(pal[v]) : [0, 0, 0];
        const p = ((Y0 + y) * W + X0 + x) * 4;
        rgba[p] = rr; rgba[p + 1] = gg; rgba[p + 2] = bb; rgba[p + 3] = 255;
      }
    }
  }
  files.push({ path: `uiart/${key}.png`, bytes: encodePng(rgba, W, H) });
  return { kind: 'bg', image: `uiart/${key}.png`, w: W, h: H, bpp: bpp8 ? 8 : 4 };
}

export function buildUiart(ctx: BuildContext): PackFile[] {
  const files: PackFile[] = [];
  const atlases: Record<string, unknown> = {};
  for (const [k, p] of ARCHIVES) atlases[k] = exportCells(ctx, k, p, files);
  for (const [k, p] of BGS) atlases[k] = exportBg(ctx, k, p, files);
  for (const [k, p] of WORLD_MAP_BGS) exportBg(ctx, k, p, files);   // files only: no manifest entry (see WORLD_MAP_BGS)
  files.push({ path: 'uiart/uiart.json', bytes: jsonBytes({ version: 1, atlases }) });
  return files;
}

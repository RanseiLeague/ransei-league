// Battle HUD graphics (export): atlases from the two battle-board G2DR archives + move-streak archives, type badges, power star.
// Layout knowledge in GROUPS (cell indices of digit / button / text groups) is carried over from the Python tool.
import { animsOf, bgr, loadArchive, packAtlas, parseNclr, parseNcer, parseNcgr, renderCell } from './cells.ts';
import type { Archive, Oam } from './cells.ts';
import { jsonBytes } from './json.ts';
import { encodePng } from './png.ts';
import type { BuildContext, PackFile } from './types.ts';

export const HUD_ARCHIVES: Record<string, string> = {
  lo: 'graphics/ikusa/04_01_parts_ikusamap_lo.G2DR',
  up: 'graphics/common/11_03_parts_ikusamap_up.G2DR',
  waza: 'graphics/ikusa/waza/04_01_parts_waza_lo.G2DR',   // shared palettes (per-type gradient strips, banks 0..18) + two burst bubbles
};
const wazaDir = (t: number, side: string): string => `graphics/ikusa/waza/04_01_parts_waza_${String(t).padStart(2, '0')}_${side}_lo.G2DR`;

export const GROUPS = {
  lo: {
    digits: { green: 161, orange: 171, white: 181, green2: 193, brown: 203, blue: 213, red: 223, link: 149 },
    text: {
      super: 317, notvery: 318, noeffect: 319, crit: 320, again: 321, heal: 335, miss: 336,
      atk_up: 322, atk_down: 323, acc_up: 324, acc_down: 325, def_up: 326, def_down: 327, move_up: 328, move_down: 329,
      spd_up: 330, spd_down: 331, crit_up: 332, crit_down: 333, hp_up: 334,
    },
    bubble: { yellow: 233, orange: 234, grey: 235 }, percent: 159,
    marker: 140,
    bar_bg: { green: 141, orange: 142, blue: 143, red: 144 },
    bar_fill: { green: 145, orange: 146, blue: 147, red: 148 },
    buttons: { normal: 352, normal_sel: 355, off: 354, off_sel: 356, red: 125, red_sel: 126 },
    cmd: { fight: [115, 116, 117, 119], wait: [120, 121, 122, 124], back: [256, 257, 256, 257], end_turn: [261, 262, 263, 263], info: [127, 129, 127, 129], cancel: [251, 252, 251, 252] },
  },
  up: { arrow_down: [117, 118, 119, 120, 121] },
};

// OAM palette banks beyond the NCLR in the `up` archive (observed pixel match): OAM bank 7 -> NCLR 5, 10 -> 8, 11 -> 9.
const PALMAP: Record<string, Record<number, number>> = { up: { 7: 5, 10: 8, 11: 9 } };
const CHIP_TILES = new Set([162, 163, 170, 177, 205, 207]);
const TYPE_ARCHIVE = 'graphics/info/06_06_parts_typesearch_lo.G2DR';
const TYPE_CELL0 = 6, TYPE_STRIDE = 6, N_TYPES = 17;
const TYPE2_ARCHIVE = 'graphics/common/11_01_parts_usual_up.G2DR';   // compact type labels (cell = type id)
const N_TYPE2_CELLS = 17;
const STAR_CELL = 92, STAR_PAL = 9;

function readArchive(ctx: BuildContext, key: string): { r: Archive; pal: number[] } {
  if (key.startsWith('waza_')) {   // streak archive: art + cells + anims only, the palette comes from waza_lo
    const r = loadArchive(ctx.get(wazaDir(Number(key.slice(5, 7)), key[8])));
    return { r, pal: parseNclr(loadArchive(ctx.get(HUD_ARCHIVES.waza)).nclr!) };
  }
  const r = loadArchive(ctx.get(HUD_ARCHIVES[key]));
  return { r, pal: parseNclr(r.nclr!) };
}

function buildAtlas(ctx: BuildContext, key: string, files: PackFile[]): Record<string, unknown> {
  const { r, pal } = readArchive(ctx, key);
  const g = parseNcgr(r.ncgr!);
  const parsed = parseNcer(r.ncer!), shift = parsed.shift;
  let cells = parsed.cells;
  if (key === 'lo') {   // the DS key chips (A / B / X / Y / START badges) are separate OAMs; the port draws buttons without them
    cells = cells.map((c) => c.filter((o: Oam) => !(o.pal === 0 && CHIP_TILES.has(o.tile) && ((o.w === 16 && o.h === 16) || (o.w === 32 && o.h === 16)))));
  }
  const at = packAtlas(cells.map((c) => (c.length ? renderCell(g, c, pal, shift, PALMAP[key]) : null)));
  files.push({ path: `hud/${key}.png`, bytes: at.png });
  const palettes = Array.from({ length: Math.floor(pal.length / 16) }, (_, b) =>
    Array.from({ length: 16 }, (_, k) => '#' + bgr(pal[b * 16 + k]).map((v) => v.toString(16).padStart(2, '0')).join('')));
  return { image: key + '.png', w: at.w, h: at.h, cells: at.rects, anims: animsOf(r, false), palettes, tile_shift: shift };
}

function typeIcons(ctx: BuildContext, files: PackFile[]): Record<string, unknown> {
  const r = loadArchive(ctx.get(TYPE_ARCHIVE));
  const g = parseNcgr(r.ncgr!), pal = parseNclr(r.nclr!), { cells, shift } = parseNcer(r.ncer!);
  const types: unknown[] = [];
  for (let t = 0; t < N_TYPES; t++) {
    const im = renderCell(g, cells[TYPE_CELL0 + TYPE_STRIDE * t], pal, shift)!;
    const fn = String(t).padStart(2, '0') + '.png';
    files.push({ path: 'hud/types/' + fn, bytes: encodePng(im.rgba, im.w, im.h) });
    types.push({ file: 'types/' + fn, w: im.w, h: im.h });
  }
  return { cell0: TYPE_CELL0, stride: TYPE_STRIDE, types };
}

function typeIcons2(ctx: BuildContext, files: PackFile[]): Record<string, unknown> {
  const r = loadArchive(ctx.get(TYPE2_ARCHIVE));
  const g = parseNcgr(r.ncgr!), pal = parseNclr(r.nclr!), { cells, shift } = parseNcer(r.ncer!);
  const types: unknown[] = [];
  for (let t = 0; t < N_TYPE2_CELLS; t++) {
    const im = renderCell(g, cells[t], pal, shift)!;   // the cells have no transparent padding (Python trims it when present; same here if it ever occurs)
    const fn = String(t).padStart(2, '0') + '.png';
    files.push({ path: 'hud/types2/' + fn, bytes: encodePng(im.rgba, im.w, im.h) });
    types.push({ file: 'types2/' + fn, w: im.w, h: im.h });
  }
  return { archive: TYPE2_ARCHIVE, cell0: 0, types };
}

function star(ctx: BuildContext, files: PackFile[]): Record<string, unknown> {
  const r = loadArchive(ctx.get(HUD_ARCHIVES.up));
  const g = parseNcgr(r.ncgr!);
  let pal = parseNclr(r.nclr!);
  const { cells, shift } = parseNcer(r.ncer!);
  const bank = pal.slice(STAR_PAL * 16, STAR_PAL * 16 + 16);
  pal = [...pal, ...bank, ...bank];   // OAM bank 10 / 11 -> the star palette
  const im = renderCell(g, cells[STAR_CELL], pal, shift)!;
  files.push({ path: 'hud/star.png', bytes: encodePng(im.rgba, im.w, im.h) });
  return { file: 'star.png', w: im.w, h: im.h, cell: STAR_CELL, max: 5 };
}

export function buildHud(ctx: BuildContext): PackFile[] {
  const files: PackFile[] = [];
  const atlases: Record<string, unknown> = {};
  for (const k of Object.keys(HUD_ARCHIVES)) atlases[k] = buildAtlas(ctx, k, files);
  const streaks: Record<string, Record<string, unknown>> = {};
  for (let t = 0; t < 19; t++) {
    const id = String(t).padStart(2, '0');
    streaks[id] = {};
    for (const sd of 'LR') streaks[id][sd] = buildAtlas(ctx, `waza_${id}_${sd}`, files);
  }
  const typeicons = typeIcons(ctx, files);
  const typeicons2 = typeIcons2(ctx, files);
  const starDoc = star(ctx, files);
  files.push({ path: 'hud/hud.json', bytes: jsonBytes({ version: 1, atlases, groups: GROUPS, streaks, typeicons, typeicons2, star: starDoc }) });
  return files;
}

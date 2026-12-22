// Strategy-map art (): the 17 kingdom castle sprites (cell 0 of each
// graphics/strategy/icon_castle archive) and every graphics/strategy/**/*_parts_*.G2DR cell archive as atlases + manifest.
import { loadArchive, parseNclr, parseNcer, parseNcgr, renderCell } from './cells.ts';
import { exportCells } from './uiart.ts';
import { cstr, gameText } from './tables.ts';
import { jsonBytes } from './json.ts';
import { encodePng } from './png.ts';
import type { BuildContext, PackFile } from './types.ts';

const two = (n: number): string => String(n).padStart(2, '0');

export function buildCastles(ctx: BuildContext): PackFile[] {
  const files: PackFile[] = [];
  let names: string[] = [];
  if (ctx.has('data/Kuni.dat')) {   // Kuni.dat: 24-byte records, name in bytes 0..10 (same decode as the Kuni table)
    const d = ctx.get('data/Kuni.dat');
    names = Array.from({ length: Math.floor(d.length / 24) }, (_, i) => gameText(cstr(d.subarray(i * 24, i * 24 + 11))));
  }
  const kingdoms: unknown[] = [];
  for (let n = 0; n < 17; n++) {
    const r = loadArchive(ctx.get(`graphics/strategy/icon_castle/03_01_parts_castleicon_${two(n)}_lo.G2DR`));
    const g = parseNcgr(r.ncgr!), pal = parseNclr(r.nclr!), { cells, shift } = parseNcer(r.ncer!);
    const im = renderCell(g, cells[0], pal, shift)!;
    files.push({ path: `castles/${two(n)}.png`, bytes: encodePng(im.rgba, im.w, im.h) });
    kingdoms.push({ i: n, name: n < names.length ? names[n] : null, w: im.w, h: im.h, ox: im.ox, oy: im.oy, cells: cells.length });
  }
  files.push({ path: 'castles/castles.json', bytes: jsonBytes({ version: 1, cell: 0, kingdoms }) });
  return files;
}

export function* buildStrategyArt(ctx: BuildContext): Generator<PackFile> {
  const paths = [...ctx.fs.keys()].filter((p) => p.startsWith('graphics/strategy/') && p.includes('_parts_') && p.endsWith('.G2DR')).sort();
  const atlases: Record<string, unknown> = {}, skipped: { path: string; why: string }[] = [];
  let k = 0;
  for (const p of paths) {
    const key = p.slice('graphics/strategy/'.length, -'.G2DR'.length).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const out: PackFile[] = [];
    try {
      const m = exportCells(ctx, key, p, out, 'strategyart');
      m.image = `strategyart/${key}.png`; m.path = p;
      atlases[key] = m;
      yield* out;
    } catch (e) {
      skipped.push({ path: p, why: String((e as Error).message).slice(0, 80) });
    }
    ctx.report(++k, paths.length);
  }
  ctx.counts.strategyAtlases = Object.keys(atlases).length;
  yield { path: 'strategyart/strategyart.json', bytes: jsonBytes({ version: 1, atlases, skipped }) };
}

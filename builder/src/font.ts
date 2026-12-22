// The game's own text fonts: two 1bpp glyph tables in ARM9 overlay 10 (BLZ-compressed in the ROM),
// found by their structure (space blank, digits one width and inked, A..Z inked, zero padding bits), not by a fixed offset.
import { encodePng } from './png.ts';
import { jsonBytes } from './json.ts';
import { loadArm } from './rules.ts';
import type { BuildContext, PackFile } from './types.ts';

const FIRST = 0x20, LAST = 0xf0;   // codes 0xF1+ are other data
const FONTS: Record<string, [number, number, number]> = { font: [19, 10, 14], small: [12, 8, 11] };   // name: record bytes, cell width, cell height
// Accented letters at codes 0x80.. (message text reaches them as ESC 'k' <b> ESC 'H', glyph code = b - ESC_K_OFFSET). Other glyphs are not mapped.
const EXTENDED: [number, string][] = [[0x80, 'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎ'], [0x90, 'ÑÒÓÔÕÖŒØÙÚÛÜ'], [0x9d, '¡ßàáâãäåæçèéêëìíîï'], [0xb0, 'ñòóôõöœøùúûüý·¿'],
  [0xc2, '—–…‘’“”±×÷♂♀°'], [0xd1, '¢£★'], [0xdb, '♠♥♦♣'], [0xe1, '♪ĀĪŪĒŌāīūēō™'], [0xef, '©®']];
const ESC_K_OFFSET = 0x22;

function valid(d: Uint8Array, o: number, rec: number, cw: number, ch: number): boolean {
  if (o + rec > d.length || d[o] > 16) return false;
  const pad = rec * 8 - 8 - cw * ch;
  return pad === 0 || (d[o + rec - 1] & ((1 << pad) - 1)) === 0;
}

export function findTable(d: Uint8Array, rec: number, cw: number, ch: number): number | null {
  const inked = (o: number): boolean => { for (let i = 1; i < rec; i++) if (d[o + i]) return true; return false; };
  for (let s = 0; s < d.length - 95 * rec; s++) {
    if (d[s] < 1 || d[s] > 6 || inked(s)) continue;
    const r = (c: number): number => s + (c - FIRST) * rec;
    const w0 = d[r(0x30)];
    if (w0 < 3 || w0 > 8) continue;
    let ok = true;
    for (let c = 0x30; c < 0x3a && ok; c++) ok = d[r(c)] === w0 && inked(r(c));
    for (let c = 0x41; c < 0x5b && ok; c++) ok = inked(r(c));
    for (let i = 0; i < 95 && ok; i++) ok = valid(d, s + i * rec, rec, cw, ch);
    if (ok) return s;
  }
  return null;
}

export function buildFont(ctx: BuildContext): PackFile[] {
  const ov = loadArm(ctx.rom).overlays.get(10);
  if (!ov) throw new Error('overlay 10 not found');
  const d = ov.bytes;
  const files: PackFile[] = [];
  for (const [name, [rec, cw, ch]] of Object.entries(FONTS)) {
    const s = findTable(d, rec, cw, ch);
    if (s === null) throw new Error(name + ' font table not found in overlay 10');
    const widths: number[] = [];
    const bitmaps: number[][] = [];   // per glyph: cw*ch bits, row-major
    for (let c = FIRST; c <= LAST; c++) {
      const o = s + (c - FIRST) * rec;
      if (!valid(d, o, rec, cw, ch)) break;
      const bits: number[] = [];
      for (let i = 1; i < rec; i++) for (let k = 7; k >= 0; k--) bits.push((d[o + i] >> k) & 1);
      widths.push(d[o]);
      bitmaps.push(bits);
    }
    const n = widths.length, cols = 16, rows = Math.floor((n + 15) / 16);
    const W = cols * cw, H = rows * ch, rgba = new Uint8Array(W * H * 4);
    bitmaps.forEach((bm, i) => {
      const x0 = (i % cols) * cw, y0 = Math.floor(i / cols) * ch;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (bm[y * cw + x]) rgba.fill(255, ((y0 + y) * W + x0 + x) * 4, ((y0 + y) * W + x0 + x) * 4 + 4);
    });
    const ascii: Record<string, number> = {};
    for (let c = 0x20; c < 0x7f; c++) ascii[String.fromCharCode(c)] = c - FIRST;
    const unicode: Record<string, number> = {};
    for (const [c, run] of EXTENDED) Array.from(run).forEach((u, i) => { if (c + i - FIRST < n) unicode[u] = c + i - FIRST; });
    files.push({ path: `font/${name}.png`, bytes: encodePng(rgba, W, H) });
    files.push({ path: `font/${name}.json`, bytes: jsonBytes({ cell: [cw, ch], cols, first: FIRST, count: n, widths, ascii, unicode, escK: ESC_K_OFFSET, source: 'overlay 10 + 0x' + s.toString(16) }) });
  }
  return files;
}

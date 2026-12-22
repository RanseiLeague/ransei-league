// Map-builder TILE LIBRARY step: cuts the player's own battle arenas into the tile library the generated-arena maker reads at run time.
// Design choice, not ROM: the library is a derived working copy of the player's own data, built in their browser and stored with their pack (nothing of it is hosted or committed). The code is shared with the node tools:
// tools/lib/maptiles.mjs (cut), tools/lib/mapedges.mjs (border colours, texture colours); golden tests: core/test/mapbuilder_maptiles_golden.test.ts, mapbuilder_edges_golden.test.ts.
// @ts-ignore plain JS tool modules (no types)
import { buildTileLibrary } from '../../tools/lib/maptiles.mjs';
// @ts-ignore
import { edgeSigs, texColours } from '../../tools/lib/mapedges.mjs';
import { ARENAS } from '../../core/src/arenas.ts';
import families from '../../data/design/map_families.json' with { type: 'json' };
import ignored from '../../data/design/map_ignored.json' with { type: 'json' };
import { jsonBytes } from './json.ts';
import { maybeYield } from './tick.ts';
import type { BuildContext, PackFile } from './types.ts';

export async function* mapLibraryStep(ctx: BuildContext): AsyncGenerator<PackFile> {
  const ign = (ignored as { ignored: Record<string, unknown> }).ignored, inputs = (ctx.shared.mapInputs ?? []).filter((m) => !ign[m.id]).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!inputs.length) { ctx.sections.maplibrary = { status: 'pending', reason: 'no battlefield inputs (maps step skipped)' }; return; }
  const themes: Record<string, string[]> = Object.fromEntries(ARENAS.map((a) => [a.id, a.themes]));
  ctx.report(0, 3); await maybeYield(0);
  const r = buildTileLibrary({ maps: inputs, themes, families: (families as { families: unknown[] }).families, sizes: [1], write: [1], verify: false, report: false });
  const files = r.files as Map<string, Uint8Array>, rgbaOf = new Map<Uint8Array, { w: number; h: number; data: Uint8Array }>();
  for (const m of inputs) for (const [fn, b] of Object.entries(m.textures)) rgbaOf.set(b, m.rgba[fn]);
  const tex = (hash: string) => { const b = files.get('tex/' + hash + '.png'); const t = b && rgbaOf.get(b); if (!t) throw new Error('texture ' + hash + ' not in the build'); return t; };
  ctx.report(1, 3); await maybeYield(0);
  const maps = inputs.map((m) => ({ id: m.id, meta: JSON.parse(new TextDecoder().decode(files.get(`maps/${m.id}/tiles.json`)!)), bin: files.get(`maps/${m.id}/tiles.bin`)! }));
  const sigs = edgeSigs({ maps, materials: r.library.materials, tex, flips: [0, 1] });
  const colours = texColours(Object.keys(r.library.textures), tex);
  ctx.report(2, 3);
  yield { path: 'mapbuilder/library.json', bytes: new TextEncoder().encode(JSON.stringify(r.library)) };
  yield { path: 'mapbuilder/originals_rows.json', bytes: jsonBytes({ version: 1, rows: r.rows }) };
  yield { path: 'mapbuilder/edgesigs.json', bytes: new TextEncoder().encode(JSON.stringify(sigs.sigs)) };
  yield { path: 'mapbuilder/tex_colours.json', bytes: new TextEncoder().encode(JSON.stringify(colours)) };
  for (const [p, bytes] of files) { yield { path: 'mapbuilder/' + p, bytes }; await maybeYield(); }
  ctx.sections.maplibrary = { status: 'complete', maps: inputs.length, textures: Object.keys(r.library.textures).length, tiles: Object.keys(sigs.sigs).length, flip: sigs.flip };
  ctx.counts.libraryMaps = inputs.length;
}

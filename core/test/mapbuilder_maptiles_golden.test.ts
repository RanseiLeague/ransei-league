// GOLDEN: the pure tile-library module (tools/lib/maptiles.mjs, also run by the in-browser builder) makes byte-identical files to the ones under _out/mapbuilder (made earlier by the same module through the reference tool, and before 2026-12-06
// by the old fs-bound script). Needs the player's own build (_out/viewer/maps, _out/mapbuilder); skipped without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// @ts-ignore plain JS tool module
import { buildTileLibrary, sha1Hex } from '../../tools/lib/maptiles.mjs';
const R = new URL('../../', import.meta.url).pathname, SRC = R + '_out/viewer/maps/', OUT = R + '_out/mapbuilder/', have = fs.existsSync(OUT + 'library.json') && fs.existsSync(SRC + '38_00/mesh.obj');
test('sha1Hex matches the standard vectors', () => {
  assert.equal(sha1Hex('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d'); assert.equal(sha1Hex(''), 'da39a3ee5e6b4b0d3255bfef95601890afd80709');
  assert.equal(sha1Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'), '84983e441c3bd26ebaae4aa1f95129e5e54670f1');
});
test('tile library: byte-identical to _out/mapbuilder (all maps, size 1)', { skip: !have && 'no local build (_out)' }, () => {
  const lib = JSON.parse(fs.readFileSync(OUT + 'library.json', 'utf8')), ids = Object.keys(lib.maps).sort();
  const maps = ids.map(id => { const d = SRC + id + '/', mtlText = fs.readFileSync(d + 'mesh.mtl', 'utf8'), textures: Record<string, Uint8Array> = {};
    for (const l of mtlText.split('\n')) { const t = l.trim().split(/\s+/); if (t[0] === 'map_Kd' && fs.existsSync(d + t[1])) textures[t[1]] = new Uint8Array(fs.readFileSync(d + t[1])); }
    return { id, grid: JSON.parse(fs.readFileSync(d + 'grid.json', 'utf8')), objText: fs.readFileSync(d + 'mesh.obj', 'utf8'), mtlText, ds: fs.existsSync(d + 'mesh.ds.json') ? JSON.parse(fs.readFileSync(d + 'mesh.ds.json', 'utf8')) : {}, textures }; });
  const themes: Record<string, string[]> = {}; for (const m of fs.readFileSync(R + 'core/src/arenas.ts', 'utf8').matchAll(/id: '(\d\d_\d\d)'.*?themes: \[([^\]]*)\]/g)) themes[m[1]] = [...m[2].matchAll(/'([^']+)'/g)].map(x => x[1]);
  const r = buildTileLibrary({ maps, themes, sizes: [1], write: [1], verify: false, report: false });
  assert.deepEqual(r.library.maps, lib.maps, 'library.json maps'); for (const [h, v] of Object.entries(r.library.textures) as [string, any][]) assert.equal(v.bytes, (lib.textures as any)[h]?.bytes, 'texture ' + h);   // the on-disk file may list more (stale) textures 
  // `materials` is keyed by material NAME and the last map wins, so the generic name 'Material' (several maps use it for different textures) depends on the map set of the earlier run: identical to the old script on the same inputs (checked 2026-12-06), stale on disk
  for (const [k, v] of Object.entries(r.library.materials)) if (k !== 'Material') assert.deepEqual(v, lib.materials[k], 'material ' + k);
  let n = 0; for (const [p, b] of r.files) { n++; assert.ok(Buffer.compare(Buffer.from(b), fs.readFileSync(OUT + p)) === 0, 'differs: ' + p); }
  assert.ok(n > 100);
});

// Golden test: the maplibrary step (builder/src/maplib.ts) produces the generated-arena tile library the node / Python tools write under _out/mapbuilder:
// per-map tiles.json / tiles.bin byte-identical; textures pixel-identical per material (the pack's PNG encoder differs from Python's, so the 12-hex ids differ: they hash the PNG file);
// edge signatures equal per tile; texture colours equal per material. Skips without a ROM or a local _out/mapbuilder.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/index.ts';
import { ROOT, decodePng, findRom } from './helpers.ts';

const romPath = findRom(), M = path.join(ROOT, '_out', 'mapbuilder');
if (!romPath || !fs.existsSync(path.join(M, 'edgesigs.json'))) {
  test('maplibrary golden', { skip: 'no ROM or no _out/mapbuilder' }, () => {});
} else {
  const { files } = await buildPackAll(new Uint8Array(fs.readFileSync(romPath)), undefined, { only: ['maps', 'maplibrary'] });
  describe('maplibrary step vs node / Python tools', () => {
    const ts = new Map(files.map((f) => [f.path, f.bytes]));
    const json = (k: string) => JSON.parse(Buffer.from(ts.get('mapbuilder/' + k)!).toString());
    const ref = (f: string) => JSON.parse(fs.readFileSync(path.join(M, f), 'utf8'));
    test('tiles byte-identical', () => {
      let n = 0;
      for (const d of fs.readdirSync(path.join(M, 'maps'))) {
        const a = ts.get(`mapbuilder/maps/${d}/tiles.json`); if (!a) continue;   // ignored maps are not built
        for (const f of ['tiles.json', 'tiles.bin']) assert.ok(Buffer.compare(Buffer.from(ts.get(`mapbuilder/maps/${d}/${f}`)!), fs.readFileSync(path.join(M, 'maps', d, f))) === 0, `${d}/${f}`);
        n++;
      }
      assert.ok(n >= 40, 'maps ' + n);
    });
    test('textures pixel-identical per material; texture colours and edge signatures equal', () => {
      const L = json('library.json'), R = ref('library.json'), cols = json('tex_colours.json'), rcols = ref('tex_colours.json');
      assert.deepEqual(Object.keys(L.materials).sort(), Object.keys(R.materials).sort());
      for (const k of Object.keys(L.materials)) {
        const a = decodePng(ts.get(`mapbuilder/tex/${L.materials[k].tex}.png`)!), b = decodePng(fs.readFileSync(path.join(M, 'tex', R.materials[k].tex + '.png')));
        assert.equal(`${a.w}x${a.h}`, `${b.w}x${b.h}`, k);
        assert.ok(Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0, 'pixels differ: ' + k);
        assert.deepEqual(cols[L.materials[k].tex], rcols[R.materials[k].tex], 'colour ' + k);
      }
      const sigs = json('edgesigs.json'), rs = ref('edgesigs.json');
      let n = 0; for (const k of Object.keys(sigs)) { assert.deepEqual(sigs[k], rs[k], k); n++; }
      assert.ok(n > 5000, 'tiles ' + n);
    });
    test('originals rows and library are present', () => {
      assert.ok(ts.has('mapbuilder/library.json') && ts.has('mapbuilder/originals_rows.json'));
    });
  });
}

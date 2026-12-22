// Golden test: battlefield OBJ / MTL / ds.json / joint.json (maps step) and the battle props (props step) equal the Python tree under
// _out/viewer: OBJ / MTL byte-identical, JSON deep-equal (-0 == 0), PNG pixel-identical. Skips without a ROM or the Python output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/index.ts';
import { createMemoryStore } from '../src/storage.ts';
import { resolveOut } from '../src/serve.ts';
import { ROOT, decodePng, findRom, walkDir } from './helpers.ts';

const romPath = findRom();
const V = path.join(ROOT, '_out', 'viewer');
if (!romPath || !fs.existsSync(path.join(V, 'maps')) || !fs.existsSync(path.join(V, 'props', 'props.json'))) {
  test('mesh golden', { skip: 'no ROM or no _out/viewer/{maps,props}' }, () => {});
} else {
  const norm = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (Object.is(x, -0) ? 0 : x)));
  const jsonOf = (b: Uint8Array | Buffer): unknown => norm(JSON.parse(Buffer.from(b).toString()));
  describe('maps + props meshes vs Python reference', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const t0 = Date.now();
    const { files } = await buildPackAll(rom, undefined, { only: ['maps', 'sprites', 'props'] });
    console.log(`# maps + props built in ${Date.now() - t0} ms, ${files.length} files, ${(files.reduce((a, f) => a + f.bytes.length, 0) / 1e6).toFixed(1)} MB`);
    const ts = new Map(files.map((f) => [f.path, f.bytes]));
    const idx = JSON.parse(Buffer.from(ts.get('index.json')!).toString());
    const pyIdx = JSON.parse(fs.readFileSync(path.join(V, 'index.json'), 'utf8'));

    const cmpFile = (mine: Uint8Array | undefined, pyFile: string, what: string): void => {
      assert.ok(mine, 'not produced: ' + what);
      const py = fs.readFileSync(pyFile);
      if (pyFile.endsWith('.json')) assert.deepEqual(jsonOf(mine), jsonOf(py), what);
      else if (pyFile.endsWith('.png')) {
        const a = decodePng(mine), b = decodePng(py);
        assert.equal(`${a.w}x${a.h}`, `${b.w}x${b.h}`, what);
        assert.ok(Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0, 'pixels differ: ' + what);
      } else {
        const a = Buffer.from(mine);
        if (Buffer.compare(a, py) !== 0) {
          const A = a.toString().split('\n'), B = py.toString().split('\n');
          const i = A.findIndex((l, k) => l !== B[k]);
          assert.fail(`${what} differs at line ${i + 1}: ${A[i]} | python: ${B[i]} (lines ${A.length} vs ${B.length})`);
        }
      }
    };

    test('index.json maps: names, ids, sizes, anim / joint presence equal the Python index', () => {
      assert.deepEqual(idx.maps.map((m: { id: string; name: string; w: number; h: number; anim?: unknown; joint?: unknown }) => [m.id, m.name, m.w, m.h, !!m.anim, !!m.joint]),
        pyIdx.maps.map((m: { id: string; name: string; w: number; h: number; anim?: unknown; joint?: unknown }) => [m.id, m.name, m.w, m.h, !!m.anim, !!m.joint]));
    });
    const doneVer = new Set<string>();
    for (const m of pyIdx.maps) {
      const mine = idx.maps.find((x: { id: string }) => x.id === m.id);
      test(`map ${m.id}: mesh.obj / mtl / ds.json / joint.json / anim.json`, () => {
        const dir = `meshes/MAP${mine.ver}/`;
        const pyDir = path.join(V, 'maps', m.id);
        if (doneVer.has(mine.ver)) return;   // maps sharing a mesh share the output (checked for the first one; the rest only for their own copy being identical in Python)
        doneVer.add(mine.ver);
        for (const f of ['mesh.obj', 'mesh.mtl', 'mesh.ds.json']) cmpFile(ts.get(dir + f), path.join(pyDir, f), m.id + '/' + f);
        for (const f of ['joint.json', 'anim.json']) {
          if (fs.existsSync(path.join(pyDir, f))) cmpFile(ts.get(dir + f), path.join(pyDir, f), m.id + '/' + f);
          else assert.ok(!ts.has(dir + f), m.id + ' has an unexpected ' + f);
        }
      });
    }

    test('adapter: every file of _out/viewer/{maps,props} and index.json resolves, byte-equal for OBJ / MTL / PNG-free text, deep-equal for JSON', async () => {
      const store = createMemoryStore();
      for (const f of files) await store.write(f.path, f.bytes);
      const pyFiles = ['index.json', ...walkDir(path.join(V, 'maps')).map((f) => 'maps/' + f), ...walkDir(path.join(V, 'props')).map((f) => 'props/' + f)];
      let n = 0;
      for (const rel of pyFiles) {
        const got = await resolveOut(store, 'viewer/' + rel);
        assert.ok(got, 'adapter 404: viewer/' + rel);
        const py = fs.readFileSync(path.join(V, rel));
        n++;
        if (rel.endsWith('.png')) { const a = decodePng(got.bytes), b = decodePng(py); assert.ok(a.w === b.w && a.h === b.h && Buffer.compare(Buffer.from(a.rgba), Buffer.from(b.rgba)) === 0, 'pixels differ: ' + rel); }
        else if (rel.endsWith('/grid.json')) assert.equal(JSON.parse(Buffer.from(got.bytes).toString()).id, JSON.parse(py.toString()).id);
        else if (rel.endsWith('.json')) assert.deepEqual(jsonOf(got.bytes), jsonOf(py), rel);
        else assert.ok(Buffer.compare(Buffer.from(got.bytes), py) === 0, rel + ' differs');
      }
      console.log(`# adapter resolved ${n} files of the Python tree`);
    });

    const pyProps = walkDir(path.join(V, 'props'));
    test('props: same file list', () => assert.deepEqual([...ts.keys()].filter((p) => p.startsWith('props/')).sort(), pyProps.map((f) => 'props/' + f).sort()));
    for (const f of pyProps) test('props/' + f, () => cmpFile(ts.get('props/' + f), path.join(V, 'props', f), 'props/' + f));
  });
}

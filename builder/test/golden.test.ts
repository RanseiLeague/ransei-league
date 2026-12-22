// Golden tests: run the TypeScript builder on the real ROM and compare with the Python reference
// outputs under _out/ (git-ignored local reference output).
// ROM: $CONQUEST_ROM, else the single *.nds in the project root. Skips (with a message) if absent.
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll, identifyRom, listFiles } from '../src/index.ts';
import type { Manifest, PackFile } from '../src/index.ts';
import { decodeMesh } from '../src/meshfmt.ts';
import { ROOT, decodePng, findRom, walkDir } from './helpers.ts';

const romPath = findRom();
const OUT = path.join(ROOT, '_out');
const have = (p: string): boolean => fs.existsSync(path.join(OUT, p));

if (!romPath) {
  test('golden tests', { skip: 'no ROM: set CONQUEST_ROM or put the single *.nds in the project root' }, () => {});
} else {
  describe('golden vs Python reference', () => {
    let rom: Uint8Array;
    let files: Map<string, Uint8Array>;
    let manifest: Manifest;
    let first: { files: PackFile[]; manifest: Manifest };
    let buildMs = 0;

    before(async () => {
      rom = new Uint8Array(fs.readFileSync(romPath));
      const t = Date.now();
      first = await buildPackAll(rom);
      buildMs = Date.now() - t;
      manifest = first.manifest;
      files = new Map(first.files.map((f) => [f.path, f.bytes]));
      console.log(`# built ${first.files.length} files, ${manifest.counts.bytes} bytes in ${buildMs} ms, contentHash ${manifest.contentHash}`);
    });

    test('ROM identified as the expected dump', async () => {
      const info = await identifyRom(rom);
      assert.equal(info.gameCode, 'VPYT');
      assert.equal(info.revision, 1);
    });

    test('NitroFS file list equals _out/fs', (t) => {
      if (!have('fs')) return t.skip('_out/fs missing');
      const py = walkDir(path.join(OUT, 'fs')).sort();
      const ts = [...listFiles(rom).keys()].sort();
      assert.deepEqual(ts, py);
      const fsMap = listFiles(rom);
      for (const p of py.slice(0, 2000)) assert.equal(fsMap.get(p)!.size, fs.statSync(path.join(OUT, 'fs', p)).size, p);
    });

    test('map grids equal the local reference output', (t) => {
      if (!have('viewer/index.json')) return t.skip('_out/viewer missing');
      const pyIndex = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer/index.json'), 'utf8'));
      const idx = JSON.parse(new TextDecoder().decode(files.get('index.json')!));
      assert.deepEqual(idx.maps.map((m: { id: string }) => m.id), pyIndex.maps.map((m: { id: string }) => m.id));
      for (const m of pyIndex.maps) {
        const py = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer/maps', m.id, 'grid.json'), 'utf8'));
        const ts = JSON.parse(new TextDecoder().decode(files.get(`maps/${m.id}/grid.json`)!));
        assert.equal(ts.w, py.w); assert.equal(ts.h, py.h);
        assert.deepEqual(ts.cells, py.cells, 'cells of ' + m.id);
        assert.deepEqual(ts.starts, py.starts, 'starts of ' + m.id);
        assert.deepEqual(ts.objects, py.objects, 'objects of ' + m.id);
        assert.deepEqual(ts.transform, py.transform, 'transform of ' + m.id);
        assert.equal(ts.mesh.split('/')[1], 'MAP' + /mesh=MAP(\d+_\d+)/.exec(py.notes)![1], 'mesh pairing of ' + m.id);
      }
      console.log(`# compared ${pyIndex.maps.length} grids`);
    });

    test('MSG.DAT strings equal the local reference output', (t) => {
      if (!have('text/msg_all.json')) return t.skip('_out/text/msg_all.json missing');
      const py = JSON.parse(fs.readFileSync(path.join(OUT, 'text/msg_all.json'), 'utf8'));
      const ts = JSON.parse(new TextDecoder().decode(files.get('text/msg_all.json')!));
      assert.equal(ts.length, py.length);
      let n = 0;
      for (let b = 0; b < py.length; b++) {
        assert.equal(ts[b].length, py[b].length, 'block ' + b);
        for (let i = 0; i < py[b].length; i++) { assert.equal(ts[b][i], py[b][i], `block ${b} string ${i}`); n++; }
      }
      assert.equal(n, 4559);
    });

    function objStats(file: string): { verts: number; min: number[]; max: number[] } {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      let verts = 0;
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (!line.startsWith('v ')) continue;
        const p = line.split(' ').slice(1).map(Number);
        verts++;
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
      }
      return { verts, min, max };
    }

    test('mesh triangle counts and bounding boxes (3 maps) match the local reference output', (t) => {
      if (!have('viewer/index.json')) return t.skip('_out/viewer missing');
      for (const id of ['00_00', '05_00', '38_00']) {
        const grid = JSON.parse(new TextDecoder().decode(files.get(`maps/${id}/grid.json`)!));
        const mesh = decodeMesh(files.get(grid.mesh)!);
        const py = objStats(path.join(OUT, 'viewer/maps', id, 'mesh.obj'));
        assert.equal(mesh.indices.length, py.verts, 'non-indexed vertex count of ' + id);
        assert.ok(mesh.positions.length / 3 <= py.verts);
        for (let k = 0; k < 3; k++) {
          assert.ok(Math.abs(mesh.bounds[k] - py.min[k]) < 1e-3, `${id} min ${k}: ${mesh.bounds[k]} vs ${py.min[k]}`);
          assert.ok(Math.abs(mesh.bounds[3 + k] - py.max[k]) < 1e-3, `${id} max ${k}`);
        }
        // every index in range, groups cover all indices
        let covered = 0;
        for (const g of mesh.groups) covered += g.indexCount;
        assert.equal(covered, mesh.indices.length);
        for (const i of mesh.indices) assert.ok(i < mesh.positions.length / 3);
        console.log(`# map ${id}: ${py.verts / 3} triangles, ${mesh.positions.length / 3} unique vertices, bbox ok`);
      }
    });

    test('every map mesh matches Python vertex count and bbox', (t) => {
      if (!have('viewer/index.json')) return t.skip('_out/viewer missing');
      const pyIndex = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer/index.json'), 'utf8'));
      for (const m of pyIndex.maps) {
        const grid = JSON.parse(new TextDecoder().decode(files.get(`maps/${m.id}/grid.json`)!));
        const mesh = decodeMesh(files.get(grid.mesh)!);
        const py = objStats(path.join(OUT, 'viewer/maps', m.id, 'mesh.obj'));
        assert.equal(mesh.indices.length, py.verts, m.id);
        for (let k = 0; k < 3; k++) {
          assert.ok(Math.abs(mesh.bounds[k] - py.min[k]) < 1e-3, m.id);
          assert.ok(Math.abs(mesh.bounds[3 + k] - py.max[k]) < 1e-3, m.id);
        }
      }
    });

    test('all map textures are pixel-identical to the Python PNGs (incl. 4x4 compressed)', (t) => {
      if (!have('viewer/index.json')) return t.skip('_out/viewer missing');
      const pyIndex = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer/index.json'), 'utf8'));
      const done = new Set<string>();
      let n = 0;
      for (const m of pyIndex.maps) {
        const grid = JSON.parse(new TextDecoder().decode(files.get(`maps/${m.id}/grid.json`)!));
        const dir = grid.mesh.slice(0, grid.mesh.lastIndexOf('/') + 1);
        if (done.has(dir)) continue;
        done.add(dir);
        const mesh = decodeMesh(files.get(grid.mesh)!);
        for (const mat of mesh.materials) {
          if (!mat.texture) continue;
          const ts = decodePng(files.get(mat.texture)!);
          const pyFile = path.join(OUT, 'viewer/maps', m.id, 'mesh_' + mat.texture.slice(dir.length));
          const py = decodePng(new Uint8Array(fs.readFileSync(pyFile)));
          assert.equal(ts.w, py.w); assert.equal(ts.h, py.h);
          assert.ok(Buffer.compare(Buffer.from(ts.rgba), Buffer.from(py.rgba)) === 0, 'pixels differ: ' + mat.texture);
          n++;
        }
      }
      assert.ok(n >= 3);
      console.log(`# ${n} textures from ${done.size} meshes pixel-identical`);
    });

    test('all Pokemon sprite sheets are pixel-identical', (t) => {
      if (!have('viewer/index.json')) return t.skip('_out/viewer missing');
      const pyIndex = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer/index.json'), 'utf8'));
      const idx = JSON.parse(new TextDecoder().decode(files.get('index.json')!));
      assert.deepEqual(idx.pokemon, pyIndex.pokemon);
      for (const p of pyIndex.pokemon) {
        const ts = decodePng(files.get(p.sheet)!);
        const py = decodePng(new Uint8Array(fs.readFileSync(path.join(OUT, 'viewer', p.sheet))));
        assert.equal(ts.w, py.w); assert.equal(ts.h, py.h);
        assert.ok(Buffer.compare(Buffer.from(ts.rgba), Buffer.from(py.rgba)) === 0, 'sheet ' + p.sheet);
      }
    });

    test('Pokemon anim.json equals the Python reference for all Pokemon', (t) => {
      if (!have('viewer/index.json')) return t.skip('_out/viewer missing');
      const pyIndex = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer/index.json'), 'utf8'));
      let n = 0;
      for (const p of pyIndex.pokemon) {
        assert.ok(p.anim, 'no anim path for ' + p.index);
        const ts = JSON.parse(new TextDecoder().decode(files.get(p.anim)!));
        const py = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer', p.anim), 'utf8'));
        assert.deepEqual(ts, py, 'anim ' + p.anim);
        n++;
      }
      assert.equal(n, 200);   // every species 0..199 (Rayquaza = PAC slot 200, the last LINK entry)
    });

    test('map anim.json (BTA0 texture scroll) equals the Python reference', (t) => {
      if (!have('viewer/index.json')) return t.skip('_out/viewer missing');
      const pyIndex = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer/index.json'), 'utf8'));
      const idx = JSON.parse(new TextDecoder().decode(files.get('index.json')!));
      const tsById = new Map<string, { anim?: string }>(idx.maps.map((m: { id: string; anim?: string }) => [m.id, m]));
      let n = 0;
      for (const m of pyIndex.maps) {
        const tsAnim = tsById.get(m.id)!.anim;
        assert.equal(Boolean(tsAnim), Boolean(m.anim), 'anim presence of ' + m.id);
        if (!m.anim) continue;
        const ts = JSON.parse(new TextDecoder().decode(files.get(tsAnim!)!));
        const py = JSON.parse(fs.readFileSync(path.join(OUT, 'viewer', m.anim), 'utf8'));
        assert.deepEqual(ts, py, 'anim of ' + m.id);
        n++;
      }
      assert.ok(n > 20, 'expected animated maps, got ' + n);
      console.log(`# compared ${n} map animations`);
    });

    test('deterministic: a second build gives identical files and contentHash', async () => {
      const second = await buildPackAll(rom);
      assert.equal(second.manifest.contentHash, manifest.contentHash);
      assert.equal(second.files.length, first.files.length);
      for (let i = 0; i < second.files.length; i++) {
        assert.equal(second.files[i].path, first.files[i].path);
        assert.ok(Buffer.compare(Buffer.from(second.files[i].bytes), Buffer.from(first.files[i].bytes)) === 0, second.files[i].path);
      }
    });

    test('trimmed dump gives the same pack hash', async () => {
      const info = await identifyRom(rom);
      const trimmed = rom.subarray(0, 153946112);
      const ti = await identifyRom(trimmed);
      assert.equal(ti.dumpKind, 'dsi-trimmed');
      assert.equal(info.dumpKind, 'full');
      const r = await buildPackAll(trimmed, undefined, { only: ['text'] });
      assert.equal(r.manifest.rom.sha1, manifest.rom.sha1);
    });
  });
}

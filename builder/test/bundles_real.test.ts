// Every file of a real pack must come back byte-identical through the bundled store (and through resolveOut), compared with the loose build output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildPack, compactRom, sourceFromBytes, identifyRomSource, createMemoryStore, withBundles, writePack, resolveOut, TITLE_FETCHES, RUN_FETCHES } from '../src/index.ts';
import { findRom } from './helpers.ts';

const romPath = findRom();
if (!romPath) test('bundled store vs loose pack', { skip: 'no ROM' }, () => {});
else describe('bundled store vs loose pack (real build)', () => {
  test('all files retrievable with identical bytes; effect files and every launch / run fetch resolve the same', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath)), src = sourceFromBytes(rom), info = await identifyRomSource(src), img = await compactRom(src);
    const loose = new Map<string, Uint8Array>();
    const gen = buildPack(img, undefined, { info });
    const bundled = withBundles(createMemoryStore());
    await writePack(bundled, (async function* () { for (;;) { const r = await gen.next(); if (r.done) return; loose.set(r.value.path, r.value.bytes.slice()); yield r.value; } })());
    assert.deepEqual((await bundled.list()), [...loose.keys()].sort());
    let n = 0;
    for (const [p, b] of loose) { const got = await bundled.read(p); assert.ok(got, 'missing ' + p); assert.ok(Buffer.compare(got, b) === 0, 'differs ' + p); n++; }
    assert.ok(n > 5000 && loose.has('effects/effects.json'));
    const plain = createMemoryStore(); for (const [p, b] of loose) await plain.write(p, b);
    for (const t of [...TITLE_FETCHES, ...RUN_FETCHES]) {
      const a = await resolveOut(bundled, t.path), b = await resolveOut(plain, t.path);
      assert.equal(!!a, !!b, t.path); if (a && b) assert.ok(Buffer.compare(a.bytes, b.bytes) === 0, t.path);
    }
    for (const u of ['viewer/effects/effects.json', 'viewer/effects/emitters.json', 'viewer/effects/tex_01.png', 'viewer/effects/atlas_07.png', 'viewer/attackmotion.json']) assert.ok(await resolveOut(bundled, u), u);
  });
});

// Lazy ROM reading: the compact image must give a byte-identical pack (same contentHash) and the streamed SHA-1 must match WebCrypto.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildPackAll, identifyRom, identifyRomSource, compactRom, sourceFromBytes, sha1Stream, RomError } from '../src/index.ts';
import { sha1Hex } from '../src/hash.ts';
import { findRom } from './helpers.ts';

describe('streamed SHA-1', () => {
  test('matches WebCrypto for odd lengths and chunk boundaries', async () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 4096, (4 << 20) + 13]) {
      const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 255;
      assert.equal(await sha1Stream(sourceFromBytes(b), n), await sha1Hex(b), 'length ' + n);
    }
  });
  test('non-DS input gives the clear error without reading it all', async () => {
    const b = new Uint8Array(3 << 20); b.fill(7);
    await assert.rejects(() => identifyRomSource(sourceFromBytes(b)), (e: unknown) => e instanceof RomError && /does not look like a Nintendo DS ROM/.test(e.message));
  });
});

const romPath = findRom();
if (!romPath) test('lazy ROM vs full ROM', { skip: 'no ROM' }, () => {});
else describe('lazy ROM vs full ROM', () => {
  test('compact image + streamed identify = identical pack', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const src = sourceFromBytes(rom);
    const info = await identifyRomSource(src);
    assert.deepEqual(info, await identifyRom(rom));
    const small = await compactRom(src);
    console.log(`# compact image ${(small.length / 1e6).toFixed(1)} MB of ${(rom.length / 1e6).toFixed(0)} MB`);
    assert.ok(small.length < 120e6);
    const a = await buildPackAll(rom), b = await buildPackAll(small, undefined, { info });
    assert.equal(b.manifest.contentHash, a.manifest.contentHash);
    assert.equal(b.files.length, a.files.length);
  });
});

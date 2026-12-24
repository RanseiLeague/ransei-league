// Rev 0 and Rev 1 must give the same pack except the decoded text (the only data file the builder reads that differs; docs/ROM_REVISIONS.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll, identifyRom, canonicalSha1, ROM_FILE_NAMES } from '../src/index.ts';
import { findRomRevision, romsOfRevision, ROOT } from './helpers.ts';

const r0 = findRomRevision(0), r1 = findRomRevision(1);
if (!r0 || !r1) test('Rev 0 vs Rev 1 pack', { skip: 'needs both ROMs in _rom/' }, () => {});
else test('Rev 0 and Rev 1 build the same pack except the text', async () => {
  const build = async (p: string, revision: number) => {
    const rom = new Uint8Array(fs.readFileSync(p));
    assert.equal((await identifyRom(rom)).revision, revision);
    const out = await buildPackAll(rom);
    assert.deepEqual([out.manifest.rom.revision, out.manifest.rom.sha1], [revision, canonicalSha1(revision)]);
    return new Map(out.files.map((f) => [f.path, f.bytes]));
  };
  const a = await build(r0, 0), b = await build(r1, 1);
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort());
  const differ = [...a.keys()].filter((k) => !Buffer.from(a.get(k)!).equals(Buffer.from(b.get(k)!))).sort();
  assert.deepEqual(differ, ['manifest.json', 'text/msg_all.json']);
  const [t0, t1] = [a, b].map((m) => JSON.parse(new TextDecoder().decode(m.get('text/msg_all.json')!)) as string[][]);
  const rows: string[] = [];
  t0.forEach((block, i) => { assert.equal(block.length, t1[i].length); block.forEach((s, k) => { if (s !== t1[i][k]) rows.push(i + ':' + k); }); });
  assert.deepEqual(rows, ['2:43', '17:190']);
});

test('the wrong-ROM errors and the public pages name every accepted ROM, each file name on a line of its own', async () => {
  const head = new Uint8Array(0x400);
  head.set([0x56, 0x50, 0x59, 0x54], 12); head[0x1e] = 2; head[0x15c] = 0x56; head[0x15d] = 0xcf;
  const message = await identifyRom(head).then(() => '', (e: Error) => e.message);
  for (const name of ROM_FILE_NAMES) assert.ok(message.split('\n').includes(name), name);
  for (const page of ['site/index.html', 'site/start.html', 'README.md']) {
    const text = fs.readFileSync(path.join(ROOT, page), 'utf8');
    for (const name of ROM_FILE_NAMES) assert.ok(text.includes(name), page + ' lacks ' + name);
  }
});

for (const revision of [0, 1]) {
  const roms = romsOfRevision(revision);
  test(`Rev ${revision}: every dump form in _rom/ builds the same pack`, { skip: roms.length < 2 && 'fewer than two dumps of this revision' }, async () => {
    const hashes: string[] = [];
    for (const p of roms) hashes.push((await buildPackAll(new Uint8Array(fs.readFileSync(p)))).manifest.contentHash + ' ' + revision);
    assert.equal(new Set(hashes).size, 1);
  });
}

// Sound step: builder output equals the local reference output (_out/sound: engine.json + the raw inner files). Skips without the ROM or _out/sound.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll, compactRom, sourceFromBytes } from '../src/index.ts';
import { ROOT, findRom } from './helpers.ts';

const romPath = findRom();
const OUT = path.join(ROOT, '_out', 'sound');
if (!romPath) test('sound', { skip: 'no ROM' }, () => {});
else describe('sound step vs the local reference output', () => {
  test('engine.json + raw files equal the Python output; cue table has 179 entries', async (t) => {
    if (!fs.existsSync(path.join(OUT, 'engine.json'))) return t.skip('_out/sound/engine.json missing');
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const { files, manifest } = await buildPackAll(rom, undefined, { only: ['sound'] });
    const m = new Map(files.map((f) => [f.path, f.bytes]));
    const doc = JSON.parse(new TextDecoder().decode(m.get('sound/engine.json')!));
    assert.deepEqual(doc, JSON.parse(fs.readFileSync(path.join(OUT, 'engine.json'), 'utf8')));
    assert.equal(doc.cues.length, 179);
    let n = 0, bytes = 0;
    for (const [p, b] of m) {
      if (!p.startsWith('sound/raw/')) continue;
      const py = fs.readFileSync(path.join(OUT, p.slice('sound/'.length)));
      assert.ok(Buffer.compare(Buffer.from(b), py) === 0, p);
      n++; bytes += b.length;
    }
    const bg = JSON.parse(fs.readFileSync(path.join(OUT, 'bgm.json'), 'utf8'));   // the BGM pack's files are in the same raw/ tree (disjoint banks and archives)
    const vo = JSON.parse(fs.readFileSync(path.join(OUT, 'voices.json'), 'utf8'));
    assert.equal(n, doc.ssar.length + doc.bank.length + doc.wavearc.length + Object.keys(bg.seqs).length + Object.keys(bg.banks).length + bg.wavearc.length + vo.ssar.length + vo.bank.length + vo.wavearc.length);
    console.log(`# sound pack: ${n} files, ${(bytes / 1e6).toFixed(2)} MB, ${doc.ssar.length} SSAR, ${doc.bank.length} banks, ${doc.wavearc.length} wave archives`);
    assert.equal(manifest.sections.audio.status, 'complete');
    assert.ok(bytes < 26e6, 'sound pack (SFX + BGM + voices) stays under 26 MB');
  });
  test('BGM pack: bgm.json equals the Python output, the id table maps 39 sequences, raw files equal', async (t) => {
    if (!fs.existsSync(path.join(OUT, 'bgm.json'))) return t.skip('_out/sound/bgm.json missing');
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const t0 = Date.now();
    const { files } = await buildPackAll(rom, undefined, { only: ['sound'] });
    const ms = Date.now() - t0;
    const m = new Map(files.map((f) => [f.path, f.bytes]));
    const doc = JSON.parse(new TextDecoder().decode(m.get('sound/bgm.json')!));
    assert.deepEqual(doc, JSON.parse(fs.readFileSync(path.join(OUT, 'bgm.json'), 'utf8')));
    assert.equal(doc.ids.length, 44);
    assert.equal(Object.keys(doc.seqs).length, 39, 'every one of the 39 sequences is reachable by a BGM id');
    assert.deepEqual(doc.ids.slice(0, 5), [-1, -1, -1, -1, -1]);
    assert.equal(doc.battle.length, 47);
    assert.deepEqual([doc.battle[0], doc.battle[16], doc.battle[17], doc.battle[32], doc.battle[35]], [12, 28, 29, 7, 8]);   // kingdom theme 12 + kingdom; record overrides 29 / 7 / 8
    assert.equal(doc.ids[12], 8);   // id 12 = BATTLE_NORMAL (12 + kingdom type)
    let bytes = 0;
    for (const q of Object.keys(doc.seqs)) {
      const b = m.get(`sound/raw/seq/${q.padStart(4, '0')}.sseq`)!;
      assert.ok(b && Buffer.compare(Buffer.from(b), fs.readFileSync(path.join(OUT, 'raw', 'seq', `${q.padStart(4, '0')}.sseq`))) === 0, 'seq ' + q);
      bytes += b.length;
    }
    for (const w of doc.wavearc) {
      const b = m.get(`sound/raw/wavearc/${String(w).padStart(4, '0')}.swar`)!;
      assert.ok(b && Buffer.compare(Buffer.from(b), fs.readFileSync(path.join(OUT, 'raw', 'wavearc', `${String(w).padStart(4, '0')}.swar`))) === 0, 'wavearc ' + w);
      bytes += b.length;
    }
    console.log(`# bgm pack: ${doc.wavearc.length} wave archives + 39 sequences + ${Object.keys(doc.banks).length} banks, ${(bytes / 1e6).toFixed(2)} MB (sound step ${ms} ms in total)`);
    assert.ok(bytes < 16e6, 'BGM pack stays under 16 MB');
  });
  test('voice pack: voices.json equals the Python output, the species table is a permutation of 0..199, 200 voice SSARs + banks + waves, disjoint from SFX / BGM', async (t) => {
    if (!fs.existsSync(path.join(OUT, 'voices.json'))) return t.skip('_out/sound/voices.json missing');
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const { files } = await buildPackAll(rom, undefined, { only: ['sound'] });
    const m = new Map(files.map((f) => [f.path, f.bytes]));
    const doc = JSON.parse(new TextDecoder().decode(m.get('sound/voices.json')!));
    assert.deepEqual(doc, JSON.parse(fs.readFileSync(path.join(OUT, 'voices.json'), 'utf8')));
    assert.deepEqual([...doc.table].sort((a: number, b: number) => a - b), Array.from({ length: 200 }, (_, i) => i));
    assert.equal(doc.ssar.length, 200); assert.equal(doc.first, 61);
    const eng = JSON.parse(new TextDecoder().decode(m.get('sound/engine.json')!)), bg = JSON.parse(new TextDecoder().decode(m.get('sound/bgm.json')!));
    for (const w of doc.wavearc) assert.ok(!eng.wavearc.includes(w) && !bg.wavearc.includes(w), 'wave archive ' + w + ' is shared');
    for (const b of doc.bank) assert.ok(!eng.bank.includes(b) && !(String(b) in bg.banks), 'bank ' + b + ' is shared');
    let bytes = 0; for (const id of doc.ssar) bytes += m.get(`sound/raw/seqarc/${String(id).padStart(4, '0')}.ssar`)!.length;
    for (const id of doc.bank) bytes += m.get(`sound/raw/bank/${String(id).padStart(4, '0')}.sbnk`)!.length;
    for (const id of doc.wavearc) { const b = m.get(`sound/raw/wavearc/${String(id).padStart(4, '0')}.swar`)!; assert.ok(Buffer.compare(Buffer.from(b), fs.readFileSync(path.join(OUT, 'raw', 'wavearc', `${String(id).padStart(4, '0')}.swar`))) === 0, 'wavearc ' + id); bytes += b.length; }
    console.log(`# voice pack: ${doc.ssar.length} SSAR + ${doc.bank.length} banks + ${doc.wavearc.length} wave archives, ${(bytes / 1e6).toFixed(2)} MB`);
    assert.ok(bytes < 2e6, 'voice pack stays under 2 MB');
  });
  test('compact ROM image (streams cut) gives the identical sound files', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const small = await compactRom(sourceFromBytes(rom));
    const a = await buildPackAll(rom, undefined, { only: ['sound'] }), b = await buildPackAll(small, undefined, { skipValidation: true, only: ['sound'] });
    assert.equal(b.manifest.contentHash, a.manifest.contentHash);
  });
});

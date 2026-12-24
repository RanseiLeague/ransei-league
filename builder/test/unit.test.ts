// Unit tests that need no ROM (synthetic data only).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  RomError, PACK_VERSION, clearPack, computeContentHash, createMemoryStore, decodeMesh, encodePng, encodeMesh, getManifest, hasPack,
  identifyRom, lz, parseObj, readFile, writePack, zipParts,
} from '../src/index.ts';
import type { PackFile } from '../src/index.ts';
import { decodeTexture, parseBta0 } from '../src/nitro.ts';
import type { Texture } from '../src/nitro.ts';
import { deflateRaw } from '../src/png.ts';
import { escText } from '../src/text.ts';
import { ROOT, decodePng } from './helpers.ts';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s >>> 8; };
}

describe('LZ', () => {
  test('LZ10 and LZ11 back-references', () => {
    const want = Buffer.from('abcabcabc');
    const lz10 = Uint8Array.from([0x10, 9, 0, 0, 0x10, 97, 98, 99, 0x30, 0x02]);
    const lz11 = Uint8Array.from([0x11, 9, 0, 0, 0x10, 97, 98, 99, 0x50, 0x02]);
    assert.deepEqual(Buffer.from(lz(lz10)), want);
    assert.deepEqual(Buffer.from(lz(lz11)), want);
  });
  test('rejects other streams and bad references', () => {
    assert.throws(() => lz(Uint8Array.from([0x30, 1, 0, 0, 0])));
    assert.throws(() => lz(Uint8Array.from([0x10, 4, 0, 0, 0x80, 0x00, 0x05])));
  });
});

describe('deflate / PNG', () => {
  test('our deflate is valid zlib-compatible data', () => {
    const r = rng(7);
    const cases: Uint8Array[] = [
      new Uint8Array(0), new Uint8Array(1), new Uint8Array(100000), // long zero runs (length 258 matches)
      Uint8Array.from({ length: 50000 }, () => r() & 0xff),             // incompressible
      Uint8Array.from({ length: 80000 }, (_, i) => (i * 7) & 0x1f),     // periodic
      Uint8Array.from({ length: 70000 }, () => r() & 3),                // small alphabet
    ];
    for (const c of cases) {
      const back = zlib.inflateRawSync(deflateRaw(c));
      assert.ok(Buffer.compare(back, Buffer.from(c)) === 0);
    }
  });
  test('PNG roundtrip, palette and truecolour paths, deterministic', () => {
    const r = rng(3);
    const w = 37, h = 29;
    const few = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) { const c = r() % 5; few.set([c * 40, 255 - c * 30, c, c === 0 ? 0 : 255], i * 4); }
    const many = Uint8Array.from({ length: w * h * 4 }, () => r() & 0xff);
    for (const px of [few, many]) {
      const png = encodePng(px, w, h);
      const d = decodePng(png);
      assert.equal(d.w, w); assert.equal(d.h, h);
      assert.ok(Buffer.compare(Buffer.from(d.rgba), Buffer.from(px)) === 0);
      assert.deepEqual(encodePng(px, w, h), png);
    }
    assert.equal(decodePng(encodePng(few, w, h)).rgba.length, w * h * 4);
  });
});

describe('texture formats vs the Python reference (synthetic data)', () => {
  test('all formats incl. 4x4 compressed match the reference decoder', (t) => {
    try { execFileSync('python3', ['-c', 'pass']); } catch { return t.skip('python3 not available'); }
    if (!fs.existsSync(path.join(ROOT, 'tools', 'models.py'))) return t.skip('Python reference decoder (tools/models.py) is not part of this tree');
    const r = rng(11);
    const rnd = (n: number): number[] => Array.from({ length: n }, () => r() & 0xff);
    const cases: { fmt: number; w: number; h: number; c0t: number; data: number[]; info: number[] | null; pal: number[] }[] = [];
    const pal = (n: number): number[] => Array.from({ length: n }, () => r() & 0xffff);
    for (const [fmt, bits] of [[1, 8], [2, 2], [3, 4], [4, 8], [6, 8], [7, 16]] as const) {
      for (const c0t of [0, 1]) {
        const w = 16, h = 8;
        cases.push({ fmt, w, h, c0t, data: rnd((w * h * bits) >> 3), info: null, pal: pal(fmt === 4 ? 256 : fmt === 2 ? 4 : 32) });
      }
    }
    // 4x4 compressed: all four modes appear because info words are random; palette indexes stay in range
    for (let k = 0; k < 3; k++) {
      const w = 32, h = 16, blocks = (w / 4) * (h / 4);
      const info = Array.from({ length: blocks }, () => (((r() & 3) << 14) | ((r() % 6) * 1)) & 0xffff);
      cases.push({ fmt: 5, w, h, c0t: 0, data: rnd(blocks * 4), info: info.flatMap((v) => [v & 255, v >> 8]), pal: pal(16) });
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-tex-'));
    const file = path.join(tmp, 'cases.json');
    fs.writeFileSync(file, JSON.stringify(cases));
    const py = `
import sys, json, hashlib
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})
import models
out = []
for c in json.load(open(sys.argv[1])):
    px = models.decode_tex(bytes(c['data']), c['w'], c['h'], c['fmt'], c['c0t'], c['pal'], None, bytes(c['info']) if c['info'] else None)
    out.append(hashlib.sha1(bytes(v for p in px for v in p)).hexdigest())
print(json.dumps(out))
`;
    const want = JSON.parse(execFileSync('python3', ['-I', '-c', py, file], { encoding: 'utf8' })) as string[];
    cases.forEach((c, i) => {
      const tex: Texture = {
        name: 't', w: c.w, h: c.h, fmt: c.fmt, c0t: c.c0t, data: Uint8Array.from(c.data),
        info: c.info ? Uint8Array.from(c.info) : null, repeat: [0, 0], flip: [0, 0],
      };
      const got = crypto.createHash('sha1').update(decodeTexture(tex, c.pal)).digest('hex');
      assert.equal(got, want[i], `format ${c.fmt} case ${i}`);
    });
    fs.rmSync(tmp, { recursive: true });
  });
});

describe('text', () => {
  test('control codes and cp1252', () => {
    assert.equal(escText(Uint8Array.from([0x1b, 0x63, 0x32, 0x01, 0x7f, 0xe9, 0x85, 0x81])), '{ESC}c2{01}{7F}é…�');
  });
});

describe('mesh format', () => {
  test('encode/decode roundtrip (aligned and unaligned input)', () => {
    const g = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), uvs: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
      normals: Int8Array.from([0, 0, 127, 0, 0, 127, 0, 0, 127, 0, 0, 127]), indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
      groups: [{ materialIndex: 0, indexStart: 0, indexCount: 6 }],
      materials: [{ name: 'm', texture: 'a.png', size: [8, 8] as [number, number], repeat: [true, false] as [boolean, boolean], mirror: [false, false] as [boolean, boolean] }],
      bounds: [0, 0, 0, 1, 1, 0] as [number, number, number, number, number, number],
    };
    const bytes = encodeMesh(g);
    assert.equal(bytes.length % 4, 0);
    const odd = new Uint8Array(bytes.length + 1); odd.set(bytes, 1);
    for (const input of [bytes, odd.subarray(1)]) {
      const d = decodeMesh(input);
      assert.deepEqual([...d.positions], [...g.positions]);
      assert.deepEqual([...d.indices], [...g.indices]);
      assert.deepEqual([...d.normals], [...g.normals]);
      assert.deepEqual(d.materials, g.materials);
      assert.deepEqual(d.groups, g.groups);
    }
  });
  test('OBJ -> mesh data (HTTP source path)', () => {
    const d = parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nvn 0 0 1\nusemtl a\nf 1/1/1 2/2/1 3/3/1\n', 'newmtl a\nmap_Kd t.png\n', 'maps/x/');
    assert.equal(d.indices.length, 3);
    assert.equal(d.materials[0].texture, 'maps/x/t.png');
    assert.deepEqual(d.groups, [{ materialIndex: 0, indexStart: 0, indexCount: 3 }]);
  });
});

describe('ROM identification errors', () => {
  function header(code: string, rev: number, used = 0x200): Uint8Array {
    const b = new Uint8Array(0x300);
    b.set(Buffer.from('SOMEGAME'), 0);
    b.set(Buffer.from(code), 12);
    b[0x1e] = rev;
    new DataView(b.buffer).setUint32(0x80, used, true);
    new DataView(b.buffer).setUint16(0x15c, 0xcf56, true);
    return b;
  }
  const code = async (b: Uint8Array): Promise<string> => {
    try { await identifyRom(b); } catch (e) { return e instanceof RomError ? e.code : 'other:' + e; }
    return 'ok';
  };
  test('friendly error codes', async () => {
    assert.equal(await code(new Uint8Array(10)), 'too-small');
    assert.equal(await code(new Uint8Array(0x300)), 'not-ds');
    assert.equal(await code(header('ABCD', 0)), 'wrong-game');
    assert.equal(await code(header('VPYJ', 0)), 'wrong-region');
    assert.equal(await code(header('VPYT', 2)), 'wrong-revision');
    for (const rev of [0, 1]) assert.equal(await code(header('VPYT', rev)), 'truncated');   // an accepted revision passes the header checks; this stub is shorter than any dump
    assert.equal(await code(header('VPYT', 1, 0x1000000)), 'truncated');
    assert.equal(await code(header('VPYT', 1)), 'truncated');
    try { await identifyRom(header('VPYE', 0)); } catch (e) { assert.match((e as Error).message, /VPYE/); }
  });
});

describe('storage, content hash and zip', () => {
  const files: PackFile[] = [
    { path: 'a/b.json', bytes: new TextEncoder().encode('{"x":1}') },
    { path: 'c.bin', bytes: Uint8Array.from([1, 2, 3, 4, 5]) },
  ];
  test('contentHash changes with any path, size or content change', async () => {
    const mk = async (fs: PackFile[], v = 1) => computeContentHash(v, await Promise.all(fs.map(async (f) => ({
      path: f.path, size: f.bytes.length, sha256: crypto.createHash('sha256').update(f.bytes).digest('hex'),
    }))));
    const base = await mk(files);
    assert.equal(base, await mk([...files].reverse()));
    assert.notEqual(base, await mk([files[0], { ...files[1], bytes: Uint8Array.from([1, 2, 3, 4, 6]) }]));
    assert.notEqual(base, await mk([files[0], { ...files[1], path: 'd.bin' }]));
    assert.notEqual(base, await mk(files, 2));
  });
  test('write/read/has/clear on a store; interrupted pack has no manifest', async () => {
    const s = createMemoryStore();
    async function* gen(fs: PackFile[]) { for (const f of fs) yield f; }
    await writePack(s, gen(files));
    assert.equal(await hasPack(s), false);
    const man = { format: 'conquest-datapack', packVersion: 1, files: [] };
    await writePack(s, gen([...files, { path: 'manifest.json', bytes: new TextEncoder().encode(JSON.stringify(man)) }]));
    assert.equal(await hasPack(s), false);   // an older pack is NOT accepted: rebuild (P5)
    assert.equal((await getManifest(s))!.packVersion, 1);
    const cur = { format: 'conquest-datapack', packVersion: PACK_VERSION, files: [] };
    await writePack(s, gen([...files, { path: 'manifest.json', bytes: new TextEncoder().encode(JSON.stringify(cur)) }]));
    assert.equal(await hasPack(s), true);
    const nxt = { format: 'conquest-datapack', packVersion: PACK_VERSION + 1, files: [] };
    await writePack(s, gen([...files, { path: 'manifest.json', bytes: new TextEncoder().encode(JSON.stringify(nxt)) }]));
    assert.equal(await hasPack(s), false);
    await writePack(s, gen([...files, { path: 'manifest.json', bytes: new TextEncoder().encode(JSON.stringify(man)) }]));
    assert.deepEqual([...(await readFile('c.bin', s))!], [1, 2, 3, 4, 5]);
    await clearPack(s);
    assert.equal(await hasPack(s), false);
    assert.equal(await readFile('c.bin', s), null);
  });
  test('zip is valid (python zipfile) and deterministic', (t) => {
    try { execFileSync('python3', ['-c', 'pass']); } catch { return t.skip('python3 not available'); }
    const big: PackFile[] = [...files, { path: 'ünï/x.txt', bytes: new Uint8Array(70000).fill(65) }];
    const toBuf = (): Buffer => Buffer.concat(zipParts(big).map((p) => Buffer.from(p)));
    const zip = toBuf();
    assert.ok(Buffer.compare(zip, toBuf()) === 0);
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-zip-')), 't.zip');
    fs.writeFileSync(f, zip);
    const out = execFileSync('python3', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip(),sorted(z.namelist()),len(z.read("ünï/x.txt")))', f], { encoding: 'utf8' });
    assert.match(out, /^None/);
    assert.match(out, /70000/);
  });
});

describe('BTA0 / SRT0 decoder vs the Python reference (synthetic data)', () => {
  // Builds a minimal BTA0 (one animation, three materials) with every track kind: constants, step 1/2/4 with and without
  // the per-frame tail, and an animated rotation. No game data: values come from the seeded generator.
  function dict(entries: Uint8Array[], names: string[]): number[] {
    const n = entries.length, unit = entries[0].length;
    const size = 8 + 4 * (n + 1) + 4 + n * unit + 16 * n;
    const out = [0, n, size & 255, size >> 8, 8, 0, (4 * (n + 1)) & 255, 0];
    for (let i = 0; i < 4 * (n + 1); i++) out.push(0);
    out.push(4, 0, (unit + 4) & 255, 0);
    for (const e of entries) out.push(...e);
    for (const nm of names) { const b = [...Buffer.from(nm)]; while (b.length < 16) b.push(0); out.push(...b); }
    return out;
  }
  const w32 = (v: number): number[] => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const w16 = (v: number): number[] => [v & 255, (v >> 8) & 255];

  test('tracks, steps and tails match ', (t) => {
    try { execFileSync('python3', ['-c', 'pass']); } catch { return t.skip('python3 not available'); }
    if (!fs.existsSync(path.join(ROOT, 'tools', 'mapanims.py'))) return t.skip('Python reference decoder (tools/mapanims.py) is not part of this tree');
    const r = rng(5), s16r = (): number => ((r() & 0xffff) << 16) >> 16;
    const nframe = 10;
    // anim block: header(8) + dict(3 materials) + data
    const mats = ['mat_a', 'mat_b', 'mat_c'];
    const dictLen = 8 + 4 * 4 + 4 + 3 * 40 + 3 * 16;
    const dataStart = 8 + dictLen;
    const data: number[] = [];
    const track = (info: number, vals: number[]): number[] => { const off = dataStart + data.length; for (const v of vals) data.push(...w16(v)); return [...w32(info), ...w32(off)]; };
    const ent = (tr: number[][]): Uint8Array => Uint8Array.from(tr.flat());
    const C = (v: number): number[] => [...w32(0x30000000 | nframe), ...w32(v >>> 0)];
    const ROTC = [...w32(0x20000000 | nframe), ...w16(0), ...w16(4096)];
    const e1 = ent([C(4096), C(4096), ROTC, track(0x90000000 | 8, [s16r(), s16r(), s16r(), s16r()]), C(-2048)]);       // step 4, last 8 -> 3 samples + 1 tail
    const e2 = ent([C(4096), C(4096), ROTC, C(0), track(0x10000000 | 9, Array.from({ length: 10 }, s16r))]);          // step 1
    const e3 = ent([C(4096), C(4096), track(0x80000000 | 4, Array.from({ length: 2 * (2 + 5) }, s16r)), track(0x40000000 | 8, Array.from({ length: 5 + 1 }, s16r)), C(0)]); // rot step 4 last 4 (2 samples + 5 tail pairs?), trans step 2
    const anim = [0x4d, 0, 0x41, 0x54, ...w16(nframe), ...w16(0x300), ...dict([e1, e2, e3], mats), ...data];
    const srtDictLen = 8 + 4 * 2 + 4 + 4 + 16;
    const srtHdr = 8 + srtDictLen;
    const animOff = srtHdr;
    const srt = [0x53, 0x52, 0x54, 0x30, ...w32(srtHdr + anim.length), ...dict([Uint8Array.from(w32(animOff))], ['anim_a']), ...anim];
    const file = Uint8Array.from([0x42, 0x54, 0x41, 0x30, 0xff, 0xfe, 1, 0, ...w32(0x14 + srt.length), 0x10, 0, 1, 0, ...w32(0x14), ...srt]);
    const ts = parseBta0(file);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-bta-'));
    const f = path.join(tmp, 'a.bta0');
    fs.writeFileSync(f, file);
    const py = `
import sys, json
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})
import mapanims
b = open(sys.argv[1], 'rb').read()
print(json.dumps(mapanims.parse_bta0(b)))
`;
    const want = JSON.parse(execFileSync('python3', ['-I', '-c', py, f], { encoding: 'utf8' }));
    const got: Record<string, unknown> = {};
    for (const [k, a] of ts) got[k] = { frames: a.frames, materials: Object.fromEntries(a.materials) };
    assert.deepEqual(JSON.parse(JSON.stringify(got)), want);
    const m = ts.get('anim_a')!.materials;
    assert.deepEqual((m.get('mat_a')!.transT as { c: number }).c, -2048);
    assert.equal((m.get('mat_a')!.transS as { v: number[] }).v.length, 4);
    fs.rmSync(tmp, { recursive: true });
  });
});

describe('writePack stall guard (phone: a stuck storage write must become an error)', () => {
  test('a write that never settles rejects with the file name instead of hanging', async () => {
    const { writePack } = await import('../src/storage.ts');
    const store = { kind: 'idb' as const, write: () => new Promise<void>(() => {}), read: async () => null, list: async () => [], clear: async () => {} };
    async function* one() { yield { path: 'sound/raw/wavearc/0001.swar', bytes: new Uint8Array(3) }; }
    await assert.rejects(() => writePack(store, one(), undefined, 50), /sound\/raw\/wavearc\/0001\.swar.*idb.*did not finish/);
  });
  test('a fast write passes and counts the file', async () => {
    const { writePack, createMemoryStore } = await import('../src/storage.ts');
    async function* two() { yield { path: 'a', bytes: new Uint8Array(1) }; yield { path: 'b', bytes: new Uint8Array(1) }; }
    assert.equal(await writePack(createMemoryStore(), two(), undefined, 1000), 2);
  });
});

describe('writePack grouping and transient retry (iOS IndexedDB UnknownError)', () => {
  const mk = (failFirst: number, log: string[]) => {
    const m = new Map<string, Uint8Array>(); let fails = failFirst;
    return { m, store: { kind: 'idb' as const, read: async (p: string) => m.get(p) ?? null, list: async () => [...m.keys()], clear: async () => { m.clear(); },
      write: async (p: string, b: Uint8Array) => { m.set(p, b.slice()); log.push('w'); },
      writeMany: async (fs: { path: string; bytes: Uint8Array }[]) => { log.push('m' + fs.length); if (fails-- > 0) { const e = new Error('The operation failed for an unknown transient reason'); e.name = 'UnknownError'; throw e; } for (const f of fs) m.set(f.path, f.bytes.slice()); } } };
  };
  async function* many(k: number) { for (let i = 0; i < k; i++) yield { path: 'f/' + i, bytes: new Uint8Array([i, i]) }; }
  test('small files go in groups of 32 and round-trip', async () => {
    const { writePack } = await import('../src/storage.ts'); const log: string[] = []; const { m, store } = mk(0, log);
    assert.equal(await writePack(store, many(70)), 70);
    assert.deepEqual(log, ['m32', 'm32', 'm6']); assert.deepEqual([...m.get('f/69')!], [69, 69]);
  });
  test('a transient failure is retried and the data is complete', async () => {
    const { writePack } = await import('../src/storage.ts'); const log: string[] = []; const { m, store } = mk(2, log);
    assert.equal(await writePack(store, many(5), undefined, 1000, [1, 1, 1]), 5);
    assert.equal(m.size, 5); assert.deepEqual(log, ['m5', 'm5', 'm5']);
  });
  test('a persistent failure errors with store, first key and size', async () => {
    const { writePack } = await import('../src/storage.ts'); const { store } = mk(99, []);
    await assert.rejects(() => writePack(store, many(5), undefined, 1000, [1, 1]), /5 file\(s\) from f\/0 \(10 bytes\) in idb failed after 3 attempt.*UnknownError/);
  });
});

describe('iOS store preference and automatic OPFS -> IndexedDB switch', () => {
  test('isIosWebKit: iPhone Safari, Chrome / Firefox / Edge for iOS, iPadOS as Mac; not desktop Chrome or Mac', async () => {
    const { isIosWebKit } = await import('../src/storage.ts');
    assert.equal(isIosWebKit({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari' }), true);
    assert.equal(isIosWebKit({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/158.0 Mobile/15E148 Safari/604.1' }), true);
    assert.equal(isIosWebKit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 }), true);
    assert.equal(isIosWebKit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 }), false);
    assert.equal(isIosWebKit({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537.36', platform: 'Win32', maxTouchPoints: 0 }), false);
  });
  const fakeStore = (kind: 'opfs' | 'idb', failAfter: number) => {
    const m = new Map<string, Uint8Array>(); let creates = 0;
    return { m, store: { kind, read: async (p: string) => m.get(p) ?? null, list: async () => [...m.keys()], clear: async () => { m.clear(); },
      write: async (p: string, b: Uint8Array) => { if (++creates > failAfter) { const e = new Error('The operation failed for an unknown transient reason (e.g. out of memory).'); e.name = 'UnknownError'; throw e; } m.set(p, b.slice()); } } };
  };
  async function* many(k: number) { for (let i = 0; i < k; i++) yield { path: 'f/' + i, bytes: new Uint8Array([i & 255]) }; }
  test('fake OPFS fails after 40 creates: the same build finishes in IndexedDB with every file, OPFS is emptied', async () => {
    const { writePack } = await import('../src/storage.ts');
    const o = fakeStore('opfs', 40), d = fakeStore('idb', 1e9); let switched = '';
    const n = await writePack(o.store, many(100), undefined, 1000, [1, 1], { fallback: async () => d.store, onSwitch: (to, from) => { switched = from.kind + '>' + to.kind; } });
    assert.equal(n, 100); assert.equal(switched, 'opfs>idb'); assert.equal(d.m.size, 100); assert.equal(o.m.size, 0);
    for (let i = 0; i < 100; i++) assert.deepEqual([...d.m.get('f/' + i)!], [i]);
  });
  test('no fallback: the failure still names store and key; IndexedDB asks for a fallback (OPFS last resort) once', async () => {
    const { writePack } = await import('../src/storage.ts');
    await assert.rejects(() => writePack(fakeStore('opfs', 3).store, many(10), undefined, 1000, [1], {}), /in opfs failed after 2 attempt.*UnknownError/);
    let asked = false;
    await assert.rejects(() => writePack(fakeStore('idb', 3).store, many(10), undefined, 1000, [1], { fallback: async () => { asked = true; return null; } }), /in idb failed/);
    assert.equal(asked, true);
  });
});

describe('bundled storage (few large objects instead of thousands of small ones)', () => {
  const rnd = (n: number, seed: number) => { const b = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; b[i] = x >>> 24; } return b; };
  async function* pack(k: number) {
    for (let i = 0; i < k; i++) yield { path: `sound/raw/x/${i}.bin`, bytes: rnd(1 + (i * 977) % 20000, i) };
    yield { path: 'big/mesh.obj', bytes: rnd(300_000, 99) };
    yield { path: 'manifest.json', bytes: new TextEncoder().encode('{"format":"conquest-datapack","packVersion":1}') };
  }
  test('round trip is byte-identical, list() shows plain paths, the inner store holds few objects', async () => {
    const { writePack, withBundles, createMemoryStore } = await import('../src/storage.ts');
    const inner = createMemoryStore(), st = withBundles(inner);
    assert.equal(await writePack(st, pack(600)), 602);
    const objs = await inner.list();
    assert.ok(objs.length < 30, 'inner objects ' + objs.length);
    assert.ok(objs.includes('_bundles.json') && objs.includes('big/mesh.obj') && objs.includes('manifest.json'));
    for (const i of [0, 1, 5, 123, 599]) assert.deepEqual(await st.read(`sound/raw/x/${i}.bin`), rnd(1 + (i * 977) % 20000, i));
    assert.deepEqual(await st.read('big/mesh.obj'), rnd(300_000, 99));
    assert.equal(await st.read('nope'), null);
    const l = await st.list();
    assert.equal(l.length, 602); assert.ok(l.includes('sound/raw/x/42.bin') && !l.some((p) => p.startsWith('_bundles')));
    // a second wrapper over the same inner store (another context: the service worker) reads the same files
    assert.deepEqual(await withBundles(inner).read('sound/raw/x/300.bin'), rnd(1 + (300 * 977) % 20000, 300));
  });
  test('a fake OPFS that fails after 40 creates survives 600 small files (bundles need about 7 creates)', async () => {
    const { writePack, withBundles } = await import('../src/storage.ts');
    const m = new Map<string, Uint8Array>(); let creates = 0;
    const opfs = { kind: 'opfs' as const, read: async (p: string) => m.get(p) ?? null, list: async () => [...m.keys()], clear: async () => { m.clear(); },
      write: async (p: string, b: Uint8Array) => { if (++creates > 40) { const e = new Error('unknown transient reason'); e.name = 'UnknownError'; throw e; } m.set(p, b.slice()); } };
    assert.equal(await writePack(withBundles(opfs), pack(600), undefined, 1000, [1]), 602);
    assert.ok(creates <= 40, 'creates ' + creates);
  });
});

describe('incomplete packs are detected; a missing sound file is silent', () => {
  async function* tiny() {
    for (let i = 0; i < 300; i++) yield { path: `sound/raw/x/${i}.bin`, bytes: new Uint8Array(10_000).fill(i & 255) };
    yield { path: 'sound/voices.json', bytes: new TextEncoder().encode('{}') };
    yield { path: 'manifest.json', bytes: new TextEncoder().encode('{}') };
  }
  const man = (paths: string[]) => ({ files: paths.map((path) => ({ path, size: 1, sha256: '' })) }) as never;
  test('missingPackFiles: complete, a dropped small file, a dropped bundle blob', async () => {
    const { writePack, withBundles, createMemoryStore, missingPackFiles } = await import('../src/storage.ts');
    const inner = createMemoryStore(), st = withBundles(inner);
    await writePack(st, tiny());
    const paths = ['sound/voices.json', ...Array.from({ length: 300 }, (_, i) => `sound/raw/x/${i}.bin`)];
    assert.deepEqual(await missingPackFiles(st, man(paths)), []);
    assert.deepEqual(await missingPackFiles(st, man([...paths, 'sound/never.json'])), ['sound/never.json']);
    const m = (inner as unknown as { list(): Promise<string[]> });
    const bundle = (await m.list()).find((p) => p.endsWith('-0000.bin'))!;
    // drop bundle 0 behind the wrapper's back (a browser evicting an object)
    const dropped = createMemoryStore(); for (const p of await inner.list()) if (p !== bundle) await dropped.write(p, (await inner.read(p))!);
    const gone = await missingPackFiles(withBundles(dropped), man(paths));
    assert.ok(gone.length > 20 && gone.includes('sound/raw/x/0.bin') && !gone.includes('sound/voices.json'));
  });
  test('SoundEngine: voices.json / engine.json missing (404 from the loader) never throws and stays silent', async () => {
    const { SoundEngine } = await import('../../labs/shared/sound/engine.js');
    const loader = async (p: string) => { throw new Error(p + ' 404'); };
    const e = new SoundEngine({ loader, AudioContext: class {} });
    assert.equal(await e.loadVoices(), false);
    assert.equal(await e.load(), false);
    assert.doesNotThrow(() => e.cry(5));
    assert.equal(await e.playVoice(5), false);
  });
  test('the game sound loader marks its fetches optional (errorbox does not report them)', async () => {
    const src = fs.readFileSync(new URL('../../labs/shared/sound/boot.js', import.meta.url), 'utf8');
    assert.match(src, /fetch\(ROOT \+ path, \{[^}]*optional: true/);
  });
});

describe('a reader holding an older build\'s bundle index (service worker after a rebuild)', () => {
  const rnd = (n: number, seed: number) => { const b = new Uint8Array(n); b.fill(seed); return b; };
  async function* pack(seed: number) { for (let i = 0; i < 400; i++) yield { path: `f/${i}`, bytes: rnd(9000 + i, seed) }; yield { path: 'manifest.json', bytes: new Uint8Array([seed]) }; }
  test('never returns wrong bytes: reads the new build after the stale index fails to find its bundle', async () => {
    const { writePack, withBundles, createMemoryStore } = await import('../src/storage.ts');
    const inner = createMemoryStore(), writer = withBundles(inner), sw = withBundles(inner);
    await writePack(writer, pack(1));
    assert.deepEqual(await sw.read('f/7'), rnd(9007, 1));      // the reader caches the build-1 index and bundle
    await writePack(writer, pack(2));                           // a rebuild (the reader got no 'reset')
    const got = await sw.read('f/300');
    assert.ok(got && got[0] === 2 && got.length === 9300, 'stale bytes returned');
    assert.equal((await sw.list()).length, 401);
  });
});

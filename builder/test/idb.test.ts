// IndexedDB store: sequential short transactions, retry with a fresh transaction, size limits, honest abort errors (iOS WebKit aborts). A tiny fake IndexedDB stands in for the browser.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkWrites, isRetryableIdbError, openIdbStore, isIosWebKit, writePack, withBundles, BUNDLE_SIZE, IDB_TX_MAX_BYTES, IDB_TX_MAX_FILES } from '../src/storage.ts';
import type { PackFile } from '../src/types.ts';

/** Fake IndexedDB. `policy(txInfo)` returns an Error to abort that transaction (DOMException-like), 'silent' to abort with no reason, or null to let it commit. */
function fakeIdb(policy: (t: { n: number; records: number; bytes: number; open: number }) => Error | 'silent' | null) {
  const data = new Map<string, ArrayBuffer>(); let txCount = 0, open = 0, maxOpen = 0, opens = 0; const log: { records: number; bytes: number; outcome: string }[] = [];
  const makeDb = () => {
    const db: any = {
      onclose: null, onversionchange: null, closed: false,
      createObjectStore() {}, close() { db.closed = true; },
      transaction(_n: string, mode: string) {
        if (db.closed) throw Object.assign(new Error('connection is closing'), { name: 'InvalidStateError' });
        const tx: any = { error: null, oncomplete: null, onerror: null, onabort: null }, ops: (() => void)[] = []; let records = 0, bytes = 0, results: any[] = [];
        open++; maxOpen = Math.max(maxOpen, open);
        const req = (f: () => any) => { const r: any = { result: undefined }; ops.push(() => { r.result = f(); }); return r; };
        tx.objectStore = () => ({
          put: (v: ArrayBuffer, k: string) => { records++; bytes += v.byteLength; return req(() => { data.set(k, v); return k; }); },
          get: (k: string) => req(() => data.get(k)), getAllKeys: () => req(() => [...data.keys()]), clear: () => req(() => { data.clear(); }),
        });
        const n = ++txCount;
        queueMicrotask(() => setTimeout(() => {
          const verdict = mode === 'readwrite' ? policy({ n, records, bytes, open }) : null;
          open--;
          if (verdict) {   // abort: nothing of this transaction is kept
            tx.error = verdict === 'silent' ? null : verdict; log.push({ records, bytes, outcome: 'abort' }); tx.onabort?.({}); return;
          }
          const snap = new Map(data); try { for (const o of ops) o(); } catch (e) { data.clear(); for (const [k, v] of snap) data.set(k, v); }
          log.push({ records, bytes, outcome: 'commit' }); tx.oncomplete?.({});
        }, 0));
        return tx;
      },
    };
    return db;
  };
  const dbs: any[] = [];
  const factory = { open() { opens++; const r: any = {}; queueMicrotask(() => { r.result = makeDb(); dbs.push(r.result); r.onupgradeneeded?.(); r.onsuccess?.(); }); return r; } };
  return { factory: factory as any, data, log, stats: () => ({ txCount, maxOpen, opens }), closeLive: () => { const d = dbs[dbs.length - 1]; d.closed = true; d.onclose?.(); } };
}
const dom = (name: string, message: string) => Object.assign(new Error(message), { name });
const file = (path: string, size: number): PackFile => ({ path, bytes: new Uint8Array(size).fill(path.length) }) as PackFile;
const NO_WAIT = [0, 0, 0];

describe('chunkWrites', () => {
  test('splits by bytes and count, keeps order, never loses a file', () => {
    const fs = Array.from({ length: 40 }, (_, i) => ({ path: 'f' + i, bytes: { length: 100_000 } }));
    const parts = chunkWrites(fs);
    assert.ok(parts.every((p) => p.length <= IDB_TX_MAX_FILES && p.reduce((a, f) => a + f.bytes.length, 0) <= IDB_TX_MAX_BYTES));
    assert.deepEqual(parts.flat().map((f) => f.path), fs.map((f) => f.path));
  });
  test('an oversize single file still gets its own chunk', () => assert.deepEqual(chunkWrites([{ bytes: { length: 9e6 } }, { bytes: { length: 5 } }]).map((p) => p.length), [1, 1]));
  test('empty', () => assert.deepEqual(chunkWrites([]), []));
});

describe('isRetryableIdbError', () => {
  test('transient yes, quota / data errors no', () => {
    for (const n of ['AbortError', 'UnknownError', 'InvalidStateError', 'TransactionInactiveError']) assert.equal(isRetryableIdbError(dom(n, 'x')), true, n);
    for (const n of ['QuotaExceededError', 'DataCloneError', 'ConstraintError']) assert.equal(isRetryableIdbError(dom(n, 'x')), false, n);
  });
});

describe('openIdbStore', () => {
  test('writes, reads, lists and clears', async () => {
    const f = fakeIdb(() => null), s = (await openIdbStore(f.factory, NO_WAIT))!;
    await s.write('a/b', new Uint8Array([1, 2, 3])); await s.writeMany!([{ path: 'c', bytes: new Uint8Array([4]) }, { path: 'd', bytes: new Uint8Array([5]) }]);
    assert.deepEqual([...(await s.read('a/b'))!], [1, 2, 3]); assert.deepEqual(await s.list(), ['a/b', 'c', 'd']); assert.equal(await s.read('zz'), null);
    await s.clear(); assert.deepEqual(await s.list(), []);
  });
  test('a big group is split so no transaction exceeds the limits', async () => {
    const f = fakeIdb(() => null), s = (await openIdbStore(f.factory, NO_WAIT))!;
    await s.writeMany!(Array.from({ length: 50 }, (_, i) => ({ path: 'p' + i, bytes: new Uint8Array(200_000) })));
    assert.equal(f.data.size, 50); assert.ok(f.log.every((l) => l.records <= IDB_TX_MAX_FILES && l.bytes <= IDB_TX_MAX_BYTES), JSON.stringify(f.log));
  });
  test('an aborted transaction is retried with a fresh one and the data lands once', async () => {
    let aborts = 2; const f = fakeIdb(() => (aborts-- > 0 ? dom('UnknownError', 'The operation failed for an unknown transient reason') : null)), s = (await openIdbStore(f.factory, NO_WAIT))!;
    await s.write('k', new Uint8Array([9])); assert.deepEqual([...(await s.read('k'))!], [9]); assert.equal(f.log.filter((l) => l.outcome === 'abort').length, 2);
  });
  test('writes never overlap: one transaction open at a time even with parallel callers', async () => {
    const f = fakeIdb(() => null), s = (await openIdbStore(f.factory, NO_WAIT))!;
    await Promise.all(Array.from({ length: 20 }, (_, i) => s.write('k' + i, new Uint8Array(10)))); assert.equal(f.stats().maxOpen, 1); assert.equal(f.data.size, 20);
  });
  test('an abort with no reason becomes a named AbortError and reports the attempts; gives up after the backoff list', async () => {
    const f = fakeIdb(() => 'silent'), s = (await openIdbStore(f.factory, [0, 0]))!;
    await assert.rejects(() => s.write('k', new Uint8Array(1)), (e: any) => e.name === 'AbortError' && /no reason/.test(e.message) && e.idbAttempts === 3);
    assert.equal(f.log.length, 3);
  });
  test('quota errors are not retried', async () => {
    const f = fakeIdb(() => dom('QuotaExceededError', 'full')), s = (await openIdbStore(f.factory, NO_WAIT))!;
    await assert.rejects(() => s.write('k', new Uint8Array(1)), (e: any) => e.name === 'QuotaExceededError' && e.idbAttempts === 1); assert.equal(f.log.length, 1);
  });
  test('size-threshold aborts (like iOS) succeed once the records are small', async () => {
    const f = fakeIdb((t) => (t.bytes > 700_000 ? dom('UnknownError', 'too big') : null)), s = (await openIdbStore(f.factory, [0]))!;
    await assert.rejects(() => s.write('big', new Uint8Array(2 << 20)), /too big/);   // a single 2 MB record can never pass: that is why bundles are small now
    await s.write('small', new Uint8Array(BUNDLE_SIZE)); assert.equal(f.data.size, 1);
  });
  test('a connection the browser closed is reopened', async () => {
    const f = fakeIdb(() => null), s = (await openIdbStore(f.factory, NO_WAIT))!;
    await s.write('a', new Uint8Array(1)); assert.equal(f.stats().opens, 1);
    f.closeLive(); await s.write('b', new Uint8Array(1)); assert.equal(f.stats().opens, 2); assert.equal(f.data.size, 2);
  });
});

describe('writePack on a flaky IndexedDB', () => {
  async function* gen(n: number, size: number): AsyncGenerator<PackFile> { for (let i = 0; i < n; i++) yield file('d/' + i, size); yield file('manifest.json', 10); }
  test('whole pack with random transient aborts completes, byte-identical', async () => {
    let k = 0; const f = fakeIdb(() => (++k % 3 === 0 ? dom('UnknownError', 'transient') : null)), idb = withBundles((await openIdbStore(f.factory, NO_WAIT))!);
    const n = await writePack(idb, gen(300, 20_000), undefined, 5000, [0, 0, 0]);
    assert.equal(n, 301); for (const i of [0, 150, 299]) assert.deepEqual([...(await idb.read('d/' + i))!], [...new Uint8Array(20_000).fill(('d/' + i).length)]);
  });
  test('persistent idb failure falls back once to the other store (OPFS stand-in)', async () => {
    const f = fakeIdb((t) => (t.records ? dom('UnknownError', 'always') : null)), idb = withBundles((await openIdbStore(f.factory, NO_WAIT))!);
    const m = new Map<string, Uint8Array>(); const other = { kind: 'opfs' as const, write: async (p: string, b: Uint8Array) => { m.set(p, b); }, read: async (p: string) => m.get(p) ?? null, list: async () => [...m.keys()], clear: async () => { m.clear(); } };
    let switched = 0; const n = await writePack(idb, gen(20, 1000), undefined, 5000, [0], { fallback: async () => other, onSwitch: () => { switched++; } });
    assert.equal(n, 21); assert.equal(switched, 1); assert.ok(m.has('manifest.json'));
  });
  test('no fallback and persistent failure: error names store, attempts and the DOMException', async () => {
    const f = fakeIdb((t) => (t.records ? dom('UnknownError', 'always') : null)), idb = (await openIdbStore(f.factory, NO_WAIT))!;
    await assert.rejects(() => writePack(idb, gen(3, 10), undefined, 5000, [0]), (e: any) => /in idb failed after 2 attempt\(s\): UnknownError always/.test(e.message) && e.cqInfo.store === 'idb' && e.cause.name === 'UnknownError');
  });
});

describe('isIosWebKit', () => {
  test('every iOS browser and iPadOS-as-Mac; not desktops', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ';
    for (const tail of ['FxiOS/160.1 Mobile/15E148 Safari/605.1.15', 'CriOS/158.0 Mobile/15E148 Safari/604.1', 'EdgiOS/140 Mobile/15E148 Safari/605.1.15', 'OPiOS/16 Mobile/15E148 Safari/9537.53', 'GSA/300 Mobile/15E148 Safari/604.1', 'Version/18.0 Mobile/15E148 Safari/604.1']) assert.equal(isIosWebKit({ userAgent: iphone + tail }), true, tail);
    assert.equal(isIosWebKit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 }), true);
    assert.equal(isIosWebKit({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 }), false);
    assert.equal(isIosWebKit({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537.36' }), false);
  });
});

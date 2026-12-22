// Pack storage in the player's browser: OPFS first, IndexedDB fallback, memory for tests.
// Nothing here talks to a network. The manifest is written LAST, so a pack without a valid
// manifest is an interrupted build and hasPack() reports false.
import { MANIFEST_PATH, PACK_FORMAT, PACK_VERSION } from './pack.ts';
import type { Manifest } from './pack.ts';
import type { PackFile } from './types.ts';

export interface PackStore {
  kind: 'opfs' | 'idb' | 'memory';
  write(path: string, bytes: Uint8Array): Promise<void>;
  /** Optional: store several files in ONE transaction (IndexedDB: far fewer commits than one per file). All or nothing. */
  writeMany?(files: { path: string; bytes: Uint8Array }[]): Promise<void>;
  read(path: string): Promise<Uint8Array | null>;
  list(): Promise<string[]>;
  clear(): Promise<void>;
}

const ROOT_DIR = 'conquest-pack';
const IDB_NAME = 'conquest-pack';

// ------------------------------------------------------------------ memory
export function createMemoryStore(): PackStore {
  const m = new Map<string, Uint8Array>();
  return {
    kind: 'memory',
    async write(p, b) { m.set(p, b.slice()); },
    async read(p) { return m.get(p)?.slice() ?? null; },
    async list() { return [...m.keys()].sort(); },
    async clear() { m.clear(); },
  };
}

// ------------------------------------------------------------------ OPFS
interface DirH {
  getDirectoryHandle(n: string, o?: { create?: boolean }): Promise<DirH>;
  getFileHandle(n: string, o?: { create?: boolean }): Promise<FileH>;
  removeEntry(n: string, o?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterable<[string, { kind: 'file' | 'directory' }]>;
}
interface FileH {
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(d: Uint8Array): Promise<void>; close(): Promise<void> }>;
}

async function openOpfs(): Promise<PackStore | null> {
  const nav = globalThis.navigator as Navigator | undefined;
  if (!nav?.storage?.getDirectory) return null;
  try {
    const root = (await nav.storage.getDirectory()) as unknown as DirH;
    const top = await root.getDirectoryHandle(ROOT_DIR, { create: true });
    // Probe: Safari's main thread has OPFS but no createWritable.
    const probeName = '.probe-' + Math.random().toString(36).slice(2);   // unique: the page and the service worker may probe at the same time
    const probe = await top.getFileHandle(probeName, { create: true });
    if (typeof probe.createWritable !== 'function') return null;
    const w = await probe.createWritable();
    await w.write(new Uint8Array([1]));
    await w.close();
    await top.removeEntry(probeName);
    const dirs = new Map<string, DirH>();
    const dirFor = async (parts: string[], create: boolean): Promise<DirH | null> => {
      let cur = top;
      let key = '';
      for (const seg of parts) {
        key += '/' + seg;
        let next = dirs.get(key);
        if (!next) {
          try { next = await cur.getDirectoryHandle(seg, { create }); } catch { return null; }
          dirs.set(key, next);
        }
        cur = next;
      }
      return cur;
    };
    const walk = async (d: DirH, prefix: string, out: string[]): Promise<void> => {
      for await (const [name, h] of d.entries()) {
        if (h.kind === 'directory') await walk(await d.getDirectoryHandle(name), prefix + name + '/', out);
        else out.push(prefix + name);
      }
    };
    return {
      kind: 'opfs',
      async write(path, bytes) {
        const parts = path.split('/');
        const name = parts.pop()!;
        const d = (await dirFor(parts, true))!;
        const fh = await d.getFileHandle(name, { create: true });
        const wr = await fh.createWritable();
        await wr.write(bytes);
        await wr.close();
      },
      async read(path) {
        const parts = path.split('/');
        const name = parts.pop()!;
        const d = await dirFor(parts, false);
        if (!d) return null;
        try {
          const f = await (await d.getFileHandle(name)).getFile();
          return new Uint8Array(await f.arrayBuffer());
        } catch { return null; }
      },
      async list() { const out: string[] = []; await walk(top, '', out); return out.sort(); },
      async clear() {
        dirs.clear();
        for await (const [name] of top.entries()) await top.removeEntry(name, { recursive: true });
      },
    };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ IndexedDB
/** One transaction never carries more than this (iOS WebKit aborts large or many-record transactions with no reason, even with tens of GB free): a bigger write is split into several
 *  strictly sequential transactions (`chunkWrites`). The files of one writePack group are idempotent puts, so a retry after a partial group is safe. */
export const IDB_TX_MAX_BYTES = 1 << 20;
export const IDB_TX_MAX_FILES = 16;
export function chunkWrites<T extends { bytes: { length: number } }>(files: T[], maxBytes = IDB_TX_MAX_BYTES, maxFiles = IDB_TX_MAX_FILES): T[][] {
  const out: T[][] = []; let cur: T[] = [], bytes = 0;
  for (const f of files) {
    if (cur.length && (bytes + f.bytes.length > maxBytes || cur.length >= maxFiles)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(f); bytes += f.bytes.length;
  }
  if (cur.length) out.push(cur);
  return out;
}
/** Errors a fresh transaction (or a reopened connection) can get past: WebKit's "unknown transient reason", an abort with no reason, a connection the browser closed under memory pressure. Quota errors are NOT retried here. */
export function isRetryableIdbError(e: unknown): boolean {
  const n = (e as { name?: string } | null)?.name ?? '';
  return /^(AbortError|UnknownError|InvalidStateError|TransactionInactiveError|TimeoutError)$/.test(n);
}
export const IDB_RETRY_DELAYS_MS = [100, 400, 1200];

interface IdbFactoryLike { open(name: string, version?: number): IDBOpenDBRequest }

/** IndexedDB store. `factory` and `retryDelaysMs` are injectable for tests. Every operation is ONE short transaction made at call time (nothing non-IndexedDB is awaited while it is open, so it cannot auto-commit
 *  early and abort), operations are strictly sequential, an aborted transaction is retried with a FRESH transaction (and a reopened connection when the browser closed it) after a short backoff,
 *  and an abort the browser gives no reason for is reported as such (name AbortError) instead of blaming storage. */
export async function openIdbStore(factory: IdbFactoryLike | undefined = (globalThis as { indexedDB?: IdbFactoryLike }).indexedDB, retryDelaysMs: number[] = IDB_RETRY_DELAYS_MS): Promise<PackStore | null> {
  if (!factory) return null;
  const openDb = (): Promise<IDBDatabase | null> => new Promise((resolve) => {
    try {
      const req = factory.open(IDB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('files');
      req.onsuccess = () => {
        const d = req.result;
        d.onclose = () => { if (db === d) db = null; };   // iOS closes idle / memory-pressured connections: reopen on next use
        d.onversionchange = () => { d.close(); if (db === d) db = null; };
        resolve(d);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  let db: IDBDatabase | null = await openDb();
  if (!db) return null;
  const getDb = async (): Promise<IDBDatabase> => { if (!db) db = await openDb(); if (!db) throw Object.assign(new Error('IndexedDB could not be reopened'), { name: 'InvalidStateError' }); return db; };
  const abortError = (tx: IDBTransaction, seen: unknown): Error => {
    const why = tx.error ?? seen;
    if (why) return why as Error;   // keep the DOMException (name and message intact)
    return Object.assign(new Error('IndexedDB transaction aborted and the browser gave no reason (not a quota error)'), { name: 'AbortError' });
  };
  const once = async <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> => {
    const d = await getDb();
    return new Promise<T>((resolve, reject) => {
      let tx: IDBTransaction, last: unknown, r: IDBRequest<T> | void;
      try { tx = d.transaction('files', mode); r = work(tx.objectStore('files')); } catch (e) { reject(e); return; }
      tx.oncomplete = () => resolve((r ? r.result : undefined) as T);
      tx.onerror = () => { last = tx.error ?? (r && (r as IDBRequest).error); };
      tx.onabort = () => reject(abortError(tx, last));
    });
  };
  const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
  let chain: Promise<unknown> = Promise.resolve();   // strictly one transaction at a time, whatever the callers do
  const run = <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> => {
    const job = chain.then(async () => {
      for (let attempt = 0; ; attempt++) {
        try { return await once(mode, work); } catch (e) {
          if (attempt >= retryDelaysMs.length || !isRetryableIdbError(e)) { try { (e as { idbAttempts?: number }).idbAttempts = attempt + 1; } catch { /* frozen */ } throw e; }
          if ((e as { name?: string }).name === 'InvalidStateError') db = null;
          await sleep(retryDelaysMs[attempt]);
        }
      }
    });
    chain = job.catch(() => undefined);
    return job;
  };
  return {
    kind: 'idb',
    async write(p, b) { await run('readwrite', (s) => s.put(b.slice().buffer, p)); },
    async writeMany(files) {
      for (const part of chunkWrites(files)) await run('readwrite', (s) => { for (const f of part) s.put(f.bytes.slice().buffer, f.path); });
    },
    async read(p) {
      const r = await run<ArrayBuffer | undefined>('readonly', (s) => s.get(p));
      return r ? new Uint8Array(r) : null;
    },
    async list() { return ((await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys())) as string[]).sort(); },
    async clear() { await run('readwrite', (s) => s.clear()); },
  };
}
const openIdb = (): Promise<PackStore | null> => openIdbStore();


// ------------------------------------------------------------------ bundles
// A pack is about 5,400 files; WebKit's OPFS (and IndexedDB under many commits) fails on iOS after thousands of small creates. So files under BUNDLE_MAX bytes are stored
// inside a few BUNDLE_SIZE blobs (`_bundles/NNNN.bin`) plus an index (`_bundles.json`: path -> [bundle, offset, length]); every reader still asks for the plain pack path and gets exactly the file's bytes.
export const BUNDLE_SIZE = 512 << 10;   // was 2 MB: iOS WebKit aborted IndexedDB transactions carrying big records with no reason; readers go through the index, so older packs stay readable
export const BUNDLE_MAX = 256 << 10;
const BUNDLE_INDEX = '_bundles.json';
type BundleIndex = { v: 1; id: string; files: Record<string, [number, number, number]> };

export function withBundles(inner: PackStore): PackStore {
  let index: BundleIndex | null = null;
  let pending = new Map<string, Uint8Array>(), pendingBytes = 0, nextBundle = 0;
  let buildId = Math.random().toString(36).slice(2, 8);   // names this build's blobs: a long-lived reader (service worker) holding the index of an OLDER build can never read the wrong bytes from a rebuilt pack
  const cache = new Map<number, Uint8Array>();   // key: index id + bundle number (cast: kept as a string)   // last bundles read (a game page asks for hundreds of small files, mostly from a few bundles)
  const idxFiles: Record<string, [number, number, number]> = {};
  const bundlePath = (n: number, id = buildId): string => `_bundles/${id}-${String(n).padStart(4, '0')}.bin`;
  const loadIndex = async (): Promise<BundleIndex | null> => {
    if (index) return index;
    const b = await inner.read(BUNDLE_INDEX);
    if (!b) return null;   // not cached: a build may be writing it right now (another context)
    try { index = JSON.parse(new TextDecoder().decode(b)) as BundleIndex; } catch { index = null; }
    return index;
  };
  const flushBundle = async (): Promise<void> => {
    if (!pending.size) return;
    const total = pendingBytes, blob = new Uint8Array(total), entries: [string, number, number][] = [];
    let o = 0;
    for (const [p, b] of pending) { blob.set(b, o); entries.push([p, o, b.length]); o += b.length; }
    await inner.write(bundlePath(nextBundle), blob);
    for (const [p, off, len] of entries) idxFiles[p] = [nextBundle, off, len];
    nextBundle++; pending = new Map(); pendingBytes = 0;
  };
  return {
    kind: inner.kind,
    async write(path, bytes) {
      if (path === MANIFEST_PATH) {   // the manifest is last: everything before it must be stored, and the index goes in first
        await flushBundle();
        await inner.write(BUNDLE_INDEX, new TextEncoder().encode(JSON.stringify({ v: 1, id: buildId, files: idxFiles })));
        index = null;
        return inner.write(path, bytes);
      }
      if (bytes.length >= BUNDLE_MAX || path === BUNDLE_INDEX) return inner.write(path, bytes);
      const old = pending.get(path); if (old) pendingBytes -= old.length;
      pending.set(path, bytes.slice()); pendingBytes += bytes.length;
      if (pendingBytes >= BUNDLE_SIZE) await flushBundle();
    },
    async read(path) {
      const q = pending.get(path); if (q) return q.slice();
      for (let attempt = 0; attempt < 2; attempt++) {
        const ix = await loadIndex(), e = ix?.files[path];
        if (!ix || !e) return inner.read(path);
        const key = ix.id + e[0];
        let blob = cache.get(key as never as number);
        if (!blob) {
          blob = (await inner.read(bundlePath(e[0], ix.id))) ?? undefined;
          if (!blob) { index = null; cache.clear(); continue; }   // the pack was rebuilt under us: reload the index once
          cache.set(key as never as number, blob); if (cache.size > 8) cache.delete(cache.keys().next().value!);
        }
        return blob.slice(e[1], e[1] + e[2]);
      }
      return null;
    },
    async list() {
      const ix = await loadIndex();
      const all = await inner.list(), have = new Set(all);
      const raw = all.filter((p) => p !== BUNDLE_INDEX && !p.startsWith('_bundles/'));
      // an indexed file counts only while its bundle blob is really stored (browsers can drop objects under storage pressure)
      const bundled = Object.entries(ix?.files ?? {}).filter(([, e]) => have.has(bundlePath(e[0], ix?.id))).map(([p]) => p);
      return [...new Set([...raw, ...bundled])].sort();
    },
    async clear() {
      index = null; cache.clear(); pending = new Map(); pendingBytes = 0; nextBundle = 0; buildId = Math.random().toString(36).slice(2, 8);
      for (const k of Object.keys(idxFiles)) delete idxFiles[k];
      await inner.clear();
    },
  };
}

// ------------------------------------------------------------------ public API
let current: PackStore | null = null;
let opening: Promise<PackStore> | null = null;   // concurrent openStore() calls (page load: manifest check + Launch check) must share one probe, or one removes the other's '.probe' file and falls back to IndexedDB

/** Open the best available store: OPFS, then IndexedDB. Throws if the browser offers neither. */
export async function openStore(prefer?: 'opfs' | 'idb'): Promise<PackStore> {
  if (current && (!prefer || current.kind === prefer)) return current;
  if (!prefer && opening) return opening;
  const p = openStoreNow(prefer);
  if (!prefer) { opening = p; p.then(() => { opening = null; }, () => { opening = null; }); }
  return p;
}
/** iOS and iPadOS browsers (all WebKit: Safari, Chrome CriOS, Firefox FxiOS, Edge EdgiOS, Opera OPiOS, Google app GSA; their UAs also say iPhone / iPad / iPod; iPadOS in desktop mode says Macintosh, told apart by touch points). Their OPFS fails with UnknownError after many small file creates (seen on iOS 26.6, CriOS 158, in the sound step), so IndexedDB comes first there. */
export function isIosWebKit(nav: { userAgent?: string; platform?: string; maxTouchPoints?: number } | undefined = globalThis.navigator): boolean {
  const ua = nav?.userAgent ?? '';
  return /iPhone|iPad|iPod|CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) || ((nav?.platform === 'MacIntel' || /Macintosh/.test(ua)) && (nav?.maxTouchPoints ?? 0) > 1);
}

async function openStoreNow(prefer?: 'opfs' | 'idb'): Promise<PackStore> {
  const order = prefer === 'idb' ? [openIdb] : prefer === 'opfs' ? [openOpfs, openIdb] : isIosWebKit() ? [openIdb, openOpfs] : [openOpfs, openIdb];
  const found: PackStore[] = [];
  for (const f of order) {
    const st0 = await f(), st = st0 && withBundles(st0);
    if (st) { found.push(st); if (prefer) break; }
  }
  if (!found.length) throw new Error('This browser cannot store the data pack (no OPFS and no IndexedDB). Try a current Chrome, Edge, Firefox or Safari, outside private browsing.');
  // No preference: use the store that holds the current pack (a build may have switched stores after a failed write), else the platform's first choice (IndexedDB on iOS).
  if (!prefer) for (const st of found) { try { if ((await getManifest(st))?.packVersion === PACK_VERSION) return (current = st); } catch { /* try the next */ } }   // only a CURRENT pack counts: a stale one left in the other store (an OPFS pack from an earlier build) must not beat the platform's first choice
  return (current = found[0]);
}

/** Every store this context can open (OPFS and IndexedDB). The main thread and the service worker can pick different ones (e.g. OPFS writes
 *  work in one and not the other), so the service worker looks in all of them and a build never has to guess. */
export async function openAllStores(): Promise<PackStore[]> {
  const out: PackStore[] = [];
  for (const f of [openOpfs, openIdb]) { try { const s = await f(); if (s) out.push(withBundles(s)); } catch { /* unavailable here */ } }
  return out;
}

/** For tests and tooling: use a specific store as the default. */
export function useStore(s: PackStore | null): void { current = s; }

/** Ask the browser not to evict the pack under storage pressure. Returns whether persistence is granted. */
export async function requestPersistence(): Promise<boolean> {
  try {
    const st = globalThis.navigator?.storage;
    if (!st?.persist) return false;
    return (await st.persisted?.()) || (await st.persist());
  } catch { return false; }
}

export async function estimateStorage(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await globalThis.navigator?.storage?.estimate?.();
    return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null;
  } catch { return null; }
}

/** Paths the manifest lists that the store does not hold (empty = the pack is complete). A pack counts as complete only when the manifest, written LAST, is valid AND every file it lists is still there. */
export async function missingPackFiles(store: PackStore, manifest: Manifest): Promise<string[]> {
  const have = new Set(await store.list());
  return manifest.files.map((f) => f.path).filter((p) => p !== MANIFEST_PATH && !have.has(p));
}

export async function getManifest(store?: PackStore): Promise<Manifest | null> {
  const s = store ?? (await openStore());
  const b = await s.read(MANIFEST_PATH);
  if (!b) return null;
  try {
    const m = JSON.parse(new TextDecoder().decode(b)) as Manifest;
    return m && m.format === PACK_FORMAT && typeof m.packVersion === 'number' ? m : null;
  } catch { return null; }
}

/** True when a complete pack (manifest present) of EXACTLY the current PACK_VERSION is stored. Older (or newer) packs are not accepted: testers rebuild after a bump (P5). */
export async function hasPack(store?: PackStore): Promise<boolean> {
  const m = await getManifest(store);
  return !!m && m.packVersion === PACK_VERSION;
}

export async function readFile(path: string, store?: PackStore): Promise<Uint8Array | null> {
  return (store ?? (await openStore())).read(path);
}

export async function clearPack(store?: PackStore): Promise<void> {
  await (store ?? (await openStore())).clear();
}

/** Clear, then write every file in order; the manifest must be last (buildPack guarantees that).
 *  Small files are grouped (about 1.5 MB or 32 files per transaction when the store supports it): the pack is about 5,400 files of at most 1.1 MB each, and one IndexedDB
 *  transaction per file made iOS WebKit fail with "unknown transient reason" late in the build. A failed group is retried (writes are all-or-nothing) before the build errors;
 *  the error names the step-independent facts: store, first key, group size. */
export interface WritePackOptions {
  /** Called when a group still fails after its retries on a non-IndexedDB store: returns the store to finish the build in (or null). Already stored files are copied over. */
  fallback?: (failed: PackStore) => Promise<PackStore | null>;
  onSwitch?: (to: PackStore, from: PackStore, why: unknown) => void;
}
export async function writePack(
  store: PackStore,
  files: AsyncIterable<PackFile>,
  onFile?: (f: PackFile, n: number) => void,
  writeTimeoutMs = WRITE_TIMEOUT_MS,
  retryDelaysMs: number[] = [250, 1000, 3000],
  opts: WritePackOptions = {},
): Promise<number> {
  await store.clear();
  const written: string[] = [];
  let n = 0, group: PackFile[] = [], groupBytes = 0, switched = false;
  const flush = async (): Promise<void> => {
    if (!group.length) return;
    const g = group; group = []; groupBytes = 0;
    const desc = (): string => `${g.length} file(s) from ${g[0].path} (${g.reduce((a, f) => a + f.bytes.length, 0)} bytes) in ${store.kind}`;
    for (let attempt = 0; ; attempt++) {
      try {
        await withTimeout(store.writeMany && g.length > 1 ? store.writeMany(g) : (async () => { for (const f of g) await store.write(f.path, f.bytes); })(), writeTimeoutMs, () => `Storing ${desc()} did not finish within ${Math.round(writeTimeoutMs / 1000)} s`);
        break;
      } catch (e) {
        if (attempt >= retryDelaysMs.length && opts.fallback && !switched) {   // once per build: OPFS failing (iOS UnknownError) -> IndexedDB; IndexedDB failing (aborts) -> OPFS if this browser can write it
          switched = true;
          const next = await opts.fallback(store);
          if (next && next.kind !== store.kind) {
            let copying = '';
            try {
              await next.clear();
              for (const p of written) { copying = p; const b = await store.read(p); if (!b) throw new Error('could not read it back'); await next.write(p, b); }
            } catch (ce) { const err = new Error(`Switching from ${store.kind} to ${next.kind} (after: ${(e as Error)?.name ?? ''} ${(e as Error)?.message ?? e}) failed while copying ${copying}: ${(ce as Error)?.name ?? ''} ${(ce as Error)?.message ?? ce}`) as Error & { cause?: unknown; cqInfo?: unknown }; err.cause = ce; err.cqInfo = { store: store.kind, switchTo: next.kind, attempts: attempt + 1, key: g[0].path, files: g.length }; throw err; }
            const old = store; store = next; opts.onSwitch?.(next, old, e);
            try { await old.clear(); } catch { /* best effort: leftovers have no manifest */ }
            attempt = -1; continue;
          }
        }
        if (attempt >= retryDelaysMs.length || /did not finish/.test(String((e as Error)?.message))) { const err = new Error(`Storing ${desc()} failed after ${attempt + 1} attempt(s): ${(e as Error)?.name ?? ''} ${(e as Error)?.message ?? e}`.replace('  ', ' ')) as Error & { cqInfo?: unknown; cause?: unknown };
          err.cause = e; err.cqInfo = { store: store.kind, attempts: attempt + 1, key: g[0].path, files: g.length, bytes: g.reduce((a, f) => a + f.bytes.length, 0) }; throw err; }
        await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
      }
    }
    for (const f of g) { n++; written.push(f.path); onFile?.(f, n); }
  };
  for await (const f of files) {
    group.push(f); groupBytes += f.bytes.length;
    if (groupBytes >= 1_500_000 || group.length >= 32 || f.path === MANIFEST_PATH) await flush();
  }
  await flush();
  return n;
}

/** A single stored file normally takes milliseconds. A write that never settles (a stuck IndexedDB / OPFS call on a phone) must end the build with an error, not hang it. */
export const WRITE_TIMEOUT_MS = 90_000;
export async function withTimeout<T>(p: Promise<T>, ms: number, msg: () => string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(msg())), ms); });
  try { return await Promise.race([p, timeout]); } finally { clearTimeout(t!); }
}

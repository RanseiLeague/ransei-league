// Hall of Fame backend on IndexedDB (design choice, not ROM; core/src/hof.ts). Its own database, so the run save (localStorage) is untouched.
// Store 'hof' keyed by the record id; index 't' (win time) lists everything, index 'n' = [normal flag, win time] lists the non-debug entries.
// Pages are read with a cursor (advance + n records): the list is never loaded whole. This device only; no network.
export const HOF_DB = 'conquest-hof', HOF_DB_VERSION = 1;
const MAXT = 8.64e15, ALL = null, NORMAL = () => IDBKeyRange.bound([1, 0], [1, MAXT]);
const done = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
const strip = r => { const { n, ...rest } = r; return rest; };

export function openHofDb(idb = globalThis.indexedDB, name = HOF_DB) {
  return new Promise((res, rej) => {
    const q = idb.open(name, HOF_DB_VERSION);
    q.onupgradeneeded = () => { const s = q.result.createObjectStore('hof', { keyPath: 'i' }); s.createIndex('t', 't'); s.createIndex('n', ['n', 't']); };
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); q.onblocked = () => rej(new Error('Hall of Fame database is blocked'));
  });
}
export class IdbHofBackend {
  constructor(db) { this.db = db; }
  async add(recs) {
    const tx = this.db.transaction('hof', 'readwrite'), s = tx.objectStore('hof'); let added = 0;
    for (const r of recs) { const q = s.add({ ...r, n: r.x ? 0 : 1 }); q.onsuccess = () => { added++; }; q.onerror = e => { e.preventDefault(); e.stopPropagation(); }; }   // a known id is a duplicate, not an error
    await done(tx); return added;
  }
  count(scope) { return new Promise((res, rej) => { const s = this.db.transaction('hof').objectStore('hof'), q = scope === 'all' ? s.index('t').count() : s.index('n').count(NORMAL()); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
  page(scope, offset, n) {
    return new Promise((res, rej) => {
      const s = this.db.transaction('hof').objectStore('hof'), c = scope === 'all' ? s.index('t').openCursor(ALL, 'prev') : s.index('n').openCursor(NORMAL(), 'prev'), out = []; let first = true;
      c.onerror = () => rej(c.error);
      c.onsuccess = () => { const cur = c.result; if (!cur) return res(out); if (first && offset > 0) { first = false; return cur.advance(offset); } first = false; out.push(strip(cur.value)); if (out.length >= n) return res(out); cur.continue(); };
    });
  }
  has(id) { return new Promise((res, rej) => { const q = this.db.transaction('hof').objectStore('hof').getKey(id); q.onsuccess = () => res(q.result !== undefined); q.onerror = () => rej(q.error); }); }
}
/** Open the device store; null when IndexedDB is unavailable (private mode): the callers then show no Hall of Fame instead of failing. */
export async function openHofStore(core) { try { return new core.HofStore(new IdbHofBackend(await openHofDb())); } catch { return null; } }

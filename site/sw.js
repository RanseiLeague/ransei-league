// Service worker of the Conquest test deployment (scope: this folder). Answers every request whose path contains '/_out/' from the data pack the
// player built in this browser (OPFS / IndexedDB, via builder/dist/builder.js), and 404 when the pack lacks it. Everything else goes to the network
// untouched (same-origin code files only). No ROM data is ever sent anywhere.
import { openAllStores, resolveOut, getManifest, missingPackFiles, PACK_VERSION, classifyPack, skewHeaders } from './builder/dist/builder.js';

let storeP = null, staleP = null;
const stores = () => storeP || (storeP = openAllStores());
const stale = () => staleP || (staleP = stores().then(async ss => {   // checked once per page-session of the worker; null = fine, else { state, stored, msg } (rules: builder/src/skew.ts)
  for (const s of ss) {
    const m = await getManifest(s).catch(() => null); if (!m) continue;
    const miss = m.packVersion === PACK_VERSION ? await missingPackFiles(s, m).catch(() => []) : [], state = classifyPack(m.packVersion, PACK_VERSION, miss.length);
    if (state === 'code-stale') return { state, stored: m.packVersion, msg: 'update needed: the stored data is pack v' + m.packVersion + ', this site needs v' + PACK_VERSION + ' (this page runs older code than the data; reload the page, or open the start page).' };
    if (state === 'pack-old') return { state, stored: m.packVersion, msg: 'rebuild needed: the stored data is pack v' + m.packVersion + ', this site needs v' + PACK_VERSION + '. Open the start page and rebuild from your ROM.' };
    if (state === 'incomplete') return { state, stored: m.packVersion, msg: 'rebuild needed: the stored data is incomplete (' + miss.length + ' files missing, first: ' + miss[0] + '). Open the start page and rebuild from your ROM.' };
  }
  return null;
}));

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('message', e => {
  if (e.data === 'reset') storeP = staleP = null;   // after a rebuild or a delete
  else if (e.data === 'skip') self.skipWaiting();
  else if (e.data === 'version' && e.source) e.source.postMessage({ cqPackVersion: PACK_VERSION });   // the page asks which pack version this worker needs
});

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  const i = u.pathname.indexOf('/_out/');
  if (u.origin !== location.origin || i < 0) return;
  const rel = decodeURIComponent(u.pathname.slice(i + 6));
  e.respondWith((async () => {
    try {
      let r = null;
      const sv = await stale(); if (sv != null) { if (sv.state === 'code-stale') self.registration.update().catch(() => {}); return new Response(sv.msg, { status: 409, headers: { 'Cache-Control': 'no-store', ...skewHeaders(sv.state, sv.stored, PACK_VERSION) } }); }   // P5: no stale packs; a pack NEWER than this worker means this worker is stale: look for the new one now
      for (const s of await stores()) { r = await resolveOut(s, rel); if (r) break; }   // the page may have written to OPFS or IndexedDB
      if (r) return new Response(r.bytes, { headers: { 'Content-Type': r.type, 'Cache-Control': 'no-store' } });
    } catch (err) { return new Response('pack error: ' + (err && err.message || err), { status: 500 }); }
    return new Response('not in the local data pack (' + (await stores()).map(s => s.kind).join('+') + '): ' + rel, { status: 404 });
  })());
});

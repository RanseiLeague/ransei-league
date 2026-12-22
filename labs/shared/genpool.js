// GENERATION POOL of the game. DESIGN CHOICE, NOT ROM. Runs recipe jobs in Web Workers (labs/mapbuilder/genworker.js) while the player plays; never blocks the page.
// Pure orchestration: the worker factory is injected (a fake in the tests). One result per recipe key, cached; a board is only ever used when `ok` or `near` came back with a board
// (an illegal stage never runs: a failed job yields no board, the caller then falls back to a READY legal board).
/** the flat step rule of overlay recipes (genjob O.flatStep; part of the key so boards cached before the rule never mix with ones made with it) */
export const FLATSTEP_OVERLAY = 2;
/** STRUCTURES IN THE GAME (design choice, not ROM; user decision 2026-12-07): shift-only structures and the acceptance ceiling 0.75 of the height-change band; part of the key so boards cached before never mix with these. The labs / tools switch them off with env GEN_STRUCT_SHIFT / GEN_CHANGE_MAX or their own O. */
export const STRUCT_SHIFT = true, CHANGE_MAX_GAME = 0.75;
export const jobKey = r => JSON.stringify([r.tier || '', r.u || 0, (r.used || []).join(','), r.family, r.secondary, r.overlay, r.w, r.h, r.layout, r.seed, r.units, r.overlay ? FLATSTEP_OVERLAY : 0, STRUCT_SHIFT ? 1 : 0, CHANGE_MAX_GAME]);
/** makeWorker() -> object with postMessage / terminate / onmessage / onerror (a Worker). init = the genworker 'init' message. n = workers. */
export function createGenPool({ makeWorker, init, n = 1, cap = 25000, okIdsOf = () => [], now = () => Date.now() }) {
  const workers = [], queue = [], cache = new Map(), jobs = new Map(); let seq = 0, started = null, failed = null;
  const dispatch = () => { for (const w of workers) { if (w.busy || !queue.length) continue; const j = queue.shift(); w.busy = true; jobs.set(j.id, { j, w }); w.postMessage({ type: 'job', id: j.id, recipe: j.recipe, O: { cap, cands: 1, donors: 'pair', props: true, mech: true, flatStep: FLATSTEP_OVERLAY, structShift: STRUCT_SHIFT, changeMax: CHANGE_MAX_GAME }, okIds: okIdsOf(j.recipe) }); } };
  const onMsg = (w, m) => {
    if (m.type === 'ready') { w.busy = false; w.isReady(); dispatch(); return; } if (m.type === 'log') return; if (m.type === 'initerror') { failed = new Error(m.message); w.badInit(failed); return; }
    const e = jobs.get(m.id); if (!e) return; jobs.delete(m.id); w.busy = false; const ent = e.j.entry;
    if (m.type === 'error') { ent.state = 'failed'; ent.error = m.message; } else { const g = m.result.g; ent.result = m.result; ent.state = g.board ? 'ready' : 'failed'; ent.error = g.board ? null : g.fail || 'no map'; }
    ent.doneAt = now(); for (const f of ent.waiters.splice(0)) f(ent); dispatch();
  };
  const start = () => started ||= Promise.all(Array.from({ length: n }, () => new Promise((ok, bad) => { const w = makeWorker(); w.busy = true; w.isReady = ok; w.badInit = bad; w.onmessage = ev => onMsg(w, ev.data); w.onerror = e => bad(e); workers.push(w); w.postMessage(init); })));
  return {
    start, workers,
    /** Queue a recipe (idempotent per key). Returns its entry { key, state: 'queued'|'running'|'ready'|'failed', result, error, recipe }. */
    request(recipe, { priority = false } = {}) {
      const key = jobKey(recipe); let ent = cache.get(key); if (ent) { if (priority && ent.state === 'queued') { const i = queue.findIndex(j => j.entry === ent); if (i > 0) queue.unshift(queue.splice(i, 1)[0]); dispatch(); } return ent; }
      ent = { key, recipe, state: 'queued', result: null, error: null, waiters: [], at: now() }; cache.set(key, ent); const j = { id: ++seq, recipe, entry: ent }; priority ? queue.unshift(j) : queue.push(j);
      start().then(() => { for (const w of workers) if (!w.busy) dispatch(); }).catch(e => { ent.state = 'failed'; ent.error = String(e?.message || e); for (const f of ent.waiters.splice(0)) f(ent); }); dispatch(); return ent;
    },
    entry: recipe => cache.get(jobKey(recipe)) || null,
    /** Resolves when the entry is done (ready or failed). */
    whenDone: ent => ent.state === 'ready' || ent.state === 'failed' ? Promise.resolve(ent) : new Promise(ok => ent.waiters.push(ok)),
    /** Ready entries (generated boards) of a tier whose band contains `units`: the fallback pool, newest first. */
    readyBoards: ({ tier, units }) => [...cache.values()].filter(e => e.state === 'ready' && e.recipe.tier === tier && units >= e.recipe.band[0] && units <= e.recipe.band[1] && !e.result.g.source).reverse(),
    stop() { for (const w of workers.splice(0)) w.terminate?.(); queue.length = 0; started = null; },
    pending: () => queue.length + jobs.size,
  };
}

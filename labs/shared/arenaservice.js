// ARENA SERVICE of the single-player game. DESIGN CHOICE, NOT ROM (replaces the ROM's fixed arena per battle).
// Glue between the map provider (which arena a node gets) and the generation pool (background Web Workers): prefetch the next area, resolve a node at battle start.
// resolve() NEVER returns an illegal stage: a board that is not ready is waited for (the UI shows a short loading state), then replaced by the nearest READY board of the same tier and size band,
// then by a LEGAL original (arenapick legalSources); with none of those it keeps waiting.
import { nodeKey, FIGHT_TYPES } from './mapprovider.js';

/** how close a ready board is to the wanted recipe (lower = nearer): other family, other secondary, other size */
const distance = (want, got) => (want.family === got.family ? 0 : 4) + (want.secondary === got.secondary ? 0 : 1) + Math.abs(want.w - got.w) + (want.layout === got.layout ? 0 : 0.5) + (want.overlay === got.overlay ? 0 : 0.25);
/** The army size the next fights are predicted for (the real size is known when the node is entered): the current army, at least 1. */
export const predictUnits = run => Math.min(6, Math.max(1, run.army?.length || 1));

export function createArenaService({ provider, pool, waitMs = 4000 }) {
  /** Queue the generated boards of the fight nodes of `stage` (all branches), in route order, with the predicted army size. History advances along the default path only (like the route lab). Returns the entries. */
  function prefetch(run, stage, units = predictUnits(run)) {
    const seg = run.nodes?.[stage]; if (!seg) return []; const picks = []; let log = run.arenaLog;
    const sim = { ...run, arenaLog: log };
    const path = []; for (let cur = 0, nx; ;) { path.push(cur); nx = nextIds(seg, cur); if (!nx.length) break; cur = nx[0]; }
    const onPath = new Set(path);
    for (const id of [...path, ...seg.map((_, i) => i).filter(i => !onPath.has(i))]) {
      const node = { ...seg[id], id }; if (!FIGHT_TYPES.has(node.type)) continue;
      const key = nodeKey(stage, id); if (log?.picks?.[key]) continue;   // already entered (saved pick)
      const { pick } = provider.pick(sim, stage, node, units); if (onPath.has(id)) { log = provider.enter(sim, stage, node, pick); sim.arenaLog = log; }
      if (pick.kind === 'generated') picks.push(pick);
    }
    // BOSS FIRST (user decision 2026-12-06): a boss board is the slowest to make (median 15 s, p95 ~53 s, overlay recipes most), so its job is queued ahead of the area's other nodes and runs while the player is still on the early nodes; the others keep route order. The current node's board is still bumped by resolve(); the pick order above (history) is untouched, so boards and keys do not change, only when they are made.
    const ents = new Map(); for (const pick of [...picks.filter(p => p.tier === 'boss'), ...picks.filter(p => p.tier !== 'boss')]) ents.set(pick, pool.request(pick.recipe));
    return picks.map(p => ents.get(p));
  }
  const nextIds = (seg, cur) => { const n = seg[cur]?.next; return Array.isArray(n) ? n : []; };
  /** The arena of a fight node at battle start: `{ pick, board: entry | null, fallback: null | 'ready-board' | 'original', loading }` (waits up to waitMs for the board). */
  async function resolve(run, stage, node, units, { wait = waitMs } = {}) {
    let { pick, saved } = provider.pick(run, stage, node, units);
    if (pick.kind === 'original') return { pick, board: null, fallback: null, loading: false, saved };
    const ent = pool.request(pick.recipe, { priority: true });
    if (ent.state !== 'ready' && ent.state !== 'failed') await Promise.race([pool.whenDone(ent), new Promise(r => setTimeout(r, wait))]);
    if (ent.state === 'ready') return { pick, board: ent, fallback: null, loading: false, saved };
    if (ent.state === 'queued' || ent.state === 'running') return { pick, board: null, fallback: null, loading: true, saved, entry: ent };   // still not ready: the caller shows the loading state and calls resolve again (or `fallbackFor`)
    return fallbackFor(run, pick, units);   // failed
  }
  /** Nearest ready legal stage for a recipe that cannot be had in time: a ready board of the same tier / band, else a legal original; { pick, board, fallback, loading } (loading = nothing legal is ready yet). */
  function fallbackFor(run, pick, units) {
    const want = pick.recipe, ready = pool.readyBoards({ tier: pick.tier, units: Math.max(units, want.u || 1) }).filter(e => e.key !== pool.entry(want)?.key).sort((a, b) => distance(want, a.recipe) - distance(want, b.recipe));
    if (ready.length) { const e = ready[0]; return { pick: { ...pick, kind: 'generated', key: 'gen:' + e.key, recipe: e.recipe, fell: 'nearest ready board' }, board: e, fallback: 'ready-board', loading: false }; }
    const ids = provider.legalIds(want).sort();
    if (ids.length) { const id = ids[(want.seed >>> 0) % ids.length]; return { pick: { ...pick, kind: 'original', key: 'rom:' + id, id, recipe: undefined, fell: 'legal original' }, board: null, fallback: 'original', loading: false }; }
    return { pick, board: null, fallback: null, loading: true };
  }
  return { prefetch, resolve, fallbackFor, pool, provider };
}

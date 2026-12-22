// MAP SETUP of the single-player page: builds S.arenaSvc (map provider + generation pool + arena service) once the tile library is available.
// DESIGN CHOICE, NOT ROM. Without the library (no `_out/mapbuilder`, e.g. a build that cannot make it yet) it resolves to null and the game keeps the old table (core arenasFor), so nothing breaks.
import { createMapProvider, buildOriginals } from './mapprovider.js';
import { createGenPool } from './genpool.js';
import { createArenaService } from './arenaservice.js';
import { loadGenEnv } from './genenv.js';

const getJ = async u => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ': HTTP ' + r.status); return r.json(); };
let starting = null;
/** -> arena service or null. Safe to call many times (one start). core = the built core. */
export function initMaps(core, { base = '../../', workers = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1)), cap = 25000 } = {}) {
  return starting ||= (async () => {
    try {
      const [rows, dec, env] = await Promise.all([getJ(base + '_out/mapbuilder/originals_rows.json').catch(() => getJ(base + '_out/mapbuilder/originals_review.json')).then(j => j.rows), getJ(base + 'data/design/map_originals.json').then(j => j.decisions).catch(() => ({})), loadGenEnv()]);
      const originals = buildOriginals(rows, dec), provider = createMapProvider(core, { originals });
      const pool = createGenPool({ makeWorker: () => new Worker(new URL('../mapbuilder/genworker.js', import.meta.url), { type: 'module' }), init: env.init, n: workers, cap, okIdsOf: r => provider.legalIds(r) });
      pool.start().catch(e => console.warn('[maps] generation workers unavailable:', e));
      return createArenaService({ provider, pool });
    } catch (e) { console.warn('[maps] generated arenas unavailable, using the arena table:', e.message); return null; }
  })();
}

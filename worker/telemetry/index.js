// Telemetry endpoint: POST /t/v1 (same origin; accepts schema v1, v2 and v3 events: the version is in the body, not the path). docs/TELEMETRY_PROPOSAL.md section 3, docs/DEPLOY.md section 11.
// Privacy rules enforced here and by worker/telemetry/test_worker.mjs: never reads CF-Connecting-IP / X-Forwarded-For / any IP, sets no cookie, logs nothing
// (no console.*), stores only the validated event + the server's UTC day. EVERY reply to /t/* is an empty 204: no detail leaks, the player never sees a difference.
import { validate, MAX_BYTES_BY_VERSION } from './schema.js';

export const DEFAULT_MAX_ROWS = 200000;   // about 1.6 GB at 8 KB a run: under 40 percent of the 5 GB free D1 storage
export const DEFAULT_DAY_CAP = 50000;     // new rows per UTC day: half of the free 100,000 rows-written-per-day limit
const MAX_BYTES = Math.max(...Object.values(MAX_BYTES_BY_VERSION));   // the largest version cap; each version's own cap is checked after parsing
const FULL_RECHECK_MS = 5 * 60 * 1000;    // when the row cap was hit, skip the database for this long (isolate memory), then look again (the user may have purged)

const state = { fullUntil: 0, closedDay: '' };   // per-isolate hints only; the D1 `meta` row is the truth
export function _resetState() { state.fullUntil = 0; state.closedDay = ''; }

const NO = () => new Response(null, { status: 204 });
const num = (v, d) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : d; };

async function readCapped(request) {
  const cl = request.headers.get('content-length');
  if (cl !== null && (!/^\d+$/.test(cl) || Number(cl) > MAX_BYTES)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > MAX_BYTES) { try { await reader.cancel(); } catch (e) { /* ignore */ } return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n); let o = 0;
  for (const p of parts) { all.set(p, o); o += p.byteLength; }
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(all), n }; } catch (e) { return null; }
}

// v1 events keep the v1 statement (no `km` column), so they are stored even before migrate_v2.sql ran; v2 and v3 events need the `km` column (run migrate_v2.sql BEFORE deploying a Worker that receives them). v3 adds nothing to the table: `sp` is inside `battles`.
const INSERT = `INSERT OR IGNORE INTO runs (run, day, v, build, pack, diff, rules, end, warriors, battles)
  SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
  WHERE (SELECT total FROM meta WHERE id = 1) < ?11 AND (SELECT day_count FROM meta WHERE id = 1) < ?12`;

const INSERT2 = `INSERT OR IGNORE INTO runs (run, day, v, build, pack, diff, rules, end, warriors, battles, km)
  SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?13
  WHERE (SELECT total FROM meta WHERE id = 1) < ?11 AND (SELECT day_count FROM meta WHERE id = 1) < ?12`;

export async function store(event, day, env, now) {
  const maxRows = num(env.MAX_ROWS, DEFAULT_MAX_ROWS), dayCap = num(env.DAY_CAP, DEFAULT_DAY_CAP);
  if (state.closedDay === day || now < state.fullUntil) return;       // known to be at a cap: skip the database entirely
  const db = env.DB;
  const res = await db.batch([
    db.prepare('UPDATE meta SET day = ?1, day_count = 0 WHERE id = 1 AND day <> ?1').bind(day),
    event.v >= 2
      ? db.prepare(INSERT2).bind(event.run, day, event.v, event.build, event.pack, event.diff, event.rules, event.end, event.warriors, JSON.stringify(event.battles), maxRows, dayCap, JSON.stringify(event.km))
      : db.prepare(INSERT).bind(event.run, day, event.v, event.build, event.pack, event.diff, event.rules, event.end, event.warriors, JSON.stringify(event.battles), maxRows, dayCap),
    db.prepare('UPDATE meta SET total = total + changes(), day_count = day_count + changes() WHERE id = 1'),
    db.prepare('SELECT total, day_count FROM meta WHERE id = 1'),
  ]);
  const m = res[3] && res[3].results && res[3].results[0];
  if (m) {
    if (m.total >= maxRows) state.fullUntil = now + FULL_RECHECK_MS;
    if (m.day_count >= dayCap) state.closedDay = day;
  }
}

export async function handle(request, env, ctx, now = Date.now()) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/t/')) return env.ASSETS ? env.ASSETS.fetch(request) : new Response(null, { status: 404 });
  try {
    if (url.pathname !== '/t/v1' || request.method !== 'POST') return NO();
    const ct = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (ct !== 'application/json' && ct !== 'text/plain') return NO();
    if (!env.DB) return NO();
    if (env.RL) {                                     // second rate-limit layer (Workers Rate Limiting binding). Constant key: nothing about the sender is used.
      const r = await env.RL.limit({ key: 't-v1' });
      if (!r.success) return NO();
    }
    const body = await readCapped(request);
    if (body === null) return NO();
    let obj; try { obj = JSON.parse(body.text); } catch (e) { return NO(); }
    const v = validate(obj);
    if (!v.ok || body.n > MAX_BYTES_BY_VERSION[v.event.v]) return NO();   // v1 bodies stay under their own 16 KB cap, v2 under 32 KB
    const day = new Date(now).toISOString().slice(0, 10);   // server clock only
    await store(v.event, day, env, now);
  } catch (e) { /* swallow everything: always 204, nothing logged */ }
  return NO();
}

export default { fetch: (request, env, ctx) => handle(request, env, ctx) };

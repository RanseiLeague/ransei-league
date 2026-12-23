// Strict validator for telemetry events v1, v2 and v3 (docs/TELEMETRY_SCHEMA_V1.md, docs/TELEMETRY_SCHEMA_V2.md). Pure function, no I/O.
// Returns { ok: true, event } (a normalised copy) or { ok: false } (no detail on purpose: the Worker never says why).
// v1 and v2 stay accepted forever (stored rows, cached old pages, players who have not said yes to species). v2 = v1 + `km` (known moves per unit at run end) and `mv` per battle
// (move numbers with uses, hits, damage). v3 = v2 + `sp` per battle: the species NUMBER of each fielded unit, in the order of `lv`.
import SCHEMA from './schema.v1.json' with { type: 'json' };
import SCHEMA2 from './schema.v2.json' with { type: 'json' };

export { SCHEMA, SCHEMA2 };
export const MAX_BYTES_BY_VERSION = { 1: SCHEMA.limits.maxBytes, 2: SCHEMA2.limits.maxBytes, 3: SCHEMA2.limits.maxBytes };
const TOP = ['v', 'run', 'build', 'pack', 'diff', 'rules', 'end', 'warriors', 'battles'];
const BAT = ['k', 's', 'r', 't', 'n', 'lv', 'ty'];

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isInt = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const sameKeys = (o, keys) => { const k = Object.keys(o); return k.length === keys.length && keys.every((n) => Object.prototype.hasOwnProperty.call(o, n)); };

/** Move ids are NUMBERS in the engine's single MoveDef id space (ROM moves first, design-only moves appended): a range check, never a name list (docs/TELEMETRY_SCHEMA_V2.md). Strictly ascending = canonical and no duplicates. */
const ascending = (ids) => ids.every((x, i) => i === 0 || x > ids[i - 1]);

function validMv(mv, L) {
  if (!Array.isArray(mv) || mv.length > L.movesPerBattle) return false;
  let prev = -1;
  for (const m of mv) {
    if (!Array.isArray(m) || m.length !== 4) return false;
    const [id, u, h, d] = m;
    if (!isInt(id, 0, L.moveIdMax) || id <= prev || !isInt(u, 1, L.usesMax) || !isInt(h, 0, u) || !isInt(d, 0, L.damageMax)) return false;
    prev = id;
  }
  return true;
}
function validKm(km, L) {
  if (!Array.isArray(km) || km.length > L.knownUnitsMax) return false;
  return km.every((u) => Array.isArray(u) && u.length >= 1 && u.length <= L.movesPerUnit && u.every((x) => isInt(x, 0, L.moveIdMax)) && ascending(u));
}

export function validate(e) {
  if (!isObj(e)) return { ok: false };
  if (e.v === 1) return validateAny(e, 1);
  if (e.v === 2) return validateAny(e, 2);
  if (e.v === 3) return validateAny(e, 3);
  return { ok: false };
}

function validateAny(e, ver) {
  const S = ver >= 2 ? SCHEMA2 : SCHEMA, L = S.limits;
  const top = ver >= 2 ? [...TOP, 'km'] : TOP, bat = ver === 3 ? [...BAT, 'mv', 'sp'] : ver === 2 ? [...BAT, 'mv'] : BAT;
  if (!sameKeys(e, top)) return { ok: false };
  if (typeof e.run !== 'string' || !/^[0-9a-f]{32}$/.test(e.run)) return { ok: false };
  if (typeof e.build !== 'string' || !/^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/.test(e.build) || e.build.length > L.buildMaxLen) return { ok: false };
  if (!isInt(e.pack, 1, L.packMax)) return { ok: false };
  if (!S.diff.includes(e.diff) || !S.rules.includes(e.rules) || !S.end.includes(e.end)) return { ok: false };
  if (!isInt(e.warriors, 0, L.warriorsMax)) return { ok: false };
  if (ver >= 2 && !validKm(e.km, L)) return { ok: false };
  if (!Array.isArray(e.battles) || e.battles.length > L.maxBattles) return { ok: false };
  let wins = 0;
  for (const b of e.battles) {
    if (!isObj(b) || !sameKeys(b, bat)) return { ok: false };
    if (!S.kinds.includes(b.k)) return { ok: false };
    if (!isInt(b.s, 0, L.slotMax)) return { ok: false };
    if (b.r !== 'win' && b.r !== 'loss') return { ok: false };
    if (!isInt(b.t, L.turnsMin, L.turnsMax)) return { ok: false };
    if (!isInt(b.n, 1, L.maxArmy)) return { ok: false };
    if (!Array.isArray(b.lv) || b.lv.length !== b.n || !b.lv.every((x) => isInt(x, L.levelMin, L.levelMax))) return { ok: false };
    if (!Array.isArray(b.ty) || b.ty.length !== L.typeCount || !b.ty.every((x) => isInt(x, 0, L.maxArmy * 2))) return { ok: false };
    if (ver >= 2 && !validMv(b.mv, L)) return { ok: false };
    if (ver === 3 && (!Array.isArray(b.sp) || b.sp.length !== b.n || !b.sp.every((x) => isInt(x, 0, L.speciesIdMax)))) return { ok: false };
    if (b.r === 'win') wins++;
  }
  // sanity: a run that says it was won cannot contain a lost last battle; wins never exceed battles (true by construction)
  if (e.end === 'won' && e.battles.length && e.battles[e.battles.length - 1].r !== 'win') return { ok: false };
  if (wins > e.battles.length) return { ok: false };
  const event = { v: ver, run: e.run, build: e.build, pack: e.pack, diff: e.diff, rules: e.rules, end: e.end, warriors: e.warriors,
    ...(ver >= 2 ? { km: e.km.map((u) => u.slice()) } : {}),
    battles: e.battles.map((b) => ({ k: b.k, s: b.s, r: b.r, t: b.t, n: b.n, lv: b.lv.slice(), ty: b.ty.slice(), ...(ver >= 2 ? { mv: b.mv.map((m) => m.slice()) } : {}), ...(ver === 3 ? { sp: b.sp.slice() } : {}) })) };
  return { ok: true, event };
}

// Telemetry event v3 (v2 when the player has not said yes to species; v1 and v2 are still read: an abandoned-run record saved by an older page): pure builder, strict validator, serializer. No DOM, no network, no storage, no imports but the schemas.
// Every value is a number or a word from a closed list (schema.v2.json). No name of any species, move, item, warrior or place is ever carried: a battle is `<kind> <slot>` plus numbers, a species and a move are engine NUMBERS.
// Not a ROM-derived behaviour: design choice (balance telemetry for the public release). docs/TELEMETRY_SCHEMA_V2.md.
import SCHEMA1 from './schema.v1.json' with { type: 'json' };
import SCHEMA from './schema.v2.json' with { type: 'json' };
import { MAX_BYTES, MAX_BATTLES } from './config.js';
export { SCHEMA, SCHEMA1 };
const L = SCHEMA.limits;
const TOP1 = ['v', 'run', 'build', 'pack', 'diff', 'rules', 'end', 'warriors', 'battles'], TOP2 = [...TOP1, 'km'];
const BAT1 = ['k', 's', 'r', 't', 'n', 'lv', 'ty'], BAT2 = [...BAT1, 'mv'], BAT3 = [...BAT2, 'sp'];
const CAP = { 1: SCHEMA1.limits.maxBytes, 2: SCHEMA.limits.maxBytes, 3: SCHEMA.limits.maxBytes };
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const isInt = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const sameKeys = (o, keys) => { const k = Object.keys(o); return k.length === keys.length && keys.every(n => Object.prototype.hasOwnProperty.call(o, n)); };
const clampInt = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(+x) ? +x : lo)));

/** A random 128-bit id as 32 lowercase hex characters. `getRandomValues` is injectable (tests); returns null when no secure source exists (then nothing is reported). */
export function newRunId(rng = globalThis.crypto) {
  try { const b = new Uint8Array(16); rng.getRandomValues(b); return [...b].map(x => x.toString(16).padStart(2, '0')).join(''); } catch { return null; }
}

/** Closed battle kind of a run node: the node types the engine plays as battles. Rival fights are plain trainer battles. Anything else -> null (not reported). */
export const kindOf = nodeType => (SCHEMA.kinds.includes(nodeType) ? nodeType : null);

/** Per-type unit counts: 18 integers, index = type id. `types` = the species' type ids per unit (data.species[i].types). Ids outside 0..17 are ignored. */
export function typeCounts(unitTypes) {
  const c = new Array(L.typeCount).fill(0);
  for (const ts of unitTypes) for (const t of new Set(ts || [])) if (isInt(t, 0, L.typeIdMax)) c[t]++;
  return c;
}

/** The `mv` list of a battle: `stats` = { moveId: { uses, hits, damage } } (core ResultTracker.moveStats). Entries are [move number, times used, hits, total damage], sorted by move number, at most 24 (the most used are kept).
 *  Anything that is not a valid engine move number is dropped. Numbers only: a move name never gets here. */
export function moveList(stats) {
  const out = [];
  for (const [k, v] of Object.entries(isObj(stats) ? stats : {})) {
    const id = Number(k), u = Math.round(+v?.uses);
    if (!isInt(id, 0, L.moveIdMax) || !Number.isFinite(u) || u < 1) continue;
    const uses = Math.min(L.usesMax, u);
    out.push([id, uses, clampInt(v.hits, 0, uses), clampInt(v.damage, 0, L.damageMax)]);
  }
  return out.sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, L.movesPerBattle).sort((a, b) => a[0] - b[0]);
}

/** The moves every unit knows at run end: `units` = arrays of move ids (numbers; names / slugs already resolved to ids by the page, unresolved ones dropped). Each unit's ids sorted ascending, empty units skipped, at most 24 units. */
export function knownMoves(units) {
  const out = [];
  for (const u of Array.isArray(units) ? units : []) {
    const ids = [...new Set((Array.isArray(u) ? u : []).filter(x => isInt(x, 0, L.moveIdMax)))].sort((a, b) => a - b).slice(0, L.movesPerUnit);
    if (ids.length) out.push(ids);
    if (out.length >= L.knownUnitsMax) break;
  }
  return out;
}

/** One battle entry from a finished battle. `kind` closed word, `slot` stage index, `won` boolean, `turns` number, `army` = [{ level, types: [ids], species }] of the player's units that started the battle, `moves` = moveStats of the battle (optional). Returns null when the kind is not reportable. */
export function battleEntry({ kind, slot, won, turns, army, moves }) {
  if (!SCHEMA.kinds.includes(kind) || !Array.isArray(army) || !army.length) return null;
  const a = army.slice(0, L.maxArmy);
  const sp = a.map(u => u.species);   // same order as `lv`; left out when any unit has no valid number
  return { k: kind, s: clampInt(slot, 0, L.slotMax), r: won ? 'win' : 'loss', t: clampInt(turns, L.turnsMin, L.turnsMax), n: a.length,
    lv: a.map(u => clampInt(u.level, L.levelMin, L.levelMax)), ty: typeCounts(a.map(u => u.types)), mv: moveList(moves), ...(sp.every(x => isInt(x, 0, L.speciesIdMax)) ? { sp } : {}) };
}

/** The run summary. `s` = { run, build, pack, diff, rules, end, warriors, battles[], known?, species? }; `species` = the player said yes to sending species numbers: then (and when every battle has them) the result is v3, else v2 without them. A validated event or null. Battles beyond MAX_BATTLES are dropped. */
export function buildEvent(s) {
  const bs = (s.battles || []).slice(0, MAX_BATTLES), v3 = !!s.species && bs.every(b => b.sp);
  const e = { v: v3 ? 3 : 2, run: s.run, build: s.build, pack: s.pack, diff: s.diff, rules: s.rules, end: s.end, warriors: clampInt(s.warriors ?? 0, 0, L.warriorsMax), km: knownMoves(s.known),
    battles: bs.map(b => ({ k: b.k, s: b.s, r: b.r, t: b.t, n: b.n, lv: b.lv.slice(), ty: b.ty.slice(), mv: (b.mv || []).map(m => m.slice()), ...(v3 ? { sp: b.sp.slice() } : {}) })) };
  const v = validateEvent(e); return v.ok ? v.event : null;
}

const validMv = mv => { if (!Array.isArray(mv) || mv.length > L.movesPerBattle) return false; let prev = -1;
  for (const m of mv) { if (!Array.isArray(m) || m.length !== 4) return false; const [id, u, h, d] = m; if (!isInt(id, 0, L.moveIdMax) || id <= prev || !isInt(u, 1, L.usesMax) || !isInt(h, 0, u) || !isInt(d, 0, L.damageMax)) return false; prev = id; } return true; };
const validKm = km => Array.isArray(km) && km.length <= L.knownUnitsMax && km.every(u => Array.isArray(u) && u.length >= 1 && u.length <= L.movesPerUnit && u.every((x, i) => isInt(x, 0, L.moveIdMax) && (i === 0 || x > u[i - 1])));

/** Strict validator, the same rules as the Worker (worker/telemetry/schema.js) for v1, v2 and v3. { ok: true, event } (a normalised copy) or { ok: false }. */
export function validateEvent(e) {
  if (!isObj(e) || (e.v !== 1 && e.v !== 2 && e.v !== 3)) return { ok: false };
  const ver = e.v, S = ver >= 2 ? SCHEMA : SCHEMA1, M = S.limits, bat = ver === 3 ? BAT3 : ver === 2 ? BAT2 : BAT1;
  if (!sameKeys(e, ver >= 2 ? TOP2 : TOP1)) return { ok: false };
  if (typeof e.run !== 'string' || !/^[0-9a-f]{32}$/.test(e.run)) return { ok: false };
  if (typeof e.build !== 'string' || !/^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/.test(e.build) || e.build.length > M.buildMaxLen) return { ok: false };
  if (!isInt(e.pack, 1, M.packMax)) return { ok: false };
  if (!S.diff.includes(e.diff) || !S.rules.includes(e.rules) || !S.end.includes(e.end)) return { ok: false };
  if (!isInt(e.warriors, 0, M.warriorsMax)) return { ok: false };
  if (ver >= 2 && !validKm(e.km)) return { ok: false };
  if (!Array.isArray(e.battles) || e.battles.length > MAX_BATTLES) return { ok: false };
  for (const b of e.battles) {
    if (!isObj(b) || !sameKeys(b, bat) || !SCHEMA.kinds.includes(b.k) || !isInt(b.s, 0, M.slotMax) || (b.r !== 'win' && b.r !== 'loss')) return { ok: false };
    if (!isInt(b.t, M.turnsMin, M.turnsMax) || !isInt(b.n, 1, M.maxArmy)) return { ok: false };
    if (!Array.isArray(b.lv) || b.lv.length !== b.n || !b.lv.every(x => isInt(x, M.levelMin, M.levelMax))) return { ok: false };
    if (!Array.isArray(b.ty) || b.ty.length !== M.typeCount || !b.ty.every(x => isInt(x, 0, M.maxArmy * 2))) return { ok: false };
    if (ver >= 2 && !validMv(b.mv)) return { ok: false };
    if (ver === 3 && (!Array.isArray(b.sp) || b.sp.length !== b.n || !b.sp.every(x => isInt(x, 0, M.speciesIdMax)))) return { ok: false };
  }
  if (e.end === 'won' && e.battles.length && e.battles[e.battles.length - 1].r !== 'win') return { ok: false };
  return { ok: true, event: { v: ver, run: e.run, build: e.build, pack: e.pack, diff: e.diff, rules: e.rules, end: e.end, warriors: e.warriors, ...(ver >= 2 ? { km: e.km.map(u => u.slice()) } : {}),
    battles: e.battles.map(b => ({ k: b.k, s: b.s, r: b.r, t: b.t, n: b.n, lv: b.lv.slice(), ty: b.ty.slice(), ...(ver >= 2 ? { mv: b.mv.map(m => m.slice()) } : {}), ...(ver === 3 ? { sp: b.sp.slice() } : {}) })) } };
}

/** The exact bytes the sender posts (and the viewer shows): compact JSON of a VALID event, at most 16 KB (v1) / 32 KB (v2, v3). Longer runs lose their oldest battles until it fits. Returns null for an invalid event. */
export function serialize(e) {
  const v = validateEvent(e); if (!v.ok) return null;
  let ev = v.event, text = JSON.stringify(ev);
  while (text.length > CAP[ev.v] && ev.battles.length) { ev = { ...ev, battles: ev.battles.slice(1) }; text = JSON.stringify(ev); }
  return text.length <= CAP[ev.v] ? text : null;   // all-ASCII by construction: length = bytes
}

/** Readable form of the same event for the viewer (same data, indented). */
export const pretty = e => JSON.stringify(validateEvent(e).event ?? null, null, 1);

/** A made-up example run (not from any player): shown by 'See an example' and by the viewer when no run has finished yet. */
export function sampleEvent() {
  const mk = (k, s, r, t, lv, ty, mv) => ({ k, s, r, t, n: lv.length, lv, ty, mv, sp: [1, 4, 7, 10].slice(0, lv.length) });
  const t1 = typeCounts([[10], [12], [0]]), t2 = typeCounts([[10], [12], [0], [3]]);
  return { v: 3, run: '00000000000000000000000000000000', build: '0.1.0', pack: 1, diff: 'normal', rules: 'levels', end: 'won', warriors: 3, km: [[5, 22, 40, 87], [9, 33, 61], [12, 70, 71, 140]],
    battles: [mk('trainer', 0, 'win', 6, [5, 5, 4], t1, [[5, 4, 4, 52], [22, 3, 2, 31]]), mk('gym', 0, 'win', 9, [8, 7, 7], t1, [[5, 6, 5, 88], [9, 4, 4, 70], [33, 2, 1, 20]]), mk('trainer', 1, 'win', 7, [11, 10, 9, 9], t2, [[9, 5, 5, 120], [22, 6, 5, 96]]),
      mk('champion', 12, 'win', 14, [60, 58, 57, 55], t2, [[12, 9, 8, 640], [70, 7, 7, 520], [140, 3, 2, 190]])] };
}

/** The posted bytes split into display lines (the head, then one line per battle). Joined with '' they are EXACTLY serialize(e): the viewer shows what the sender posts. */
export function viewLines(e) {
  const text = serialize(e); if (!text) return [];
  return text.replace('"battles":[{', '"battles":[\n{').replace(/\},\{"k"/g, '},\n{"k"').replace(/\}\]\}$/, '}\n]}').split('\n');
}

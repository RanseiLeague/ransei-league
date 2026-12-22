// Skirmish Lab move test hook, URL syntax (dev, Levels only; no ROM data here, pure string handling, Node-tested in movesparam.test.mjs).
//   ?moves=Substitute,Tackle                      every unit gets exactly those moves (the first form; up to 4 names or ids)
//   ?moves=1.1=Substitute|Tackle;2.3=Surf         per unit: <team>.<slot>=<move>|<move>|... (team 1 / 2 = the fighting sides in setup order, slot 1..6), several units separated by ';'
//   both together: ?moves=Tackle;1.1=Substitute   the bare list is the default of every unit without its own entry
// A move is its name (any case) or its numeric id; more than 4 are cut, unknown ones are skipped and listed in `unknown`; a unit entry with no known move is ignored (= that unit keeps its normal Levels moves).
export const MAX_MOVES = 4;

/** { all: ids | null, units: { 'k.i': ids }, unknown: [tokens] }; keys are 0-based {side}.{slot} (the URL's 1-based numbers minus one). `resolve(token) -> id | undefined`. */
export function parseMovesParam(str, resolve) {
  const out = { all: null, units: {}, unknown: [] };
  for (const part of String(str ?? '').split(';')) {
    const p = part.trim(); if (!p) continue;
    const eq = p.indexOf('='), key = eq < 0 ? null : p.slice(0, eq).trim(), list = eq < 0 ? p : p.slice(eq + 1);
    const ids = [];
    for (const t of list.split(/[|,]/).map(x => x.trim()).filter(Boolean)) { const id = resolve(t); if (id === undefined || id === null) out.unknown.push(t); else if (!ids.includes(id) && ids.length < MAX_MOVES) ids.push(id); }
    if (!ids.length) continue;
    if (key === null) { out.all = ids; continue; }
    const m = /^(\d+)\.(\d+)$/.exec(key); if (!m || +m[1] < 1 || +m[2] < 1) { out.unknown.push(key); continue; }
    out.units[(+m[1] - 1) + '.' + (+m[2] - 1)] = ids;
  }
  return out;
}

/** The string for `moves=` (no leading '?'), '' when nothing is set. `all`: ids | null; `units`: { 'k.i': ids }; `nameOf(id)` -> the move's name. Round-trips with parseMovesParam. */
export function formatMovesParam({ all = null, units = {} } = {}, nameOf) {
  const parts = [];
  if (all?.length) parts.push(all.map(nameOf).join(','));
  for (const key of Object.keys(units).sort((a, b) => { const [ak, ai] = a.split('.').map(Number), [bk, bi] = b.split('.').map(Number); return ak - bk || ai - bi; })) {
    const ids = units[key]; if (!ids?.length) continue; const [k, i] = key.split('.').map(Number);
    parts.push(`${k + 1}.${i + 1}=${ids.map(nameOf).join('|')}`);
  }
  return parts.join(';');
}

/** The four slots a unit fights with: its override (cut to 4, padded with null), else the all-units list, else undefined (= the normal Levels moves). */
export function movesFor(parsed, k, i) {
  const ids = parsed.units[k + '.' + i] ?? parsed.all; if (!ids?.length) return undefined;
  return [...ids.slice(0, MAX_MOVES), null, null, null, null].slice(0, MAX_MOVES);
}

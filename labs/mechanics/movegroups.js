// MECHANICS MOVE GROUPS: which moves a mechanic entry lists, how they are grouped under collapsible headings, and the Move Dex link. Pure data and functions, no DOM (tested: movegroups.test.mjs).
// Groups come from the design move rows (data/design/moves.json) by a rule, never from a typed name list, so a new move lands in the right group by itself.
// The grouping per entry was decided by the user (Mechanics lab pass): entries not listed here get no headings.
const eff = m => m.effect || {}, side = (m, k) => (m.side_effects || []).find(e => e.kind === k);

/** Link to one move of the Move Dex (labs/dex/index.html reads ?tab=moves&move=<id>). `base` = the Dex page URL. */
export const moveDexHref = (id, base = '../dex/index.html') => `${base}?tab=moves&move=${encodeURIComponent(id)}`;
/** Link to one Mechanics entry inside the Dex page (?tab=mechanics&mechanic=<id>). */
export const mechanicDexHref = (id, base = '../dex/index.html') => `${base}?tab=mechanics&mechanic=${encodeURIComponent(id)}`;

/** Entries that list moves, in the order of the lab: which rows (`pick`), the grouping (`groups`, or null = one list under a why-line). */
export const MOVE_ENTRIES = {
  weather: { pick: m => eff(m).kind === 'zone', groups: [
    { key: 'types', title: 'Strengthen and weaken move types', why: 'Sun and rain change how hard Fire and Water moves hit. They hurt nobody.', test: m => ['sun', 'rain'].includes(eff(m).zone) },
    { key: 'chip', title: 'Hurt units every phase', why: 'Sandstorm and hail wear units down at the end of their phase, except the types they spare.', test: m => ['sand', 'hail'].includes(eff(m).zone) }] },
  charge: { pick: m => !!side(m, 'charge'), groups: [
    { key: 'sun', title: 'Strikes at once in sun', why: 'The charge turn is skipped while the sun is out.', test: m => !!side(m, 'charge').sunSkip },
    { key: 'stat', title: 'Raises a stat while charging', why: 'The charge turn itself gives a stat stage.', test: m => !!side(m, 'charge').stage },
    { key: 'plain', title: 'Plain charge', why: 'It only waits one turn. The hit may add a status chance, a flinch or a high critical-hit rate.', test: () => true }] },
  locks: { pick: m => eff(m).kind === 'lock', groups: [
    { key: 'moves', title: 'Limit which move the unit may choose', why: 'These all restrict the moves the afflicted unit can pick.', test: m => !['heal_block', 'embargo'].includes(eff(m).lock) },
    { key: 'care', title: 'Block healing and items', why: 'One stops all healing, the other stops the held item.', test: () => true }] },
  provoked: { pick: m => eff(m).kind === 'provoke', groups: null, why: 'Both moves provoke the target: it must attack first.' },
  snatch: { pick: m => m.id === 'snatch', groups: null, why: 'The move this rule belongs to.' },
  copycat: { pick: m => m.id === 'copycat', groups: null, why: 'The move this rule belongs to.' },
  mefirst: { pick: m => m.id === 'me-first' || m.id === 'me_first', groups: null, why: 'The move this rule belongs to.' },
  trickroom: { pick: m => m.id === 'trick-room' || m.id === 'trick_room', groups: null, why: 'The move this rule belongs to.' },
  magicroom: { pick: m => m.id === 'magic-room' || m.id === 'magic_room', groups: null, why: 'The move this rule belongs to.' },
  tailwind: { pick: m => m.id === 'tailwind', groups: null, why: 'The move this rule belongs to.' },
  gastro: { pick: m => m.id === 'gastro-acid' || m.id === 'gastro_acid', groups: null, why: 'The move this rule belongs to.' },
};

/** The moves of entry `id` as [{ key, title, why, moves: [row] }]. A group with no moves is dropped; an entry without headings gives one group with title null. Rows keep the order of `rows`. */
export function groupMoves(id, rows) {
  const spec = MOVE_ENTRIES[id]; if (!spec) return [];
  const picked = rows.filter(spec.pick); if (!picked.length) return [];
  if (!spec.groups) return [{ key: 'all', title: null, why: spec.why, moves: picked }];
  const left = new Set(picked), out = [];
  for (const g of spec.groups) { const mine = [...left].filter(g.test); mine.forEach(m => left.delete(m)); if (mine.length) out.push({ key: g.key, title: g.title, why: g.why, moves: mine }); }
  return out;
}

/** Guard families in the order of the Protect, counters, screens entry: [effect kind, heading]. */
export const GUARD_FAMILIES = [['protect', 'Protect'], ['counter', 'Counter'], ['screen', 'Screen'], ['substitute', 'Substitute']];
/** Move rows that make a cell layer, by cell kind: Map(cell kind -> [row]). Found by the `cell` field of the move's effect or side effects. */
export function cellKindMoves(rows) {
  const out = new Map();
  for (const m of rows) for (const e of [m.effect, ...(m.side_effects || [])]) if (e && typeof e.cell === 'string') { const l = out.get(e.cell) ?? out.set(e.cell, []).get(e.cell); if (!l.includes(m)) l.push(m); }
  return out;
}

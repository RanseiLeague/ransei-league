// EVERY FACT ONCE (design choice). Each fact on a Route screen is tagged data-fact="id" ONCE (a headline plus the picture that belongs to it use data-fact-part). `auditFacts` reports facts shown
// twice and needed facts missing. The audit core `auditRecords` is a PURE function over [{ fact, part }] records (no DOM), so Node tests cover it; `collectRecords` / `auditFacts` read them from a DOM subtree.
// Used by the Menu Redesign Lab (info-map overlay) now, and by the real area / world screens later (debug option, never a player feature).
export const isBattle = n => ['trainer', 'rival', 'boss', 'elite', 'champion'].includes(n.kind);
export const isLeader = n => ['boss', 'elite', 'champion'].includes(n.kind);
/** [id, label, tier (P primary, S secondary, T tertiary), needed(node)] */
export const FACTS = [
  ['kind', 'Route kind', 'P', () => true], ['action', 'Confirm / verb button', 'P', () => true], ['preview', 'Enemy or warrior preview', 'P', n => isBattle(n) || n.kind === 'event'],
  ['enemy-summary', 'Enemy count and level', 'P', n => isBattle(n)], ['rewards', 'Rewards', 'P', () => true], ['graph', 'Route graph (fork, merge)', 'P', () => true],
  ['route-no', 'Route number', 'S', () => true], ['step', 'Step n of N', 'S', () => true], ['area', 'Kingdom name', 'S', () => true], ['gym-progress', 'Gym n of 8 and badges', 'S', () => true],
  ['arena', 'Arena', 'S', n => isBattle(n)], ['goal', 'Objective', 'S', n => isBattle(n)], ['leader', 'Leader name', 'S', n => isLeader(n)], ['leader-type', 'Leader type', 'S', n => isLeader(n) && n.kind !== 'champion' && !n.typeHidden],
  ['about', 'What this Route is', 'S', n => !isBattle(n)], ['team', 'Your team (count, levels)', 'S', () => true], ['gold', 'Gold', 'S', () => true],
  ['items', 'Items', 'T', () => true], ['seed', 'Run seed', 'T', () => true], ['menu', 'Team / Items / Run info / Settings', 'T', () => true],
];
export const tag = (el, id) => { el.dataset.fact = id; return el; };
export const part = (el, id) => { el.dataset.factPart = id; return el; };

/** PURE. records = [{ fact, part }] (one of the two set, as read from the screen). Returns the rows { id, label, tier, want, count, state: 'ok' | 'dup' | 'missing' | 'n/a' } plus { missing: ids, duplicates: ids }. */
export function auditRecords(records, node, facts = FACTS) {
  const count = {}; for (const r of records) if (r.fact && !r.part) count[r.fact] = (count[r.fact] || 0) + 1;
  const rows = facts.map(([id, label, tier, need]) => { const want = !!need(node), c = count[id] || 0; return { id, label, tier, want, count: c, state: c > 1 ? 'dup' : c === 1 ? 'ok' : want ? 'missing' : 'n/a' }; });
  return { rows, missing: rows.filter(r => r.state === 'missing').map(r => r.id), duplicates: rows.filter(r => r.state === 'dup').map(r => r.id) };
}
/** DOM: records of every tagged element under root; a fact tag nested inside an element with the SAME fact tag is one fact (a headline wrapping its own label). */
export function collectRecords(root) {
  const out = [];
  root.querySelectorAll('[data-fact],[data-fact-part]').forEach(e => {
    if (e.dataset.fact) { for (let p = e.parentElement; p && p !== root; p = p.parentElement) if (p.dataset.fact === e.dataset.fact) return; out.push({ fact: e.dataset.fact }); }
    else out.push({ part: e.dataset.factPart });
  });
  return out;
}
export const auditFacts = (root, node, facts = FACTS) => auditRecords(collectRecords(root), node, facts);

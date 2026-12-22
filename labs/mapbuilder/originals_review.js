// ORIGINAL ARENAS REVIEW (design choice, not ROM). Pure helpers (no DOM): gimmick classification, the computed 'gimmicky' warning, the army-size band and the PRE-FILLED SUGGESTION
// of each arena. Suggestions are proposals from the measured numbers, never decisions: the user marks every arena. Inputs = rows of _out/mapbuilder/originals_review.json (tools/originals_review_data.mjs).
import { NEVER_FIGHT, neverFight, IGNORED, isIgnored } from './arenapick.js';
export { NEVER_FIGHT, neverFight, IGNORED, isIgnored };
export const POOLS = ['approved', 'boss', 'both', 'excluded'];
export const POOL_LABEL = { approved: 'Approved (original pool)', boss: 'Boss pool', both: 'Both', excluded: 'Excluded' };
// object names (type names) by how much they change play. Decor = scenery only; mild = a small feature; strong = a mechanic the player has to learn or that changes who wins.
export const DECOR_TYPES = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 15, 16, 19, 20, 21, 23, 24, 30, 43, 47, 48, 49, 62, 63, 66, 67, 72, 82, 85, 89, 96, 113, 114, 115, 117, 118, 119, 120]);   // gimmick TYPE ids (the same objects the old name list covered: scenery, grass, water scenery)
export const MILD_TYPES = new Set([9, 10, 11, 12, 13, 14, 28, 65, 69, 74, 93, 109]);   // treasure box, hot spring, oasis, ramp, boulder, bucket, mystery box, hole
export const HAZARD_TERRAIN = { 1: 'lava', 3: 'electric floor', 5: 'ice' };
/** 'decor' | 'mild' | 'strong' of a gimmick TYPE id (an object of no known type counts as strong, as an unknown name did). */
export const kindOfType = t => DECOR_TYPES.has(t) ? 'decor' : MILD_TYPES.has(t) ? 'mild' : 'strong';
/** The same for a row's object NAME, through the row's name -> type map (`r.objTypes`, written by measure.js). */
export const kindOf = (n, types) => kindOfType(types?.[n]);
/** Gimmick analysis of one row: lists, hazard terrain, a score and a level 'none' | 'low' | 'medium' | 'high' with the reasons (the warning text). */
export function gimmick(r) {
  const o = r.objects || {}, strong = Object.entries(o).filter(([n]) => kindOf(n, r.objTypes) === 'strong'), mild = Object.entries(o).filter(([n]) => kindOf(n, r.objTypes) === 'mild');
  const haz = Object.keys(r.terrain || {}).filter(t => HAZARD_TERRAIN[t] && r.terrain[t] >= .02).map(t => HAZARD_TERRAIN[t]);
  const strongN = strong.reduce((s, [, n]) => s + n, 0), score = Math.round((strong.length * 2 + strongN * .35 + mild.length * .5 + haz.length * 2.5) * 10) / 10;
  const level = score === 0 ? 'none' : score < 2 ? 'low' : score < 4.5 ? 'medium' : 'high';
  const why = []; if (strong.length) why.push(`${strong.length} mechanic kind${strong.length > 1 ? 's' : ''} (${strong.map(([n, c]) => n + ' x' + c).join(', ')})`); if (mild.length) why.push('mild: ' + mild.map(([n, c]) => n + ' x' + c).join(', ')); if (haz.length) why.push('hazard floor: ' + haz.join(', '));
  return { strong: strong.map(([n]) => n), mild: mild.map(([n]) => n), strongN, haz, score, level, why };
}
/** Army-size band the arena suits (units per side): >= 14 playable cells per unit (the ROM's own maxArmy rule, core arenas.ts) up to 6, and not emptier than 40 cells per unit. PROPOSAL. */
export function armyBand(r) { const hi = Math.min(6, Math.floor(r.playable / 14)), lo = Math.max(1, Math.min(hi, Math.ceil(r.playable / 40))); return [lo, hi]; }
/** Readability notes from the measured numbers (narrow lanes, chokes, dead ends, noisy ground). */
export function readability(r) {
  const n = []; if (r.width1Frac > .35) n.push(`${Math.round(r.width1Frac * 100)}% of walkable cells are 1 wide`); if ((r.lanes ?? 9) < 2) n.push('a single lane between the armies'); if (r.chokeCells > 2) n.push(`${r.chokeCells} choke cells`);
  if (r.holes > 3) n.push(`${r.holes} holes / pits`); if (r.hRange > 8) n.push(`height range ${r.hRange}`); if (r.walkFrac < .8) n.push(`only ${Math.round(r.walkFrac * 100)}% walkable`); if (r.zoneMinManhattan < 5) n.push(`armies only ${r.zoneMinManhattan} apart`);
  if (r.connected === false) n.push('armies not connected'); return n;
}
/** The pre-filled suggestion { pool, why[] }. Rules (proposals): debug / unusable -> excluded; high gimmick -> excluded; medium -> boss pool only when open and readable, else excluded;
 *  none / low -> approved, and also boss when large (>= 100 playable), open (lanes >= 3, narrow < 25 %) and readable. */
export function suggest(r) {
  const g = gimmick(r), rd = readability(r), band = armyBand(r), why = [];
  if (neverFight(r.id)) return { pool: 'excluded', why: [NEVER_FIGHT[r.id]], forced: true };
  if (r.debug) return { pool: 'excluded', why: ['marked DEBUG / duplicate in the ROM catalog'] };
  if (r.connected === false || band[1] < 2) return { pool: 'excluded', why: ['too small or armies not connected'] };
  const open = (r.lanes ?? 0) >= 3 && r.width1Frac < .25 && rd.length <= 1, big = r.playable >= 100;
  if (g.level === 'high') return { pool: 'excluded', why: ['too gimmicky: ' + g.why.join('; ')] };
  if (g.level === 'medium') return open && big ? { pool: 'boss', why: ['medium gimmicks but open and large: ' + g.why.join('; ')] } : { pool: 'excluded', why: ['gimmicky: ' + g.why.join('; ')] };
  if (rd.length > 1) return { pool: 'excluded', why: ['readability: ' + rd.join('; ')] };
  if (big && open) return { pool: 'both', why: ['plain, large and open'] };
  return { pool: 'approved', why: [g.level === 'none' ? 'no gimmicks' : 'only mild features'] };
}
export const sizeBandOf = r => r.playable < 60 ? 'small (<60)' : r.playable < 100 ? 'medium (60-99)' : r.playable < 150 ? 'large (100-149)' : 'huge (150+)';

// ---- decisions = committed BASE (data/design/map_originals.json) + this browser's OVERRIDES (only what the user changed since). Pure, no DOM (test: originals_review.test.mjs).
/** Effective decisions: base entries, then each override on top. override.pool === null clears the base pool; override.note === '' clears the note. */
export function mergeDecisions(base, over) {
  const out = {}; for (const [id, e] of Object.entries(base || {})) out[id] = { ...e };
  for (const [id, o] of Object.entries(over || {})) {
    const m = { ...(out[id] || {}) };
    if ('pool' in o) { if (o.pool) m.pool = o.pool; else delete m.pool; }
    if ('note' in o) { if (o.note) m.note = o.note; else delete m.note; }
    if (Object.keys(m).length) out[id] = m; else delete out[id];
  }
  return out;
}
/** The override that turns base entry `b` into effective entry `e` (null when they are the same). */
export function diffEntry(b, e) {
  const bp = b?.pool || null, ep = e?.pool || null, bn = b?.note || '', en = e?.note || '', o = {};
  if (bp !== ep) o.pool = ep; if (bn !== en) o.note = en; return Object.keys(o).length ? o : null;
}
/** All overrides of an effective decision map against the base. */
export function overridesOf(base, eff) {
  const out = {}; for (const id of new Set([...Object.keys(base || {}), ...Object.keys(eff || {})])) { const o = diffEntry(base?.[id], eff?.[id]); if (o) out[id] = o; } return out;
}

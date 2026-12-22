// Map Builder: rule scorer. Pure, no DOM / fs. Scores the measurement `M` of one map (labs/mapbuilder/measure.js) against rules whose numbers
// come from the ROM's family arenas (data/design/map_rules.json, written by tools/map_gen_compare.mjs --derive; design choice, not ROM: the rules are ours, the ranges are measured).
// A rule = {id: 'R2', name, metric, group weight, when?, lo / p10 / p90 / hi}: lo..hi = the range observed in the originals, p10..p90 = the typical band.
//   value inside p10..p90 -> 1 ("typical"); inside lo..hi -> 0.5 ("observed", the ROM does it too); outside -> at most 0.25, falling to 0 half a span beyond ("outside").
// total = weighted mean over the applicable rules (each rule group R1.. has weight 1, split between its metrics; connectivity group weight 2).
const fin = v => typeof v === 'number' && Number.isFinite(v);
/** Metrics that are not plain keys of measure(): derived from its nested values. undefined = not applicable to this map. */
export const DERIVED = {
  zoneLong: M => M.zoneBbox ? Math.min(...M.zoneBbox.map(b => Math.max(...b))) : undefined,
  zoneRimDistMin: M => M.zoneRimDist ? Math.min(...M.zoneRimDist) : undefined,
  zoneFlatMin: M => M.zoneFlat ? Math.min(...M.zoneFlat) : undefined,
  zoneSymBest: M => M.zoneSymBest ? M.zoneSymBest[1] : undefined,
  propNN: M => M.propTileSpread?.nnRatio,
  connectedNum: M => M.connected === undefined ? undefined : M.connected ? 1 : 0,
};
export const metricValue = (M, key) => { const v = DERIVED[key] ? DERIVED[key](M) : M[key]; return fin(v) ? v : undefined; };
const applies = (M, rule) => !rule.when || (metricValue(M, rule.when.metric) ?? -Infinity) > rule.when.gt;

/** Score of one value against a rule's bands. */
export function bandScore(v, r) {
  if (v >= r.p10 && v <= r.p90) return { s: 1, state: 'typical' };
  if (v >= r.lo && v <= r.hi) return { s: 0.5, state: 'observed' };
  const span = (r.hi - r.lo) || 1, d = v < r.lo ? r.lo - v : v - r.hi;
  return { s: 0.25 * Math.max(0, 1 - d / (0.5 * span)), state: 'outside' };
}

export const GROUP_OK = 0.75;   // a rule group is satisfied when its metrics average >= 0.75 (mostly typical values)
/** score(M, rules) -> { groups {id: 0..1}, groupsOk (of groupCount), total 0..1, passRate (typical or observed), typicalRate, rules: [{id, name, metric, value, s, state}], failed: [ids of rules with an outside metric] }. */
export function score(M, rules) {
  const used = rules.filter(r => applies(M, r) && metricValue(M, r.metric) !== undefined), perGroup = {};
  for (const r of used) perGroup[r.id] = (perGroup[r.id] || 0) + 1;
  let wsum = 0, ssum = 0; const out = [];
  for (const r of used) { const v = metricValue(M, r.metric), { s, state } = bandScore(v, r), w = (r.weight ?? 1) / perGroup[r.id]; wsum += w; ssum += w * s; out.push({ id: r.id, name: r.name, metric: r.metric, value: v, s, state }); }
  const n = out.length || 1, gsum = {}, gcnt = {};
  for (const o of out) { gsum[o.id] = (gsum[o.id] || 0) + o.s; gcnt[o.id] = (gcnt[o.id] || 0) + 1; }
  const groups = Object.fromEntries(Object.keys(gsum).map(k => [k, gsum[k] / gcnt[k]]));   // group score = mean metric score (1 typical, 0.5 observed, <= 0.25 outside)
  return { groups, groupsOk: Object.values(groups).filter(v => v >= GROUP_OK).length, groupCount: Object.keys(groups).length, total: wsum ? ssum / wsum : 0, passRate: out.filter(o => o.state !== 'outside').length / n, typicalRate: out.filter(o => o.state === 'typical').length / n, rules: out, failed: [...new Set(out.filter(o => o.state === 'outside').map(o => o.id))] };
}

/** Batch rules: the share of maps of a batch that have a feature must lie in the originals' share +- tol (the mix of open / corridor / water / relief maps, not per-map). Returns [{id, name, share, want, tol, ok}]. */
export function scoreBatch(maps, batchRules) {
  return batchRules.map(b => { const has = maps.filter(M => { const v = metricValue(M, b.metric); return v !== undefined && (b.op === '<=' ? v <= b.thr : v > b.thr); }).length, share = maps.length ? has / maps.length : 0; return { id: b.id, name: b.name, share: Math.round(share * 100) / 100, want: b.share, tol: b.tol, ok: Math.abs(share - b.share) <= b.tol }; });
}

/** Ranges from a set of measured maps: min / p10 / p90 / max per rule definition (defs without numbers). Used by tools/map_gen_compare.mjs --derive and the leave-one-out check. */
export function deriveRanges(defs, maps) {
  const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 1e-9))]; }, r3 = v => Math.round(v * 1000) / 1000;
  return defs.map(d => { const sub = maps.filter(M => applies(M, { when: d.when })), v = sub.map(M => metricValue(M, d.metric)).filter(x => x !== undefined); return v.length >= 3 ? { ...d, n: v.length, lo: r3(Math.min(...v)), p10: r3(q(v, .1)), p90: r3(q(v, .9)), hi: r3(Math.max(...v)) } : null; }).filter(Boolean);
}

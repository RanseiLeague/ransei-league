// ARENA PICKER for the single-player map list. DESIGN CHOICE, NOT ROM; every number is a PROPOSAL (DEFAULTS), nothing here is wired into core or the loader.
// PURE and DETERMINISTIC: no DOM, no storage, no clock. The random streams come from the engine (core's streamFrom / mixSeed / randInt) and are passed in as `deps`, so this file can move into core/src later unchanged.
// Streams (salts are proposals; none of them is a route stream, so no existing draw moves):
//   secondary theme of a place   mixSeed(runSeed, 0xa7e0 + place)   one draw, per run and place (never per fight)
//   original-vs-generated roll   mixSeed(nodeSeed, 0xa7e1)           first draw, ALWAYS drawn
//   pick / recipe                mixSeed(nodeSeed, 0xa7e2)           draw 1 = which original (always drawn), draw 2 = layout archetype
//   generator seed               mixSeed(nodeSeed, 0xa7e3)           not a stream: the generator's own seed
//   repeat redraws               mixSeed(nodeSeed, 0xa7e4)           the retry draws of the no-repeat rule
import { sizeFor } from './sizing.js';

/** Terrain families the generator can build (data/design/terrain_themes.json `gen: true`). */
export const GENERATABLE = ['38', '32', '35', '36', '37', '34', '33', 'gym-dark'];
/** Dark Castle is a BASE theme (user 2026-12-05): its own tiles, only ramps and water borrowed from 33 / 34 with an own share >= 90 %; boards of size >= 14 are made by Ember Cave 33 instead (measured: Dark Castle alone is near-only at 14).
 *  genSetup(recipe) -> { family, secondary, donors: [ids of the pair donor set], opts: extra generateMap options, note }. Every other family is unchanged. */
export const DARK = { id: 'gym-dark', borrowFrom: ['33', '34'], minOwn: 0.9, maxSize: 13, fallback: '33' };
export function genSetup(recipe) {
  if (recipe.family !== DARK.id) return { family: recipe.family, secondary: recipe.secondary || null, donors: [recipe.family, recipe.secondary].filter(Boolean), opts: {}, note: null };
  if (Math.max(recipe.w, recipe.h) > DARK.maxSize) return { family: DARK.fallback, secondary: recipe.secondary || null, donors: [DARK.fallback, recipe.secondary].filter(Boolean), opts: {}, note: `Dark Castle board of size ${Math.max(recipe.w, recipe.h)} > ${DARK.maxSize}: made by Ember Cave (33)` };
  return { family: DARK.id, secondary: null, donors: [DARK.id, ...DARK.borrowFrom], opts: { borrowOnly: ['ramp', 'water'], minOwn: DARK.minOwn }, note: null };
}
/** OVERLAY themes: single-source arenas whose stamps are set on a map of their BASE theme (terrain_themes.json `overlayOn`; tested to mirror the json). */
export const THEME_BASE = { 'gym-volcano': '33', 'gym-electric': '34', 'gym-grass-traps': '32', 'gym-dojo': '35', 'gym-desert': '32', 'gym-chrysalia': '32', 'gym-city': '34' };
export const baseOf = id => THEME_BASE[id] || id, isOverlayTheme = id => !!THEME_BASE[id];
/** REGION THEME SETS (user decision 2026-12-05, design choice, not ROM; mirrored in terrain_themes.json `regions`, tested). place = Kuni index. `set`: the first theme is the PRIMARY, the rest is the secondary / overlay pool
 *  (an overlay counts as a theme); `fav`: themes drawn 3x as often as the others in the pool. The League (14) is not region-limited: its set is every theme. */
export const REGION_SETS = {
  0: { name: 'place 0', set: ['38', '32', '35', 'gym-grass-traps'] },
  4: { name: 'place 4', set: ['38', '35', 'gym-dojo', 'gym-grass-traps'] },
  11: { name: 'place 11', set: ['32', 'gym-chrysalia', 'gym-dojo', 'gym-city'], fav: ['gym-chrysalia'] },
  2: { name: 'place 2', set: ['32', 'gym-chrysalia'] },
  1: { name: 'place 1', set: ['33', 'gym-volcano', '36'], fav: ['gym-volcano'] },
  12: { name: 'place 12', set: ['gym-dark', 'gym-dojo', '33', '34', 'gym-volcano', 'gym-desert', '37', '36'] },
  6: { name: 'place 6', set: ['gym-dojo', '35', 'gym-electric', 'gym-dark', 'gym-chrysalia', '36', 'gym-desert'] },
  3: { name: 'place 3', set: ['gym-city', 'gym-electric', 'gym-dark'] },
  5: { name: 'place 5', set: ['37', 'gym-dark', '34', '33'] },
  14: { name: 'League', set: null },
};
const ALL_THEMES = [...GENERATABLE, ...Object.keys(THEME_BASE)];
export const regionSet = place => REGION_SETS[place]?.set || ALL_THEMES;
/** The BASE primary of each place (a first-listed overlay, e.g. Dojo at place 6, is generated on its base theme and its stamps are favoured: `primaryOverlay` of regionOfPlace). */
export const REGION_THEMES = Object.fromEntries(Object.entries(REGION_SETS).map(([p, r]) => [p, r.set ? baseOf(r.set[0]) : '34']));
/** The four size bands of the proposal (units on the board = max of both sides): 1-2, 3, 4, 5-6. `rep` = the unit count the board is sized for (sizing.js sizeFor). */
export const BANDS = [{ lo: 1, hi: 2, rep: 2 }, { lo: 3, hi: 3, rep: 3 }, { lo: 4, hi: 4, rep: 4 }, { lo: 5, hi: 6, rep: 6 }];
export const bandOf = u => BANDS.find(b => u >= b.lo && u <= b.hi) || BANDS[3];

/** NEVER AS A FIGHT ARENA (user decision 2026-12-05, design choice, not ROM): arenas that stay DONORS ONLY (their tiles / art may still feed generated maps; the tile library and themes are untouched).
 *  id -> reason. Applied to the originals pool, the boss pool and every fallback; the review lab forces them Excluded. Add ids here (data, no logic). */
export const NEVER_FIGHT = { '15_00': 'roulette/trap mechanic too confusing; Dark Castle theme donor only', '15_01': 'roulette/trap mechanic too confusing; Dark Castle theme donor only' };
/** IGNORED (user decision 2026-12-05, design choice, not ROM): garbage stages, ignored EVERYWHERE (not a fight arena, not a donor, hidden in the review lab, absent from every count). Separate from NEVER_FIGHT, whose arenas stay donors. */
export const IGNORED = Object.fromEntries(['30_01', '30_02', '31_01', '31_02', '31_03', '31_04', '39_01'].map(id => [id, 'garbage stage, user decision 2026-12-05']));
export const isIgnored = id => Object.prototype.hasOwnProperty.call(IGNORED, id);
export const neverFight = id => isIgnored(id) || Object.prototype.hasOwnProperty.call(NEVER_FIGHT, id);

/** LAYOUT VARIETY (user decisions 2026-12-05, addendum 2; design choice, not ROM): regular fights draw from all 9 layouts, bosses (Gym, Elite 4, Champion) from Hill, Ring, Bowl, Hub (Spokes), Crossing.
 *  DEFICIT weighting: weight = max(0.15, 1 + 2 x (expected uses - uses so far)) of the pool over the run, the previous layout excluded, x2 for the layouts the board theme prefers (LAYOUT_SOFT; overlays follow their base). */
export const GENERAL_LAYOUTS = ['crossing', 'archipelago', 'mix', 'lanes', 'hill', 'ring', 'ridges', 'hub', 'bowl'], BOSS_LAYOUTS = ['hill', 'ring', 'bowl', 'hub', 'crossing'];
export const LAYOUT_SOFT = { '38': ['crossing', 'mix', 'ridges'], '32': ['archipelago', 'hub', 'ring'], '35': ['lanes', 'crossing', 'ridges'], '36': ['ridges', 'hill', 'lanes'], '37': ['archipelago', 'hub', 'ring'], '34': ['ring', 'bowl', 'mix'], '33': ['ridges', 'hill', 'bowl'], 'gym-dark': ['bowl', 'hill', 'ring'] };
/** -> [{ layout, weight, prefer, gap }] for the allowed layouts (the previous one excluded). use = Map/object layout -> count so far in this pool. */
export function layoutWeights(pool, prev, use, family) {
  const cand = pool.filter(l => l !== prev), u = l => (use?.[l] || 0), tot = pool.reduce((a, l) => a + u(l), 0), exp = tot / pool.length, pref = LAYOUT_SOFT[baseOf(family)] || [];
  return cand.map(l => { const gap = exp - u(l), prefer = pref.includes(l); return { layout: l, gap, prefer, weight: (prefer ? 2 : 1) * Math.max(0.15, 1 + 2 * gap) }; });
}
/** All adjustable design parameters with the defaults of the map-list design. */
export const DEFAULTS = {
  originalShare: { general: 0.2, boss: 0.2 },      // 2.1 step 2; D5 open (boss share could be lower / higher)
  secondaryWeight: 0.6,                            // 1.3; share of places with a secondary theme (any theme may mix with any other, user decision 2026-12-05; user-confirmed 0.6, was 0.2); the constant of record is mixRate in data/design/terrain_themes.json; recorded in the recipe, the generator cannot weight donors yet (the lab says so)
  layouts: { general: GENERAL_LAYOUTS, boss: BOSS_LAYOUTS },   // the six layout3.js archetypes are in the route mix (user, 2026-12-05); a board too small for one gets crossing / archipelago
  // layouts:    // 2.3 / D4 (the boss list is a guess until the layouts lab decides)
  bossMinUnits: 4,                                 // 2.3: bosses never look tiny
  noRepeat: { last: 3, originalsOncePerRun: true, retries: 8 },   // 2.1 step 5 / D7
  originalRegion: 'theme',                         // D6: 'free' | 'theme' (family = primary / secondary / unthemed) | 'theme+single' (also single-source arenas)
  homeMeadow: false,                               // D2: HOME area always Meadow instead of the home place's own theme
};

/** The secondary THEME of a place for this run (1.3): a draw from its own stream among the other themes of the place's set (`regionSet`; favoured themes weigh 3; a base or an overlay theme). Without a set for the place (or a lab override of the primary that is not in it) every theme is a candidate. `pairs` is ignored, kept for callers. */
export function secondaryOf(deps, runSeed, place, primary, pairs) {
  const R = REGION_SETS[place], set = R?.set || ALL_THEMES, first = R?.set?.[0], pt = set.includes(primary) ? primary : first && baseOf(first) === primary ? first : primary, p = set.filter(t => t !== pt);   // a first-listed overlay (Dojo at place 6) is the place's primary: its plain base (Trail and Timber) is then a pool theme of its own
  if (!p.length) return null;
  const w = p.map(t => (R?.fav?.includes(t) ? 3 : 1)), tot = w.reduce((a, b) => a + b, 0), { rng } = deps.streamFrom(deps.mixSeed(runSeed, 0xa7e0 + place)); let r = deps.randInt(rng, 1 << 20) / (1 << 20) * tot;
  for (let i = 0; i < p.length; i++) { r -= w[i]; if (r < 0) return p[i]; } return p[p.length - 1];
}
/** RUN PLAN = QUOTA (user decision 2026-12-05, C): every place keeps the primary of its set, but every one of the 8 generated base themes should appear at least once and at most twice as a stage primary over the run.
 *  Missing bases are filled by a bipartite matching (Kuhn augmenting paths, seeded order) that starts from the places' own primaries, so only as many places swap as needed; a swap takes a theme from the place's OWN set (a place without one is skipped: no cross-set swap);
 *  a base left over the cap of 2 moves to any base of its set below the cap. Secondaries come from a per-run bag: each place takes the theme of its set (primary excluded) that the run has used least so far (primaries and secondaries counted; favoured themes win ties), ties by the seeded draw.
 *  places = the stage places in stage order. over = { place: base } lab overrides (left alone). -> { [place]: { primary, primaryOverlay, secondary, swapped: {from, to} | null, why } }, plus `.themes` (base counts of the stage primaries) and `.missing`. */
export function planRun(deps, runSeed, places, over = {}) {
  const { rng } = deps.streamFrom(deps.mixSeed(runSeed, 0xa7f0)), rI = n => deps.randInt(rng, n), shuf = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rI(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const set = pl => regionSet(pl), bases = pl => [...new Set(set(pl).map(baseOf))].filter(b => GENERATABLE.includes(b)), dflt = pl => over[pl] || REGION_THEMES[pl] || '38';
  const cur = {}; for (const pl of places) cur[pl] = dflt(pl);
  const fixed = new Set(places.filter(pl => over[pl]));
  const matchOf = new Map();   // base -> place
  for (const pl of places) if (!matchOf.has(cur[pl]) && GENERATABLE.includes(cur[pl])) matchOf.set(cur[pl], pl);
  const placeTheme = new Map(); for (const [b, pl] of matchOf) placeTheme.set(pl, b);
  const aug = (b, seen) => { for (const pl of shuf(places)) { if (seen.has(pl) || fixed.has(pl) || !bases(pl).includes(b)) continue; seen.add(pl); const old = placeTheme.get(pl); if (old === undefined || (old !== b && aug(old, seen))) { placeTheme.set(pl, b); matchOf.set(b, pl); return true; } } return false; };
  const missing0 = shuf(GENERATABLE.filter(b => !matchOf.has(b)));
  for (const b of missing0) aug(b, new Set());
  const next = {}, swaps = {};   // final base per place
  for (const pl of places) { next[pl] = placeTheme.get(pl) || cur[pl]; }
  const cnt = {}; for (const pl of places) cnt[next[pl]] = (cnt[next[pl]] || 0) + 1;
  for (const pl of shuf(places)) if (cnt[next[pl]] > 2 && !fixed.has(pl)) { const alt = bases(pl).filter(b => (cnt[b] || 0) < 2); if (alt.length) { cnt[next[pl]]--; next[pl] = alt[rI(alt.length)]; cnt[next[pl]] = (cnt[next[pl]] || 0) + 1; } }
  const use = {}, bump = t => { use[t] = (use[t] || 0) + 1; }, out = {};
  for (const pl of places) {
    const R = REGION_SETS[pl], first = R?.set?.[0], b = next[pl], same = b === cur[pl];
    let primaryId = same && first && baseOf(first) === b ? first : (set(pl).includes(b) ? b : set(pl).filter(t => baseOf(t) === b)[0] || b);
    out[pl] = { primary: b, primaryOverlay: isOverlayTheme(primaryId) && !over[pl] ? primaryId : null, primaryId, swapped: same ? null : { from: cur[pl], to: b } }; bump(primaryId);
  }
  for (const pl of places) {
    const R = REGION_SETS[pl], pool = (R?.set || ALL_THEMES).filter(t => t !== out[pl].primaryId && !(isOverlayTheme(out[pl].primaryId) && t === out[pl].primary)); let sec = null, best = 1e9;
    for (const t of pool) { const sc = (use[t] || 0) - (R?.fav?.includes(t) ? 0.6 : 0) + rI(1000) / 1e4; if (sc < best) { best = sc; sec = t; } }
    out[pl].secondary = sec; if (sec) bump(sec);
    out[pl].why = out[pl].swapped ? `quota swap: ${themeLabel(out[pl].swapped.from)} -> ${themeLabel(out[pl].swapped.to)} (from this place's own set; the run was missing ${themeLabel(out[pl].swapped.to)})` : null;
  }
  const themes = {}; for (const pl of places) themes[out[pl].primary] = (themes[out[pl].primary] || 0) + 1;
  Object.defineProperty(out, 'themes', { value: themes }); Object.defineProperty(out, 'missing', { value: GENERATABLE.filter(t => !themes[t]) });
  return out;
}
const themeLabel = t => t;
/** The region object of a place for a run: { place, primary (base family), primaryOverlay (first-listed overlay of the set, else null), secondary (theme id or null) }. `primary` may be overridden by a lab. */
export function regionOfPlace(deps, runSeed, place, primaryOverride = null, plan = null) {
  const pe = !primaryOverride && plan?.[place]; if (pe) return { place, primary: pe.primary, primaryOverlay: pe.primaryOverlay, secondary: pe.secondary, swapped: pe.swapped, planWhy: pe.why };
  const R = REGION_SETS[place], first = R?.set?.[0] || null, primary = primaryOverride || REGION_THEMES[place] || '38';
  return { place, primary, primaryOverlay: !primaryOverride && first && isOverlayTheme(first) ? first : null, secondary: secondaryOf(deps, runSeed, place, primary, null) };
}
/** The generation setup of a region: which theme is the board's family, which overlay's stamps it gets, which base is the donor secondary. A secondary OVERLAY becomes the board's overlay on ITS base (the primary then donates tiles when the bases differ). */
export function recipeThemes(region) {
  const sec = region.secondary || null;
  if (sec && isOverlayTheme(sec)) { const fam = baseOf(sec); return { family: fam, secondary: region.primary !== fam ? region.primary : null, overlay: sec }; }
  return { family: region.primary, secondary: sec && sec !== region.primary ? sec : null, overlay: sec === region.primary ? null : region.primaryOverlay || null };   // the plain base of a first-listed overlay (Trail and Timber at place 6) means: no overlay this time
}

/** ELITE FOUR + CHAMPION (user decision 2026-12-05, design choice, not ROM): these five arenas are NOT limited to the region's approved themes. Each gets a primary theme from the WHOLE pool (GENERATABLE), never one already used
 *  by another of the five in this run (so 5 distinct themes of the 7), biased away from the themes of the last gyms / fights (`history.themes`, weight 0.25 for the last 3 distinct), and a secondary (any other theme) with
 *  the usual rate. One draw from its own stream (0xa7e5), so no other draw moves. */
export const isE4 = nodeType => nodeType === 'elite' || nodeType === 'champion';
export function e4Region(deps, nodeSeed, region, hist, secondaryWeight = 0.6) {
  const used = new Set(hist.e4 || []), recentG = []; for (const t of [...(hist.themes || [])].reverse()) if (!recentG.includes(t) && recentG.length < 3) recentG.push(t);
  let pool = GENERATABLE.filter(t => !used.has(t)); if (!pool.length) pool = GENERATABLE.slice();
  const w = pool.map(t => (recentG.includes(t) ? 0.25 : 1)), { rng } = deps.streamFrom(deps.mixSeed(nodeSeed, 0xa7e5)), tot = w.reduce((a, b) => a + b, 0), r = deps.randInt(rng, 1 << 20) / (1 << 20) * tot, r2 = deps.randInt(rng, 1 << 20) / (1 << 20), r3 = deps.randInt(rng, 1 << 20);
  let acc = 0, primary = pool[pool.length - 1]; for (let i = 0; i < pool.length; i++) { acc += w[i]; if (r < acc) { primary = pool[i]; break; } }
  const others = GENERATABLE.filter(t => t !== primary), secondary = r2 < secondaryWeight ? others[r3 % others.length] : null;
  return { ...region, primary, secondary, e4: true };
}

/** Tier of a fight node: 'boss' for gym / elite / champion, else 'general' (rival and trainer fights). */
export const tierOf = nodeType => (nodeType === 'gym' || nodeType === 'elite' || nodeType === 'champion') ? 'boss' : 'general';

const recipeKey = r => `${r.family}+${r.secondary || '-'}${r.overlay ? '^' + r.overlay : ''}|${r.layout}|${r.w}x${r.h}|${r.seed}`;
/** Can the ORIGINAL arena `o` ({ id, family, band: [lo, hi], pool }) be used here? tier pool, size band, region rule (D6). */
function fitsOriginal(o, tier, units, region, opts) {
  if (neverFight(o.id)) return false;
  if (tier === 'boss' ? !(o.pool === 'boss' || o.pool === 'both') : !(o.pool === 'approved' || o.pool === 'both')) return false;
  if (!(units >= o.band[0] && units <= o.band[1])) return false;
  if (opts.originalRegion === 'free') return true;
  const unthemed = o.family === '-' || o.family == null, gen = GENERATABLE.includes(o.family);
  if (unthemed || o.family === region.primary || o.family === region.secondary || (region.primaryOverlay && o.family === region.primaryOverlay)) return true;
  return opts.originalRegion === 'theme+single' && !gen;
}

/** The ids of the ORIGINAL arenas that are legal for a generated recipe's node (the same fitsOriginal rule as a normal original pick): tier pool, army band of the node (`recipe.u` = its unit count, else the band's representative), region theme, not used this run (`recipe.used`), never-fight excluded. The source-arena fallback may only return one of these. */
export function legalSources(originals, recipe, opts = {}) {
  const tier = recipe.tier || 'general', units = recipe.u || recipe.units || 1, used = new Set(recipe.used || []), region = { primary: recipe.family, secondary: recipe.secondary, primaryOverlay: recipe.overlay };
  return new Set(originals.filter(o => !used.has(o.id) && fitsOriginal(o, tier, units, region, { originalRegion: opts.originalRegion || 'theme+single' })).map(o => o.id));
}
/** pickArena(input, deps, opts) -> { kind: 'original' | 'generated', key, roll, share, tier, units, id | recipe, why[], redraws, fell? }
 *  input: { runSeed, nodeSeed, nodeType ('trainer' | 'gym' | 'elite' | 'champion'), units (1..6, max of both sides), region: { place, primary, secondary }, originals: [{ id, family, band, pool }],
 *           history: { recent: [keys], usedOriginals: [ids] } }   (the caller appends the result: see `remember`)
 *  Never fails: an empty pool falls through to a generated recipe. */
export function pickArena(input, deps, opts = DEFAULTS) {
  const o = { ...DEFAULTS, ...opts, noRepeat: { ...DEFAULTS.noRepeat, ...(opts.noRepeat || {}) }, originalShare: { ...DEFAULTS.originalShare, ...(opts.originalShare || {}) }, layouts: { ...DEFAULTS.layouts, ...(opts.layouts || {}) } };
  const { runSeed, nodeSeed, originals } = input; let { region } = input; const hist0 = input.history || { recent: [], usedOriginals: [] }; if (isE4(input.nodeType)) region = e4Region(deps, nodeSeed, region, hist0, o.secondaryWeight);
  const tier = tierOf(input.nodeType), units = Math.max(1, Math.min(6, Math.round(input.units))), hist = input.history || { recent: [], usedOriginals: [] };
  const share = o.originalShare[tier], roll = deps.randInt(deps.streamFrom(deps.mixSeed(nodeSeed, 0xa7e1)).rng, 100), want = roll < Math.round(share * 100);
  const why = [`original roll ${roll} ${want ? '<' : '>='} ${Math.round(share * 100)} (${tier} share ${Math.round(share * 100)} %)`];
  const s2 = deps.streamFrom(deps.mixSeed(nodeSeed, 0xa7e2)).rng, s4 = deps.streamFrom(deps.mixSeed(nodeSeed, 0xa7e4)).rng;
  const d1 = deps.randInt(s2, 1 << 20), d2 = deps.randInt(s2, 1 << 20);   // always drawn: the later draws never move
  const recent = hist.recent.slice(-o.noRepeat.last);
  let fell = null;
  if (want) {
    let cand = originals.filter(x => fitsOriginal(x, tier, units, region, o));
    const n0 = cand.length;
    if (o.noRepeat.originalsOncePerRun) cand = cand.filter(x => !hist.usedOriginals.includes(x.id));
    if (cand.length) {
      let pick = cand[d1 % cand.length], redraws = 0;
      while (recent.includes('rom:' + pick.id) && redraws < o.noRepeat.retries) { pick = cand[deps.randInt(s4, cand.length)]; redraws++; }
      why.push(`original pool for ${tier} / ${units} unit${units > 1 ? 's' : ''} / region: ${n0} fit${n0 === 1 ? 's' : ''}${n0 !== cand.length ? ', ' + cand.length + ' not yet used this run' : ''} -> ${pick.id}`);
      return { kind: 'original', key: 'rom:' + pick.id, id: pick.id, roll, share, tier, units, why, redraws, region, nodeType: input.nodeType };
    }
    fell = n0 ? 'every fitting original was already used this run' : 'no approved original fits this tier / size / region';
    why.push(fell + ' -> generated');
  }
  // generated recipe (3): family = region primary, borrow = the run's secondary, size by army band, layout archetype by tier
  const u2 = Math.max(units, tier === 'boss' ? o.bossMinUnits : 1), band = bandOf(u2), size = sizeFor(band.lo === 5 ? u2 : band.rep, { shape: 'square' });   // bands 1-2 / 3 / 4 use one size each, 5-6 use the units (14 / 15)
  if (region.e4) why.push(`elite four / champion: any theme (${region.primary}${region.secondary ? ' + ' + region.secondary : ''}), distinct from the other ${(hist.e4 || []).length} of the five already drawn`);
  const lays = o.layouts[tier].length ? o.layouts[tier] : ['crossing'], gseed = (deps.mixSeed(nodeSeed, 0xa7e3) >>> 0) % 1000003 || 1;
  const rth = recipeThemes(region), make = layout => ({ family: rth.family, secondary: rth.secondary, overlay: rth.overlay, w: size[0], h: size[1], units: band.rep, band: [band.lo, band.hi], layout, seed: gseed, weight: o.secondaryWeight, tier, u: u2, used: hist.usedOriginals });
  const lu = hist.layoutUse?.[tier] || {}, lw = layoutWeights(lays, hist.prevLayout, lu, rth.family), pickL = u => { const tot = lw.reduce((a, x) => a + x.weight, 0); let r = u / (1 << 20) * tot; for (const x of lw) { r -= x.weight; if (r < 0) return x.layout; } return lw.length ? lw[lw.length - 1].layout : lays[0]; };
  let layout = pickL(d2), recipe = make(layout), redraws = 0;
  while (recent.includes('gen:' + recipeKey(recipe)) && redraws < o.noRepeat.retries) { layout = pickL(deps.randInt(s4, 1 << 20)); recipe = make(layout); redraws++; }
  const lwText = lw.map(x => `${x.layout} ${x.weight.toFixed(1)}${x.prefer ? '*' : ''}`).join(', ');
  if (region.planWhy) why.push(region.planWhy);
  why.push(`layout (${tier} pool of ${lays.length}, deficit weighting${hist.prevLayout ? ', ' + hist.prevLayout + ' excluded' : ''}, * = preferred by ${baseOf(rth.family)} x2): ${lwText} -> ${layout}`);
  why.push(`recipe: ${recipe.family}${recipe.secondary ? ' + ' + recipe.secondary : ''}${recipe.overlay ? ' with ' + recipe.overlay + ' stamps' : ''}, ${layout}, ${size[0]}x${size[1]} (band ${band.lo === band.hi ? band.lo : band.lo + '-' + band.hi}${tier === 'boss' && units < o.bossMinUnits ? ', raised to the boss minimum of ' + o.bossMinUnits : ''})`);
  return { kind: 'generated', key: 'gen:' + recipeKey(recipe), recipe, roll, share, tier, units, why, redraws, region, nodeType: input.nodeType, ...(fell ? { fell } : {}) };
}
/** Add a pick to the history (the caller keeps it per run, in fight order). */
export function remember(history, pick) {
  const th = pick.region?.primary, lay = pick.kind === 'generated' ? pick.recipe.layout : null, lu = history.layoutUse || { general: {}, boss: {} }, layoutUse = lay ? { ...lu, [pick.tier]: { ...lu[pick.tier], [lay]: (lu[pick.tier]?.[lay] || 0) + 1 } } : lu; return { layoutUse, prevLayout: lay || history.prevLayout, recent: [...history.recent, pick.key].slice(-12), usedOriginals: pick.kind === 'original' ? [...history.usedOriginals, pick.id] : history.usedOriginals, themes: th ? [...(history.themes || []), th] : (history.themes || []), e4: isE4(pick.nodeType) && th ? [...(history.e4 || []), th] : (history.e4 || []) };
}

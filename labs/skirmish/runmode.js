// RUN MODE of the Skirmish lab (single-player lab, labs/singleplayer/battle.js). Opt-in via `?run=1`; the default Skirmish flow does not import this file.
// The parent page stores the engine's BattleRequest (core/src/run.ts) in sessionStorage 'sp.battle' as {request, items, over?}; this module turns it into a Skirmish
// battle (map by node type, the run's army vs the request's enemy army, the run's inventory as held items) and turns the finished game into a result message.
import { startSides, maxArmy } from './armies.js';

/** Map pool per node type [G, design of the run mode]: trainer = Arena small / medium, Gym = the Gym leader's type kingdom map (kingdom k = type k), Champion + Elite = Arena large. */
export function pickMap(core, ctx, req, n) {
  const { index, grids, pack } = ctx, rng = core.streamOf(core.sfc32, core.sfc32.init((req.seed ^ 0x3a9) >>> 0));
  const ok = m => grids.has(m.id) && !core.DEBUG_MAPS.includes(m.id) && maxArmy(grids.get(m.id)) >= n, all = index.maps.filter(ok);
  const arena = size => all.filter(m => m.id >= '30' && size.test(m.name));
  const pick = l => l.length ? l[core.randInt(rng, l.length)] : null;
  let m = null;
  if (req.kind === 'gym') { const t = pack.warlordRows?.[req.leader]?.type_ids?.[0]; if (t !== undefined) m = pick(all.filter(x => x.id.startsWith(String(t).padStart(2, '0') + '_'))); }
  if (!m && (req.kind === 'trainer')) m = pick(arena(/small|medium/));
  if (!m) m = pick(arena(/large/)) || pick(all.filter(x => x.id >= '30')) || pick(all);
  return m;
}

/** Build the armies: side A (player) on the first start group, B on the second; same slot rule as buildArmies (armies.js). Returns {mapEntry, grid, units, sides, seed, dropped}. */
export function prepareRun(core, ctx, payload) {
  const { index } = ctx, req = payload.request, posOf = s => Math.max(0, index.pokemon.findIndex(e => e.index === s + 1));
  const probe = req.levels ? Math.max(req.player.length, req.enemy.length) : Math.min(req.player.length, req.enemy.length);   // LEVELS: the whole army vs the whole enemy party (no squad trim): the arena fits the larger side
  // the request names its arena (core ARENAS, chosen by the single-player lab): load exactly that map; pickMap stays the fallback for requests without one
  let mapEntry, grid;
  if (req.arena) {
    mapEntry = index.maps.find(m => m.id === req.arena); grid = mapEntry && ctx.grids.get(mapEntry.id);
    if (!grid) throw new Error('Arena ' + req.arena + ' has no playable map data');
    if (maxArmy(grid) < probe) throw new Error(`Arena ${req.arena} has ${maxArmy(grid)} start slots per side, squad needs ${probe}`);
  } else { mapEntry = pickMap(core, ctx, req, probe); grid = ctx.grids.get(mapEntry.id); }
  const n = Math.min(probe, maxArmy(grid)), sides = startSides(grid), units = [];
  // the player's inventory: one held item per unit (Skirmish rule); a unit's own held item first, then inventory items in id order (valid items only)
  const pool = []; for (const [id, c] of Object.entries(payload.items || {})) for (let i = 0; i < c; i++) if (ctx.pack.data.items?.[id]?.valid) pool.push(+id);
  const given = [];                                                       // {uid, item, src}
  [[0, req.player], [1, req.enemy]].forEach(([k, list]) => {
    const [side, slots] = sides[k];
    list.slice(0, req.levels ? Math.min(list.length, n) : n).forEach((s, i) => {
      const u = { id: units.length, side, species: posOf(s.species), warlord: s.warlord, x: slots[i].x, y: slots[i].y, dir: slots[i].side & 3, link: s.link, grade: s.grade, bonus: [...s.bonus], ...(req.levels ? { level: s.level, moves: s.moves, ...(s.gender ? { gender: s.gender } : {}) } : {}), ...(s.nickname && side === 0 ? { nickname: s.nickname } : {}) };   // gender: skill 41 / skill 51; enemies carry one too   // LEVELS (slice E2): level + move keys go into the core UnitSetup
      if (k === 0) { const held = ctx.army?.[s.uid]; const it = held ?? pool.shift(); if (it !== undefined && it >= 0) { u.item = it; given.push({ id: u.id, uid: s.uid, item: it, src: held !== undefined ? 'held' : 'inv' }); } u.uid = s.uid; }
      units.push(u);
    });
  });
  return { mapEntry, grid, units, sides: [sides[0][0], sides[1][0]], seed: req.seed >>> 0, given, dropped: Math.max(0, req.player.length - n), levels: !!req.levels, tutorial: !!req.tutorial, difficulty: req.difficulty, forms: payload.forms || {} };   // forms: rank-1 warrior record id -> wardrobe rank (the parent adds it to the sp.battle payload from run.warriors; absent = every form I)
}

/** Verdict of a finished AI battle for the Victory / Defeat banner, the result screen and the end bar: 'draw' | 'victory' | 'defeat' (hotseat / AI vs AI: 'victory' for the winning side). The player's side is `g.human`,
 *  NOT `g.isHuman()`: with Auto battle on isHuman() is false for the player's own side (the AI plays it), which made every win read 'Defeat'. */
export const verdictOf = (g, winner) => winner < 0 ? 'draw' : g.mode === 'ai' ? (g.human.has(winner) ? 'victory' : 'defeat') : 'victory';

/** The result message for the parent: the engine's BattleResult fields (won, fought) plus the report (kills, turns, per-unit damage, items spent). */
export function resultOf(core, game, run) {
  const sum = game.summary(), S = game.S, me = run.sides[0];
  const mine = sum.units.filter(u => u.side === me), uidOf = new Map(run.units.map(u => [u.id, u.uid]));
  const used = run.given.filter(g => { const u = S.units.find(x => x.id === g.id); return !u || core.itemOf(S, u) !== g.item; }).map(g => ({ uid: g.uid, item: g.item, src: g.src }));
  const lv = game.levels && game.tracker ? game.tracker.result(S) : null;   // LEVELS (slice E2): fielded / kills (victim index into request.enemy, killer uid, who was alive) from core's ResultTracker
  return { won: sum.winner === me, fought: mine.map(u => uidOf.get(u.id)), ...(lv ? { fielded: lv.fielded, kills: lv.kills, movesUsed: lv.movesUsed, moveStats: lv.moveStats, levels: true } : {}), turns: sum.turns, kills: lv ? lv.kills : mine.reduce((a, u) => a + u.kos, 0),
    units: mine.map(u => ({ uid: uidOf.get(u.id), name: u.name, alive: u.alive, dmg: u.dmg, kos: u.kos, taken: u.taken })), itemsUsed: used, timeout: sum.timeout, ...(game.greed ? { greed: true } : {}) };   // greed: skill 22 was used by the player's side: BattleResult.greed (+50% gold)
}

/** Header identity of the enemy in a plain trainer battle (kind 'trainer', no warlord on the enemy side): a warlord id from labs/singleplayer/trainers.json
 *  (names and portraits resolve through the warlord book), chosen from the request seed; ids on the field are skipped. Other kinds: null (the leader / rival warlord shows). */
export function trainerIdentity(req, units, ids) {
  if (req.kind !== 'trainer' || !ids?.length || req.enemy.some(e => e.warlord >= 0)) return null;
  const used = new Set(units.map(u => u.warlord)), free = ids.filter(i => !used.has(i));
  return (free.length ? free : ids)[(req.seed >>> 0) % (free.length || ids.length)];
}

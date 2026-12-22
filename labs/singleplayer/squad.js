// Battle planning for a run node: squad size, arena (engine ARENAS table, read at runtime from core, no copy here) and the 'Choose your squad' screen.
// Size = min(army, enemy count) as built by the engine (core.battleRequest); the debug panel can force size / arena (S.debug).
import { debugOn } from '../shared/debugmode.js';
import { lastResortArenas } from '../shared/mapprovider.js';
import { S, el, t, genderMark, genderOf, unitName } from './main.js'; import { BK } from './main.js';
const THEME_NAMES = { '38': 'Meadow', '32': 'Lakeside', '35': 'Trail and Timber', '36': 'Sandy Badlands', '37': 'Frostland', '34': 'Warp Ruins', '33': 'Ember Cave', 'gym-dark': 'Dark Castle' };
/** Player-facing name of a generated board: its theme (no ROM stage names exist). */
export const genLabel = r => THEME_NAMES[r.family] || 'Arena';
/** {request, size, arena, error}: request is the engine's, trimmed to `size` (player = army not yet chosen: the first `size` strongest). arena = ARENAS entry or null with `error` (debug panel shows it). */
export function planBattle(run) {
  const { core, D } = S, rq = core.battleRequest(run, D), dbg = debugOn() ? S.debug ?? {} : {};   // the forced size / arena only apply in debug mode
  // LEVELS (beta): no squad selection, no trimming: the whole army (up to 6) fights the engine's whole enemy party; the arena must fit the larger side
  const size = run.levels ? Math.max(1, run.army.length, rq.enemy.length) : Math.max(1, Math.min(dbg.size || Math.min(run.army.length, rq.enemy.length), run.army.length));
  const enemy = run.levels ? rq.enemy : rq.enemy.slice(0, size), kind = rq.kind;
  const rng = core.streamOf(core.sfc32, core.sfc32.init((rq.seed ^ 0xa4e9a) >>> 0));
  let arena = null, error = null, lastChance = false;
  let arenaPick = null;
  // GENERATED ARENAS (design choice, not ROM): levels runs draw the arena from the map provider when the tile library is available; otherwise the table below
  if (run.levels && S.arenaSvc && !dbg.arena) {
    const node = core.currentNode(run), { pick } = S.arenaSvc.provider.pick(run, run.stage, { ...node, id: run.node }, size);
    arena = pick.kind === 'original' ? core.ARENAS.find(a => a.id === pick.id) ?? null : { id: pick.key, w: pick.recipe.w, h: pick.recipe.h, slots: 6, maxArmy: 6, themes: [genLabel(pick.recipe)], generated: true };
    if (arena && (arena.slots < size || arena.maxArmy < size)) arena = null;   // belt and braces (mapprovider fitToEngine / pickFits already guarantee it): an original the engine cannot start falls through to the table pool below, so the fight always starts
    if (arena) arenaPick = pick;
  }
  if (arena) { /* chosen by the provider */ }
  else if (dbg.arena) { arena = core.ARENAS.find(a => a.id === dbg.arena) ?? null; if (!arena) error = 'Forced arena ' + dbg.arena + ' is not in ARENAS'; }
  else {
    const gt = kind === 'gym' || kind === 'elite' ? rq.leaderType ?? D.warlords[rq.leader]?.types?.[0] : undefined;   // type leaders: the drawn type (the Elite prefers a themed elite arena, core arenasFor)
    const pool = core.arenasFor(kind, size, gt);
    if (!pool.length) error = debugOn() ? `No arena in ARENAS for ${kind}${gt !== undefined ? ' (leader type ' + gt + ')' : ''} at size ${size}` : 'No battleground is ready for this fight.';
    else arena = pool[core.randInt(rng, pool.length)];
  }
  // LAST RESORT (design choice, not ROM): a fight is never refused for lack of a board. Nothing fit (or the table lists no board for this kind / size): take the best ORIGINAL table arena with enough start slots,
  // the roomiest first (maxArmy >= size when any exists, else the largest maxArmy), drawn with the battle's own stream so the choice is stable.
  if (!arena && !dbg.arena) {
    const roomy = lastResortArenas(core.ARENAS, size);
    if (roomy.length) { arena = roomy[core.randInt(rng, roomy.length)]; error = null; lastChance = true; }
  }
  if (arena && !lastChance && arena.slots < size) { error = debugOn() ? `Arena ${arena.id} has ${arena.slots} start slots, squad needs ${size}` : 'No battleground fits this squad.'; arena = null; }
  if (arena && !lastChance && !dbg.arena && arena.maxArmy < size) { error = debugOn() ? `Arena ${arena.id} fits ${arena.maxArmy}, squad needs ${size}` : 'No battleground fits this squad.'; arena = null; }
  const best = run.levels ? rq.player : rq.player.slice(0, size);
  return { request: { ...rq, enemy, player: best, arena: arena?.id, ...(arenaPick ? { arenaPick } : {}) }, size, arena, error, full: rq.player };
}
/** Player-facing arena name: no ROM stage names exist in the catalog, so it is the theme ('Plain (logs)', 'Lava (volcano)'). The internal map id (35_02) shows only in debug mode. */
export const arenaLabel = a => { if (!a) return 'none'; const [first, ...rest] = a.themes, nm = first ? first[0].toUpperCase() + first.slice(1) + (rest.length ? ` (${rest.join(', ')})` : '') : 'Arena'; return debugOn() ? `${nm} [${a.id}]` : nm; };
/** Player-facing matchup line: '6 v 6'. The theme / map name is shown only in debug mode (players do not need to know the generated-map theme). */
export const versusLine = (size, a) => `${size} v ${size}` + (debugOn() && a ? ` on ${arenaLabel(a)}` : '');
/** Modal 'Choose your squad': toggle units up to `size`, default the first units. cb(specs) or cb(null) on cancel. */
export function chooseSquad(plan, cb) {
  const k = S.k, sel = new Set(plan.request.player.map(u => u.uid)), ov = el('div', 'overlay'), w = el('div', 'win squad'); w.style.cssText = 'max-width:560px';
  const go = el('button', 'go', 'Fight'), row = el('div', 'row'), cnt = el('div');
  const upd = () => { cnt.replaceChildren(t(`Choose your squad  Squad ${sel.size} / ${plan.size}`, { role: 'title' })); go.disabled = sel.size !== plan.size; for (const b of row.children) { const on = sel.has(+b.dataset.uid); b.classList.toggle('cur', on); b.setAttribute('aria-pressed', on); } };
  for (const u of plan.full) { const b = el('button', 'line pick'); b.dataset.uid = u.uid; const im = el('img'); im.src = `${S.DATA}stills/stl_pokemon_b/${String((S.index[u.species]?.index ?? 1) - 1).padStart(3, '0')}.png`; im.alt = ''; im.width = im.height = 64; im.style.imageRendering = 'pixelated';   // the small unit picture (stl_pokemon_b, whole 32 x 32 at 2x) as in the opponent team preview (mapui.js teamPreview)
    b.append(el('span', 'ck'), im, t(unitName(u), { role: 'body' }), genderMark(genderOf(u)), t(`  Link ${u.link}`, { role: 'body' }));
    b.onclick = () => { sel.has(u.uid) ? sel.delete(u.uid) : sel.size < plan.size && sel.add(u.uid); upd(); }; row.append(b); }
  const c = el('button', '', 'Cancel');
  let done = false; go.onclick = () => { if (done) return; done = true; ov.remove(); cb(plan.full.filter(u => sel.has(u.uid))); }; c.onclick = () => { if (done) return; done = true; ov.remove(); cb(null); };
  w.append(cnt, el('div', '', t(versusLine(plan.size, plan.arena), { role: 'body' })), row, el('div', 'line', go, c)); ov.append(w); document.body.append(ov); upd();
}

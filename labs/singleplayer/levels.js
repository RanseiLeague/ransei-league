// LEVELS MODE helpers for the single-player UI. Design choice, not ROM: levels, XP, 4 moves, physical / special.
// The UI holds no rules: stats / XP / prompts come from core (levelStats, xpToNext, resolveMovePrompt ...). This file loads the design data, the run constructor and shared widgets.
import { el, t, tr, S, TYPE_NAMES, noteChip, typeBadges, infoChip, tagged, romMoveShown } from './main.js';
import { Tip, drawTip, STYLES } from '../skirmish/tip.js';
import { roleSpec } from '../shared/typescale.js';
const GRID_CELLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 24, 25, 26, 29];   // the 14 ROM range-table cells the Tip grid draws (labs/skirmish/tip.js)
import { typeIcon } from '../shared/typeicons.js';
import { txt } from '../shared/text.js';
import { tw } from './flow.js';
import { buildHint } from '../shared/devhost.js';
import { ensureTypeEff } from './typechart.js';
import { reportAbandon } from './telemetry.js';
import { levelsMoveData } from '../shared/movetable.js';

/** Single-player runs always use the levels rules (design choice, not ROM). The flag is passed explicitly so this works whether or not core makes Levels the default. */
/** DIFFICULTY (core/src/difficulty.ts): the three notches, their one-line descriptions (neutral wording) and the last choice, remembered per browser. Normal = today's game. */
export const DIFFICULTIES = [
  { id: 'easy', label: 'Easy', text: 'Enemy teams are often one short and a little weaker. You level slightly faster.' },
  { id: 'normal', label: 'Normal', text: 'The standard game: enemy teams match your team size and level.' },
  { id: 'hard', label: 'Hard', text: 'Enemy teams can outnumber yours, leaders field six and enemies are stronger. You level a little slower.' },
];
const DIFF_KEY = 'conquest.difficulty.v1';
export const lastDifficulty = () => { try { const v = localStorage.getItem(DIFF_KEY); return DIFFICULTIES.some(d => d.id === v) ? v : 'normal'; } catch { return 'normal'; } };
export const rememberDifficulty = id => { try { localStorage.setItem(DIFF_KEY, id); } catch { /* private mode: the choice just is not remembered */ } };
export const difficultyLabel = id => (DIFFICULTIES.find(d => d.id === (id ?? 'normal')) ?? DIFFICULTIES[1]).label;
export const newLevelsRun = (seed, difficulty = 'normal') => (reportAbandon(S.run), S.core.newRun(S.D, seed, [], { levels: true, difficulty }));   // a run still open here is reported first (abandoned / lost), opt-in only
/** A fresh random 32-bit run seed (Try again, Start without the debug seed field). */
export const randomSeed = () => (Math.random() * 0x100000000) >>> 0;
/** Design-only items (core DESIGN_SHOP_ITEMS: string ids 'link-cable', 'ice-stone'; the ROM has no such item): { id, name, note } or null for a ROM item id. */
// TMs / HMs (core store.ts, 9.21): ids 'tm70' / 'hm01' = design items too, named by their slot and move
export const tmItem = id => { const e = typeof id === 'string' ? S.core?.tmOf?.(S.D, id) : null; if (!e) return null; const m = moveInfo(e.move); return { id, name: e.slot + ' ' + m.name, price: e.price, tm: e, note: `${e.hm ? 'HM' : 'TM'}: teaches ${m.name} (${m.cat}${m.power ? ', power ' + m.power : ''}). Reusable: teaching it does not use it up. Use it from the Shop or the Team screen.` }; };
export const designItem = id => { const t = tmItem(id); if (t) return t; const d = typeof id === 'string' && Number.isNaN(Number(id)) ? S.core?.DESIGN_SHOP_ITEMS?.find(x => x.id === id) : null; return d ? { ...d, note: d.evoKind === 'cable' ? 'Lets some Pokémon evolve (Pokémon that evolve by trading). Use it from the Team screen.' : 'Lets some Pokémon evolve. Use it from the Team screen.' } : null; };
/** True while the current run uses the levels rules. */
export const lv = () => !!S.run?.levels;
const j = async u => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ': HTTP ' + r.status); return r.json(); };

/** Load the design data a levels run needs (species, learnsets, evolutions and moves from the BUILT ROM-derived _out/design / pack design/*.json; the committed data/design/{learnsets,evolutions}.json are 2-3 row schema examples, never load them) into S.D.levels. Idempotent. Throws a readable error when missing. */
export async function loadLevelsData() {
  if (S.D.levels) return S.D.levels;
  const { core } = S;
  try {
    const [sp, ls, ev, mv] = await Promise.all([j('../../_out/design/species.json'), j('../../_out/design/learnsets.json'), j('../../_out/design/evolutions.json'), j('../../_out/design/moves.json')]);
    S.D.levels = { design: core.parseDesignSpecies(sp), learnsets: core.parseLearnsets(ls), evolutions: core.parseEvolutionRules(ev), damagingMoves: core.parseDamagingMoves(mv), moveTypes: core.parseMoveTypes(mv), tms: core.parseTmShelf(ls) };   // no cfg override: core LEVELS_DEFAULTS applies (gold multiplier GOLD_MULT_DESIGN = 2x, a fixed design value; the Debug knob was removed 2026-12-21)   // damagingMoves: the starter pool excludes species with no attack at the start level (Ralts), 9.8
    core.applyGenVPrices?.(S.D.items);   // Gen V shop prices (core GENV_PRICES, design choice)
    S.designMoves = Object.fromEntries((mv.data ?? mv).map(m => [m.id, m]));
    const sh = await j('../../data/design/shapes.json').catch(() => ({ data: [] }));
    const lvData = levelsMoveData(core, S.bdata, mv, sh); S.lvMoves = lvData.moves; S.lvMoveKeys = lvData.moveKeys ?? {};   // lvMoveKeys: design slug -> MoveDef id (telemetry reports a unit's known moves as these numbers)   // the MoveDefs the Levels battle uses (Gen V type / power / accuracy on ROM moves): what every move display must show (romMoveShown)
    // WARRIORS: passive table (RunData.passives: warrior record id -> passive id, for the run-side text and the army screen) and the reworked skill texts (skill id -> our wording; unchanged skills keep the ROM text)
    const wp = await j('../../data/design/warrior_passives.json').catch(() => null), ws = await j('../../data/design/warrior_skills.json').catch(() => null);
    const ir = await j('../../data/design/items.json').catch(() => null);   // ITEM RULES: items switched off by the user never appear in a shop, reward or event
    S.D.disabledItems = ir ? core.parseItemRules(ir) : new Set();
    const tutorJson = await j('../../_out/design/tutor_pools.json').catch(() => null);   // MOVE TUTORS: the built pack file (design/tutor_pools.json); absent = no pools, a tutor node offers nothing
    if (tutorJson) S.D.tutor = core.parseTutorData(tutorJson);
    const rr = await j('../../data/design/route_rules.json').catch(() => null);   // ROUTE RULES: how the run map is built; absent = core's built-in defaults (the same rules)
    if (rr) S.D.routeRules = core.parseRouteRules(rr);
    const ld = await j('../../data/design/leaders.json').catch(() => null);   // TYPE LEADERS: a leader for every type, drawn per run seed; absent = the old fixed lineup
    if (ld) S.D.leaders = core.parseLeaders(ld);
    S.D.passives = wp ? core.parseWarriorPassives(wp, S.D.warlords) : {};
    S.skillOverlay = new Map((ws?.data ?? []).filter(r => r.rework && r.text).map(r => [r.skill, r.text]));
    S.shapes = await j('../../data/design/shapes.json').then(d => Object.fromEntries((d.data ?? d).map(s => [s.id, s.cells]))).catch(() => ({}));
    S.D.species.forEach((s, i) => { if (s.move === undefined && S.pokemonRows[i]?.move !== undefined) s.move = S.pokemonRows[i].move; if (s.mov === undefined && S.pokemonRows[i]?.mov !== undefined) s.mov = S.pokemonRows[i].mov; });   // runDataFrom does not fill the own Conquest move yet (slice C "not done")
    await ensureTypeEff(S);   // RunData.typeEff (ROM type chart): the starter coverage check and the rival's type-based starter pick need it
    return S.D.levels;
  } catch (e) { throw new Error('Levels data is missing: ' + e.message + '.' + ' ' + buildHint()); }
}

/** Level-model stats of a run unit (engine levelStats): {hp, atk, def, spa, sdf, spe}. */
// Move is NOT shown outside battles: it is set per battle from Speed (core/src/movebattle.ts); only the battle UI (Info screen) shows it.
export const statsOf = u => ({ ...S.core.levelStats(S.D.levels.design[u.species], u.level, u.bonus) });
export const STAT_ROWS = [['HP', 'hp'], ['Attack', 'atk'], ['Defense', 'def'], ['Sp. Atk', 'spa'], ['Sp. Def', 'sdf'], ['Speed', 'spe']];
export const SHORT = { Attack: 'Atk', Defense: 'Def', 'Sp. Atk': 'SpAtk', 'Sp. Def': 'SpDef', Speed: 'Speed' };   // 3 stats per row keep the cards inside 1280 x 720; the 'i' Tip has the full name
/** Plain-words Tips of the new stats (our own wording, design choice not ROM). */
/** The Speed 'i' description: ONE shared constant. Wording from the core Speed investigation. */
export const SPEED_TIP = 'Speed. In the original game Speed does not decide who moves first or how far a Pokemon walks. It works as accuracy and dodging together: a Pokemon faster than its target hits it more often, a slower one misses more often (about 1 % per 3 points of Speed difference).';
export const STAT_TIPS = {
  HP: 'Hit points. A Pokémon that runs out of HP faints.',
  Attack: 'Attack. Raises the damage of physical moves (the ones marked with the cross icon).',
  Defense: 'Defense. Lowers the damage taken from physical moves.',
  'Sp. Atk': 'Special Attack. Raises the damage of special moves (the ones marked with the ring icon).',
  'Sp. Def': 'Special Defense. Lowers the damage taken from special moves.',
  Speed: SPEED_TIP,
};
export const LEVEL_TIP = 'Level, from 1 to 100. Each level raises every stat. A Pokémon gains levels from the experience (XP) it earns in battles and may learn new moves or evolve.';
export const XP_TIP = 'Experience points. When the bar is full the Pokémon reaches the next level. Pokémon that fight win XP, and those at a lower level win more.';
export const MOVES_TIP = 'A Pokémon knows up to 4 moves. Each shows its type, its category (physical or special) and its power.';
export const levelChip = () => noteChip(LEVEL_TIP);
/** Text scale of the level-up screens (results, new-move prompt, evolution): the TYPE SCALE 'body' role (shared/typescale.js). History: 2026-11-15 these used 4-5x of the small font
 *  (rows of 44-55 px, 'comically large' on 1920 px windows, user screenshot 2026-11-23); every screen now shares one set of roles. rk() / lk() are kept as names for the layout code. */
export const rk = () => roleSpec('body').k;
export const lk = () => roleSpec('body').k;
/** Big text in the ROM small font at the level-up scale. */
export const bt = (str, o = {}) => t(str, { role: 'body', ...o });
/** Enlarge every 'i' chip under `root` to the level-up scale (the Tip hooks stay: only size and glyph change). Returns root. */
export function bigChips(root, K = lk()) {
  const d = Math.round(K * 7);
  for (const i of root.querySelectorAll('i.info')) { i.style.cssText += `;width:${d}px;height:${d}px;flex:none`; i.replaceChildren(txt('i', 'chip', { fill: '#1c2c66', halo: '#e8eef8', nowrap: true })); }
  return root;
}
export const xpChip = () => noteChip(XP_TIP);

/** The six level stats as a two-column grid with an 'i' Tip each. `deltas` (optional LevelStats of changes) adds a green '+n'. */
export function levelStatGrid(u, k, { deltas = null, small = true, cols = 3, gap = '1px 10px', full = false } = {}) {
  const st = statsOf(u), g = el('div', 'grid'); g.style.cssText = `grid-template-columns:repeat(${cols},auto);gap:${gap}`;
  for (const [n, key] of STAT_ROWS) g.append(tagged(txt(full ? n : SHORT[n] ?? n, 'label', { fill: '#9ab', nowrap: true }), txt(String(st[key]), 'body', { nowrap: true }), deltas && deltas[key] ? txt('+' + deltas[key], 'body', { fill: '#9fe89f', nowrap: true }) : null, noteChip(STAT_TIPS[n])));
  return g;
}
/** Level + XP line with the progress bar (current / to next level). */
export function xpBar(u, k) {
  const need = S.core.xpToNext(u), base = u.level ** 3, span = (u.level + 1) ** 3 - base, done = Math.max(0, Math.min(span, u.xp - base)), pct = u.level >= 100 ? 100 : Math.round(100 * done / span);
  let bar;
  if (S.gauge) { bar = S.gauge.canvas('blue', pct / 100, Math.max(1, Math.round(k))); bar.classList.add('xpbar'); bar.setAttribute('role', 'img'); }   // ROM blue gauge (24 x 3 DS px), our fill amount
  else { bar = el('div', 'xpbar'); bar.style.cssText = `width:${60 * k}px;height:${3 * k}px;background:#303030;border:${k}px solid #101830;box-sizing:content-box`; const f = el('div'); f.style.cssText = `width:${pct}%;height:100%;background:#4ad0ff`; bar.append(f); }
  bar.setAttribute('aria-label', 'XP progress');
  return el('div', 'line', txt('XP', 'label', { fill: '#9ab', nowrap: true }), bar, txt(u.level >= 100 ? 'max' : `${done} / ${span}  (${need} to go)`, 'body', { nowrap: true }), xpChip());
}

// ---- moves ----
/** Info of a move key (ROM id number, or an authored slug): {name, type (index), power, acc, cat ('physical' | 'special' | 'status'), shape (cells | null)}. Unknown keys still give a name. */
export function moveInfo(key, species = null) {
  const m = moveInfoBase(key);   // Hidden Power / Natural Gift show the holder's real type when the species is known (design choice, not ROM; core hiddenPowerType)
  const hv = m && species != null ? S.designMoves?.[key]?.side_effects?.find(e => e.kind === 'hidden_type')?.mode : null, types = hv ? S.D.species?.[species]?.types : null;
  return hv && types ? { ...m, type: hv === 'primary' ? types[0] : S.core.hiddenPowerType(types) } : m;
}
function moveInfoBase(key) {
  if (key == null) return null;
  const cfg = S.core.resolveLevelsConfig?.(S.D.levels?.cfg);
  if (typeof key === 'number') {
    const m = romMoveShown(key); if (!m) return { name: 'Move ' + key, type: 0, power: 0, acc: 0, cat: 'physical', shape: null };
    let cat = 'physical'; try { cat = m.power ? S.core.moveCategory(cfg, m) : 'status'; } catch { /* type rule fallback below */ }
    return { name: m.name, type: m.type, power: m.power ?? 0, acc: m.accuracy ?? m.acc ?? 100, cat, shape: null, rom: m };
  }
  const d = S.designMoves?.[key]; if (!d) return { name: key.replace(/-/g, ' '), type: 0, power: 0, acc: 0, cat: 'physical', shape: null };
  const rm = Number.isInteger(d.index) && typeof d.rom_move === 'string' ? romMoveShown(d.index) : null;   // a ROM move row: the row's power / type / accuracy are the ROM's, the game uses the Gen V ones
  const ty = rm ? rm.type : Math.max(0, TYPE_NAMES.indexOf(d.type[0].toUpperCase() + d.type.slice(1)));
  return { name: d.name, type: ty, power: rm ? rm.power : d.power ?? 0, acc: rm ? rm.acc : d.accuracy ?? 0, cat: d.category ?? 'physical', shape: d.shape?.kind === 'new' ? S.shapes?.[d.shape.id] ?? null : null, design: d };
}
// category icons 9x9: copied from labs/skirmish/movesuilab.js (design choice, own art: the DS game has no physical / special split); keep in sync with the 4-move battle UI (slice E2)
const ICONS = {
  physical: ['#...#...#', '.#..#..#.', '..#.#.#..', '...###...', '#########', '...###...', '..#.#.#..', '.#..#..#.', '#...#...#'],
  special: ['..#####..', '.#.....#.', '#..###..#', '#.#...#.#', '#.#.#.#.#', '#.#...#.#', '#..###..#', '.#.....#.', '..#####..'],
  status: ['..#####..', '.#######.', '#########', '.........', '#########', '.........', '#########', '.#######.', '..#####..'],
};
const CAT_COL = { physical: '#ff9a5a', special: '#7fb8ff', status: '#c8c8d0' }, CAT_NAME = { physical: 'Physical', special: 'Special', status: 'Status' };
export function catIcon(cat, k = S.k) {
  const rows = ICONS[cat] ?? ICONS.status, c = document.createElement('canvas'), sc = Math.max(1, Math.round(k / 2));   // icon = half the text scale (one rule on every screen; the old 'bigger level-up scale' branch is gone with the type scale)
   c.width = c.height = 11 * sc; c.style.cssText = 'image-rendering:pixelated;vertical-align:middle'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', CAT_NAME[cat] ?? cat);
  const x = c.getContext('2d');
  for (const [dx, dy, col] of [[-1, 0, '#101830'], [1, 0, '#101830'], [0, -1, '#101830'], [0, 1, '#101830'], [0, 0, CAT_COL[cat] ?? '#fff']]) { x.fillStyle = col; rows.forEach((r, jj) => [...r].forEach((ch, i) => { if (ch === '#') x.fillRect((i + 1 + dx) * sc, (jj + 1 + dy) * sc, sc, sc); })); }
  return c;
}
let gen5 = null, fx = null;   // Gen V facts + effect sentences, loaded on first use (design choice, not ROM: wording is ours)
const loadFx = () => gen5 ??= Promise.all([j('../../data/design/gen5_moves.json').then(d => Object.fromEntries((d.data ?? d).map(g => [g.id, g]))).catch(() => ({})), import('../design/effects_text.js').catch(() => null), import('../shared/movefx.js').catch(() => null)]).then(([g, m, mf]) => { fx = { g, describe: m?.describe, special: m?.SPECIAL, mf }; });
/** The effect lines of a Levels move (labs/shared/movefx.js effectLines: authored sentences + the dim 'Effect not implemented yet' line); [] for a ROM move (its effects are the ROM text) or a plain hit. */
export async function moveEffectLines(key, m = moveInfo(key)) {
  if (!m?.design) return [];
  await loadFx().catch(() => {});
  return fx?.mf ? fx.mf.effectLines(m.design, fx.g?.[key], { describe: fx.describe, special: fx.special }) : [];
}
/** The 'i' chip of a Levels move (key = ROM Waza number or authored slug). A move with a ROM counterpart opens the ROM move Tip (ROM text, range grid, accuracy) plus the Levels category;
 *  a new move has no ROM text: a short note with category, type, power, accuracy and, where the Gen V facts exist, our own effect sentence (labs/design/effects_text.js). */
export function moveChip(key, m = moveInfo(key)) {
  if (!m) return el('span');
  const rom = typeof key === 'number' ? key : m.design?.rom_move ? S.bdata?.moves.findIndex(w => w?.name === m.design.rom_move) : -1;
  const i = infoChip('move', rom, m.name, rom >= 0 && S.bdata?.moves[rom] ? { ...romMoveShown(rom), id: rom, cat: m.cat } : null);
  if (rom >= 0 && S.bdata?.moves[rom]) return i;
  // a move without a ROM counterpart: the SAME Tip canvas as the ROM moves (labs/skirmish/tip.js drawTip: type, category, power, accuracy, range grid, description), body = our own effect sentence
  const show = async pin => {   // mv.shape: 'rom' = a ROM range-table row, 'new' = our own cells (mask below)
    await loadFx().catch(() => {});
    const g = fx?.g?.[key], mf = fx?.mf;
    // same formatter as the Design Review Lab (labs/shared/movefx.js): the authored effects, then what Gen V has that the game still lacks
    const lines = mf ? mf.effectLines(m.design, g, { describe: fx.describe, special: fx.special }) : [];
    const body = (lines.map(l => l.text).join(' ') || 'A plain hit.').trim();   // the Tip canvas is one colour: the 'not implemented' line is dimmed in the move card / attack card
    Tip.note(i, '', { pin }); const n = [...document.querySelectorAll('.ds-tip')].pop(); if (!n || !S.tipDocks || !S.bdata?.range) return;
    const offs = S.bdata.range.offsets, cells = new Set((m.shape ?? []).map(([x, y]) => x + ',' + y)); let mask = 0;
    for (const t of GRID_CELLS) if (cells.has(offs[t].dx + ',' + offs[t].dy)) mask |= 1 << t;
    const onPlate = new Set(GRID_CELLS.map(t => offs[t].dx + ',' + offs[t].dy)), extra = (m.shape ?? []).filter(([x, y]) => !onPlate.has(x + ',' + y) && (x || y)).map(([dx, dy]) => ({ dx, dy }));   // cells the 14-cell plate has no diamond for (a 4-cell line): drawn as extra diamonds
    const c = drawTip(S.tipDocks, { ...S.bdata, shapes: { ...S.bdata.shapes, [-7]: { mask, extra } } }, 'move', m.name, body, { type: m.type, power: m.power || null, cat: m.cat, acc: m.acc || null, shape: m.design?.shape?.kind === 'rom' ? m.design.shape.id : -7 }, STYLES.c2, -1); if (!c) return;
    const w = c.width * 0.75 * Math.max(0.8, Math.min(1.6, innerHeight / 760)), h = c.height * 0.75 * Math.max(0.8, Math.min(1.6, innerHeight / 760));
    c.style.cssText = `display:block;width:${w}px;height:${h}px;image-rendering:pixelated`; n.replaceChildren(c); n.style.cssText = `position:fixed;z-index:60;padding:0;background:none;border:0;box-shadow:none;filter:drop-shadow(0 3px 8px #000a);${pin ? 'pointer-events:auto;' : ''}`;
    const r = i.getBoundingClientRect(); let x = Math.max(4, Math.min(innerWidth - w - 4, r.left)), y = r.top - 8 - h; if (y < 4) { x = r.right + 8; y = Math.max(4, Math.min(innerHeight - h - 4, r.top + r.height / 2 - h / 2)); if (x + w > innerWidth - 4) x = Math.max(4, r.left - 8 - w); }
    n.style.left = x + 'px'; n.style.top = y + 'px';
  };
  i.onpointerenter = e => { if (e.pointerType === 'mouse') show(false); }; i.onclick = e => { e.stopPropagation(); show(true); };
  return i;
}
/** Plain level-range text of a list of units: 'Level 12-14' (or 'Level 12'). */
export const levelRange = list => { const l = list.map(u => u.level ?? 1), a = Math.min(...l), b = Math.max(...l); return a === b ? 'Level ' + a : `Level ${a}-${b}`; };
/** What the move table row cannot show: the effect lines (the same lines as the Tip) and, for a new move, its range grid (labs/design/shapes.js drawShape, by import). A ROM move's range grid is in the 'i' of its table row (the ROM move Tip), so nothing is added for it.
 *  Returns a plain div (empty when there is nothing to add); the move-learn tile (moveprompt.js) puts it under the table row. */
export async function moveExtras(key, species = null) {
  const m = moveInfo(key, species), c = el('div', 'stack mextra'); if (!m) return c;
  for (const l of await moveEffectLines(key, m)) c.append(tr(l.text, 'body', { maxLines: 4, fill: l.dim ? '#8a93a6' : '#ffffff' }));
  if (m.shape) { const { drawShape } = await import('../design/shapes.js'), cv = document.createElement('canvas'); drawShape(cv, m.shape, { size: 8 }); cv.style.cssText = 'image-rendering:pixelated'; c.append(cv); }
  return c;
}
/** Move card: name, type, category, power, accuracy, effect lines and (new moves) the range grid. Used by the lessons screen; the move-learn screen uses the table row + moveExtras instead (no repeated facts). */
export async function moveCard(key, k = S.k, species = null) {
  const m = moveInfo(key, species), c = el('div', 'win card ds-static'); if (!m) return c;
  const bk = roleSpec('body').k, badge = el('span'); badge.innerHTML = typeIcon(S.DATA, m.type, bk, TYPE_NAMES[m.type]);   // `k` (legacy parameter) is ignored: the card uses the type-scale roles
  c.style.width = 'min(560px,92vw)';   // the text lines shrink to the card width
  c.append(el('div', 'line', badge, t(m.name, { role: 'heading' })), el('div', 'line', catIcon(m.cat, bk), t(CAT_NAME[m.cat] ?? m.cat, { role: 'body' })), t(`Power ${m.power || '-'}   Accuracy ${m.acc || '-'}`, { role: 'body' }), ...(await moveExtras(key, species)).childNodes);
  return c;
}
export { typeBadges };
/** A unit-like object for a species that is not in the army yet (starter / wild / reward / recruit offer): level, engine start bonus, own move + learnset moves (core freshLevelFields). */
export function previewUnit(species, level) {
  const f = S.core.freshLevelFields(S.D, species, level);
  return { species, level, xp: f.xp, moves: f.moves, bonus: [...(S.core.BONUS ?? [15, 15, 15, 15])] };
}
/** 'Level 12' short line for compact cards (rival / replace lists). */
export const levelLine = u => `Level ${u.level ?? 1}`;


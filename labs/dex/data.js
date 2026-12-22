// DEX data model: ONE loader for the Pokedex / Movedex / Items / Warriors reference. Read-only. Everything ROM-derived is fetched at runtime from the BUILT pack
// (`_out/design/*.json`, `_out/viewer/*`, `_out/data/decoded/Warlord.json`; in the player's browser the service worker serves the same URLs) plus our authored `data/design/*.json`.
// No ROM number is copied into this file. Pure data + lookups, no DOM.
import { statsAt } from '../design/stats.js';
import { buildHint } from '../shared/devhost.js';

export const ROOT = new URL('../../', import.meta.url).href;
export const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
export const STAT_ROWS = [['HP', 'hp'], ['Attack', 'atk'], ['Defense', 'def'], ['Sp. Atk', 'spa'], ['Sp. Def', 'spd'], ['Speed', 'spe']];
export const CAT_NAME = { physical: 'Physical', special: 'Special', status: 'Status' };

const j = async (u, optional = false) => { try { const r = await fetch(u, { cache: 'no-store', optional });   // optional: the loader handles a missing file (labs/shared/errorbox.js stays quiet)
     if (!r.ok) throw new Error(u.replace(ROOT, '') + ': HTTP ' + r.status); return await r.json(); } catch (e) { if (optional) return null; throw e; } };
const rows = d => (Array.isArray(d) ? d : d?.data) ?? [];
let loading = null;

/** Load once. `data` = the viewer data root (default `_out/viewer/`). Rejects with a readable message when the pack is missing. */
export function loadDex(data = ROOT + '_out/viewer/') { return loading ||= build(data).catch(e => { loading = null; throw new Error(e.message + '.' + ' ' + buildHint()); }); }

async function build(DATA) {
  const OUT = ROOT + '_out/design/', DD = ROOT + 'data/design/';
  const [sp, ls, evo, mv, mrom, idx, g5, tut, gm, shp, items, itemsAuth, wrRom, wrSk, wrPass, enemy] = await Promise.all([
    j(OUT + 'species.json'), j(OUT + 'learnsets.json'), j(OUT + 'evolutions.json'), j(OUT + 'moves.json'), j(OUT + 'moves_rom.json', true), j(DATA + 'index.json'),
    j(DD + 'gen5_moves.json', true), j(OUT + 'tutor_pools.json', true), j(DD + 'gender.json', true), j(DD + 'shapes.json', true),
    j(OUT + 'items_rom.json', true), j(DD + 'items.json', true), j(OUT + 'warriors_rom.json', true), j(DD + 'warrior_skills.json', true), j(DD + 'warrior_passives.json', true), j(DD + 'evolution_enemy_levels.json', true)]);
  const D = { DATA, effects: null, missing: [] };   // missing = optional pack files this build lacks (the Dex shows 'data missing' notes instead of failing)
  const miss = (v, name, why) => { if (v == null) D.missing.push(name + ' (' + why + ')'); return v; };
  miss(mrom, 'design/moves_rom.json', 'move shapes of the ROM; rebuild the pack'); miss(items, 'design/items_rom.json', 'ROM items; rebuild the pack'); miss(wrRom, 'design/warriors_rom.json', 'warriors; rebuild the pack');
  // ---- moves: the design rows (ROM moves + our new ones), shapes (ROM range table or our cells), Gen V facts for the shared effect formatter
  const gfacts = new Map(rows(g5).map(g => [g.id, g]));
  mrom ??= { moves: [], masks: [], offsets: [] };
  const romCells = new Map(mrom.moves.map(w => [w.range_id, w.cells]));
  const cellsFromMask = m => [...Array(30).keys()].filter(k => (m >> k) & 1).map(k => mrom.offsets[k]);
  const newShapes = new Map(rows(shp).map(s => [s.id, s]));
  D.moves = rows(mv).map(r => {
    const s = r.shape ?? {}, cells = s.kind === 'rom' ? (romCells.get(s.id) ?? (mrom.masks[s.id] != null ? cellsFromMask(mrom.masks[s.id]) : [])) : (newShapes.get(s.id)?.cells ?? []);
    const gv = gameValues(r);
    return { id: r.id, idx: r.index, name: r.name, type: gv.type, category: r.category, power: gv.power, accuracy: gv.accuracy, row: r, g: gfacts.get(r.id), cells, shapeName: s.kind === 'new' ? newShapes.get(s.id)?.name : null,
      rom: r.index != null, placeholder: r.m1 === 'placeholder', level: [], machine: [] };
  });
  D.moves.push(STRUGGLE_ENTRY);   // the game's fallback move (core stages.ts STRUGGLE_ROW): in no pack file, so the Dex adds it; tools/test_dex_rules.mjs compares it with core
  D.mv = new Map(D.moves.map(m => [m.id, m])); D.mvIdx = new Map(D.moves.filter(m => m.idx != null).map(m => [m.idx, m]));
  D.move = ref => (typeof ref === 'number' ? D.mvIdx.get(ref) : D.mv.get(ref)) ?? null;   // learnsets name a move by its id slug or by its ROM Waza index
  // ---- species
  const gen = new Map(rows(gm).map(r => [r.dex, r.gender_rate]));
  const view = new Map(idx.pokemon.map(e => [e.index - 1, e]));   // viewer entry `index` is 1-based, the species index is the Pokemon.dat record
  D.species = sp.map(s => ({ ...s, gender: s.gender_rate ?? gen.get(s.dex) ?? null, entry: view.get(s.index) ?? null, level: [], machine: [], from: [], to: [] }));
  D.sp = new Map(D.species.map(s => [s.index, s])); D.spDex = new Map(D.species.map(s => [s.dex, s]));
  const slotOf = new Map();   // move id -> TM / HM slot of the in-game shelf
  D.machines = ls.tms.map(t => { const m = D.move(t.move); if (m) slotOf.set(m.id, t.slot); return { slot: t.slot, hm: t.hm, price: t.price, move: m }; });
  for (const l of ls.data) {
    const s = D.spDex.get(l.dex); if (!s) continue;
    s.level = l.level.map(e => ({ lv: e.lv, move: D.move(e.move) })).filter(e => e.move);
    s.machine = (l.tm ?? []).map(r => D.move(r)).filter(Boolean).sort((a, b) => (slotOf.get(a.id) ?? '~').localeCompare(slotOf.get(b.id) ?? '~'));
    for (const e of s.level) e.move.level.push({ sp: s, lv: e.lv }); for (const m of s.machine) m.machine.push(s);
  }
  D.slotOf = slotOf;
  // ---- evolutions (Gen V logic): rows from / to are national dex numbers
  D.evolutions = rows(evo).map(e => ({ ...e, a: D.spDex.get(e.from), b: D.spDex.get(e.to) })).filter(e => e.a && e.b);
  for (const e of D.evolutions) { e.a.to.push(e); e.b.from.push(e); }
  const depth = s => (s.from.length ? 1 + Math.max(...s.from.map(e => depth(e.a))) : 0);
  for (const s of D.species) s.stage = depth(s);
  // ---- items: ROM items that work in a levels run, our new items, TMs / HMs
  const IGNORE = new Set(['inert', 'none', 'removed']);   // the builder only writes works / warrior / evo rows; kept as a guard
  const usedBy = new Map();   // evolution item (ROM index or design id) -> evolution rows that need it: 'who uses it'
  for (const e of D.evolutions) { const k = e.kind === 'cable' ? 'link-cable' : e.item; if (k != null && ['cable', 'stone', 'item', 'gender_stone'].includes(e.kind)) (usedBy.get(k) ?? usedBy.set(k, []).get(k)).push(e); if (e.kind === 'item' && e.item != null) (usedBy.get('link-cable') ?? usedBy.set('link-cable', []).get('link-cable')).push(e); }
  const off = new Set((itemsAuth?.rules ?? []).filter(r => r?.enabled === false && typeof r.key === 'string').map(r => r.key));   // core parseItemRules: rows { key: 'rom:N' | 'design:id' | 'tm:tm70', enabled: false }
  const avail = a => !a ? '' : a.section === 'none' ? 'Not sold anywhere in a run.' : `${a.section === 'evo' ? 'Party shop' : a.section === 'rotating' ? 'Rotating shop' : 'Shop'}${a.fromStage ? ` from Gym ${a.fromStage + 1}` : ''}${a.reward ? '; also a boss reward pick' : ''}.`;
  D.items = [
    ...(items?.rom_items ?? []).filter(i => !IGNORE.has(i.status) && !i.invalid && !off.has(i.key)).map(i => ({ key: i.key, name: i.name, cat: i.cat, price: i.price, desc: i.desc, note: i.effect, avail: avail(i.avail), uses: usedBy.get(i.index) ?? [], kind: 'item' })),
    ...rows(itemsAuth).filter(i => i.kind !== 'tm' && !off.has('design:' + i.id)).map(i => ({ key: 'd:' + i.id, avail: i.shop === 'party' ? `Sold from Gym ${(i.from_gym ?? 0) + 1} while a party Pokémon can use it.` : '', uses: usedBy.get(i.id) ?? [], name: i.name, cat: i.kind === 'cable' ? 'Evolution item' : i.kind === 'stone' ? 'Evolution stone' : i.kind, price: i.price, desc: i.desc, kind: 'item' })),
    ...D.machines.filter(t => t.move && !off.has('tm:' + t.slot.toLowerCase())).map(t => ({ key: t.slot, name: `${t.slot} ${t.move.name}`, cat: t.hm ? 'HM' : 'TM', avail: 'Rotating TM / HM shelf: a random selection of the 101 machines is on sale in every shop (core store.ts TM_ROTATION).', price: t.price, desc: `Teaches ${t.move.name} to one Pokémon. Reusable: one copy can be taught to every Pokémon that can learn it.`, kind: 'tm', move: t.move })),
  ];
  // ---- warriors: name, skill (our reworked text, else the ROM text), passive, forms
  const pas = new Map((wrRom?.passives ?? wrPass?.passives ?? []).map(p => [p.id, p])), skOver = new Map(rows(wrSk).filter(r => r.rework && r.text).map(r => [r.skill, r.text]));
  const own = new Map(rows(wrPass).map(r => [r.group, r.passive]));
  D.warriors = (wrRom?.warriors ?? []).map(w => ({ ...w, skillText: skOver.get(w.skill) ?? w.skill_rom_text ?? '', passiveInfo: pas.get(own.get(w.group) ?? w.passive) ?? null }));
  // ---- move tutors: the pack's pools; `learners` = move slug -> dex numbers
  for (const s of D.species) s.tutor = [];
  for (const pool of tut?.pools ?? []) for (const t of pool.moves ?? []) { const m = D.move(t.slug); if (!m) continue; for (const dx of tut.learners?.[t.slug] ?? []) D.spDex.get(dx)?.tutor.push({ pool: pool.name, move: m }); }
  D.enemyLevels = rows(enemy);
  return D;
}

/** Struggle as the Dex shows it. Numbers copy core `STRUGGLE_ROW` (stages.ts); tools/test_dex_rules.mjs fails if they drift. Typeless (no type icon), never misses (accuracy null = '-'), 4 orthogonal cells, NOT learnable. */
export const STRUGGLE_ENTRY = { id: 'struggle', idx: null, name: 'Struggle', type: null, typeless: true, category: 'physical', power: 50, accuracy: null, row: { id: 'struggle', name: 'Struggle', category: 'physical', power: 50 }, g: undefined,
  cells: [[0, -1], [1, 0], [0, 1], [-1, 0]], recoilMaxHp: [1, 4], contact: true, shapeName: 'the 4 cells around the user', rom: false, placeholder: false, struggle: true, level: [], machine: [],
  lines: ['Never misses', 'Typeless: no type chart, no same-type bonus', "The user takes recoil damage equal to 1/4 of its max HP when it hits", 'Contact move; hits allies in the 4 cells too'],
  avail: 'Used automatically when a Pokémon has no usable move.', notLearnable: 'Not learnable: no Pokémon learns it by level, TM, tutor or relearner, and no shop sells it.' };

/** POWER_SCALE = core LEVELS_DEFAULTS.powerScale (levels.ts): a ROM move WITHOUT a Gen V power keeps its Conquest-scale power x this. */
export const POWER_SCALE = 1.5;
/** The type / power / accuracy the LEVELS game really uses for a move row = core `withDesignMoves` (stages.ts) + `effectivePower` (levels.ts): a ROM move with Gen V facts takes the Gen V type and accuracy,
 *  and the Gen V power when it has one (else round(ROM power x POWER_SCALE)); a new move uses its own row. tools/test_dex_rules.mjs compares this with core for every move. */
export function gameValues(r) {
  const g = r.gen5, rom = Number.isInteger(r.index) && typeof r.rom_move === 'string' && !!g;
  if (!rom) return { type: r.type, power: r.category === 'status' ? 0 : Number(r.power) || 0, accuracy: Number(r.accuracy) || 100 };
  const power = r.power > 0 ? (Number(g.power) > 0 ? Number(g.power) : Math.max(1, Math.round(r.power * POWER_SCALE))) : 0;
  return { type: TYPES.includes(g.type) ? g.type : r.type, power, accuracy: Number(g.accuracy) > 0 ? Number(g.accuracy) : r.accuracy };
}

/** The six level stats of species `s` (labs/design/stats.js = core levelStats): base -> value at `level`. */
export const statsOf = (s, level, bonus = 15) => statsAt(s.base, level, bonus);

/** Plain words of one evolution row = what core does with it (evolution.ts `evolutionsAtBattleEnd` / `itemEvolutionsFor`): level and happiness fire at the end of a battle, item rows are used from the BAG
 *  (a Link Cable is an item of our shop, an `item_cable` row needs the Link Cable AND the item in the bag, nothing is "held"). `happy` = LevelsConfig.happinessEvolve (150). */
export function evoCondition(e, happy = 150) {
  const it = e.rom_item;
  switch (e.kind) {
    case 'level': return `Reach level ${e.level}`;
    case 'stone': return it ? `Evolves with ${it}` : e.item === 'ice-stone' ? 'Evolves with Ice Stone' : 'Evolves with an evolution stone';
    case 'happiness': return `Win a battle in which it levelled up, with happiness ${happy} or more` + (e.group ? ' (a random pick between the evolutions of this group)' : '');
    case 'cable': return 'Evolves with the Link Cable';
    case 'item': return it ? `Evolves with ${it}` : 'Evolves with its evolution item';
    case 'gender_stone': return `${it ? 'Evolves with ' + it : 'Evolves with its stone'} (${e.gender === 'female' ? 'female' : 'male'} only)`;
    default: return e.kind;
  }
}
/** Gender ratio of a species: eighths female, -1 / null = genderless / unknown. */
export function genderText(g) { return g == null ? 'Unknown' : g < 0 ? 'Genderless' : g === 0 ? '100% male' : g === 8 ? '100% female' : `${100 - g * 12.5}% male, ${g * 12.5}% female`; }

// Design-levels stats: 
// M1 data (moves, learnsets, evolutions, levels): see its header for the mapping rules. Pack outputs design/*.json.
// ROM-derived values come from the decoded Pokemon table of THIS build (the player's ROM); the committed authored tiers (data/design/species.json,
// no ROM data) are merged in. Output only goes to the player's pack: design/species_rom.json and design/species.json. Integer arithmetic only.
import authoredSpecies from '../../data/design/species.json' with { type: 'json' };
import gen5Moves from '../../data/design/gen5_moves.json' with { type: 'json' };
import machinesGen5 from '../../data/design/learnsets_machines_gen5.json' with { type: 'json' };
import learnsetsGen5 from '../../data/design/learnsets_gen5.json' with { type: 'json' };
import earlyMoves from '../../data/design/moves.json' with { type: 'json' };
import romMoveFx from '../../data/design/rom_move_fx.json' with { type: 'json' };
import stats5 from '../../data/design/stats_gen5.json' with { type: 'json' };
import genderRates from '../../data/design/gender.json' with { type: 'json' };
import enemyLevels from '../../data/design/evolution_enemy_levels.json' with { type: 'json' };
import evolutionsDraft from '../../data/design/evolutions_draft.json' with { type: 'json' };
import levelsAuthored from '../../data/design/levels.json' with { type: 'json' };
import warriorPassives from '../../data/design/warrior_passives.json' with { type: 'json' };
import routeRules from '../../data/design/route_rules.json' with { type: 'json' };
import leaders from '../../data/design/leaders.json' with { type: 'json' };
import itemsAuthored from '../../data/design/items.json' with { type: 'json' };
import tutorPools from '../../data/design/tutor_pools.json' with { type: 'json' };
import warriorSkills from '../../data/design/warrior_skills.json' with { type: 'json' };
import tutorFacts from '../../data/design/tutors_gen1_5.json' with { type: 'json' };
import { decodeAll } from './tables.ts';
import { messagesFromMsgDat } from './text.ts';
import { loadArm, rangeGeometry } from './rules.ts';
import { jsonBytes } from './json.ts';
import type { BuildContext, PackFile } from './types.ts';

type Rec = Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
const OFF_OTHER_PCT: Record<number, number> = { [-2]: 45, [-1]: 70, 0: 100, 1: 130, 2: 160 };
const DEF_PCT: Record<number, number> = { [-2]: 140, [-1]: 120, 0: 100, 1: 80, 2: 60 };
const pct = (b: number, p: number): number => Math.floor((b * p + 50) / 100);

export function designStats(pokemon: Rec[], authored: Rec[], genders: Rec[] = (genderRates as { data: Rec[] }).data, gen5: Rec[] = (stats5 as { data: Rec[] }).data): { rom: Rec[]; species: Rec[] } {
  const g5 = new Map<number, Rec>(gen5.map((a) => [a.dex, a.base]));
  const auth = new Map<number, Rec>(authored.map((a) => [a.dex, a]));
  const gr = new Map<number, number>(genders.map((g) => [g.dex, g.gender_rate]));
  const rom: Rec[] = [], species: Rec[] = [];
  for (const r of pokemon) {
    if (r.dummy) continue;
    const base = { hp: Math.floor((r.hp - 110) / 2), off: Math.floor((r.atk - 5) / 2), def: Math.floor((r.def - 4) / 2), spe: Math.floor((r.spd - 5) / 2) };
    const odd = ([['hp', r.hp - 110], ['atk', r.atk - 5], ['spd', r.spd - 5]] as [string, number][]).filter(([, v]) => v < 0 || v % 2).map(([k]) => k);
    rom.push({ index: r.index, dex: r.dex, name: r.name, rom: { hp: r.hp, atk: r.atk, def: r.def, spd: r.spd, mov: r.mov }, base, non_integral: odd });
    const a = auth.get(r.dex);
    const ot = a ? a.offense_tier : 0, dt = a ? a.defense_tier : 0, main = a ? a.offense_main : 'atk';
    const other = pct(base.off, OFF_OTHER_PCT[ot]);
    // 9.23 (user 2026-11-16 'Gen V in all cases'): the real Gen V base stats replace the ROM-derived ones; the ROM derivation stays only for a species without a Gen V row (and in species_rom.json)
    const g = g5.get(r.dex);
    const derived = { hp: base.hp, atk: main === 'atk' ? base.off : other, spa: main === 'spa' ? base.off : other, def: pct(base.def, DEF_PCT[dt]), spd: pct(base.def, 200 - DEF_PCT[dt]), spe: base.spe };
    species.push({
      index: r.index, dex: r.dex, name: r.name, types: r.types, mov: r.mov, legend: !!r.flag_legend, abilities: r.abilities, authored: !!a, offense_main: g ? (g.spa > g.atk ? 'spa' : 'atk') : main, stats_source: g ? 'gen5' : 'rom', ...(gr.has(r.dex) ? { gender_rate: gr.get(r.dex) } : {}),
      base: g ? { hp: g.hp, atk: g.atk, spa: g.spa, def: g.def, spd: g.spd, spe: g.spe } : derived,
    });
  }
  return { rom, species };
}

// ------------------------------------------------------------------ M1: ROM moves with design fields, learnsets, evolutions, levels
const ALIAS: Record<string, string> = { hijumpkick: 'highjumpkick', faintattack: 'feintattack' };
const norm = (n: string): string => n.toLowerCase().replace(/[^a-z0-9]/g, '');
const slugOf = (n: string): string => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// 9.22: Gen V stat-stage effects of a ROM move, from the Gen V facts row (rules shared with core)
const STAT_OK = ['atk', 'def', 'spa', 'spd', 'spe'], ACC_EVA = ['acc', 'eva'];
const ACC_EVA_EXTRA = ['defog'];
const statChanges = (g: Rec): Rec[] => (g.stat_changes as Rec[] | undefined) ?? [];
function sideStages(g: Rec): Rec[] | null {
  if (g.category === 'status' || !g.power || !['damage-lower', 'damage-raise'].includes(g.effect_category) || !statChanges(g).length) return null;
  if (g.priority || (g.flags ?? []).some((f: string) => f === 'charge' || f === 'recharge') || ['ailment', 'flinch_chance', 'drain', 'recoil', 'min_hits', 'healing', 'crit_rate'].some((k) => k in g)) return null;
  if (statChanges(g).some((c) => ![...STAT_OK, ...ACC_EVA].includes(c.stat))) return null;
  const target = g.effect_category === 'damage-lower' ? 'enemy' : 'user';
  return statChanges(g).map((c) => ({ kind: 'stat_stage', stat: c.stat, stages: c.stages, target, chance: g.stat_chance || 100 }));
}
function statMoveEffect(g: Rec): Rec | null {
  if (g.category !== 'status') return null;
  const sc = statChanges(g);
  if (!((g.effect_category === 'net-good-stats' || ACC_EVA_EXTRA.includes(g.id)) && !('ailment' in g) && sc.length === 1 && [...STAT_OK, ...ACC_EVA].includes(sc[0].stat))) return null;
  return { kind: 'stat_stage', stat: sc[0].stat, stages: sc[0].stages, target: g.target === 7 ? 'user' : 'enemy', chance: 100 };
}

export function designMoves(waza: Rec[], gen5: Rec[], early: Rec[] = [], romFx: Rec[] = []): Rec[] {
  const fxBy = new Map<string, Rec[]>(romFx.filter((r) => Array.isArray(r.side_effects) && (r.side_effects as Rec[]).length > 0).map((r) => [r.id, r.side_effects]));
  const nmBy = new Set<string>(romFx.filter((r) => (r as Rec).never_miss === true).map((r) => r.id));   // DQ-G10: Gen V recoil / drain / multi-hit of ROM moves (data/design/rom_move_fx.json)
  const g = new Map<string, Rec>(gen5.map((m) => [norm(m.id), m]));
  const rows: Rec[] = [];
  for (const w of waza) {
    if (w.dummy) continue;
    const m = g.get(ALIAS[norm(w.name)] ?? norm(w.name));
    rows.push({
      index: w.index, id: m ? m.id : slugOf(w.name), name: w.name, type: w.type_name, category: m ? m.category : (w.power === 0 ? 'status' : 'physical'),
      power: w.power, accuracy: w.accuracy, shape: { kind: 'rom', id: w.range_id }, rom_move: w.name, effects: [], drawbacks: [], adaptation: 'none',
      gen5: m ? { category: m.category, type: m.type, power: m.power, accuracy: m.accuracy } : null,
    });
    if (m) {
      const e = statMoveEffect(m), se = sideStages(m), row = rows[rows.length - 1];
      if (e) row.effect = e;
      if (se) row.side_effects = se;
      if (nmBy.has(m.id)) row.never_miss = true;   // Gen V accuracy null on a ROM move (rom_move_fx.json never_miss)
      if (fxBy.has(m.id)) row.side_effects = [...((row.side_effects as Rec[] | undefined) ?? []), ...(fxBy.get(m.id) as Rec[])];
    }
  }
  // M1 early moves: authored rows (data/design/moves.json), no ROM index; shape = the range shape of the ROM move named in shape_from_rom_move
  const rng = new Map<string, number>(waza.filter((w) => !w.dummy).map((w) => [w.name, w.range_id]));
  const g5 = new Map<string, Rec>(gen5.map((m) => [m.id, m]));
  for (const e of early) {
    const m = g5.get(e.id);
    const row: Rec = {
      index: null, id: e.id, name: e.name, type: e.type, category: e.category, power: e.power, accuracy: e.accuracy, shape: { kind: 'rom', id: rng.get(e.shape_from_rom_move) },
      shape_from_rom_move: e.shape_from_rom_move, rom_move: null, effects: [], drawbacks: [], adaptation: 'none', m1: e.m1 ?? 'early',
      gen5: m ? { category: m.category, type: m.type, power: m.power, accuracy: m.accuracy } : null,
    };
    if (e.shape && e.shape.kind === 'new' && typeof e.shape.id === 'string') row.shape = { kind: 'new', id: e.shape.id };   // 9.21: an authored shape of data/design/shapes.json instead of a ROM move's
    if (e.effect) row.effect = e.effect;
    if (e.side_effects) row.side_effects = e.side_effects;   // 9.19 secondary stat-stage effects of a damaging move
    if (e.never_miss === true) row.never_miss = true;   // Gen V accuracy null
    if (e.aoe_mode === 'split' || e.aoe_mode === 'random') row.aoe_mode = e.aoe_mode;   // 9.34 how a multi-unit shape shares the damage (default 'all' = no key)
    if (e.placeholder) row.placeholder = e.placeholder;
    rows.push(row);
  }
  return rows;
}

/** TM / HM price (9.21, user 2026-11-16 'expensive'): 6000 + 50 x Gen V power (0 for a status / variable move), HMs +2000. TUNING KNOB. */
const tmPrice = (m: Rec, hm: boolean): number => 6000 + 50 * ((m.gen5 as Rec | null)?.power ?? 0) + (hm ? 2000 : 0);

/** M1 learnsets (9.8, 9.21): the real Gen V level-up list restricted to the pool = ROM moves (key = ROM index) + early / placeholder moves (key = slug id); own ROM move = a normal move, only when Gen V gives it (9.12).
 *  TMs / HMs: every Gen V machine in the pool is a shelf entry {slot, hm, move, price}; a species learns exactly the machine moves Gen V gives it (the draft's own-type rule is off). */
export function designLearnsets(machines: Rec, moves: Rec[], gen5ls: Rec): Rec {
  const byid = new Map<string, Rec>(moves.map((m) => [m.id, m]));
  const key = (m: Rec): number | string => (m.index !== null && m.index !== undefined ? m.index : m.id);
  const cmp = (a: number | string, b: number | string): number => (typeof a === typeof b ? (a < b ? -1 : a > b ? 1 : 0) : typeof a === 'number' ? -1 : 1);
  const ls = new Map<number, Rec[]>((gen5ls.data as Rec[]).map((r) => [r.dex, r.level]));
  const out: Rec[] = [];
  for (const row of machines.data as Rec[]) {
    const dex = row.dex as number, taken = new Set<string>(), lv: Rec[] = [];
    for (const e of [...(ls.get(dex) ?? [])].sort((a, b) => a.lv - b.lv)) {
      const m = byid.get(e.move);
      if (m && !taken.has(e.move)) { lv.push({ lv: e.lv, move: key(m) }); taken.add(e.move); }
    }
    const tm = (row.machine as string[]).filter((m) => byid.has(m)).map((m) => key(byid.get(m)!)).sort(cmp);
    out.push({ dex, level: lv, tm });
  }
  return { tms: (machines.machines as Rec[]).filter((t) => byid.has(t.move)).map((t) => ({ slot: t.slot, hm: t.hm, move: key(byid.get(t.move)!), price: tmPrice(byid.get(t.move)!, t.hm) })), data: out };
}

export function designEvolutions(draft: Rec, items: Rec[], enemy: Rec[] = (enemyLevels as { data: Rec[] }).data): Rec {
  const enemyLv = new Map<string, number>(enemy.map((e) => [e.from + '>' + e.to, e.level]));
  const itemIx = new Map<string, number>(items.filter((i) => !i.dummy).map((i) => [norm(i.name), i.index]));
  const rows: Rec[] = [];
  for (const e of draft.data as Rec[]) {
    // GEN V LOGIC (user 2026-11-15): every draft row keeps its Gen V kind (level, happiness, stone, item, gender stone) or the decided 6.2 substitute (Link Cable for trade, Link Cable plus the
    // item for trade-with-item); nothing falls back to a made-up level any more. An item the ROM lacks (Ice Stone) is a string id (RunState.items keys are strings; data/design/items.json).
    const r: Rec = { from: e.from, to: e.to };
    for (const k of ['gender', 'group', 'chance']) if (k in e) r[k] = e[k];
    const k = e.kind as string, ri = e.rom_item as string | undefined;
    if (!['level', 'happiness', 'cable', 'stone', 'item', 'gender_stone'].includes(k)) throw new Error('evolutions: unknown kind ' + k);
    r.kind = k; r.m1 = 'supported';
    if (k === 'level') r.level = e.level;
    if (ri) { const ix = itemIx.get(norm(ri)); r.item = ix !== undefined ? ix : slugOf(ri); r.rom_item = ri; }
    if (k !== 'level' && enemyLv.has(e.from + '>' + e.to)) r.enemy_level = enemyLv.get(e.from + '>' + e.to);   // level from which enemies may field the evolved form
    rows.push(r);
  }
  return { data: rows };
}

export const designLevels = (levels: Rec): Rec => ({ data: { ...levels.data, xp_table: Array.from({ length: 101 }, (_, n) => n * n * n) } });

/** MOVE TUTORS (core parseTutorData): data/design/tutor_pools.json resolved against THIS build's moves. A pool move is READY when its slug is a move of the pack (`key` = the ROM index of a ROM move, else the slug id: the key
 *  of learnsets / RunUnit.moves), it is not a placeholder (plain-hit stand-in) and has no engine gap (`fx_gap`). Only ready moves are kept, a pool keeps only if it has `min_ready` of them (`dropped` lists the others, for the log). `learners` =
 *  slug -> national dex numbers of the species some Gen 1-5 game's tutor teaches it (data/design/tutors_gen1_5.json `fit`, PokeAPI facts). No ROM data besides the move keys. */
export function designTutorPools(pools: Rec, facts: Rec, moves: Rec[]): Rec {
  const byId = new Map<string, Rec>(moves.map((m) => [m.id, m])), minReady: number = pools.tutor?.min_ready ?? 4, out: Rec[] = [], dropped: Rec[] = [], learners: Record<string, number[]> = {};
  for (const p of pools.pools as Rec[]) {
    const ready: Rec[] = [];
    for (const e of p.moves as Rec[]) {
      const row = byId.get(e.move);
      if (!row || row.placeholder || e.placeholder || (e.fx_gap ?? []).length) continue;
      ready.push({ slug: e.move, key: row.index !== null && row.index !== undefined ? row.index : row.id, tier: e.tier, ...(typeof e.price === 'number' ? { price: e.price } : {}) });
    }
    if (ready.length < minReady) { dropped.push({ id: p.id, ready: ready.length }); continue; }
    out.push({ id: p.id, name: p.name, theme: p.theme, moves: ready });
    for (const m of ready) learners[m.slug] = [...((facts.fit?.[m.slug]?.tutor_learners as number[] | undefined) ?? [])].sort((a, b) => a - b);
  }
  return { price: pools.price, relearner: { price_flat: pools.relearner.price_flat }, min_ready: minReady, pools: out, learners, dropped };
}

/** design/moves_rom.json (Dex move shapes): the 30-cell offset table, the WazaRange masks and, per ROM move, its range id
 *  and the shape cells [dx, dy] facing North. ROM-derived numbers only (no names), written to the player's pack, never committed. */
export function designMovesRom(waza: Rec[], wazaRange: Rec[], offsets: number[][]): { offsets: number[][]; masks: number[]; moves: { index: number; range_id: number; cells: number[][] }[] } {
  const masks = wazaRange.map((r) => r.mask as number);
  const cells = masks.map((m) => offsets.filter((_, k) => (m >> k) & 1));
  return { offsets, masks, moves: waza.filter((w) => !w.dummy).map((w) => ({ index: w.index as number, range_id: w.range_id as number, cells: cells[w.range_id as number] })) };
}

// ------------------------------------------------------------------ Dex Items / Warriors tabs: ROM tables + ROM text -> design/items_rom.json, design/warriors_rom.json (pack only, never committed)
// The ROM-derived parts of the item review (classify: what an item does under the LEVELS rules) and of the warriors_review rows.
// The shop availability repeats core/src/store.ts itemSources (ALWAYS_FROM, evolution items, rotating Block / Grace items); builder/test/design.test.ts compares it with the Python / core output.
/** Text cleanup (strips the message control codes of the extracted text). */
export function cleanMsg(t: string): string {
  let s = t.replace('{ESC}kÊ{ESC}H', 'é').replace('{ESC}kÊ', '').replace('{ESC}H', '');
  s = s.replace(/\{ESC\}[a-z@]?\d*/g, '').replace(/\{[0-9A-Fa-f]+\}/g, ''); if (s.startsWith('"')) s = s.slice(1);
  return s.replace(/\s+/g, ' ').trim();
}
/** core store.ts ALWAYS_FROM (ROM item index -> first stage it is in every shop) and the item effect codes (items.ts IE); keep in sync (the golden test fails when they drift). */
const ALWAYS_FROM: Record<number, number> = { 0: 0, 11: 0, 12: 0, 13: 0, 14: 0, 15: 0, 1: 2, 16: 3, 2: 5, 3: 7, 4: 7 };
const STATUS_KIND: Record<number, string> = { 18: 'paralysis', 19: 'sleep', 20: 'poison', 22: 'burn', 23: 'freeze', 28: 'any status' };
export type ItemClass = { cat: string; status: 'works' | 'warrior' | 'evo' | 'inert' | 'removed' | 'none'; effect: string };
/** What one ROM item does in a levels run (a claim about core): category, status, our effect wording (numbers from the item row; no ROM text). */
export function classifyItem(i: Rec): ItemClass {
  const k = i.index as number, eff = i.cat_c as number, cb = i.cat_b as number, v = i.value as number, kd = i.kind as number, dur = i.cat_d as number;
  const c = (cat: string, status: ItemClass['status'], effect: string): ItemClass => ({ cat, status, effect });
  if (i.price === 0x1ff) return c('Dummy (invalid slot)', 'none', 'Not an item: price 0x1FF marks an invalid slot.');
  if (cb === 0) {
    if (k === 4) return c('Healing', 'works', 'Item command in battle: heals the holder to full HP and cures any status. Needs HP below max or a status.');
    if (eff === 10) return c('Healing', 'works', (v ? `Item command in battle: heals the holder by ${v} HP` : 'Item command in battle: heals the holder to full HP') + ' (needs HP below max). HP also refills between battles.');
    if (eff === 11) return c('Status cure', 'works', `Item command in battle: cures ${STATUS_KIND[kd] ?? 'a status'} on the holder (needs that status).`);
    if (eff === 18) return c('Status block', 'works', `Item command in battle: the holder cannot receive ${STATUS_KIND[kd] ?? 'a status'} for ${dur || 3} turns.`);
    if (eff === 19) return c('Terrain grace', 'works', `Item command in battle: for ${dur || 3} turns the holder heals while standing on its terrain (colour decides which). Depends on the map terrain.`);
    if (eff === 13) return c('Energy food', 'removed', 'Energy is removed in Levels.');
    if (eff === 15) return c('Link boost', 'removed', 'Link is removed in Levels.');
    return c('Battle consumable', 'inert', 'Not wired in core: the Item command stays greyed and nothing happens.');
  }
  if (cb === 1) {
    if (eff === 1 || eff === 2 || eff === 3 || kd === 3) {
      const fx = (kd === 3 ? "+10 to the warrior's Power, Wisdom and Charisma" : `+${v} warrior ${({ 1: 'Power', 2: 'Wisdom', 3: 'Charisma' } as Record<number, string>)[eff]}`) + '. Core adds it to the warlord stat that feeds the damage ratio (warlordRatio / warlordItemBonus). Only matters while warrior stats are kept (DESIGN_LEVELS D-9: warriors reduced to a skill; "extras later").';
      return c('Warrior stat gear', 'warrior', fx + (eff === 3 ? ' Charisma only affects hit chance.' : ''));
    }
    if (eff === 4) return c('HP staff', 'inert', 'Core never wired the HP percent.');
    if (eff === 5 || eff === 6) return c('Stat band', 'inert', 'Not wired in core.');
    if (eff === 14) return c('Link gear', 'removed', 'Link is removed in Levels.');
    return c('Held gear', 'inert', 'Not wired in core.');
  }
  if (cb === 2) return c('Material', 'none', 'Raw material: no use in a run.');
  if (k >= 97 && k <= 105) return c('Evolution stone', 'evo', 'Used from the army screen (Evolve with item) on a Pokémon whose evolution row names it; consumed.');
  if (k >= 93 && k <= 96) return c('Evolution item', 'evo', 'Used from the army screen on the Pokémon whose evolution row needs it (Metal Coat / Protector / Reaper Cloth together with a Link Cable); consumed.');
  if (k >= 106 && k <= 124) return c('Sellable misc', 'none', 'Only a shop / reward filler.');
  return c('Event / quest item', 'inert', 'No event uses it in a run.');
}
/** design/items_rom.json: the ROM items that work in a levels run (status works / warrior / evo): name + description from THIS build's text (message block 4, entry 94 + index), price, our category / effect words, shop availability. */
export function designItemsRom(items: Rec[], msg: string[][], evolutions: Rec[]): Rec {
  const evo = new Set<number | string>();
  for (const r of evolutions) {
    if (r.kind === 'cable') evo.add('link-cable');
    if ((r.kind === 'stone' || r.kind === 'item' || r.kind === 'gender_stone') && r.item !== undefined) evo.add(r.item);
  }
  const rows: Rec[] = [];
  for (const i of items) {
    if (i.dummy || i.price === 0x1ff) continue;
    const c = classifyItem(i), buy = i.price_gold ?? i.price * 100;
    if (!['works', 'warrior', 'evo'].includes(c.status)) continue;
    const avail = ALWAYS_FROM[i.index] !== undefined && buy > 0 ? { section: 'always', fromStage: ALWAYS_FROM[i.index], reward: true }
      : evo.has(i.index) && buy > 0 ? { section: 'evo', fromStage: 0, reward: true }
      : i.purchase && buy > 0 && (i.cat_c === 18 || i.cat_c === 19) ? { section: 'rotating', fromStage: 0, reward: true }
      : { section: 'none', fromStage: null, reward: false };
    rows.push({ key: 'rom:' + i.index, index: i.index, name: String(i.name).trim(), desc: cleanMsg(msg[4]?.[94 + i.index] ?? ''), price: buy, cat: c.cat, status: c.status, effect: c.effect, avail });
  }
  return { rom_items: rows };
}

/** design/warriors_rom.json: one row per warrior GROUP (BaseBushou group = the character; rank II / III share it): name, portrait record, skill id / name / ROM text (message block 3, entry 155 + skill id), rank skills, area / turns / effects of the skill. */
export function designWarriorsRom(base: Rec[], warlords: Rec[], saihai: Rec[], msg: string[][], skillRework: Set<number>, passives: Rec[], passiveByGroup: Map<number, string>): Rec {
  const S = new Map<number, Rec>(saihai.filter((s) => !s.dummy).map((s) => [s.index as number, s]));
  const nm = new Map<number, string>(warlords.map((w) => [w.index as number, w.name as string]));
  const groups = new Map<number, Rec[]>();
  for (const w of base) if (!w.dummy) (groups.get(w.group) ?? groups.set(w.group, []).get(w.group)!).push(w);
  const sdesc = (i: number): string => cleanMsg(msg[3]?.[155 + i] ?? '');
  const rows: Rec[] = [];
  for (const g of [...groups.keys()].sort((a, b) => a - b)) {
    const rs = groups.get(g)!.sort((a, b) => a.index - b.index), r1 = rs[0], sk = S.get(r1.saihai), sid = r1.saihai as number;
    rows.push({ group: g, name: nm.get(r1.index) ?? '?', female: !!r1.female, portrait: r1.portrait, player: g <= 1, ranks: rs.length, records: rs.map((r) => r.index),
      skill: sid, skill_name: sk ? sk.name : null, skill_rom_text: sk ? sdesc(sid) : '', rework: skillRework.has(sid), rank_skills: rs.map((r) => r.saihai),
      rank_skill_names: rs.map((r) => (S.get(r.saihai)?.name ?? null)), effects: sk ? sk.effects : [], turns: sk ? sk.turns : 0, area: sk ? sk.area : 0, passive: passiveByGroup.get(g) ?? null });
  }
  return { passives, warriors: rows };
}

export async function buildDesign(ctx: BuildContext): Promise<PackFile[]> {
  const dec = decodeAll(ctx) as Record<string, Rec[]>, arm = loadArm(ctx.rom);
  const { rom, species } = designStats(dec.Pokemon, (authoredSpecies as { data: Rec[] }).data);
  const moves = designMoves(dec.Waza, (gen5Moves as { data: Rec[] }).data, (earlyMoves as { data: Rec[] }).data.filter((e) => e.m1 === 'early' || e.m1 === 'placeholder'), (romMoveFx as { data: Rec[] }).data);
  const files: [string, unknown][] = [
    ['species_rom', rom], ['species', species], ['moves', moves],
    ['moves_rom', designMovesRom(dec.Waza, dec.WazaRange, rangeGeometry(arm.overlays.get(2)!.bytes, arm.overlays.get(2)!.ram).offsets as number[][])],   // Dex move shapes (ROM range table); pack only
    ['learnsets', designLearnsets(machinesGen5 as Rec, moves, learnsetsGen5 as Rec)],
    ['evolutions', designEvolutions(evolutionsDraft as Rec, dec.Item)], ['levels', designLevels(levelsAuthored as Rec)],
    ['items', itemsAuthored],   // authored item rules: `rules` rows { key, enabled: false } -> core parseItemRules; no ROM data
    ['tutor_pools', designTutorPools(tutorPools as Rec, tutorFacts as Rec, moves)],   // MOVE TUTORS: pools resolved to this build's move keys + learner dex lists; no ROM data besides the keys
    ['route_rules', routeRules],   // ROUTE RULES: authored map-generation rules, read by core parseRouteRules; no ROM data
    ['leaders', leaders],   // TYPE LEADERS: authored ids only (type -> warlord, coverage types, signature moves), read by core parseLeaders; no ROM data
    ['warrior_passives', warriorPassives],   // authored ids only (group -> passive), read by core parseWarriorPassives; no ROM data
  ];
  const evolutions = designEvolutions(evolutionsDraft as Rec, dec.Item), msg = messagesFromMsgDat(ctx.get('data/MSG.DAT'));
  files.push(['items_rom', designItemsRom(dec.Item, msg, evolutions.data as Rec[])]);   // Dex Items tab (names / descriptions from this build's text); pack only
  files.push(['warriors_rom', designWarriorsRom(dec.BaseBushou, dec.Warlord, dec.Saihai, msg, new Set((warriorSkills as { data: Rec[] }).data.filter((r) => r.rework && typeof r.skill === 'number').map((r) => r.skill as number)),
    (warriorPassives as { passives: Rec[] }).passives, new Map((warriorPassives as { data: Rec[] }).data.map((r) => [r.group as number, r.passive as string])))]);   // Dex Warriors tab; pack only
  return files.map(([n, v]) => ({ path: `design/${n}.json`, bytes: jsonBytes(v) }));
}

// Adapter: decoded ROM tables + rule tables -> GameData.
// Takes the parsed JSON as arguments. No game data lives in this file; the only invented content is
// Nothing: range shapes come from WazaRange.dat + rules.rangeGeometry.
import { warlordStat } from './stats.ts';
import type { GameData, MoveDef, WarlordDef, RangeGeometry, SaihaiDef, ShapeDef, SpeciesDef, TerrainDef, TokuseiDef } from './types.ts';
import type { GimmicksJsonLike, GimmickExclusionsJson } from './adapters.ts';
import { gimmickDataFrom } from './adapters.ts';

// ---- input shapes (only the fields we read) ----
export interface DecodedTables {
  Pokemon: { index: number; name: string; hp: number; atk: number; def: number; spd: number; type1: number; type2: number;
    move: number; mov: number; ability1: number; ability2: number; ability3: number }[];
  Waza: { index: number; name: string; type: number; power: number; accuracy: number; range: number;
    f1c_unk26?: number; effect_a_id?: number; effect_a_chance?: number; effect_b_id?: number; effect_b_chance?: number;
    effect_b_id2?: number; effect_b_chance2?: number; f1c_effect_a_id?: number; f1c_effect_a_chance?: number;
    /** Waza byte 0x0F bits 0..4 (landing cell index) and word 0x1C bits 30..31 (who moves) */
    land?: number; movement?: number }[];
  /** WazaRange.json: one bit mask per range shape id. */
  WazaRange: { index: number; mask: number }[];
  /** Tokusei.json: `param` and the 10-bit word `trigger | (w10_b & 1) << 9` holding the two 5-bit stage kinds. Optional. */
  Tokusei?: { index: number; param: number; trigger: number; w10_b: number }[];
  /** Gimmicks.json and gimmick_exclusions.json. Optional: omitted = static objects. */
  Gimmicks?: GimmicksJsonLike;
  GimmickExclusions?: GimmickExclusionsJson;
  /** Warlord.json: one row per BaseBushou rank record in index order (ids 0..251); `saihai` = Warrior Skill id (null / 73 = none).
   * Optional: omitted = the single "None" placeholder entry (units then play warlord-less). Power / Wisdom / Charisma are the record's base values
   * (no trained increment, no item: warlordStat(base, 0, 0)); the held item is not part of BaseBushou (it lives on the warlord instance), so none is set. */
  Warlords?: { index: number; name: string; power: number; wisdom: number; charisma: number; saihai?: number | null; female?: boolean }[];
  /** Saihai.json: 73 Warrior Skill records in index order. Slot k = (effect1, param), (effect2, effect2_arg),
   * (effect3, w18_a); 64 = empty slot; `target` = turns, `area` = target area. Optional: omitted = skills are off. */
  /** Item.json: `price` 0x1FF = no item, `rank`, `holdable`. Optional: omitted = no treasure items. */
  Item?: { index: number; price: number; rank: number; holdable: number; purchase?: number; dropFlag?: number; cat_b?: number; cat_c?: number; cat_d?: number; value?: number; kind?: number }[];
  /** Map.json: `treasure` = the 10 item ids of bytes 0x0C..0x15. Optional. */
  Map?: { index: number; map: number; variant: number; treasure: number[]; winA?: number; winB?: number }[];
  Saihai?: { index: number; name: string; param: number; effect1: number; effect2: number; effect2_arg: number; effect3: number; w18_a: number;
    target: number; area: number }[];
}
export interface RulesJson {
  typeChart: { n: number; code: number[][]; dualCombine: number[][]; codeMult: number[] };
  terrainAffinity: number[][];
  accuracyStage: { num: number[]; den: number[] };
  statStage: { normal: number[][]; doubled?: number[][] };
  flankTables: Record<string, number[]>;
  /** Tools/rules_range.py */
  multiStrike?: { denominator: number[]; denominatorAbility46: number[]; thresholdAbility46: number[] };
  rangeGeometry: { offsets: number[][]; seedCounts: number[]; seedRows: number[][]; heightLimit: number; alwaysAllowedMoves: number[] };
}

// ---- data hooks (edit here as the game gets decoded) ----
/** Terrain ids nobody may enter. 26 is the map border. Everything else is passable for now. */
export const BLOCKING_TERRAIN_IDS: number[] = [26];
const TERRAIN_SLOTS = 256;
/** Ability ids that grant the "jump" step limit (4.0 instead of 2.0). Unknown which id this is: none for now. */
export const JUMPER_ABILITY_IDS: number[] = [];
const NO_ABILITY = 511;
const NO_EFFECT = 64;
const NO_SAIHAI = 73;

export interface DataOptions {
  /** Pokemon.index values in the order the caller wants species ids (id = position). Default: all rows in order. */
  speciesIndices?: number[];
}

/** Tokusei records -> TokuseiDef: kinds are bits 0..4 and 5..9 of the word at +0x10. */
function tokuseiFrom(rows: NonNullable<DecodedTables['Tokusei']>): TokuseiDef[] {
  return rows.map((r, i) => {
    const w = r.trigger | ((r.w10_b & 1) << 9);
    return { id: i, param: r.param, kinds: [w & 31, (w >> 5) & 31] as [number, number] };
  });
}

/** Saihai rows -> SaihaiDef (id = row position). Empty slots (64) are dropped, the others keep slot order. */
function saihaiFrom(rows: NonNullable<DecodedTables['Saihai']>): SaihaiDef[] {
  return rows.map((r, i) => {
    if (r.index !== i) throw new Error('dataFromTables: Saihai rows must be in index order');
    const effects = ([[r.effect1, r.param], [r.effect2, r.effect2_arg], [r.effect3, r.w18_a]] as [number, number][])
      .filter(([id]) => id !== NO_EFFECT).map(([id, arg]) => ({ id, arg }));
    return { id: i, name: r.name, effects, turns: r.target, area: r.area };
  });
}

/** Warlord rows -> WarlordDef (id = row position = BaseBushou id). Stats through warlordStat (cap 100); skill = Saihai id, -1 when the record has none. */
function warlordsFrom(rows: NonNullable<DecodedTables['Warlords']>): WarlordDef[] {
  return rows.map((r, i) => {
    if (r.index !== i) throw new Error('dataFromTables: Warlords rows must be in index order');
    return { id: i, name: r.name, skill: r.saihai === null || r.saihai === undefined || r.saihai === NO_SAIHAI ? -1 : r.saihai,
      ...(r.female ? { female: true } : {}), power: warlordStat(r.power, 0, 0), wisdom: warlordStat(r.wisdom, 0, 0), charisma: warlordStat(r.charisma, 0, 0) };
  });
}

export function dataFromTables(tables: DecodedTables, rules: RulesJson, opts: DataOptions = {}): GameData {
  const terrains: TerrainDef[] = [];
  for (let i = 0; i < TERRAIN_SLOTS; i++) {
    terrains.push({ id: i, name: i === 26 ? 'border' : 'terrain ' + i, blocks: BLOCKING_TERRAIN_IDS.indexOf(i) >= 0, water: false });
  }

  const byIndex = new Map(tables.Pokemon.map((p) => [p.index, p]));
  const order = opts.speciesIndices || tables.Pokemon.map((p) => p.index);
  const species: SpeciesDef[] = order.map((idx, id) => {
    const p = byIndex.get(idx);
    if (!p) throw new Error('dataFromTables: no Pokemon row with index ' + idx);
    const types = [p.type1];
    if (p.type2 !== 31 && p.type2 !== p.type1) types.push(p.type2);
    const abilities = [p.ability1, p.ability2, p.ability3].filter((a) => a !== NO_ABILITY);
    return {
      id, name: p.name, hp: p.hp, atk: p.atk, def: p.def, spd: p.spd, types, mov: p.mov,
      jumper: abilities.some((a) => JUMPER_ABILITY_IDS.indexOf(a) >= 0),
      move: p.move, ability: abilities.length ? abilities[0] : -1, abilities, canSwim: false,
    };
  });

  const shapes: ShapeDef[] = tables.WazaRange.map((r, i) => {
    if (r.index !== i) throw new Error('dataFromTables: WazaRange rows must be in index order');
    return { id: i, mask: r.mask >>> 0 };
  });
  const rg = rules.rangeGeometry;
  const range: RangeGeometry = { offsets: rg.offsets.map((o) => ({ dx: o[0], dy: o[1] })), seedCounts: rg.seedCounts.slice(),
    seedRows: rg.seedRows.map((r) => r.slice()), heightLimit: rg.heightLimit, alwaysAllowedMoves: rg.alwaysAllowedMoves.slice() };

  const moves: MoveDef[] = tables.Waza.map((w, i) => {
    if (w.index !== i) throw new Error('dataFromTables: Waza rows must be in index order');
    const effects: { id: number; chance: number }[] = [];
    const add = (id: number | undefined, chance: number | undefined): void => {
      if (id !== undefined && id !== NO_EFFECT) effects.push({ id, chance: chance || 0 });
    };
    // The game's slot order (slot 0 = effect_b, word 0x10; slot 1 = effect_a, word 0x18) [E]; effect_b_id2 is the Link-100 copy: effectsLink
    add(w.effect_b_id, w.effect_b_chance); add(w.effect_a_id, w.effect_a_chance);
    // The Link-100 set: slot 0 = effect_b_id2, slot 1 = f1c_effect_a (own chances).
    const link: { id: number; chance: number }[] = [];
    if (w.effect_b_id2 !== undefined && w.effect_b_id2 !== NO_EFFECT) link.push({ id: w.effect_b_id2, chance: w.effect_b_chance2 || 0 });
    if (w.f1c_effect_a_id !== undefined && w.f1c_effect_a_id !== NO_EFFECT) link.push({ id: w.f1c_effect_a_id, chance: w.f1c_effect_a_chance || 0 });
    const slot = (id: number | undefined, chance: number | undefined): { id: number; chance: number } => ({ id: id === undefined ? NO_EFFECT : id, chance: chance || 0 });
    const slots = [slot(w.effect_b_id, w.effect_b_chance), slot(w.effect_a_id, w.effect_a_chance)];
    const slotsLink = w.f1c_effect_a_id !== undefined ? [slot(w.effect_b_id2, w.effect_b_chance2), slot(w.f1c_effect_a_id, w.f1c_effect_a_chance)] : slots;
    return { id: i, name: w.name, type: w.type, power: w.power, acc: w.accuracy, shape: w.range,
      category: w.f1c_unk26 || 0, rangeId: w.range, effects, ...(w.f1c_effect_a_id !== undefined ? { effectsLink: link } : {}),
      multiStrike: w.power > 0, slots, slotsLink, ...(w.movement !== undefined ? { movement: w.movement, land: w.land || 0 } : {}) };
  });

  const rc = rules.typeChart;
  const stage = rules.statStage.normal;
  const dbl = rules.statStage.doubled;
  const flankKeys = Object.keys(rules.flankTables).sort((a, b) => parseInt(a, 16) - parseInt(b, 16));
  return {
    realMovement: true,
    ...(tables.Tokusei ? { tokusei: tokuseiFrom(tables.Tokusei) } : {}),
    ...(tables.Gimmicks ? { gimmicks: gimmickDataFrom(tables.Gimmicks, tables.GimmickExclusions) } : {}),
    terrains, species, moves, shapes, range,
    warlords: tables.Warlords ? warlordsFrom(tables.Warlords) : [{ id: 0, name: 'None', skill: -1 }],
    ...(tables.Saihai ? { saihai: saihaiFrom(tables.Saihai) } : {}),
    ...(tables.Item ? { items: tables.Item.map((r) => ({ valid: r.price !== 0x1ff, rank: r.rank, holdable: r.holdable === 1,
      ...(r.purchase !== undefined ? { purchase: r.purchase, dropFlag: r.dropFlag === 1 } : {}),
      ...(r.cat_c !== undefined ? { category: r.cat_b, effect: r.cat_c, duration: r.cat_d, value: r.value, kind: r.kind } : {}) })) } : {}),
    ...(tables.Map ? { battleConfigs: tables.Map.map((r) => ({ map: r.map, variant: r.variant, treasure: r.treasure.slice(),
      ...(r.winA !== undefined ? { winA: r.winA, winB: r.winB } : {}) })) } : {}),
    typeChart: { n: rc.n, code: ([] as number[]).concat(...rc.code), dualCombine: ([] as number[]).concat(...rc.dualCombine),
      codeMult: rc.codeMult.slice() },
    tables: {
      terrainAffinity: rules.terrainAffinity.map((r) => r.slice()),
      accuracyStage: { num: rules.accuracyStage.num.slice(), den: rules.accuracyStage.den.slice() },
      statStage: { num: stage.map((p) => p[0]), den: stage.map((p) => p[1]) },
      ...(dbl ? { statStageDoubled: { num: dbl.map((p) => p[0]), den: dbl.map((p) => p[1]) } } : {}),
      flankTables: flankKeys.map((k) => rules.flankTables[k].slice()),
      ...(rules.multiStrike ? { multiStrike: { denominator: rules.multiStrike.denominator.slice(), denominatorSimple: rules.multiStrike.denominatorAbility46.slice(),
        thresholdSimple: rules.multiStrike.thresholdAbility46.slice() } } : {}),
    },
  };
}

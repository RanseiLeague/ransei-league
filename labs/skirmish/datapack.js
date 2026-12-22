// Data pack for the skirmish lab.
//
// Builds the core's GameData from, in order of preference:
//   1. REAL decoded tables: _out/data/decoded/Pokemon.json + Waza.json + _out/data/rules.json, converted by the
//      core adapter dataFromTables()  -> `placeholder: false` (still partial: warlord items)
//   2. deterministic PLACEHOLDER content generated from each Pokemon's index  -> `placeholder: true`
// Nothing here is a real game value: names come from _out/viewer/index.json at runtime, every number in the
// placeholder branch is invented. Species id == position in index.pokemon.

const TERRAIN_SLOTS = 256;
// Type id -> display name (the standard type order; 31 = none is never shown).
const REAL_TYPE_NAMES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying',
  'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
const BORDER_TERRAIN = 26;          // impassable border (placeholder branch only; real data sets this in the core adapter)

// ---- invented placeholder content ---------------------------------------------------------
const TYPE_NAMES = ['Blaze', 'Tide', 'Grove', 'Gale'];
// code[atk*4+def]: 0 neutral, 2 half, 3 double. Blaze > Grove > Tide > Blaze; Gale is neutral except vs itself.
const TYPE_CODE = [
  0, 2, 3, 0,
  3, 0, 2, 0,
  2, 3, 0, 0,
  0, 0, 0, 2,
];
// Shapes are listed for an attacker facing North (0,-1), nearest first.
// PLACEHOLDER range geometry (invented, only for the no-ROM fallback): a tiny cell table and shapes as bit masks over it.
const PH_RANGE = {
  offsets: [{ dx: 0, dy: 0 }, { dx: 0, dy: -1 }, { dx: 1, dy: -1 }, { dx: 1, dy: 0 }, { dx: 1, dy: 1 }, { dx: 0, dy: 1 },
    { dx: -1, dy: 1 }, { dx: -1, dy: 0 }, { dx: -1, dy: -1 }, { dx: 0, dy: -2 }],
  seedCounts: [2, 1, 1, 1], seedRows: [[0, 1, 9, 0], [0, 3, 0, 0], [0, 5, 0, 0], [0, 7, 0, 0]], heightLimit: 3, alwaysAllowedMoves: [],
};
const SHAPES = [
  { name: 'Strike', mask: 1 << 1, power: 30, acc: 100 },                                       // melee, 1 tile
  { name: 'Lunge', mask: (1 << 1) | (1 << 9), power: 38, acc: 95 },                            // line 2
  { name: 'Sweep', mask: (1 << 1) | (1 << 2) | (1 << 8), power: 33, acc: 90 },                 // arc
  { name: 'Shot', mask: 1 << 9, power: 42, acc: 90 },                                          // distance 2
  { name: 'Burst', mask: (1 << 1) | (1 << 3) | (1 << 5) | (1 << 7), power: 30, acc: 100 },     // around the user
];

function hash32(n, salt = 0) {          // small deterministic integer hash
  let h = (Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca6b)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0; h ^= h >>> 15;
  return h >>> 0;
}
const spread = (idx, salt, lo, hi) => lo + (hash32(idx, salt) % (hi - lo + 1));

function buildCommon() {
  const terrains = [];
  for (let i = 0; i < TERRAIN_SLOTS; i++) {
    terrains.push({ id: i, name: i === BORDER_TERRAIN ? 'border' : `terrain ${i}`, blocks: i === BORDER_TERRAIN, water: false });
  }
  const shapes = SHAPES.map((s, i) => ({ id: i, mask: s.mask }));
  const moves = [];     // id = shape * nTypes + type
  SHAPES.forEach((s, si) => TYPE_NAMES.forEach((tn, ti) =>
    moves.push({ id: si * TYPE_NAMES.length + ti, name: `${tn} ${s.name}`, type: ti, power: s.power, acc: s.acc, shape: si })));
  const neutral9 = { num: [1, 1, 1, 1, 1, 1, 1, 1, 1], den: [1, 1, 1, 1, 1, 1, 1, 1, 1] };
  return { terrains, shapes, range: PH_RANGE, moves, warlords: [{ id: 0, name: 'Placeholder', skill: 0 }],
    typeChart: { n: TYPE_NAMES.length, code: TYPE_CODE.slice(),
      dualCombine: [0, 1, 2, 3, 1, 1, 1, 1, 2, 1, 6, 0, 3, 1, 0, 4], codeMult: [1, 0, 0.5, 2, 4, 0, 0.25] },
    tables: { terrainAffinity: TYPE_NAMES.map(() => new Array(28).fill(0)), accuracyStage: neutral9, statStage: neutral9,
      flankTables: [0, 1, 2, 3].map(() => new Array(16).fill(0)) } };
}

function placeholderSpecies(pokemon) {
  return pokemon.map((p, id) => {
    const k = p.index;
    const t0 = hash32(k, 1) % TYPE_NAMES.length;
    const types = (hash32(k, 2) % 4 === 0) ? [t0, (t0 + 1 + (hash32(k, 3) % (TYPE_NAMES.length - 1))) % TYPE_NAMES.length] : [t0];
    const shape = hash32(k, 4) % SHAPES.length;
    return { id, name: p.name, hp: spread(k, 5, 100, 180), atk: spread(k, 6, 40, 90), def: spread(k, 7, 40, 90),
      spd: spread(k, 8, 20, 80), types, mov: 3 + (hash32(k, 9) & 1), jumper: false,
      move: shape * TYPE_NAMES.length + t0, ability: -1, canSwim: false };
  });
}

async function tryJson(url) {
  try { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) return null; return await r.json(); }
  catch { return null; }
}

/**
 * @param core the loaded core module (needs core.dataFromTables)
 * @param pokemon index.pokemon (each has .index = PAC index = Pokemon.json record + 1, and .name)
 * @returns {{data: object, placeholder: boolean, source: string, missing: string[]}}
 */
export async function loadDataPack(core, pokemon, decodedRoot = '../../_out/data/decoded/', rulesUrl = '../../_out/data/rules.json', dataRoot = '../../_out/data/') {
  const files = { 'Pokemon.json': decodedRoot + 'Pokemon.json', 'Waza.json': decodedRoot + 'Waza.json', 'WazaRange.json': decodedRoot + 'WazaRange.json', 'rules.json': rulesUrl };
  // optional tables: without them the matching rules stay off and the battle plays on (abilities: stage engine; gimmicks: static map)
  const optional = { 'Tokusei.json': decodedRoot + 'Tokusei.json', 'Warlord.json': decodedRoot + 'Warlord.json', 'Saihai.json': decodedRoot + 'Saihai.json', 'Item.json': decodedRoot + 'Item.json', 'Map.json': decodedRoot + 'Map.json', 'gimmicks.json': dataRoot + 'gimmicks.json', 'gimmick_exclusions.json': dataRoot + 'gimmick_exclusions.json' };
  const got = {};
  await Promise.all(Object.entries({ ...files, ...optional }).map(async ([k, url]) => { got[k] = await tryJson(url); }));
  const missing = Object.keys(files).filter(k => !got[k]);
  const absent = Object.keys(optional).filter(k => !got[k]);
  for (const k of absent) console.info(`[datapack] optional table ${k} not found: ${k === 'Tokusei.json' ? 'the ability stage engine stays off' : k === 'Warlord.json' ? 'units play without warlords' : k === 'Saihai.json' ? 'Warrior Skills stay off' : k === 'Item.json' || k === 'Map.json' ? 'treasure gives nothing' : 'gimmick objects stay off'}` +
    ' (build the data pack from your ROM).');
  if (!missing.length) {
    try {
      const gimmicks = got['gimmicks.json'] || null;   // exclusions are optional on their own
      const data = core.dataFromTables({ Pokemon: got['Pokemon.json'], Waza: got['Waza.json'], WazaRange: got['WazaRange.json'],
        ...(got['Tokusei.json'] ? { Tokusei: got['Tokusei.json'] } : {}),
        ...(got['Warlord.json'] ? { Warlords: got['Warlord.json'] } : {}),
        ...(got['Saihai.json'] ? { Saihai: got['Saihai.json'] } : {}),
        ...(got['Item.json'] && got['Map.json'] ? { Item: got['Item.json'], Map: got['Map.json'] } : {}),   // treasure: holes, boxes, gimmick 47
        ...(gimmicks ? { Gimmicks: gimmicks, ...(got['gimmick_exclusions.json'] ? { GimmickExclusions: got['gimmick_exclusions.json'] } : {}) } : {}) }, got['rules.json'],
        // viewer index = PAC index; the Pokemon.dat record is index - 1
        { speciesIndices: pokemon.map(p => p.index - 1) });
      const off = data.species.filter((s, i) => s.name !== pokemon[i].name).length;
      if (off) console.warn(`[datapack] ${off} species names differ between Pokemon.json and the viewer index; stats may be misaligned`);
      console.info('[datapack] using real decoded data: Pokemon.json, Waza.json, rules.json');
      return { data, typeNames: REAL_TYPE_NAMES, placeholder: false, gimmicks, tokusei: !!got['Tokusei.json'], warlordRows: got['Warlord.json'] || null, mapRows: got['Map.json'] || null, itemNames: got['Item.json'] ? got['Item.json'].map(r => r.name) : null,
        source: 'decoded Pokemon.json + Waza.json + WazaRange.json + Tokusei.json + Warlord.json + Saihai.json + rules.json (warlord items and trained stat increments are not modelled)', missing };
    } catch (e) {
      console.error('[datapack] real tables found but could not be converted; falling back to placeholders:', e);
      missing.push('(conversion failed: ' + e.message + ')');
    }
  } else console.info('[datapack] missing ' + missing.join(', ') + ' (looked in ' + decodedRoot + ' and ' + rulesUrl +
    '); using placeholder stats. Build the data pack from your ROM.');
  return { data: { ...buildCommon(), species: placeholderSpecies(pokemon) }, typeNames: TYPE_NAMES, placeholder: true,
    source: 'placeholder (generated from Pokemon index)', missing };
}

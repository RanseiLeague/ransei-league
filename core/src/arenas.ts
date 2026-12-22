// Single-player arena RECOMMENDATION: which Skirmish battle map suits which battle. The user edits this table; the lab reads it later.
// Facts (size, playable cells, start slots per army, start distance) are measured from the player's own map data by a local measuring script (metadata only, no map content); themes, `use`
// And `gym` types (Pokemon.dat type ids: 0 Normal 1 Fire 2 Water 3 Electric 4 Grass 5 Ice 6 Fighting 7 Poison 8 Ground 9 Flying 10 Psychic 11 Bug 12 Rock 13 Ghost 14 Dragon 15 Dark 16 Steel)
// Are our [G] proposal. `maxArmy` = the largest army per side that fits: >= 14 playable cells per army member and the two armies' start cells >= 5 apart.
export type ArenaUse = 'trainer' | 'wild' | 'gym' | 'elite' | 'champion';
/** Per-map facts for the REAL / DEBUG classification: terrain cells (lava id 1, water 2, ice 5), gimmick objects (`real` = not the 'dummy' ids, `fire` = gimmick / Volcano), start slots (-1 = no grid exported), Map.dat record. */
export interface MapStats { id: string; w: number; h: number; lava: number; water: number; ice: number; objects: number; real: number; fire: number; starts: number; ref: boolean }
export interface Arena { id: string; w: number; h: number; playable: number; slots: number; maxArmy: number; minDist: number; themes: string[]; special: boolean; use: ArenaUse[]; gym: number[] }
export const ARENAS: readonly Arena[] = [
  { id: '00_00', w: 9, h: 9, playable: 81, slots: 6, maxArmy: 5, minDist: 6, themes: ['plain', 'logs'], special: false, use: ['trainer', 'wild'], gym: [] },
  { id: '01_00', w: 14, h: 14, playable: 144, slots: 6, maxArmy: 6, minDist: 8, themes: ['lava', 'volcano'], special: true, use: ['gym'], gym: [1] },
  { id: '02_00', w: 9, h: 13, playable: 117, slots: 6, maxArmy: 6, minDist: 10, themes: ['water', 'flood gates'], special: true, use: ['gym'], gym: [2] },
  { id: '03_00', w: 9, h: 13, playable: 108, slots: 6, maxArmy: 6, minDist: 10, themes: ['electric floors'], special: true, use: ['gym'], gym: [3] },
  { id: '03_01', w: 9, h: 13, playable: 108, slots: 6, maxArmy: 6, minDist: 10, themes: ['electric floors'], special: true, use: ['gym'], gym: [3] },
  { id: '04_00', w: 12, h: 12, playable: 104, slots: 6, maxArmy: 6, minDist: 12, themes: ['grass', 'traps'], special: true, use: ['gym'], gym: [4] },
  { id: '05_00', w: 12, h: 16, playable: 192, slots: 6, maxArmy: 6, minDist: 12, themes: ['ice', 'icicles'], special: true, use: ['gym'], gym: [5] },
  { id: '06_00', w: 16, h: 16, playable: 172, slots: 6, maxArmy: 6, minDist: 11, themes: ['fight ring'], special: true, use: ['gym'], gym: [6] },
  { id: '07_00', w: 16, h: 16, playable: 206, slots: 6, maxArmy: 6, minDist: 15, themes: ['secret passages'], special: true, use: ['gym', 'elite'], gym: [7] },
  { id: '08_00', w: 14, h: 14, playable: 144, slots: 6, maxArmy: 6, minDist: 13, themes: ['desert', 'lifts'], special: true, use: ['gym'], gym: [8] },
  { id: '08_01', w: 12, h: 12, playable: 144, slots: 6, maxArmy: 6, minDist: 13, themes: ['desert', 'lifts'], special: true, use: ['gym'], gym: [8] },
  { id: '09_00', w: 16, h: 16, playable: 156, slots: 6, maxArmy: 6, minDist: 12, themes: ['grass', 'jump ramps', 'bridges'], special: true, use: ['gym', 'elite'], gym: [9] },
  { id: '10_00', w: 16, h: 16, playable: 86, slots: 6, maxArmy: 6, minDist: 10, themes: ['warps', 'cubes'], special: true, use: ['gym'], gym: [10] },
  { id: '11_00', w: 11, h: 13, playable: 105, slots: 6, maxArmy: 6, minDist: 8, themes: ['grass', 'ball game'], special: true, use: ['gym'], gym: [11] },
  { id: '11_01', w: 11, h: 13, playable: 107, slots: 6, maxArmy: 6, minDist: 12, themes: ['grass', 'ball game'], special: true, use: ['gym'], gym: [11] },
  { id: '12_00', w: 16, h: 9, playable: 131, slots: 6, maxArmy: 6, minDist: 7, themes: ['rock', 'stone doors'], special: true, use: ['gym'], gym: [12] },
  { id: '13_00', w: 16, h: 16, playable: 209, slots: 6, maxArmy: 6, minDist: 10, themes: ['statues', 'fireballs'], special: true, use: ['gym', 'elite'], gym: [13] },
  { id: '14_00', w: 16, h: 16, playable: 116, slots: 6, maxArmy: 6, minDist: 11, themes: ['elemental nodes'], special: true, use: ['gym', 'elite', 'champion'], gym: [14] },
  { id: '15_00', w: 16, h: 12, playable: 113, slots: 6, maxArmy: 6, minDist: 9, themes: ['roulette', 'treasure'], special: true, use: ['gym'], gym: [15] },
  { id: '15_01', w: 16, h: 12, playable: 114, slots: 6, maxArmy: 6, minDist: 9, themes: ['treasure'], special: true, use: ['gym'], gym: [15] },
  { id: '16_00', w: 16, h: 16, playable: 152, slots: 6, maxArmy: 6, minDist: 9, themes: ['machinery'], special: true, use: ['gym', 'elite'], gym: [16] },
  { id: '30_00', w: 15, h: 15, playable: 153, slots: 6, maxArmy: 6, minDist: 12, themes: ['plain'], special: false, use: ['trainer', 'wild', 'gym', 'elite', 'champion'], gym: [0] },
  { id: '31_00', w: 11, h: 11, playable: 81, slots: 6, maxArmy: 5, minDist: 6, themes: ['plain', 'fire'], special: false, use: ['trainer', 'gym'], gym: [1] },
  { id: '32_00', w: 11, h: 11, playable: 65, slots: 6, maxArmy: 3, minDist: 5, themes: ['grass', 'water'], special: false, use: ['trainer', 'wild', 'gym'], gym: [4, 2] },
  { id: '32_01', w: 10, h: 10, playable: 58, slots: 6, maxArmy: 4, minDist: 5, themes: ['grass', 'water'], special: false, use: ['trainer', 'wild', 'gym'], gym: [4, 2] },
  { id: '32_02', w: 9, h: 9, playable: 47, slots: 6, maxArmy: 2, minDist: 5, themes: ['grass', 'water'], special: false, use: ['trainer', 'wild'], gym: [2] },
  { id: '32_03', w: 9, h: 9, playable: 81, slots: 6, maxArmy: 5, minDist: 6, themes: ['grass', 'water'], special: false, use: ['trainer', 'wild', 'gym'], gym: [4] },
  { id: '32_04', w: 9, h: 9, playable: 81, slots: 6, maxArmy: 5, minDist: 6, themes: ['grass', 'water'], special: false, use: ['trainer', 'wild', 'gym'], gym: [4] },
  { id: '33_00', w: 11, h: 11, playable: 81, slots: 6, maxArmy: 5, minDist: 5, themes: ['rock', 'lava'], special: false, use: ['trainer', 'gym'], gym: [12, 1] },
  { id: '33_01', w: 10, h: 10, playable: 63, slots: 6, maxArmy: 2, minDist: 8, themes: ['rock', 'lava'], special: false, use: ['trainer'], gym: [12, 1] },
  { id: '33_02', w: 9, h: 9, playable: 49, slots: 6, maxArmy: 3, minDist: 6, themes: ['rock'], special: false, use: ['trainer', 'wild', 'gym'], gym: [12] },
  { id: '34_00', w: 11, h: 11, playable: 53, slots: 6, maxArmy: 3, minDist: 8, themes: ['warps'], special: true, use: ['gym'], gym: [10] },
  { id: '34_01', w: 10, h: 10, playable: 56, slots: 6, maxArmy: 0, minDist: 3, themes: ['warps'], special: true, use: [], gym: [10] },
  { id: '34_02', w: 9, h: 9, playable: 44, slots: 6, maxArmy: 3, minDist: 6, themes: ['warps'], special: true, use: ['gym'], gym: [10] },
  { id: '35_00', w: 11, h: 11, playable: 81, slots: 6, maxArmy: 5, minDist: 7, themes: ['traps', 'logs'], special: true, use: ['gym'], gym: [11] },
  { id: '35_01', w: 10, h: 10, playable: 64, slots: 6, maxArmy: 4, minDist: 5, themes: ['traps'], special: true, use: ['gym'], gym: [11] },
  { id: '35_02', w: 9, h: 9, playable: 43, slots: 6, maxArmy: 3, minDist: 7, themes: ['plain'], special: false, use: ['trainer', 'wild'], gym: [] },
  { id: '36_00', w: 11, h: 11, playable: 61, slots: 6, maxArmy: 4, minDist: 5, themes: ['grass', 'jump ramps'], special: true, use: ['gym'], gym: [9] },
  { id: '36_01', w: 10, h: 10, playable: 42, slots: 6, maxArmy: 1, minDist: 10, themes: ['grass', 'jump ramps'], special: true, use: [], gym: [9] },
  { id: '36_02', w: 9, h: 9, playable: 41, slots: 6, maxArmy: 2, minDist: 6, themes: ['grass', 'jump ramps'], special: true, use: [], gym: [9] },
  { id: '37_00', w: 11, h: 11, playable: 81, slots: 6, maxArmy: 5, minDist: 6, themes: ['snow', 'ice'], special: false, use: ['trainer', 'wild', 'gym'], gym: [5] },
  { id: '37_01', w: 10, h: 10, playable: 64, slots: 6, maxArmy: 3, minDist: 6, themes: ['snow'], special: false, use: ['trainer', 'wild', 'gym'], gym: [5] },
  { id: '37_02', w: 9, h: 9, playable: 49, slots: 6, maxArmy: 3, minDist: 7, themes: ['snow', 'water'], special: false, use: ['trainer', 'wild', 'gym'], gym: [5, 2] },
  { id: '38_00', w: 11, h: 11, playable: 74, slots: 6, maxArmy: 5, minDist: 5, themes: ['plain'], special: false, use: ['trainer', 'wild', 'gym'], gym: [0] },
  { id: '38_01', w: 10, h: 10, playable: 64, slots: 6, maxArmy: 2, minDist: 5, themes: ['plain', 'water'], special: false, use: ['trainer', 'wild'], gym: [0] },
  { id: '38_02', w: 9, h: 9, playable: 47, slots: 6, maxArmy: 3, minDist: 5, themes: ['plain', 'grass'], special: false, use: ['trainer', 'wild', 'gym'], gym: [0] },
];


/** REAL vs DEBUG heuristic (keep in step with the local classifier): a placeholder stub, an unusable map, lava terrain without its fire gimmicks (a lava mesh with no pillars), or a gimmick-less duplicate without a Map.dat record. The user's own list (USER_DEBUG_MAPS) overrides it. */
export function classifyMap(m: MapStats): { cls: 'real' | 'debug'; why: string } {
  if (m.real === 0 && m.objects <= 1 && (m.starts < 0 || !m.ref)) return { cls: 'debug', why: 'placeholder' };
  if (m.starts === 0) return { cls: 'debug', why: 'no start slots' };
  if (m.lava > 0 && m.fire === 0) return { cls: 'debug', why: 'lava terrain without fire gimmicks' };
  if (m.real === 0 && !m.ref) return { cls: 'debug', why: 'gimmick-less duplicate' };
  return { cls: 'real', why: m.ref ? 'Map.dat battle' : 'variant with real gimmicks' };
}
/** All 82 map files measured. */
export const MAP_CATALOG: readonly MapStats[] = [
  { id: '00_00', w: 9, h: 9, lava: 0, water: 3, ice: 0, objects: 30, real: 30, fire: 0, starts: 16, ref: true },
  { id: '00_01', w: 9, h: 9, lava: 0, water: 3, ice: 0, objects: 0, real: 0, fire: 0, starts: 16, ref: false },
  { id: '01_00', w: 14, h: 14, lava: 48, water: 0, ice: 0, objects: 20, real: 20, fire: 12, starts: 12, ref: true },
  { id: '01_01', w: 12, h: 12, lava: 0, water: 0, ice: 0, objects: 0, real: 0, fire: 0, starts: 12, ref: false },
  { id: '02_00', w: 9, h: 13, lava: 0, water: 27, ice: 0, objects: 11, real: 11, fire: 0, starts: 12, ref: true },
  { id: '02_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '03_00', w: 9, h: 13, lava: 0, water: 0, ice: 0, objects: 5, real: 5, fire: 0, starts: 12, ref: true },
  { id: '03_01', w: 9, h: 13, lava: 0, water: 0, ice: 0, objects: 5, real: 5, fire: 0, starts: 12, ref: false },
  { id: '04_00', w: 12, h: 12, lava: 0, water: 0, ice: 0, objects: 39, real: 39, fire: 0, starts: 12, ref: true },
  { id: '04_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '05_00', w: 12, h: 16, lava: 0, water: 9, ice: 84, objects: 33, real: 33, fire: 0, starts: 12, ref: true },
  { id: '05_01', w: 12, h: 16, lava: 0, water: 9, ice: 85, objects: 19, real: 19, fire: 0, starts: 12, ref: false },
  { id: '06_00', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 18, real: 18, fire: 0, starts: 12, ref: true },
  { id: '06_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '07_00', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 27, real: 27, fire: 0, starts: 12, ref: true },
  { id: '07_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '08_00', w: 14, h: 14, lava: 0, water: 0, ice: 0, objects: 20, real: 20, fire: 0, starts: 12, ref: true },
  { id: '08_01', w: 12, h: 12, lava: 0, water: 0, ice: 0, objects: 20, real: 20, fire: 0, starts: 12, ref: false },
  { id: '09_00', w: 16, h: 16, lava: 0, water: 6, ice: 0, objects: 21, real: 21, fire: 0, starts: 12, ref: true },
  { id: '09_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '10_00', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 29, real: 29, fire: 0, starts: 12, ref: true },
  { id: '10_01', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 3, real: 0, fire: 0, starts: 12, ref: false },
  { id: '11_00', w: 11, h: 13, lava: 0, water: 20, ice: 0, objects: 18, real: 17, fire: 0, starts: 12, ref: true },
  { id: '11_01', w: 11, h: 13, lava: 0, water: 22, ice: 0, objects: 22, real: 18, fire: 0, starts: 12, ref: false },
  { id: '12_00', w: 16, h: 9, lava: 0, water: 0, ice: 0, objects: 27, real: 18, fire: 0, starts: 12, ref: true },
  { id: '12_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '13_00', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 26, real: 24, fire: 0, starts: 12, ref: true },
  { id: '13_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '14_00', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 26, real: 26, fire: 0, starts: 12, ref: true },
  { id: '14_01', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '15_00', w: 16, h: 12, lava: 0, water: 18, ice: 0, objects: 16, real: 15, fire: 0, starts: 12, ref: true },
  { id: '15_01', w: 16, h: 12, lava: 0, water: 18, ice: 0, objects: 14, real: 14, fire: 0, starts: 12, ref: false },
  { id: '16_00', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 22, real: 22, fire: 0, starts: 12, ref: true },
  { id: '16_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '30_00', w: 15, h: 15, lava: 0, water: 0, ice: 0, objects: 4, real: 0, fire: 0, starts: 13, ref: true },
  { id: '30_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 26, real: 23, fire: 0, starts: 12, ref: true },
  { id: '30_02', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 3, real: 0, fire: 0, starts: 0, ref: true },
  { id: '31_00', w: 11, h: 11, lava: 0, water: 0, ice: 0, objects: 15, real: 6, fire: 0, starts: 12, ref: true },
  { id: '31_01', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 7, real: 5, fire: 3, starts: 12, ref: true },
  { id: '31_02', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 17, real: 12, fire: 3, starts: 12, ref: true },
  { id: '31_03', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 0, real: 0, fire: 0, starts: 12, ref: false },
  { id: '31_04', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 12, real: 11, fire: 0, starts: 12, ref: false },
  { id: '32_00', w: 11, h: 11, lava: 0, water: 19, ice: 0, objects: 8, real: 3, fire: 0, starts: 17, ref: true },
  { id: '32_01', w: 10, h: 10, lava: 0, water: 21, ice: 0, objects: 7, real: 0, fire: 0, starts: 12, ref: true },
  { id: '32_02', w: 9, h: 9, lava: 0, water: 13, ice: 0, objects: 5, real: 0, fire: 0, starts: 12, ref: true },
  { id: '32_03', w: 9, h: 9, lava: 0, water: 19, ice: 0, objects: 2, real: 0, fire: 0, starts: 12, ref: false },
  { id: '32_04', w: 9, h: 9, lava: 0, water: 19, ice: 0, objects: 2, real: 0, fire: 0, starts: 12, ref: false },
  { id: '33_00', w: 11, h: 11, lava: 12, water: 0, ice: 0, objects: 14, real: 7, fire: 0, starts: 12, ref: true },
  { id: '33_01', w: 10, h: 10, lava: 3, water: 0, ice: 0, objects: 10, real: 3, fire: 0, starts: 12, ref: true },
  { id: '33_02', w: 9, h: 9, lava: 3, water: 6, ice: 0, objects: 5, real: 0, fire: 0, starts: 12, ref: true },
  { id: '33_03', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '33_04', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '34_00', w: 11, h: 11, lava: 0, water: 0, ice: 0, objects: 18, real: 10, fire: 0, starts: 12, ref: true },
  { id: '34_01', w: 10, h: 10, lava: 0, water: 0, ice: 0, objects: 12, real: 6, fire: 0, starts: 12, ref: true },
  { id: '34_02', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 10, real: 6, fire: 0, starts: 12, ref: true },
  { id: '34_03', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '34_04', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '35_00', w: 11, h: 11, lava: 0, water: 9, ice: 0, objects: 19, real: 14, fire: 0, starts: 12, ref: true },
  { id: '35_01', w: 10, h: 10, lava: 0, water: 5, ice: 0, objects: 12, real: 4, fire: 0, starts: 12, ref: true },
  { id: '35_02', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 5, real: 3, fire: 0, starts: 13, ref: true },
  { id: '35_03', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '35_04', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '36_00', w: 11, h: 11, lava: 0, water: 0, ice: 0, objects: 11, real: 5, fire: 0, starts: 12, ref: true },
  { id: '36_01', w: 10, h: 10, lava: 0, water: 0, ice: 0, objects: 10, real: 5, fire: 0, starts: 12, ref: true },
  { id: '36_02', w: 9, h: 9, lava: 0, water: 4, ice: 0, objects: 6, real: 4, fire: 0, starts: 12, ref: true },
  { id: '36_03', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '36_04', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '37_00', w: 11, h: 11, lava: 0, water: 0, ice: 27, objects: 8, real: 3, fire: 0, starts: 12, ref: true },
  { id: '37_01', w: 10, h: 10, lava: 0, water: 7, ice: 0, objects: 7, real: 5, fire: 0, starts: 12, ref: true },
  { id: '37_02', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 7, real: 2, fire: 0, starts: 12, ref: true },
  { id: '37_03', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '37_04', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '38_00', w: 11, h: 11, lava: 0, water: 0, ice: 0, objects: 8, real: 0, fire: 0, starts: 12, ref: true },
  { id: '38_01', w: 10, h: 10, lava: 0, water: 21, ice: 0, objects: 4, real: 0, fire: 0, starts: 12, ref: true },
  { id: '38_02', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 5, real: 1, fire: 0, starts: 12, ref: true },
  { id: '38_03', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '38_04', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '39_00', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 0, real: 0, fire: 0, starts: -1, ref: true },
  { id: '39_01', w: 16, h: 16, lava: 0, water: 0, ice: 0, objects: 0, real: 0, fire: 0, starts: 12, ref: true },
  { id: '39_02', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: true },
  { id: '39_03', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
  { id: '39_04', w: 9, h: 9, lava: 0, water: 0, ice: 0, objects: 1, real: 0, fire: 0, starts: -1, ref: false },
];
/** Maps the user marked debug-only in the authored arena list (never in single player). Disagreements with `classifyMap` are possible by design. */
export const USER_DEBUG_MAPS: readonly string[] = ['00_01', '01_01', '05_01', '10_01', '30_01', '30_02', '31_01', '31_02', '31_03', '31_04', '39_01'];
/** Debug maps = the user's list + the heuristic's placeholder / unusable maps. (The heuristic's lava-bare and duplicate flags are advisory: the user approved 32_03/04 and 33_xx.) */
export const DEBUG_MAPS: readonly string[] = [...new Set([...USER_DEBUG_MAPS, ...MAP_CATALOG.filter(m => { const c = classifyMap(m); return c.cls === 'debug' && (c.why === 'placeholder' || c.why === 'no start slots'); }).map(m => m.id)])];
/** Maps recommended for a battle kind and army size per side (and, for a Gym, the leader's type). Order = table order; the caller picks one with its seed. Debug maps never appear (they are not in ARENAS). */
export function arenasFor(kind: ArenaUse, army: number, gymType?: number): Arena[] {
  const fit = ARENAS.filter(a => a.use.includes(kind) && a.maxArmy >= army && (kind !== 'gym' || gymType === undefined || a.gym.includes(gymType)));
  // TYPE LEADERS: an Elite leader's type is drawn per run; where an elite arena is themed to that type it is preferred, else the plain elite list (the arena table is unchanged)
  if (kind === 'elite' && gymType !== undefined) {   // user 2026-11-23: a themed Gym arena may serve an Elite of that type too
    const themed = ARENAS.filter(a => (a.use.includes('elite') || a.use.includes('gym')) && a.maxArmy >= army && a.gym.includes(gymType)); if (themed.length) return themed;
  }
  return fit;
}

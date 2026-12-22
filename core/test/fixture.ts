// Invented fixture data. Nothing here comes from any real game.
import type { GameData, MapDef, Rules, Setup, UnitSetup } from '../src/index.ts';

export const T_PLAIN = 0, T_WALL = 1, T_WATER = 2, T_ROUGH = 3;

export const fixtureData: GameData = {
  terrains: [
    { id: 0, name: 'plain', blocks: false, water: false },
    { id: 1, name: 'wall', blocks: true, water: false },
    { id: 2, name: 'pond', blocks: false, water: true },
    { id: 3, name: 'rough', blocks: false, water: false },
  ],
  species: [
    { id: 0, name: 'Testmon', hp: 60, atk: 50, def: 40, spd: 30, types: [0], mov: 4, jumper: false, move: 0, ability: -1, canSwim: false },
    { id: 1, name: 'Dummymon', hp: 70, atk: 40, def: 50, spd: 20, types: [1], mov: 3, jumper: false, move: 1, ability: -1, canSwim: false },
    { id: 2, name: 'Foomon', hp: 50, atk: 45, def: 35, spd: 40, types: [2, 0], mov: 5, jumper: true, move: 2, ability: -1, canSwim: false },
    { id: 3, name: 'Swimmon', hp: 55, atk: 40, def: 40, spd: 25, types: [1], mov: 3, jumper: false, move: 3, ability: -1, canSwim: true },
    { id: 4, name: 'Boommon', hp: 65, atk: 55, def: 30, spd: 10, types: [2], mov: 3, jumper: false, move: 4, ability: -1, canSwim: false },
  ],
  warlords: [{ id: 0, name: 'Testlord', skill: -1 }],
  moves: [
    { id: 0, name: 'Poke', type: 0, power: 25, acc: 100, shape: 0 },
    { id: 1, name: 'Zap', type: 1, power: 20, acc: 95, shape: 1 },
    { id: 2, name: 'Sweep', type: 2, power: 20, acc: 90, shape: 2 },
    { id: 3, name: 'Bolt', type: 1, power: 25, acc: 100, shape: 3 },
    { id: 4, name: 'Blast', type: 2, power: 18, acc: 100, shape: 4 },
  ],
  // Invented range shapes (bit masks over the invented cell table below), not the ROM's.
  shapes: [
    { id: 0, mask: 1 << 1 },                                  // adjacent in front
    { id: 1, mask: (1 << 1) | (1 << 9) },                     // line of 2
    { id: 2, mask: (1 << 1) | (1 << 2) | (1 << 8) },          // 3-wide arc
    { id: 3, mask: 1 << 9 },                                  // exactly 2 cells away
    { id: 4, mask: (1 << 1) | (1 << 3) | (1 << 5) | (1 << 7) }, // 4 neighbours
  ],
  range: {
    offsets: [{ dx: 0, dy: 0 }, { dx: 0, dy: -1 }, { dx: 1, dy: -1 }, { dx: 1, dy: 0 }, { dx: 1, dy: 1 }, { dx: 0, dy: 1 },
      { dx: -1, dy: 1 }, { dx: -1, dy: 0 }, { dx: -1, dy: -1 }, { dx: 0, dy: -2 }],
    seedCounts: [2, 1, 1, 1],
    seedRows: [[0, 1, 9, 0], [0, 3, 0, 0], [0, 5, 0, 0], [0, 7, 0, 0]],
    heightLimit: 3,
    alwaysAllowedMoves: [],
  },
  // Invented chart: type 0 beats 1 beats 2 beats 0 (code 3 = double), the reverse is code 2 (half), same type neutral.
  typeChart: {
    n: 3,
    code: [0, 3, 2, 2, 0, 3, 3, 2, 0],
    // invented dual combine: neutral x X = X; immune x anything = 1; half x half = 6; half x double = 0; double x double = 4
    dualCombine: [0, 1, 2, 3, 1, 1, 1, 1, 2, 1, 6, 0, 3, 1, 0, 4],
    codeMult: [1, 0, 0.5, 2, 4, 0, 0.25],
  },
  tables: {
    // type 0 gets a terrain affinity on terrain 3 (rough) only; 3 types x 28 terrains
    terrainAffinity: [0, 1, 2].map((t) => Array.from({ length: 28 }, (_, k) => (t === 0 && k === 3 ? 1 : 0))),
    // invented stage tables, stage 4 neutral
    accuracyStage: { num: [1, 1, 1, 1, 1, 3, 2, 5, 3], den: [5, 4, 3, 2, 1, 2, 1, 2, 1] },
    statStage: { num: [1, 1, 1, 1, 1, 3, 2, 5, 3], den: [5, 4, 3, 2, 1, 2, 1, 2, 1] },
    // invented, distinct per table so a wrong selection shows up: entry i of table k = (i + k) % 3
    flankTables: [0, 1, 2, 3].map((k) => Array.from({ length: 16 }, (_, i) => (i + k) % 3)),
  },
};

export const baseRules: Rules = {
  turnOrder: [0, 1], turnLimit: 30, attackerSide: 0, timeout: 'attackerLoses',
  passThroughAllies: true, friendlyFire: true, allowEmptyAttack: false,
};

export function flatMap(w: number, h: number, edit?: (m: MapDef) => void): MapDef {
  const cells = [];
  for (let i = 0; i < w * h; i++) cells.push({ h: 0, t: T_PLAIN });
  const m = { w, h, cells };
  if (edit) edit(m);
  return m;
}

export function unit(id: number, side: number, species: number, x: number, y: number): UnitSetup {
  return { id, side, species, warlord: -1, x, y };
}

export function makeSetup(map: MapDef, units: UnitSetup[], rules: Partial<Rules> = {}): Setup {
  return { data: fixtureData, map, rules: { ...baseRules, ...rules }, units };
}

// 10x8 map with a wall column at x=5 and a two-cell gap; 3v3 skirmish.
export function skirmishSetup(): Setup {
  const map = flatMap(10, 8, (m) => {
    for (let y = 0; y < 8; y++) if (y !== 3 && y !== 4) m.cells[y * 10 + 5].t = T_WALL;
    m.cells[1 * 10 + 2].t = T_ROUGH;
    m.cells[6 * 10 + 7].h = 100;
  });
  return makeSetup(map, [
    unit(0, 0, 0, 1, 2), unit(1, 0, 2, 1, 4), unit(2, 0, 4, 2, 6),
    unit(3, 1, 1, 8, 2), unit(4, 1, 3, 8, 4), unit(5, 1, 0, 7, 5),
  ]);
}

// Gimmick object rules (core/src/gimmicks.ts) with INVENTED tables. Type ids follow the game's rule constants (GT) because the rules name
// them as immediates (pillar 25 / 26, flood gates 32..35, lift 73, ramp 74, warps 79..81, cube 84 ...); every number in the tables below is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, BattleState, GameData, GimmickData, GimmickPlacement, GimmickType, MapDef, Rules, Setup, UnitSetup } from '../src/index.ts';
import {
  newBattle, step, cloneState, hashState, reachableCells, passClass, rangeCells, attackTargets, validate, legalActions, mapFromGrid, dataFromTables,
  gimmickDataFrom, placementsFromGimmicks, footprintOf, liftHeight, setObjectLift, landingOf, toggleFloodGate, streamOf, mathRand, GT, replay,
  relativeSide, rollDistance, objectDamage, maskCells, stageTables, statInput, battleStat, onLanded, gimmickTurnTick, koDrop, unitStrength,
} from '../src/index.ts';
import { fixtureData, baseRules, T_PLAIN } from './fixture.ts';

// ---------------- invented gimmick tables ----------------
const NONE = 20;
/** A move followed by Wait: the arrival routine runs at the action end, not after the move step (D 1c). Events of both steps. */
function moveEnd(s: BattleState, unit: number, to: { x: number; y: number }): { state: BattleState; events: BattleEvent[] } {
  const a = step(s, { type: 'move', unit, to });
  if (a.state.over || !a.state.units.some((u) => u.id === unit)) return a;
  const b = step(a.state, { type: 'wait', unit });
  return { state: b.state, events: a.events.concat(b.events) };
}
function mkType(id: number, o: Partial<GimmickType>): GimmickType {
  return { id, name: 'type' + id, passClass: 0, category: 0, liftInit: 0, objA: NONE * 5, objB: 100, elemA: 31, elemB: 31, armyA: NONE, tagC: NONE, armyB: NONE, tagD: NONE,
    initState: 0, footprint: 0, area: 0, groundOnly: 0, linked: 148, initByte: 0, ...o };
}
const types: GimmickType[] = [];
for (let i = 0; i < 150; i++) types.push(mkType(i, {}));
const T = (id: number, o: Partial<GimmickType>): void => { types[id] = mkType(id, o); };
T(4, { name: 'Tree', passClass: 1, armyA: 1, tagC: 7, tagD: 4, objA: 1, liftInit: 1 });              // kind 7
T(6, { name: 'Rock', passClass: 1, armyA: 1, tagC: 7, objA: 2, liftInit: 1 });
T(GT.BANNER, { name: 'Banner', armyA: 20, armyB: 20, tagC: 20, tagD: 20, objA: 33, liftInit: 1 });     // type 1: no trigger class, owner = point byte 0
const WALL = 143;
T(WALL, { name: 'Wall', passClass: 1, category: 0, objA: 3 });                                       // class 1, answers no trigger
T(GT.TRAP, { name: 'Trap', armyA: 0, tagC: 0, objA: 8, groundOnly: 1 });                            // step-on kind 0, hidden (liftInit 0)
T(GT.FENCE_SWITCH, { name: 'Switch', armyA: 0, tagC: 0, objA: 5, objB: 74, groundOnly: 1 });
T(GT.HOLE_A, { name: 'Hole', armyA: 0, tagC: 4, objA: 79, initByte: 35, groundOnly: 1 });          // step-on kind 4, hidden
T(12, { name: 'Box', armyA: 0, tagC: 4, objA: 38, liftInit: 1, initByte: 50 });                     // kind 4
T(GT.GIMMICK_47, { name: 'Grass', armyA: 0, tagC: 4, objA: 14, liftInit: 1, groundOnly: 1 });   // kind 4, area = ranges[0] = own cell
T(21, { name: 'Statue', passClass: 1, category: 2, objA: 12 });                                       // category 2: blocks the ray
T(23, { name: 'Hedge', passClass: 2, category: 1, armyA: 1, tagC: 1, objA: 4, liftInit: 1 });        // category 1, class 2, kind 1 (roll)
T(GT.LOG, { name: 'Log', passClass: 1, armyA: 1, tagC: 1, objA: 88, liftInit: 1, initByte: 80 });
T(GT.POKEMARI_BALL, { name: 'Ball', passClass: 1, armyA: 1, tagC: 1, objA: 25, liftInit: 1, initByte: 80 });
T(66, { name: 'Screen', passClass: 1, armyA: 1, tagC: 9, objA: 84, liftInit: 1 });
T(67, { name: 'Screen', passClass: 1, armyA: 1, tagC: 9, objA: 84, liftInit: 1 });
T(93, { name: 'Boulder', passClass: 1, armyA: 1, tagC: 1, objA: 77, liftInit: 1, initByte: 80, elemA: 1 });
T(25, { name: 'Pillar', passClass: 2, armyA: 1, tagC: 8, objA: 9, objB: 43, elemA: 1, elemB: 2, liftInit: 1 });
T(26, { name: 'Pillar B', passClass: 2, armyA: 1, tagC: 8, objA: 9, objB: 43, elemA: 1, elemB: 2, liftInit: 1 });
T(40, { name: 'Wide', passClass: 1, objA: 5, footprint: 2 });                                         // footprint index 2
T(GT.LIFT, { name: 'Lift', armyA: 0, tagC: 0, objA: 85, liftInit: 1 });
T(GT.GIMMICK_74, { name: 'Ramp', armyA: 0, tagC: 0, objA: 90, liftInit: 1, groundOnly: 1 });
T(48, { name: 'gimmick 48', armyA: 0, tagC: 0, objA: 1, liftInit: 1, area: 19 });   // kind 0, not in the by-type list ->
T(109, { name: 'gimmick 109', passClass: 1, armyA: 0, tagC: 0, objA: 1, liftInit: 1 });   // area = own cell
T(GT.GIMMICK_79, { name: 'Warp', armyA: 0, tagC: 0, objA: 47, liftInit: 1, area: 19 });
T(GT.CUBE, { name: 'Cube', armyA: 0, tagC: 0, objA: 83, liftInit: 1 });
T(GT.GIMMICK_68, { name: 'Passage', armyA: 0, tagC: 0, objA: 89, liftInit: 1, groundOnly: 1 });
T(GT.GIMMICK_32, { name: 'Gate', armyA: 3, objA: 71, liftInit: 1, initState: 1, linked: 36 });
T(GT.GIMMICK_34, { name: 'Gate', armyA: 3, objA: 71, liftInit: 1, initState: 1, linked: 37 });
T(GT.GIMMICK_33, { name: 'Switch', armyA: 0, tagC: 10, objA: 5, liftInit: 1, groundOnly: 1, initState: 1, linked: GT.GIMMICK_32, elemA: 2, initByte: 30 });
T(56, { name: 'gimmick 56', passClass: 1, armyA: 1, tagC: 2, objA: 17, liftInit: 1, linked: 130, effect: 28 });   // kind 2
T(140, { name: 'Heal stone', passClass: 1, armyA: 1, tagC: 3, objA: 6, liftInit: 1, initByte: 30, area: 19 });          // invented: attack kind 3 (no game type has it)
T(28, { name: 'Hot Spring', armyA: 0, tagC: 3, objA: 91, objB: 92, liftInit: 1, groundOnly: 1, initByte: 30, effect: 0x37 });   // step-on kind 3
T(69, { name: 'Oasis', armyA: 0, tagC: 3, objA: 96, objB: 97, liftInit: 1, groundOnly: 1, initByte: 30, effect: 0x40 });
T(141, { name: 'Antidote', armyA: 0, tagC: 3, objA: 6, liftInit: 1, initByte: 0, effect: 0x27 });                          // invented: cure poison only
T(130, { name: 'Bell effect', passClass: 1, category: 2, objA: 100, effect: 28 });                                  // the slot's instance type (w14_f 28 = Atk +1)
T(GT.GIMMICK_35, { name: 'Switch', armyA: 0, tagC: 10, objA: 5, liftInit: 1, groundOnly: 1, initState: 1, linked: GT.GIMMICK_34 });
T(GT.GIMMICK_91, { name: 'gimmick 91', passClass: 1, category: 2, armyA: 3, tagC: 5, objA: 76, liftInit: 1 });
T(GT.GIMMICK_92, { name: 'gimmick 92', armyA: 0, tagC: 10, objA: 5, liftInit: 1, groundOnly: 1, linked: 93 });           // step-on kind 10
T(121, { name: 'gimmick 121', armyA: 0, tagC: 1, objA: 55, liftInit: 1, groundOnly: 1, elemA: 3, initByte: 50 });       // step-on kind 1
T(GT.GIMMICK_41, { name: 'gimmick 41', passClass: 1, category: 2, armyA: 2, tagC: 1, objA: 100, elemA: 3, initByte: 80 });   // tick
// turn-tick types: class-2 slots so the creator gives them a counter
T(GT.VOLCANO, { name: 'Volcano', passClass: 1, category: 2, armyA: 2, tagC: 1, objA: 100, elemA: 1, initByte: 80 });
T(GT.GIMMICK_51, { name: 'gimmick 51', armyA: 0, tagC: 0, armyB: 2, tagD: 5, objA: 81, liftInit: 1, elemA: 5, area: 19, groundOnly: 1 });
T(GT.VINE, { name: 'Vine', passClass: 1, armyA: 2, tagC: 5, objA: 72 });
T(45, { name: 'Vine part', passClass: 1, objA: 72 });
T(46, { name: 'Vine part', passClass: 1, objA: 72 });
T(GT.FIREBALL_SPAWNER, { name: 'Spawner', passClass: 1, category: 2, armyA: 2, objA: 100 });
T(103, { name: 'gimmick 103', passClass: 1, armyA: 4, tagC: 1, armyB: 2, tagD: 5, objA: 28, liftInit: 1, linked: 102, linked2: 100 });
T(GT.GIMMICK_80, { name: 'Warp', armyA: 0, tagC: 0, objA: 47, liftInit: 1, area: 19 });
T(GT.GIMMICK_81, { name: 'Warp', armyA: 0, tagC: 0, objA: 47, liftInit: 1, area: 19 });
T(GT.STATUE, { name: 'Statue', passClass: 1, category: 2, armyA: 2, objA: 27, liftInit: 1 });
T(GT.GIMMICK_70, { name: 'gimmick 70', passClass: 1, category: 2, armyA: 2, tagC: 1, objA: 100, elemA: 8, initByte: 20 });
T(GT.ROULETTE, { name: 'gimmick 108', passClass: 1, category: 2, armyA: 2, objA: 100, linked: 109, linked2: 110 });
T(109, { name: 'gimmick 109', passClass: 1, category: 2, objA: 93 });
T(110, { name: 'Cage', passClass: 1, category: 2, objA: 100 });
T(142, { name: 'Ticker', armyA: 0, tagC: 0, armyB: 2, objA: 6, liftInit: 1 });                                            // invented: a class-2 slot -> 1 + rand(4)
T(13, { name: 'Box (scenario)', armyA: 0, tagC: 4, objA: 38, liftInit: 1, initByte: 50 });              // kind 4; skipped at load by event flag 0x2C
T(14, { name: 'Box (drop)', armyA: 0, tagC: 4, objA: 39, liftInit: 1, initByte: 13 });                   // the KO drop's type, initByte as the game's
T(54, { name: 'gimmick 54', armyA: 0, tagC: 0, objA: 82, liftInit: 1, groundOnly: 1 });   // kind 0 by type
T(GT.GIMMICK_112, { name: 'gimmick 112', armyA: 0, tagC: 0, objA: 78, liftInit: 1, footprint: 7, groundOnly: 1, linked: 114, linked2: 115 });   // kind 0 by type
T(114, { name: 'Fence closed', passClass: 1, category: 2, objA: 59, liftInit: 1, area: 10, linked: 115 });
T(115, { name: 'Fence open', objA: 31, liftInit: 1, area: 10, linked: 114 });                                                               // its record points are excluded from the drop

const ranges: number[] = new Array(30).fill(1);
ranges[2] = (1 << 1) | (1 << 3);   // footprint: the cell in front and the one on the right (facing North)
ranges[19] = 0x1ff;                // warp area: own cell + 8 neighbours
ranges[7] = 0x38;                  // gimmick 112 footprint (offsets 3..5: the 2x2 at +x, +y)
ranges[10] = 0x1fe;                // fence area: the 8 neighbours
const propLift: number[] = new Array(100).fill(0);
propLift[85] = 2; propLift[90] = 1; propLift[83] = 2; propLift[89] = 1;
// invented roll distances per shape id: [ahead, right, behind, left, diagonal-ahead]
const rollTable = [[1, 0, 0, 0, 0], [3, 0, 0, 0, 0], [2, 1, 0, 1, 2], [0, 0, 0, 0, 0], [9, 0, 0, 0, 0]];
const gdata: GimmickData = { types, ranges, liftProps: [72, 73, 78, 81, 82, 83, 85, 89, 94, 90], propLift, rollTable };

// extra moves / species: 5 Drain (effect 0x15), 6 Growl (power 0, line of 2), 7 Dig (id 0x47 is out of reach: the special-move list is by id, so give a long list)
const moves = fixtureData.moves.concat([
  { id: 5, name: 'Drain', type: 0, power: 20, acc: 100, shape: 1, effects: [{ id: 0x15, chance: 0 }] },
  { id: 6, name: 'Growl', type: 0, power: 0, acc: 100, shape: 1 },
]);
while (moves.length < 0x56) moves.push({ id: moves.length, name: 'filler' + moves.length, type: 0, power: 10, acc: 100, shape: 1 });
const species = fixtureData.species.concat([
  { id: 5, name: 'Floatmon', hp: 50, atk: 40, def: 40, spd: 30, types: [0], mov: 4, jumper: false, move: 0, ability: 0, canSwim: false },   // ability 0 = Levitate: flies
]);
const terrains = fixtureData.terrains.slice();
for (let i = terrains.length; i < 28; i++) terrains.push({ id: i, name: 'terrain ' + i, blocks: false, water: false });
const D: GameData = { ...fixtureData, realMovement: true, terrains, moves, species, gimmicks: gdata, shapes: fixtureData.shapes };
const R: Rules = { ...baseRules, abilities: false, status: false };

const P = (type: number, x: number, y: number, o: Partial<GimmickPlacement> = {}): GimmickPlacement =>
  ({ type, x, y, facing: -1, mode: 3, cells: [], params: [0], ...o });
function mkMap(w: number, h: number, objects: GimmickPlacement[], edit?: (m: MapDef) => void): MapDef {
  const cells = [];
  for (let i = 0; i < w * h; i++) cells.push({ h: 0, t: T_PLAIN });
  const m: MapDef = { w, h, cells, objects };
  if (edit) edit(m);
  return m;
}
const U = (id: number, side: number, species: number, x: number, y: number): UnitSetup => ({ id, side, species, warlord: -1, x, y });
function setup(map: MapDef, units: UnitSetup[], extra: Partial<Setup> = {}, rules: Partial<Rules> = {}): Setup {
  return { data: D, map, rules: { ...R, ...rules }, units, ...extra };
}
const battle = (map: MapDef, units: UnitSetup[], extra: Partial<Setup> = {}, seed = 1): BattleState => newBattle(setup(map, units, extra), seed);
const cellOf = (s: BattleState, x: number, y: number) => s.map.cells[y * s.map.w + x];
const names = (evs: BattleEvent[]): string[] => evs.map((e) => e.type);
const keys = (cs: { x: number; y: number }[]): string[] => cs.map((c) => c.x + ',' + c.y).sort();

// ---------------- load ----------------

test('load: objects become live, cells take pass class / gimmick id / instance; later records overwrite earlier ones', () => {
  const s = battle(mkMap(7, 7, [P(4, 2, 2), P(6, 3, 3), P(WALL, 3, 3)]), [U(0, 0, 0, 0, 0), U(1, 1, 1, 6, 6)]);
  assert.equal(s.objects!.length, 3);
  assert.deepEqual([cellOf(s, 2, 2).g, cellOf(s, 2, 2).o, cellOf(s, 2, 2).i], [1, 4, 0]);
  assert.deepEqual([cellOf(s, 3, 3).g, cellOf(s, 3, 3).o, cellOf(s, 3, 3).i], [1, WALL, 2]);   // the wall record (spawned last) owns the cell
  assert.equal(s.objects![0].state, 0);
  assert.equal(s.objects![0].lift, true);          // liftInit
  assert.equal(passClass(cellOf(s, 2, 2)), 1);
  assert.equal(cellOf(s, 4, 4).g, undefined);
});

test('footprint: own cell plus the GimmickRange mask rotated by the facing, on the board; index 0 is the own cell only', () => {
  const m = mkMap(6, 6, []);
  const t = types[40];
  assert.deepEqual(footprintOf(D, 6, 6, t, 2, 2, 0), [2 * 6 + 2, 1 * 6 + 2, 2 * 6 + 3]);          // N: front (2,1), right (3,2)
  assert.deepEqual(footprintOf(D, 6, 6, t, 2, 2, 1), [2 * 6 + 2, 2 * 6 + 3, 3 * 6 + 2]);          // E: (a,b) -> (-b,a): front (1,0), right (0,1)
  assert.deepEqual(footprintOf(D, 6, 6, t, 0, 0, 0), [0, 1]);                                      // the front cell (0,-1) is off the board and dropped
  assert.deepEqual(footprintOf(D, 6, 6, types[4], 2, 2, 3), [2 * 6 + 2]);
  const s = battle(mkMap(6, 6, [P(40, 2, 2, { facing: 0 })]), [U(0, 0, 0, 0, 0), U(1, 1, 1, 5, 5)]);
  for (const [x, y] of [[2, 2], [2, 1], [3, 2]]) assert.equal(cellOf(s, x, y).i, 0);
  assert.equal(cellOf(s, 3, 1).i, undefined);
  assert.ok(m);
});

test('load: the static exporter marks are replaced by the live objects; Rules.gimmicks = false keeps them', () => {
  const map = mkMap(5, 5, [P(4, 1, 1)], (m) => { m.cells[1 * 5 + 1].g = 1; m.cells[1 * 5 + 1].o = 4; m.cells[3 * 5 + 3].g = 1; m.cells[3 * 5 + 3].o = 4; });
  const live = battle(map, [U(0, 0, 0, 0, 0), U(1, 1, 1, 4, 4)]);
  assert.equal(cellOf(live, 3, 3).g, undefined);                 // a static mark with no placement is dropped
  assert.equal(cellOf(live, 1, 1).g, 1);
  const off = newBattle(setup(map, [U(0, 0, 0, 0, 0), U(1, 1, 1, 4, 4)], {}, { gimmicks: false }), 1);
  assert.equal(off.objects, undefined);
  assert.equal(cellOf(off, 3, 3).g, 1);                          // static path untouched
  assert.equal(map.cells[1 * 5 + 1].i, undefined);               // the caller's map is never mutated
});

test('lift: baked exporter lift is replaced by the live lift flag; the flag moves centre and edge heights', () => {
  const grid = { w: 4, h: 4, cells: [] as { x: number; y: number; top: number; terrain: number; obj?: number | null; cls?: number; lift?: number }[] };
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) grid.cells.push({ x, y, top: 25, terrain: 27, obj: x === 1 && y === 1 ? GT.LIFT : null, cls: 0, lift: x === 1 && y === 1 ? 2 : 0 });
  const map = mapFromGrid(grid, 25, placementsFromGimmicks([{ type: GT.LIFT, x: 1, y: 1, facing: 0, mode: 3, params: [0] }]));
  assert.equal(map.cells[1 * 4 + 1].h, 300);                     // 1 unit of ground + the baked 2 units
  assert.equal(map.cells[1 * 4 + 1].l, 200);
  const s = newBattle({ data: D, map, rules: R, units: [U(0, 0, 0, 0, 0), U(1, 1, 1, 3, 3)] }, 1);
  assert.equal(cellOf(s, 1, 1).h, 300);                          // liftInit = 1, lift prop 85 = 2 units
  assert.equal(liftHeight(D, s.objects![0]), 200);
  const w = cloneState(s);
  setObjectLift(w, 0, false);
  assert.equal(cellOf(w, 1, 1).h, 100);
  assert.deepEqual(cellOf(w, 1, 1).e, [100, 100, 100, 100]);
  assert.equal(cellOf(s, 1, 1).h, 300);                          // the original state is untouched
  setObjectLift(w, 0, true);
  assert.equal(cellOf(w, 1, 1).h, 300);
});

test('load: explicit exclusion cells skip those records; a scenario key draws on the battle RNG in order', () => {
  const objs = [P(4, 1, 1), P(4, 2, 1), P(4, 3, 1), P(4, 4, 1)];
  const s = battle(mkMap(6, 3, objs), [U(0, 0, 0, 0, 0), U(1, 1, 1, 5, 2)], { objectExclusion: [{ x: 2, y: 1 }, { x: 4, y: 1 }] });
  assert.deepEqual(s.objects!.map((o) => o.x), [1, 3]);
  assert.equal(cellOf(s, 2, 1).i, undefined);
  // scenario key 7: draw 0 has n = 3, draw 1 has n = 2; outcomes list the cells removed
  const gd: GimmickData = { ...gdata, exclusions: { '7': { draws: [3, 2], outcomes: [
    [[{ x: 1, y: 1 }], [{ x: 2, y: 1 }], [{ x: 3, y: 1 }]], [[{ x: 4, y: 1 }], []]] } } };
  const d2: GameData = { ...D, gimmicks: gd };
  const mk = (seed: number): BattleState => newBattle({ data: d2, map: mkMap(6, 3, objs), rules: R, units: [U(0, 0, 0, 0, 0), U(1, 1, 1, 5, 2)], objectExclusion: 7 }, seed);
  const a = mk(11), b = mk(11);
  assert.deepEqual(a.objects!.map((o) => o.x), b.objects!.map((o) => o.x));
  assert.ok(a.objects!.length >= 2 && a.objects!.length <= 3);
  // the draws are the first two randInt(n) of the battle stream
  const st = mathRand.init(11), rng = streamOf(mathRand, st);
  const k0 = Math.floor((rng.u32() * 3) / 2 ** 32), k1 = Math.floor((rng.u32() * 2) / 2 ** 32);
  const gone = new Set([[1, 2, 3][k0], k1 === 0 ? 4 : -1]);
  assert.deepEqual(a.objects!.map((o) => o.x), [1, 2, 3, 4].filter((x) => !gone.has(x)));
  assert.deepEqual(a.rngState, st);                              // exactly two draws consumed
});

// ---------------- movement reacts to live objects ----------------

test('movement: a tree blocks, a destroyed tree does not; flyers pass class 1 but may not stop on it', () => {
  const map = mkMap(7, 3, [P(4, 3, 1)]);
  const reach = (st: BattleState, id: number): string[] => keys(reachableCells(st, id));
  const s = battle(map, [U(0, 0, 0, 1, 1), U(1, 1, 1, 6, 0)]);
  assert.ok(!reach(s, 0).includes('3,1'));                       // the tree cell is class 1: never entered by a walker
  assert.ok(reach(s, 0).includes('2,0') && reach(s, 0).includes('4,0'));   // the row above is open: the detour exists (4 steps)
  const flyer = battle(map, [U(0, 0, 5, 1, 1), U(1, 1, 1, 6, 0)]);
  assert.ok(reach(flyer, 0).includes('4,1'));                    // flies over it ...
  assert.ok(!reach(flyer, 0).includes('3,1'));                   // ... but class 1 is never an end cell, even for a flyer
  // destroy the tree with an adjacent Poke from (2,1) facing East
  const s2 = battle(map, [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)]);
  const r = step(s2, { type: 'attack', unit: 0, dir: 1 });
  assert.ok(names(r.events).includes('objectDestroyed'));
  assert.equal(passClass(cellOf(r.state, 3, 1)), 0);
  // next phase for side 0: the cell is walkable
  const s3 = cloneState(r.state); s3.side = 0; s3.units[0].hasMoved = false; s3.units[0].hasActed = false;
  assert.ok(reach(s3, 0).includes('3,1'));
  assert.ok(!reach(s2, 0).includes('3,1'));                      // the earlier state still has the tree
});

// ---------------- attack range ----------------

test('attack: a category 2 object on a cell blocks the ray there; category 0 does not', () => {
  const free = mkMap(8, 3, []);
  const stat = mkMap(8, 3, [P(21, 3, 1)]);
  const tree = mkMap(8, 3, [P(4, 3, 1)]);
  const sh = 1;   // fixture shape 1 = {front, two ahead}
  const a = battle(free, [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 2)]);
  const cells = (st: BattleState, x: number): string[] => keys(rangeCells(D, st.map, x, 1, 1, sh, 1, st.objects));
  assert.deepEqual(cells(a, 2), ['3,1', '4,1']);
  const b = battle(stat, [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 2)]);
  assert.deepEqual(cells(b, 2), []);                             // the statue cell fails the line of fire: no ray, nothing beyond it
  const c = battle(tree, [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 2)]);
  assert.deepEqual(cells(c, 2), ['3,1', '4,1']);                 // a tree (class 1, answers the attack trigger) stays in the list
});

test('attack: object marks are cleared for power 0, drain (0x15) and the four special moves, kept for ordinary damaging moves', () => {
  const s = battle(mkMap(8, 3, [P(23, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 2)]);
  const at = (mv: number): string[] => keys(rangeCells(D, s.map, 2, 1, 1, 1, mv, s.objects));
  assert.deepEqual(at(1), ['3,1', '4,1']);                        // Zap: power 20, no effect 0x15 -> the hedge cell (class 2, category 1) keeps its mark
  assert.deepEqual(at(6), ['4,1']);                               // Growl: power 0 -> cleared
  assert.deepEqual(at(5), ['4,1']);                               // Drain: effect 0x15 -> cleared
  for (const id of [0x47, 0x4b, 0x55, 0x51]) assert.deepEqual(at(id), ['4,1'], 'move ' + id.toString(16));
  assert.deepEqual(at(0x50), ['3,1', '4,1']);
});

test('attack: category 2 and non-answering class 1 objects: a class 1 cell needs an object answering the attack trigger (final filter)', () => {
  const s = battle(mkMap(8, 3, [P(WALL, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 2)]);
  assert.deepEqual(keys(rangeCells(D, s.map, 2, 1, 1, 1, 1, s.objects)), ['4,1']);   // the wall answers nothing -> its cell is dropped (the ray itself is not blocked)
  const t = battle(mkMap(8, 3, [P(4, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 2)]);
  assert.deepEqual(keys(rangeCells(D, t.map, 2, 1, 1, 1, 1, t.objects)), ['3,1', '4,1']);
  // without live objects the legacy path is unchanged
  assert.deepEqual(keys(rangeCells(D, s.map, 2, 1, 1, 1)), ['3,1', '4,1']);
});

test('attack: a facing with only a targetable object is selectable (tree yes, wall / spent pillar no); pillar needs a super effective move', () => {
  const s = battle(mkMap(8, 3, [P(4, 3, 1), P(25, 5, 2)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 0)]);
  const opts = attackTargets(s, 0);
  assert.equal(opts.length, 1);
  assert.deepEqual([opts[0].dir, opts[0].enemies.length, opts[0].objects], [1, 0, [0]]);
  assert.equal(validate(s, { type: 'attack', unit: 0, dir: 1 }).ok, true);
  assert.equal(validate(s, { type: 'attack', unit: 0, dir: 0 }).ok, false);
  assert.ok(legalActions(s).some((a) => a.type === 'attack' && a.dir === 1));
  // the pillar (elemA 1): Poke (type 0) is super effective against it (invented chart code 3), Zap (type 1) is not
  const pillar = battle(mkMap(8, 3, [P(25, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 0), U(2, 0, 1, 2, 2)]);
  assert.equal(attackTargets(pillar, 0).length, 1);
  assert.equal(attackTargets(pillar, 2).length, 0);             // species 1 uses Zap (type 1, neutral against elemA 1): nothing to target at (3,2)... and the pillar is at (3,1)
  const spent = cloneState(pillar); spent.objects![0].state = 1;
  assert.equal(attackTargets(spent, 0).length, 0);
});

// ---------------- destruction ----------------

test('destruction: kind 7 object is destroyed by any hit on its cell: class 0 on the cell, registration released, item roll uses rand(4)', () => {
  const s = battle(mkMap(7, 3, [P(4, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)], {}, 5);
  const before = s.rngState.slice();
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  const ev = r.events.find((e) => e.type === 'objectDestroyed') as Extract<BattleEvent, { type: 'objectDestroyed' }>;
  assert.deepEqual([ev.object, ev.objType, ev.cell.x, ev.cell.y], [0, 4, 3, 1]);
  const c = cellOf(r.state, 3, 1);
  assert.deepEqual([c.g, c.i, c.o, c.l], [0, undefined, undefined, undefined]);
  assert.equal(r.state.objects![0].alive, false);
  assert.equal(s.objects![0].alive, true);                        // the input state is untouched
  assert.equal(cellOf(s, 3, 1).g, 1);
  // one randInt(4) first: the item flag is its result; on 1..3 the attacker gets the tree's item (no battle config here: item 0x86 -> gold, more draws)
  const st = before.slice(); const k = Math.floor((mathRand.step(st) * 4) / 2 ** 32);
  assert.equal(ev.item, k !== 0);
  if (k === 0) assert.deepEqual(r.state.rngState, st);
  else assert.ok(r.events.some((e) => e.type === 'treasure' && e.unit === 0 && e.item === -1));
  // nothing is left to target there
  assert.equal(attackTargets({ ...cloneState(r.state), side: 0 }, 0).filter((o) => o.objects.length > 0).length, 0);
});

test('destruction: happens before the line of fire; a tree two cells ahead falls to a two-cell move even behind a statue', () => {
  const s = battle(mkMap(8, 3, [P(21, 3, 1), P(4, 4, 1)]), [U(0, 0, 1, 2, 1), U(1, 1, 0, 7, 0)]);   // species 1 uses Zap: front + two ahead
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  assert.ok(names(r.events).includes('objectDestroyed'));
  assert.equal(r.state.objects![1].alive, false);
  assert.equal(r.state.objects![0].alive, true);                  // the statue answers no trigger
});

test('gimmick 25: ignored by a neutral move; a super effective hit burns it once (state 1, terrain 27, class 0, object stays)', () => {
  const lava = (m: MapDef): void => { m.cells[1 * 7 + 3].t = 1; };
  const s = battle(mkMap(7, 3, [P(25, 3, 1)], lava), [U(0, 0, 1, 2, 1), U(1, 1, 0, 4, 1)]);       // species 1: Zap (type 1, front + two ahead), neutral against elem 1
  assert.equal(passClass(cellOf(s, 3, 1)), 2);                    // the pillar's class overrides the lava class 3
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });         // valid because of the enemy two cells ahead
  assert.ok(!names(r.events).includes('objectChanged'));
  assert.equal(r.state.objects![0].state, 0);
  const s2 = battle(mkMap(7, 3, [P(25, 3, 1)], lava), [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)]);       // species 0: Poke (type 0), super effective against elem 1
  const r2 = step(s2, { type: 'attack', unit: 0, dir: 1 });
  const ch = r2.events.find((e) => e.type === 'objectChanged') as Extract<BattleEvent, { type: 'objectChanged' }>;
  assert.deepEqual([ch.reason, ch.state], ['burnt', 1]);
  const tc = r2.events.find((e) => e.type === 'terrainChanged') as Extract<BattleEvent, { type: 'terrainChanged' }>;
  assert.deepEqual(tc.cells, [{ x: 3, y: 1, terrain: 27, passClass: 0 }]);
  const c = cellOf(r2.state, 3, 1);
  assert.deepEqual([c.t, c.g], [27, 0]);
  assert.equal(c.i, 0);                                           // the burnt pillar stays registered (prop B)
  assert.equal(r2.state.objects![0].alive, true);
  assert.equal(passClass(c), 0);                                  // kingdom 1 walkway
  assert.equal(cellOf(s2, 3, 1).t, 1);                            // input untouched
  // no item roll for pillars: the stream did not advance
  assert.deepEqual(r2.state.rngState, s2.rngState);
  // a second super effective hit does nothing (state != 0)
});

test('pillar: a burnt pillar is not targetable and a second hit changes nothing', () => {
  const s = battle(mkMap(7, 3, [P(25, 3, 1)], (m) => { m.cells[1 * 7 + 3].t = 1; }), [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0), U(2, 0, 0, 3, 2)]);
  const burn = step(s, { type: 'attack', unit: 0, dir: 1 }).state;
  const again = cloneState(burn); again.side = 0; again.units.find((u) => u.id === 2)!.hasActed = false;
  assert.equal(attackTargets(again, 2).filter((o) => o.objects.length).length, 0);
});

// ---------------- landing hooks ----------------

test('landing: warp carries the unit to the other warp of the same type (random free neighbour of the destination)', () => {
  const map = mkMap(8, 5, [P(GT.GIMMICK_79, 1, 2, { params: [0] }), P(GT.GIMMICK_79, 6, 2, { params: [0] })]);
  const s = battle(map, [U(0, 0, 0, 0, 2), U(1, 1, 1, 7, 4)]);
  const l = landingOf({ ...s, units: s.units.map((u) => (u.id === 0 ? { ...u, x: 1, y: 2 } : u)) }, s.units[0], 2 * 8 + 1);
  assert.deepEqual([l!.kind, l!.dest, l!.destObject], ['warp', 2 * 8 + 6, 1]);
  const r = moveEnd(s, 0, { x: 1, y: 2 });
  const tr = r.events.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>;
  assert.equal(tr.kind, 'warp');
  const u = r.state.units[0];
  assert.ok(Math.abs(u.x - 6) <= 1 && Math.abs(u.y - 2) <= 1 && !(u.x === 6 && u.y === 2), 'lands on a neighbour of the destination warp: ' + u.x + ',' + u.y);
  // deterministic: one rand(n) with n = number of candidate cells
  const st = s.rngState.slice(); const k = Math.floor((mathRand.step(st) * 8) / 2 ** 32);
  assert.deepEqual([u.x, u.y], [[6, 1], [7, 1], [7, 2], [7, 3], [6, 3], [5, 3], [5, 2], [5, 1]][k]);
  assert.deepEqual(r.state.rngState, st);
  // a lone warp (no partner) does nothing
  const lone = battle(mkMap(8, 5, [P(GT.GIMMICK_79, 1, 2)]), [U(0, 0, 0, 0, 2), U(1, 1, 1, 7, 4)]);
  const r2 = moveEnd(lone, 0, { x: 1, y: 2 });
  assert.deepEqual([r2.state.units[0].x, r2.state.units[0].y], [1, 2]);
  assert.deepEqual(r2.state.rngState, lone.rngState);
});

test('arrival timing (D 1): not after the move step; at the action end (Wait / Attack) and at the end of the phase for a unit that did not act', () => {
  const map = mkMap(8, 5, [P(GT.GIMMICK_79, 1, 2, { params: [0] }), P(GT.GIMMICK_79, 6, 2, { params: [0] })]);
  const s = battle(map, [U(0, 0, 0, 0, 2), U(1, 1, 1, 7, 4)]);
  const mv = step(s, { type: 'move', unit: 0, to: { x: 1, y: 2 } });
  assert.ok(!names(mv.events).includes('transported'));                       // the move step only sets the cell
  assert.deepEqual([mv.state.units[0].x, mv.state.units[0].y], [1, 2]);
  const w = step(mv.state, { type: 'wait', unit: 0 });
  assert.deepEqual(names(w.events).filter((n) => n === 'waited' || n === 'transported'), ['waited', 'transported']);   // -> ->
  const e = step(mv.state, { type: 'endTurn' });                              // moved, never acted: endPhase
  assert.equal(names(e.events).indexOf('transported') >= 0 && names(e.events).indexOf('transported') < names(e.events).indexOf('turnStart'), true);
  const still = step(battle(map, [U(0, 0, 0, 1, 2), U(1, 1, 1, 7, 4)]), { type: 'endTurn' });   // standing on the warp from the start: carried at the phase end
  assert.ok(names(still.events).includes('transported'));
  const g = names(still.events), on = g.indexOf('unitPanGate'), off = g.lastIndexOf('unitPanGate');   // bit 1 of ctx + 0xBEE4 around the endPhase arrival only
  assert.ok(on >= 0 && on < g.indexOf('transported') && g.indexOf('transported') < off);
  assert.deepEqual(still.events.filter((x) => x.type === 'unitPanGate').map((x) => (x as { on: boolean }).on), [true, false]);
  assert.ok(!names(w.events).includes('unitPanGate'));                         // not at the action end
  const flagged = battle(map, [U(0, 0, 0, 1, 2), U(1, 1, 1, 7, 4)]); flagged.units[0].noStatusKill = true;   // +0xC bit 0: no arrival
  assert.ok(!names(step(flagged, { type: 'endTurn' }).events).includes('transported'));
});

test('landing: warp falls back to the warp cell itself when no neighbour is free, and fails when that is occupied', () => {
  const map = mkMap(5, 3, [P(GT.GIMMICK_79, 0, 0), P(GT.GIMMICK_79, 4, 0)], (m) => { for (const x of [3, 4]) m.cells[1 * 5 + x].t = 2; });
  // (3,1) and (4,1) are deep water (class 3, not enterable for a Normal-type); (3,0) is the only free neighbour -> it holds a unit
  const s = battle(map, [U(0, 0, 0, 1, 0), U(1, 1, 1, 3, 0)]);
  const r = moveEnd(s, 0, { x: 0, y: 0 });
  // only the warp cell is left: the unit lands on (4,0) and STAYS there: the warp's own placement runs under ctx bit 0
  // and the warp handler returns at once while that bit is set, so the arrival on warp (4,0) does not carry it back (the old ping-pong bug)
  const tr = r.events.filter((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>[];
  assert.deepEqual(tr.map((e) => [e.to.x, e.to.y]), [[4, 0]]);
  assert.deepEqual([r.state.units[0].x, r.state.units[0].y], [4, 0]);
  // a later action from the exit works normally (the unit is carried only when it ends an action on a warp: here it waits on (4,0) again)
  const s2 = battle(map, [U(0, 0, 0, 1, 0), U(1, 1, 1, 3, 0), U(2, 1, 1, 4, 0)]);
  const r2 = moveEnd(s2, 0, { x: 0, y: 0 });
  assert.deepEqual([r2.state.units[0].x, r2.state.units[0].y], [0, 0]);     // everything occupied: the unit stays
});

test('landing: two warps whose neighbours are all blocked do not ping-pong (every warp map with cube-blocked pads, e.g. 10_00): one carry, the unit stays', () => {
  const map = mkMap(5, 3, [P(GT.GIMMICK_79, 0, 0), P(GT.GIMMICK_79, 4, 0)], (m) => { for (const x of [0, 1, 3, 4]) m.cells[1 * 5 + x].t = 2; m.cells[0 * 5 + 1].t = 2; m.cells[0 * 5 + 3].t = 2; });
  const s = battle(map, [U(0, 0, 0, 0, 0), U(1, 1, 1, 2, 2)]);
  s.units[0].x = 0; s.units[0].y = 0;
  const r = step(s, { type: 'wait', unit: 0 });
  const tr = r.events.filter((e) => e.type === 'transported');
  assert.equal(tr.length, 1);
  assert.deepEqual([r.state.units[0].x, r.state.units[0].y], [4, 0]);
});

test('landing: lift carries one cell in its facing; blocked by a unit or by the board edge', () => {
  const map = mkMap(6, 5, [P(GT.LIFT, 2, 2, { facing: 1 })]);
  const s = battle(map, [U(0, 0, 0, 0, 2), U(1, 1, 1, 5, 4)]);
  const r = moveEnd(s, 0, { x: 2, y: 2 });
  assert.deepEqual([r.state.units[0].x, r.state.units[0].y], [3, 2]);
  assert.equal((r.events.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>).kind, 'lift');
  const s2 = battle(map, [U(0, 0, 0, 0, 2), U(1, 1, 1, 3, 2)]);
  assert.deepEqual([moveEnd(s2, 0, { x: 2, y: 2 }).state.units[0].x], [2]);     // occupied target
  const edge = battle(mkMap(6, 5, [P(GT.LIFT, 5, 2, { facing: 1 })]), [U(0, 0, 0, 3, 2), U(1, 1, 1, 0, 4)]);
  assert.deepEqual([moveEnd(edge, 0, { x: 5, y: 2 }).state.units[0].x], [5]);    // clamped onto itself: occupied by the mover
  // facing N / S / W
  for (const [f, ex, ey] of [[0, 2, 1], [2, 2, 3], [3, 1, 2]] as [number, number, number][]) {
    const t = battle(mkMap(6, 5, [P(GT.LIFT, 2, 2, { facing: f })]), [U(0, 0, 0, 0, 2), U(1, 1, 1, 5, 4)]);
    const u = moveEnd(t, 0, { x: 2, y: 2 }).state.units[0];
    assert.deepEqual([u.x, u.y], [ex, ey], 'facing ' + f);
  }
});

test('landing: gimmick 74 takes the first free enterable cell of its point list; ground only (a flyer is not carried)', () => {
  // mode 2: the points are cells (a, b) -> {x, y}
  const ramp = P(GT.GIMMICK_74, 1, 1, { mode: 2, cells: [{ x: 4, y: 1 }, { x: 4, y: 2 }, { x: 4, y: 3 }], params: [] });
  const s = battle(mkMap(6, 5, [ramp]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 5, 4), U(2, 1, 1, 4, 1)]);
  const r = moveEnd(s, 0, { x: 1, y: 1 });
  assert.deepEqual([r.state.units[0].x, r.state.units[0].y], [4, 2]);                       // (4,1) holds a unit
  assert.equal((r.events.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>).kind, 'ramp');
  const walled = battle(mkMap(6, 5, [ramp], (m) => { m.cells[2 * 6 + 4].t = 2; }), [U(0, 0, 0, 0, 1), U(1, 1, 1, 5, 4), U(2, 1, 1, 4, 1)]);
  assert.deepEqual([moveEnd(walled, 0, { x: 1, y: 1 }).state.units[0].y], [3]);   // (4,2) is deep water for a Normal-type
  const fly = battle(mkMap(6, 5, [ramp]), [U(0, 0, 5, 0, 1), U(1, 1, 1, 5, 4)]);
  assert.deepEqual([moveEnd(fly, 0, { x: 1, y: 1 }).state.units[0].x], [1]);
});

test('landing: gimmick 84: points[N-1] in state 0, points[0] otherwise; refused when that cell holds an object or a unit', () => {
  const cube = P(GT.CUBE, 1, 1, { mode: 2, cells: [{ x: 4, y: 1 }, { x: 5, y: 1 }], params: [] });
  const s = battle(mkMap(7, 3, [cube]), [U(0, 0, 0, 1, 1), U(1, 1, 1, 6, 2)]);
  assert.equal(landingOf(s, s.units[0], 1 * 7 + 1)!.dest, 1 * 7 + 5);          // state 0 -> the last point
  const w = cloneState(s); w.objects![0].state = 1;
  assert.equal(landingOf(w, w.units[0], 1 * 7 + 1)!.dest, 1 * 7 + 4);          // state != 0 -> the first point
  const r = moveEnd(battle(mkMap(7, 3, [cube]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 2)]), 0, { x: 1, y: 1 });
  assert.deepEqual([r.state.units[0].x, (r.events.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>).kind], [5, 'cube']);
  const unitThere = battle(mkMap(7, 3, [cube]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 5, 1)]);
  assert.equal(moveEnd(unitThere, 0, { x: 1, y: 1 }).state.units[0].x, 1);
  const objThere = battle(mkMap(7, 3, [cube, P(4, 5, 1)]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 2)]);
  assert.equal(moveEnd(objThere, 0, { x: 1, y: 1 }).state.units[0].x, 1);
});

test('gimmick 84 ferry: the cube moves to the far cell before the unit arrives, the old cell turns into void, the state flips, the next ride goes back', () => {
  const cube = P(GT.CUBE, 1, 1, { mode: 2, cells: [{ x: 1, y: 1 }, { x: 4, y: 1 }], params: [] });
  const mk = () => battle(mkMap(7, 3, [cube], (m) => { m.cells[1 * 7 + 4].m = 1; }), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 2)]);
  const s = mk();
  assert.equal(passClass(cellOf(s, 4, 1)), 1);                                  // void until the cube is there
  const r = moveEnd(s, 0, { x: 1, y: 1 });
  const u = r.state.units[0];
  assert.deepEqual([u.x, u.y], [4, 1]);
  assert.equal(passClass(cellOf(r.state, 1, 1)), 1);                            // old cell: class 1, registration released
  assert.equal(cellOf(r.state, 1, 1).i, undefined);
  assert.equal(passClass(cellOf(r.state, 4, 1)), 0);
  assert.equal(cellOf(r.state, 4, 1).i, 0);
  assert.deepEqual([r.state.objects![0].x, r.state.objects![0].state], [4, 1]);
  assert.ok(r.events.some((e) => e.type === 'objectChanged' && e.reason === 'moved'));
  assert.equal(r.events.filter((e) => e.type === 'transported').length, 1);     // no ping-pong: the arrival on the cube's new cell is not carried on (bit 0)
  assert.ok(reachableCells(cloneState({ ...r.state, units: r.state.units.map((x) => ({ ...x, hasMoved: false, hasActed: false })) }), 0).length > 1, 'the rider can walk on');
  // the next turn: stepping on the cube again carries it back to point 0
  const t = cloneState(r.state); t.side = 0; t.units[0].hasMoved = false; t.units[0].hasActed = false; t.units[0].x = 3; t.units[0].y = 1;
  const back = moveEnd(t, 0, { x: 4, y: 1 });
  assert.deepEqual([back.state.units[0].x, back.state.objects![0].x, back.state.objects![0].state], [1, 1, 0]);
});

test('landing: gimmick 68: point 0 must be free; with several points the first free enterable one after it is the destination', () => {
  const pas = P(GT.GIMMICK_68, 1, 1, { mode: 2, cells: [{ x: 3, y: 0 }, { x: 4, y: 0 }, { x: 5, y: 0 }], params: [] });
  const s = battle(mkMap(7, 3, [pas]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 2), U(2, 1, 1, 4, 0)]);
  const r = moveEnd(s, 0, { x: 1, y: 1 });
  assert.deepEqual([r.state.units[0].x, r.state.units[0].y], [5, 0]);                      // (4,0) is occupied
  const blocked = battle(mkMap(7, 3, [pas]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 2), U(2, 1, 1, 3, 0)]);
  assert.deepEqual([moveEnd(blocked, 0, { x: 1, y: 1 }).state.units[0].x], [1]);   // point 0 occupied: no hook
  const one = P(GT.GIMMICK_68, 1, 1, { mode: 2, cells: [{ x: 3, y: 0 }], params: [] });
  const s1 = battle(mkMap(7, 3, [one]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 2)]);
  assert.deepEqual([moveEnd(s1, 0, { x: 1, y: 1 }).state.units[0].x], [3]);
});

test('landing: a passage pair does not bounce the unit back: the carry runs under the bit-0 guard; next turn it walks off', () => {
  // one-point pair (the grass pairs of 04_00 / 15_00 use the same handler): A (3,0) carries to (5,0), B (5,0) carries to (3,0)
  const mk = (): BattleState => battle(mkMap(7, 3, [P(GT.GIMMICK_68, 3, 0, { mode: 2, cells: [{ x: 5, y: 0 }], params: [] }), P(GT.GIMMICK_68, 5, 0, { mode: 2, cells: [{ x: 3, y: 0 }], params: [] })]),
    [U(0, 0, 0, 2, 0), U(1, 1, 1, 6, 2)]);
  const s = mk();
  const a = step(s, { type: 'move', unit: 0, to: { x: 3, y: 0 } });
  const b = step(a.state, { type: 'wait', unit: 0 });
  const tr = a.events.concat(b.events).filter((e) => e.type === 'transported');
  assert.equal(tr.length, 1, 'exactly one carry per action');
  const u = b.state.units.find((v) => v.id === 0)!;
  assert.deepEqual([u.x, u.y], [5, 0]);
  // next turn: the unit moves off the exit cell normally and is not carried again
  const c0 = step(b.state, { type: 'endTurn' }), c = step(c0.state, { type: 'endTurn' });   // army 0's phase ends, army 1 passes, army 0 again
  assert.equal(c0.events.concat(c.events).some((ev) => ev.type === 'transported'), false);
  const turn2 = c.state.units.find((v) => v.id === 0)!;
  assert.deepEqual([turn2.x, turn2.y], [5, 0], 'the other army\'s turn does not re-trigger the exit');
  const d = step(c.state, { type: 'move', unit: 0, to: { x: 5, y: 1 } });
  const e = step(d.state, { type: 'wait', unit: 0 });
  assert.equal(e.events.concat(d.events).some((ev) => ev.type === 'transported'), false);
  const f = e.state.units.find((v) => v.id === 0)!;
  assert.deepEqual([f.x, f.y], [5, 1]);
});

// ---------------- flood gates ----------------

function gateState(s: BattleState): string[] {
  const out: string[] = [];
  for (const [x, y] of [[1, 0], [3, 0], [0, 1], [2, 1]]) out.push(`${x},${y}:${cellOf(s, x, y).t}/${cellOf(s, x, y).g}`);
  return out;
}
// gate A (type 32) at (0,0) with points (0,1); gate B (type 34) at (4,0) with points (2,1); the extra checked cells: both gate origins
const gateMap = (): MapDef => mkMap(6, 3, [
  P(GT.GIMMICK_32, 1, 0, { mode: 2, cells: [{ x: 0, y: 1 }], params: [] }),
  P(GT.GIMMICK_34, 3, 0, { mode: 2, cells: [{ x: 2, y: 1 }], params: [] })]);

test('flood gates: toggle table of for both gates and both start states', () => {
  const run = (pull: number, sa: number, sb: number): { gates: string[]; a: number; b: number } => {
    const s = battle(gateMap(), [U(0, 0, 0, 5, 2), U(1, 1, 1, 5, 1)]);
    s.objects![0].state = sa; s.objects![1].state = sb;
    toggleFloodGate(s, pull, () => {});
    return { gates: gateState(s), a: s.objects![0].state, b: s.objects![1].state };
  };
  // expectations derived by hand (cells listed: A origin (1,0), B origin (3,0), A point (0,1), B point (2,1); terrain / class)
  // pull A (32), A = 0, B = 1: A's origin water, the partner's origin water (partner state 1), both point sets water
  assert.deepEqual(run(0, 0, 1), { gates: ['1,0:2/3', '3,0:2/3', '0,1:2/3', '2,1:2/3'], a: 1, b: 1 });
  // pull A, A = 0, B = 0: A's origin and points water; B's points ground; B's origin untouched
  assert.deepEqual(run(0, 0, 0), { gates: ['1,0:2/3', '3,0:0/0', '0,1:2/3', '2,1:27/0'], a: 1, b: 0 });
  // pull A, A = 1, B = 1: A's origin becomes a closed gate (terrain 27, class 1), B's origin ground, both point sets ground
  assert.deepEqual(run(0, 1, 1), { gates: ['1,0:27/1', '3,0:27/0', '0,1:27/0', '2,1:27/0'], a: 0, b: 1 });
  // pull A, A = 1, B = 0: only A's origin closes; A's points ground; B's points ground
  assert.deepEqual(run(0, 1, 0), { gates: ['1,0:27/1', '3,0:0/0', '0,1:27/0', '2,1:27/0'], a: 0, b: 0 });
  // pull B (34), B = 0, A = 1: B's origin water, both point sets water
  assert.deepEqual(run(1, 1, 0), { gates: ['1,0:0/0', '3,0:2/3', '0,1:2/3', '2,1:2/3'], a: 1, b: 1 });
  // pull B, B = 0, A = 0: B's origin ground / 0, both point sets ground
  assert.deepEqual(run(1, 0, 0), { gates: ['1,0:0/0', '3,0:27/0', '0,1:27/0', '2,1:27/0'], a: 0, b: 1 });
  // pull B, B = 1, A = 1: B's origin closed (27 / 1), B's points ground, A's points water
  assert.deepEqual(run(1, 1, 1), { gates: ['1,0:0/0', '3,0:27/1', '0,1:2/3', '2,1:27/0'], a: 1, b: 0 });
  // a gate without its partner does nothing
  const lone = battle(mkMap(6, 3, [P(GT.GIMMICK_32, 1, 0, { mode: 2, cells: [{ x: 0, y: 1 }], params: [] })]), [U(0, 0, 0, 5, 2), U(1, 1, 1, 5, 1)]);
  const evs: BattleEvent[] = [];
  toggleFloodGate(lone, 0, (e) => evs.push(e));
  assert.deepEqual([evs.length, lone.objects![0].state], [0, 1]);
});

test('gimmick 33: stepping on it pulls the linked gate; the event lists the changed cells; units on water cells are the sweep hook', () => {
  const m = mkMap(6, 3, [
    P(GT.GIMMICK_32, 1, 0, { mode: 2, cells: [{ x: 0, y: 1 }], params: [] }),
    P(GT.GIMMICK_34, 3, 0, { mode: 2, cells: [{ x: 2, y: 1 }], params: [] }),
    P(GT.GIMMICK_33, 4, 2)]);
  const s = battle(m, [U(0, 0, 0, 3, 2), U(1, 1, 1, 5, 1)]);
  const r = moveEnd(s, 0, { x: 4, y: 2 });
  const tc = r.events.find((e) => e.type === 'terrainChanged') as Extract<BattleEvent, { type: 'terrainChanged' }>;
  assert.equal(tc.reason, 'gate');
  const pr = r.events.filter((e) => e.type === 'objectChanged' && e.reason === 'pressed') as Extract<BattleEvent, { type: 'objectChanged' }>[];
  assert.deepEqual(pr.map((e) => [e.object, e.objType]), [[2, GT.GIMMICK_33]]);   // the switch itself reports the press (its prop plays once)
  assert.equal(r.state.objects![0].state, 0);                      // gate A was state 1 -> pulled to 0
  assert.equal(cellOf(r.state, 1, 0).t, 27);
  assert.equal(cellOf(r.state, 1, 0).g, 1);
  assert.equal(passClass(cellOf(r.state, 1, 0)), 1);               // a closed gate blocks
  assert.equal(cellOf(s, 1, 0).g, 0);                              // input untouched
  // a flyer is not "stepping on" a ground-only switch
  const f = battle(m, [U(0, 0, 5, 3, 2), U(1, 1, 1, 5, 1)]);
  assert.ok(!names(moveEnd(f, 0, { x: 4, y: 2 }).events).includes('terrainChanged'));
});

test('gimmick 32 sweep: units on flooded cells slide to a ring-1 cell and take the switch\'s water hit', () => {
  // gate A (32) at (1,0), points (1,1) (1,2); gate B (34) at (5,0), points (5,2). Switch A at (3,4). Gate A starts in state 0 here: pulling it floods (case 0 with B = 1).
  const m = mkMap(7, 5, [
    P(GT.GIMMICK_32, 1, 0, { mode: 2, cells: [{ x: 1, y: 1 }, { x: 1, y: 2 }], params: [] }),
    P(GT.GIMMICK_34, 5, 0, { mode: 2, cells: [{ x: 5, y: 2 }], params: [] }),
    P(GT.GIMMICK_33, 3, 4)]);
  const mk = (units: UnitSetup[], seed = 1, rules: Partial<Rules> = {}): BattleState => {
    const s = newBattle(setup(m, units, {}, rules), seed);
    s.objects![0].state = 0;
    return s;
  };
  // presser (side 0) walks onto the switch; a Normal unit on gate A's point (1,1), a Water unit (Foomon) on (1,2), a flyer on B's point (5,2)
  const s = mk([U(0, 0, 0, 3, 3), U(1, 1, 0, 1, 1), U(2, 1, 2, 1, 2), U(3, 1, 5, 5, 2)]);
  const r = moveEnd(s, 0, { x: 3, y: 4 });
  const sw = r.events.filter((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>[];
  assert.deepEqual(sw.map((e) => [e.unit, e.kind, e.object]), [[1, 'sweep', 0]]);      // only the Normal unit: Water types and flyers stay
  const to = sw[0].to;
  // ring 1 of (1,1) without (-1,-1): (1,0) N is the gate (water), (2,0), (2,1), (2,2), (1,2) has a unit, (0,2), (0,1); (0,0) is never a candidate (mask 0xFE)
  assert.ok(['2,0', '2,1', '2,2', '0,2', '0,1'].includes(`${to.x},${to.y}`), `${to.x},${to.y}`);
  const u1 = r.state.units.find((u) => u.id === 1)!;
  assert.deepEqual([u1.x, u1.y], [to.x, to.y]);
  const hit = r.events.filter((e) => e.type === 'objectHit') as Extract<BattleEvent, { type: 'objectHit' }>[];
  assert.deepEqual(hit.map((e) => [e.object, e.target]), [[2, 1]]);                      // the SWITCH instance hits the moved unit
  assert.ok(hit[0].damage > 0);
  assert.equal(u1.hp, s.units.find((u) => u.id === 1)!.hp - hit[0].damage);
  // deterministic: same seed, same cell
  const r2 = moveEnd(mk([U(0, 0, 0, 3, 3), U(1, 1, 0, 1, 1), U(2, 1, 2, 1, 2), U(3, 1, 5, 5, 2)]), 0, { x: 3, y: 4 });
  assert.equal(hashState(r2.state), hashState(r.state));
  // a unit with the +0xC bit 0 flag (noStatusKill) is not swept off a gate point under Water rules
  const f = mk([U(0, 0, 0, 3, 3), U(1, 1, 0, 1, 1), U(9, 1, 1, 6, 4)]);
  f.units.find((u) => u.id === 1)!.noStatusKill = true;
  assert.ok(!names(moveEnd(f, 0, { x: 3, y: 4 }).events).includes('transported'));
});

test('gimmick 32 sweep: crowded ring 1 falls back to ring 2; a full board falls back to the camp cell, then to the first free cell in index order', () => {
  // gate A at (2,0) point (2,2) on a 5x5 map; the unit on (2,2); ring 1 of (2,2) all blocked by pass-class-1 walls (type 22) except none -> ring 2
  const walls = [[1, 1], [2, 1], [3, 1], [3, 2], [3, 3], [2, 3], [1, 3], [1, 2]].map(([x, y]) => P(WALL, x, y));
  const m = mkMap(5, 5, [P(GT.GIMMICK_32, 2, 0, { mode: 2, cells: [{ x: 2, y: 2 }], params: [] }), P(GT.GIMMICK_34, 4, 4, { mode: 2, cells: [], params: [] }), ...walls]);
  const s = battle(m, [U(0, 0, 0, 2, 2), U(1, 1, 1, 0, 4)]);
  s.objects![0].state = 0;
  const sw = toggleFloodGate(s, 0, () => {}, streamOf(mathRand, mathRand.init(5)));
  assert.equal(sw!.units.length, 1);
  const d = sw!.units[0].dest, dx = d % 5 - 2, dy = Math.floor(d / 5) - 2;
  assert.ok(Math.max(Math.abs(dx), Math.abs(dy)) === 2, `ring 2: ${d}`);
  assert.equal(sw!.hit, true);
  // closing gate B (34) with A = 0: case 7 sweeps every unit on B's origin and points (no type / flyer test) and the switch does not hit
  const m2 = mkMap(5, 3, [P(GT.GIMMICK_32, 0, 0, { mode: 2, cells: [], params: [] }), P(GT.GIMMICK_34, 2, 1, { mode: 2, cells: [{ x: 3, y: 1 }], params: [] })]);
  const c = battle(m2, [U(0, 0, 5, 2, 1), U(1, 1, 2, 3, 1)]);
  c.objects![0].state = 0;                                      // O = 0, B stays state 1 -> case 7
  const sc = toggleFloodGate(c, 1, () => {}, streamOf(mathRand, mathRand.init(5)));
  assert.deepEqual([sc!.units.map((x) => x.cell), sc!.hit], [[1 * 5 + 2, 1 * 5 + 3], false]);
  // nothing free in either ring: (0,0) holds a pass-class-0 object (type 50), so only the camp try (centre may hold an object) reaches it; without a camp: 0x100
  const tiny = mkMap(3, 3, [P(50, 0, 0), P(GT.GIMMICK_32, 1, 0, { mode: 2, cells: [{ x: 1, y: 1 }], params: [] }), P(GT.GIMMICK_34, 2, 2, { mode: 2, cells: [], params: [] }),
    ...[[2, 0], [0, 1], [0, 2], [1, 2]].map(([x, y]) => P(WALL, x, y))]);
  const pull = (camps?: Rules['camps']): number[] => {
    const t0 = newBattle(setup(tiny, [U(0, 0, 0, 1, 1), U(1, 1, 1, 2, 1)], {}, { camps }), 1);
    t0.objects![1].state = 0;
    return toggleFloodGate(t0, 1, () => {}, streamOf(mathRand, mathRand.init(5)))!.units.map((x) => x.dest);
  };
  assert.deepEqual(pull(), [0x100]);
  assert.deepEqual(pull({ 0: { x: 0, y: 0 } }), [0]);
});

// ---------------- gimmick 56 ----------------

test('gimmick 56: a hit puts the linked instance in a gimmick slot (value 3) of every unit of the bell\'s team; the stage engine gives Atk +1', () => {
  const RA: Partial<Rules> = { abilities: true, status: true };
  const bellMap = (param: number, helper = true): MapDef => mkMap(7, 3, [P(56, 3, 1, { mode: 1, params: [param] }), ...(helper ? [P(130, 6, 2, { mode: 0, params: [] })] : [])]);
  const units = [U(0, 0, 0, 2, 1), U(1, 0, 0, 0, 0), U(2, 1, 1, 6, 0)];
  const ring = (s: BattleState) => step(s, { type: 'attack', unit: 0, dir: 1 });
  const s = newBattle(setup(bellMap(0), units, {}, RA), 1);
  const r = ring(s);
  const ev = r.events.find((e) => e.type === 'objectChanged' && e.reason === 'rung') as Extract<BattleEvent, { type: 'objectChanged' }>;
  assert.deepEqual(ev.units, [0, 1]);                                           // param 0: the player's army (turn slot 0)
  const u0 = r.state.units.find((u) => u.id === 0)!, u2 = r.state.units.find((u) => u.id === 2)!;
  assert.deepEqual(u0.gimmickSlots![0], { obj: 1, value: 3 });
  assert.equal(u0.stages[0], 5);
  assert.equal(r.state.units.find((u) => u.id === 1)!.stages[0], 5);
  assert.equal(u2.gimmickSlots, undefined);
  assert.deepEqual([r.state.objects![0].alive, r.state.objects![0].handle], [true, 2]);
  // param 1: the other army
  const e = ring(newBattle(setup(bellMap(1), units, {}, RA), 1));
  assert.deepEqual((e.events.find((x) => x.type === 'objectChanged' && x.reason === 'rung') as Extract<BattleEvent, { type: 'objectChanged' }>).units, [2]);
  assert.equal(e.state.units.find((u) => u.id === 2)!.stages[0], 5);
  // no live instance of the linked type: the slot gets value 3 but no instance, so no stage change
  const n = ring(newBattle(setup(bellMap(0, false), units, {}, RA), 1));
  assert.deepEqual([n.state.units[0].gimmickSlots![0], n.state.units[0].stages[0]], [{ obj: -1, value: 3 }, 4]);
  // ring counter: 0x1F -> 2 -> 1 -> 0, the third ring breaks the bell (origin pass class 0)
  const t = newBattle(setup(bellMap(0), units, {}, RA), 1);
  t.objects![0].handle = 1;
  const b = ring(t);
  assert.ok(names(b.events).includes('objectDestroyed'));
  assert.deepEqual([b.state.objects![0].alive, cellOf(b.state, 3, 1).g, cellOf(b.state, 3, 1).i], [false, 0, undefined]);
  // slot values count down at the owner army's phase start; the bonus ends when the value reaches 0 (3 own phase starts)
  let st = r.state;
  const seq: number[] = [];
  for (let k = 0; k < 6; k++) { st = step(st, { type: 'endTurn' }).state; seq.push(st.units.find((u) => u.id === 0)!.gimmickSlots![0].value); }
  assert.deepEqual(seq, [3, 2, 2, 1, 1, 0]);
  assert.equal(st.units.find((u) => u.id === 0)!.stages[0], 4);
  // hashed and cloned
  const c = cloneState(r.state); c.units[0].gimmickSlots![0].value = 2;
  assert.notEqual(hashState(c), hashState(r.state));
  assert.equal(r.state.units[0].gimmickSlots![0].value, 3);
});

test('attack kind 3: every unit in the object\'s area heals floor(maxHP * initByte / 100), capped at the missing HP', () => {
  const s = battle(mkMap(7, 3, [P(140, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 4, 2), U(2, 1, 1, 6, 0)]);
  const [a, b, c] = s.units;
  a.hp = a.maxHp - 1; b.hp = 1; c.hp = 1;
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  const heals = r.events.filter((e) => e.type === 'objectHeal') as Extract<BattleEvent, { type: 'objectHeal' }>[];
  assert.deepEqual(heals.map((e) => [e.unit, e.amount]).sort(), [[0, 1], [1, Math.floor(b.maxHp * 30 / 100)]]);   // (6,0) is outside the area
  assert.equal(r.state.units.find((u) => u.id === 1)!.hp, 1 + Math.floor(b.maxHp * 30 / 100));
});

test('recovery site: heal initByte % and cure by effect; spent with counter 2 + rand(4); the turn tick refills it at counter 0', () => {
  const RS: Partial<Rules> = { status: true };
  const mk = (type: number, hp: (m: number) => number, status = 0) => {
    const s = newBattle(setup(mkMap(5, 3, [P(type, 2, 1)]), [U(0, 0, 0, 1, 1), U(1, 1, 1, 4, 2)], {}, RS), 1);
    s.units[0].hp = hp(s.units[0].maxHp); s.units[0].status = status; if (status) s.units[0].statusCount = 3;
    return s;
  };
  // the unit arrives on the site (some statuses could not take a move action): call the move-end processing directly
  const go = (s: BattleState): { state: BattleState; events: BattleEvent[] } => {
    const events: BattleEvent[] = [];
    s.units[0].x = 2;
    onLanded(s, s.units[0], streamOf(mathRand, mathRand.init(3)), (e) => events.push(e));
    return { state: s, events };
  };
  // Hot Spring (0x37): hurt and poisoned -> heals 30 % and cures; spent (state 1, counter 2..5)
  const a = go(mk(28, (m) => 1, 3));
  const u = a.state.units[0], m = u.maxHp;
  assert.deepEqual([u.hp, u.status], [Math.min(m, 1 + Math.floor(m * 30 / 100)), 0]);
  const hs = a.state.objects![0];
  assert.equal(hs.state, 1);
  assert.ok(hs.handle! >= 2 && hs.handle! <= 5);
  assert.deepEqual(names(a.events).filter((n) => n === 'objectHeal' || n === 'statusCured'), ['objectHeal', 'statusCured']);
  // spent: a second visit does nothing
  const a2 = cloneState(a.state); a2.units[0].hp = 1;
  assert.equal(names(go(a2).events).length, 0);
  // Hot Spring at full HP and no status: nothing (stays state 0); full HP with status 8 (untargetable): nothing
  assert.equal(go(mk(28, (x) => x)).state.objects![0].state, 0);
  assert.equal(go(mk(28, (x) => x, 8)).state.objects![0].state, 0);
  // Oasis (0x40): full HP -> nothing; hurt -> heal, no cure
  assert.equal(go(mk(69, (x) => x, 3)).state.objects![0].state, 0);
  const o = go(mk(69, () => 1, 3));
  assert.deepEqual([o.state.units[0].status, o.state.objects![0].state], [3, 1]);
  // 0x27: only status 3 / 4, cured; initByte 0 -> no heal; type 141 is not a refill type -> not spent
  const p = go(mk(141, () => 1, 4));
  assert.deepEqual([p.state.units[0].status, p.state.units[0].hp, p.state.objects![0].state], [0, 1, 0]);
  assert.equal(go(mk(141, () => 1, 2)).state.units[0].status, 2);
  // a flyer does not use a ground-only site
  const f = newBattle(setup(mkMap(5, 3, [P(28, 2, 1)]), [U(0, 0, 5, 1, 1), U(1, 1, 1, 4, 2)], {}, RS), 1);
  f.units[0].hp = 1;
  assert.equal(go(f).state.objects![0].state, 0);
  // the turn tick: counter -1 each time the turn counter steps (after slot 0's phase); refilled at 0
  let st = a.state; const k = hs.handle!;
  const seen: number[] = [];
  for (let i = 0; i < 2 * k; i++) { st = step(st, { type: 'endTurn' }).state; seen.push(st.objects![0].state); }
  assert.equal(seen.indexOf(0), 2 * k - 2);                       // phases 2, 4, ...: the k-th tick (after slot 0's k-th end) refills
});

// ---------------- gimmick 92, gimmick 121, gimmick 41 ----------------

/** A scripted RNG: each u32() returns the next value (0 -> rand(n) = 0, 0xFFFFFFFF -> rand(n) = n - 1); `n` counts the draws. */
const scripted = (vals: number[], rest = 0) => { const r = { n: 0, u32: () => vals[r.n++] ?? rest }; return r; };

test('creator counter: class-2 types draw 1 + rand(4) in spawn order, the gimmick 41 starts at 3, others 0x1F', () => {
  const s = battle(mkMap(7, 3, [P(142, 0, 0), P(GT.GIMMICK_41, 6, 2), P(4, 3, 1), P(142, 1, 0)]), [U(0, 0, 0, 2, 2), U(1, 1, 1, 5, 0)]);
  const h = s.objects!.map((o) => o.handle!);
  assert.deepEqual([h[1], h[2]], [3, 0x1f]);
  for (const k of [h[0], h[3]]) assert.ok(k >= 1 && k <= 4);
});

test('gimmick 92: opens the doors on its points (pass class 0), then every gimmick 91 and gimmick 92 is destroyed; mode 2 and state 0 only', () => {
  const objs = [P(GT.GIMMICK_92, 1, 1, { mode: 2, cells: [{ x: 3, y: 1 }, { x: 5, y: 1 }] }), P(GT.GIMMICK_91, 3, 1, { facing: 0 }), P(GT.GIMMICK_91, 5, 1, { facing: 1 }),
    P(GT.GIMMICK_91, 3, 0), P(GT.GIMMICK_92, 6, 2, { mode: 2, cells: [{ x: 3, y: 0 }] })];
  const press = (s: BattleState) => { const ev: BattleEvent[] = []; s.units[0].x = 1; s.units[0].y = 1; onLanded(s, s.units[0], streamOf(mathRand, mathRand.init(1)), (e) => ev.push(e)); return ev; };
  const s = battle(mkMap(7, 3, objs), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 0)]);
  const ev = press(s);
  assert.deepEqual(names(ev), ['objectChanged', 'objectChanged', 'objectChanged', 'terrainChanged', 'message', 'objectDestroyed', 'objectDestroyed', 'objectDestroyed', 'objectDestroyed', 'objectDestroyed']);
  const ch = ev.filter((e) => e.type === 'objectChanged') as Extract<BattleEvent, { type: 'objectChanged' }>[];
  assert.deepEqual(ch.map((e) => [e.object, e.reason]), [[0, 'pressed'], [1, 'opened'], [2, 'opened']]);
  assert.deepEqual(s.objects!.map((o) => o.alive), [false, false, false, false, false]);
  assert.deepEqual([cellOf(s, 3, 1).g, cellOf(s, 5, 1).g, cellOf(s, 3, 0).g], [0, 0, 1]);   // the door off the points is removed but its cell keeps class 1
  assert.equal(cellOf(s, 3, 1).i, undefined);
  // record mode other than 2, or a state other than 0: nothing
  const m = battle(mkMap(7, 3, [P(GT.GIMMICK_92, 1, 1, { mode: 3, cells: [] }), P(GT.GIMMICK_91, 3, 1)]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 0)]);
  assert.equal(press(m).length, 0);
  // a levitator does not press it (w1c_h)
  const f = battle(mkMap(7, 3, objs), [U(0, 0, 5, 0, 1), U(1, 1, 1, 6, 0)]);
  assert.equal(press(f).length, 0);
});

test('gimmick 121: strikes the units on points 1.. with an Electric initByte object hit; a Lightningrod unit draws it; it can be pressed again', () => {
  const sw = P(121, 0, 1, { mode: 2, cells: [{ x: 0, y: 0 }, { x: 3, y: 1 }, { x: 4, y: 1 }, { x: 5, y: 1 }, { x: 6, y: 1 }] });
  const mk = () => newBattle(setup(mkMap(7, 3, [sw]), [U(0, 0, 0, 0, 2), U(1, 1, 1, 3, 1), U(2, 0, 0, 4, 1), U(3, 1, 1, 6, 1)], {}, { abilities: true }), 1);
  const press = (s: BattleState) => { const ev: BattleEvent[] = []; s.units[0].y = 1; onLanded(s, s.units[0], streamOf(mathRand, mathRand.init(4)), (e) => ev.push(e)); return ev; };
  const s = mk();
  const ev = press(s);
  const strike = ev.find((e) => e.type === 'objectStrike') as Extract<BattleEvent, { type: 'objectStrike' }>;
  assert.deepEqual(keys(strike.cells), keys([{ x: 3, y: 1 }, { x: 4, y: 1 }, { x: 5, y: 1 }, { x: 6, y: 1 }]));   // point 0 is not struck
  const hits = ev.filter((e) => e.type === 'objectHit') as Extract<BattleEvent, { type: 'objectHit' }>[];
  assert.deepEqual(hits.map((e) => e.target), [1, 2, 3]);                                       // both sides, in point order
  assert.ok(hits.every((e) => e.damage > 0));
  assert.equal(names(press(s)).filter((n) => n === 'objectHit').length, 3);                    // not spent
  // Lightningrod (ability 0x19) on a point: only that unit is struck
  const r = mk(); r.units[2].ability = 0x19;
  assert.deepEqual((press(r).filter((e) => e.type === 'objectHit') as Extract<BattleEvent, { type: 'objectHit' }>[]).map((e) => e.target), [2]);
});

test('gimmick 41 (in the tick): at counter 0 up to 3 empty / player-side points are struck after a shuffle, counter 2 + rand(4); delay roll at 1', () => {
  const sys = P(GT.GIMMICK_41, 6, 2, { mode: 2, cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }] });
  const mk = () => battle(mkMap(7, 3, [sys]), [U(0, 0, 0, 1, 0), U(1, 1, 1, 2, 0)]);
  // counter 1 -> 0 on a turn counter of 2 (no delay roll): candidates (0,0) (1,0) (3,0) (the enemy's cell is left out); shuffle draws 3, then the new counter
  const s = mk(); s.objects![0].handle = 1;
  const ev: BattleEvent[] = []; const rng = scripted([0, 0, 0], 0xffffffff);   // the hit's own draws come between the shuffle and the counter
  gimmickTurnTick(s, (e) => ev.push(e), rng, 2);
  const strike = ev.find((e) => e.type === 'objectStrike') as Extract<BattleEvent, { type: 'objectStrike' }>;
  assert.deepEqual(keys(strike.cells), ['0,0', '1,0', '3,0']);
  assert.deepEqual((ev.filter((e) => e.type === 'objectHit') as Extract<BattleEvent, { type: 'objectHit' }>[]).map((e) => e.target), [0]);
  assert.equal(s.objects![0].handle, 2 + 3);
  // counter 2 -> 1 on another turn: rand(5) = 4 > 2 postpones (counter := 2 + rand(5)); rand(5) = 0 does not
  const d = mk(); d.objects![0].handle = 2;
  const r1 = scripted([0xffffffff, 0]); gimmickTurnTick(d, () => {}, r1, 0);
  assert.deepEqual([d.objects![0].handle, r1.n], [2, 2]);
  const e = mk(); e.objects![0].handle = 2;
  const r2 = scripted([0]); gimmickTurnTick(e, () => {}, r2, 0);
  assert.deepEqual([e.objects![0].handle, r2.n], [1, 1]);
  const g = mk(); g.objects![0].handle = 2;
  const r3 = scripted([]); gimmickTurnTick(g, () => {}, r3, 2);
  assert.deepEqual([g.objects![0].handle, r3.n], [1, 0]);
  // no candidate (only enemies on the points): nothing struck, the counter is still redrawn
  const n = battle(mkMap(7, 3, [P(GT.GIMMICK_41, 6, 2, { mode: 2, cells: [{ x: 2, y: 0 }] })]), [U(0, 0, 0, 1, 1), U(1, 1, 1, 2, 0)]);
  n.objects![0].handle = 1;
  const ev2: BattleEvent[] = []; const r4 = scripted([0]);
  gimmickTurnTick(n, (x) => ev2.push(x), r4, 2);
  assert.deepEqual([ev2.length, n.objects![0].handle, r4.n], [0, 2, 1]);
});

test('Trap: appears, holds the unit (no command, no move) through its next phase, released and destroyed at the phase start after', () => {
  const RS: Partial<Rules> = { status: true };
  const s0 = newBattle(setup(mkMap(6, 3, [P(GT.TRAP, 2, 1), P(GT.FENCE_SWITCH, 4, 1)]), [U(0, 0, 0, 1, 1), U(1, 1, 1, 5, 2), U(2, 0, 0, 3, 0)], {}, RS), 1);
  assert.equal(s0.objects![0].lift, false);                                  // hidden until sprung
  const r = moveEnd(s0, 0, { x: 2, y: 1 });
  const ch = r.events.find((e) => e.type === 'objectChanged') as Extract<BattleEvent, { type: 'objectChanged' }>;
  assert.deepEqual([ch.reason, ch.units, r.state.objects![0].lift], ['sprung', [0], true]);
  assert.deepEqual(r.events.filter((e) => e.type === 'message'), [{ type: 'message', id: 0x74, unit: 0, objType: GT.TRAP }]);   //, no record
  const u = r.state.units[0];
  assert.deepEqual([u.hasActed, u.gimmickSlots![0]], [true, { obj: 0, value: 2 }]);
  assert.ok(!validate(r.state, { type: 'attack', unit: 0, dir: 1 }).ok);
  // enemy phase, then our phase: value 1, still held -> the unit skips it
  let st = step(r.state, { type: 'endTurn' }).state;
  const p2 = step(st, { type: 'endTurn' });
  st = p2.state;
  assert.ok(p2.events.some((e) => e.type === 'actionSkipped' && e.unit === 0 && e.reason === 'trapped'));
  assert.ok(!legalActions(st).some((a) => a.unit === 0));
  assert.equal(st.units[0].gimmickSlots![0].value, 1);
  // enemy phase, then our phase: value 0 -> released, the trap under the unit is destroyed, the unit acts again
  st = step(st, { type: 'endTurn' }).state;
  const p4 = step(st, { type: 'endTurn' });
  st = p4.state;
  assert.deepEqual(names(p4.events).filter((n) => n.startsWith('object')), ['objectChanged', 'objectDestroyed']);
  assert.deepEqual(p4.events.filter((e) => e.type === 'message'), [{ type: 'message', id: 0x75, unit: 0, objType: GT.TRAP }]);   //
  assert.deepEqual([st.units[0].gimmickSlots![0].obj, st.objects![0].alive], [-1, false]);
  assert.ok(legalActions(st).some((a) => a.unit === 0 && a.type === 'move'));
  // Switch 86: the same hold, but it stays (state 1 = the fence prop) after the release; a levitator only presses it
  const f = moveEnd(s0, 2, { x: 4, y: 1 });
  assert.deepEqual([f.state.objects![1].state, f.state.objects![1].lift, f.state.units[2].gimmickSlots![0].obj], [1, true, 1]);
  const lv = newBattle(setup(mkMap(6, 3, [P(GT.FENCE_SWITCH, 4, 1)]), [U(0, 0, 5, 3, 1), U(1, 1, 1, 5, 2)], {}, RS), 1);
  const ev: BattleEvent[] = []; lv.units[0].x = 4; onLanded(lv, lv.units[0], streamOf(mathRand, mathRand.init(1)), (e) => ev.push(e));
  assert.equal(ev.length, 0);                                                // w1c_h: the dispatcher skips flyers / levitators before the handler
});

// ---------------- holes, boxes, gimmick 47 (step-on kind 4) ----------------
/** An Rng whose randInt(n) draws are the given [value, n] pairs, in order (randInt = high word of u32 * n). */
function seqRng(draws: [number, number][]): { u32(): number; left(): number } {
  let i = 0;
  return { u32: () => { const [v, n] = draws[i++]; return Math.floor(((v + 0.5) * 2 ** 32) / n) >>> 0; }, left: () => draws.length - i };
}
const items = Array.from({ length: 134 }, () => ({ valid: false, rank: 0, holdable: false }));
items[0] = { valid: true, rank: 0, holdable: false };     // invented: a consumable
items[5] = { valid: true, rank: 0, holdable: true };      // invented: holdable, rank 0
items[6] = { valid: true, rank: 1, holdable: true };      // invented: rank 1
const DT: GameData = { ...D, items, battleConfigs: [{ map: 0, variant: 0, treasure: [5, 0, 6, 134, 134, 134, 134, 134, 134, 134] },
  { map: 0, variant: 0, treasure: [5, 0, 6, 134, 134, 134, 134, 134, 134, 134], winA: 2, winB: 2 }] };
const treasureBattle = (objects: GimmickPlacement[], extra: Partial<Setup> = {}): BattleState =>
  newBattle({ ...setup(mkMap(6, 3, objects), [U(0, 0, 0, 1, 1), U(1, 1, 1, 5, 2)], { battleConfig: 0, ...extra }), data: DT }, 1);
function land(s: BattleState, x: number, y: number, draws: [number, number][]): BattleEvent[] {
  const ev: BattleEvent[] = [];
  const r = seqRng(draws);
  s.units[0].x = x; s.units[0].y = y;
  onLanded(s, s.units[0], r, (e) => ev.push(e));
  assert.equal(r.left(), 0, 'every scripted draw is used');
  return ev;
}
const treasures = (evs: BattleEvent[]) => evs.filter((e) => e.type === 'treasure') as Extract<BattleEvent, { type: 'treasure' }>[];

test('area strike: the effect plays on the whole area (objectStrike) before the units are collected, also when none is hit', () => {
  const s = treasureBattle([P(GT.GIMMICK_47, 2, 1)]);
  const types = s.data.gimmicks!.types.slice();
  types[GT.GIMMICK_47] = { ...types[GT.GIMMICK_47], elemA: s.data.species[s.units[0].species].types[0] };   // the unit's own type is spared
  (s as { data: GameData }).data = { ...s.data, gimmicks: { ...s.data.gimmicks!, types } };
  const hp = s.units[0].hp;
  const ev = land(s, 2, 1, [[0, 5]]);
  assert.deepEqual(names(ev), ['objectChanged', 'objectStrike']);
  assert.ok((ev[1] as Extract<BattleEvent, { type: 'objectStrike' }>).cells.some((c) => c.x === 2 && c.y === 1));
  assert.equal(s.units[0].hp, hp);
});

test('Hole: a hole holding item 0x86 gives gold, then picks the next item from Map.dat (rank-filtered); later digs give it 1 time in 10', () => {
  const s = treasureBattle([P(GT.HOLE_A, 2, 1)]);
  assert.equal(s.objects![0].lift, false);
  s.objects![0].item = 0x86; s.objects![0].byte = undefined;     // the creator chose a Map.dat item at spawn; 0x86 only via a scenario override (D 3c)
  // state 0: gold k = rand(3) = 0 -> m = 1 -> multiplier max(2, 1) = 2 -> 2 * 35 * 5; then the choice: candidates 5, 0 (6 is rank 1, 134 invalid) -> rand(2) = 0 -> item 5
  let ev = land(s, 2, 1, [[0, 3], [0, 2]]);
  assert.deepEqual(treasures(ev).map((t) => [t.item, t.gold, t.to]), [[-1, 350, 'inventory']]);
  assert.deepEqual([s.objects![0].state, s.objects![0].item, s.objects![0].byte, s.objects![0].lift, s.spoils![0].gold], [1, 5, 0, true, 350]);
  assert.ok(ev.some((e) => e.type === 'objectChanged' && e.reason === 'dug'));
  // state 1: rand(10) != 0 -> nothing
  assert.equal(land(s, 2, 1, [[4, 10]]).length, 0);
  // rand(10) == 0: item 5 is holdable and the unit holds nothing -> held; then a new choice (rand(2) = 1 -> item 0)
  ev = land(s, 2, 1, [[0, 10], [1, 2]]);
  assert.deepEqual(treasures(ev).map((t) => [t.item, t.to]), [[5, 'held']]);
  assert.deepEqual([s.units[0].item, s.objects![0].item], [5, 0]);
  // item 0 is not holdable -> the army's inventory; progress 1 (record 0x180) lets rank 1 in: candidates 5, 0, 6 -> rand(3) = 2 -> item 6
  s.progress = 1;
  ev = land(s, 2, 1, [[0, 10], [2, 3]]);
  assert.deepEqual([treasures(ev)[0].item, treasures(ev)[0].to, s.spoils![0].items, s.objects![0].item], [0, 'inventory', [0], 6]);
  // the unit already holds an item: a holdable find goes to the inventory too (the player's swap prompt answers No)
  ev = land(s, 2, 1, [[0, 10], [0, 3]]);
  assert.deepEqual([treasures(ev)[0].item, treasures(ev)[0].to, s.units[0].item], [6, 'inventory', 5]);
});

test('item menu: a player unit holding an item picks which to keep (Action.choices, default the held one); a CPU unit never asks', () => {
  const box = () => { const s = treasureBattle([P(12, 1, 1)]); s.objects![0].item = 6; s.units[0].item = 5; s.over = false; return s; };
  const kinds = (ev: BattleEvent[]) => ev.filter((e) => ['message', 'itemChoice', 'treasure'].includes(e.type)).map((e) => e.type === 'message' ? 'msg' + e.id.toString(16) : e.type);
  // default (the cursor starts on the held item): the find goes to the army's inventory
  let s = box(), r = step(s, { type: 'wait', unit: 0 });
  const ch = r.events.find((e) => e.type === 'itemChoice') as Extract<BattleEvent, { type: 'itemChoice' }>;
  assert.deepEqual([ch.held, ch.found, ch.pick], [5, 6, 5]);
  assert.deepEqual(kinds(r.events), ['msg65', 'itemChoice', 'treasure']);
  assert.deepEqual([r.state.units[0].item, r.state.spoils![0].items], [5, [6]]);
  // the new item picked: the held one goes to the inventory, a message
  s = box(); r = step(s, { type: 'wait', unit: 0, choices: [6] });
  assert.deepEqual(kinds(r.events), ['msg65', 'itemChoice', 'treasure', 'msg68']);
  const t = treasures(r.events)[0];
  assert.deepEqual([t.to, t.swapped, r.state.units[0].item, r.state.spoils![0].items], ['held', 5, 6, [5]]);
  // the same find for a unit outside the player's army: no menu, the inventory
  s = box(); s.playerSide = 1; r = step(s, { type: 'wait', unit: 0, choices: [6] });
  assert.deepEqual([kinds(r.events), r.state.units[0].item], [['treasure', 'msg65'], 5]);
});

test('creator item choice: tagC / tagD 4 types and the gimmick 108 draw a Map.dat item at spawn, after their counter, in record order', () => {
  const s = treasureBattle([P(GT.HOLE_A, 2, 1), P(12, 3, 1), P(GT.GIMMICK_79, 4, 0)]);
  // candidates 5, 0 with progress 0: each pick-up object holds one of them with byte 0; the warp (no kind 4) keeps 0x86 / initByte
  assert.ok([5, 0].includes(s.objects![0].item!) && [5, 0].includes(s.objects![1].item!));
  assert.deepEqual([s.objects![0].byte, s.objects![1].byte, s.objects![2].item], [0, 0, undefined]);
  // the hole digs out the item chosen at spawn
  const chosen = s.objects![0].item;
  const ev = land(s, 2, 1, [[0, 2]]);                              // no gold draws; then the re-choice rand(2)
  assert.deepEqual(treasures(ev).map((t) => t.item), [chosen]);
});

test('destroyed object item: on rand(4) != 0 the attacker gets the item the creator gave the tree', () => {
  const s = newBattle({ ...setup(mkMap(7, 3, [P(4, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)], { battleConfig: 0 }), data: DT }, 5);
  assert.ok([5, 0].includes(s.objects![0].item!));   // Tree: tagD 4
  const want = s.objects![0].item;
  for (let seed = 1; seed < 40; seed++) {
    const t0 = cloneState(s); t0.rngState = newBattle({ ...setup(mkMap(7, 3, [P(4, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)], { battleConfig: 0 }), data: DT }, seed).rngState;
    const r = step(t0, { type: 'attack', unit: 0, dir: 1 });
    const d = r.events.find((e) => e.type === 'objectDestroyed') as Extract<BattleEvent, { type: 'objectDestroyed' }>;
    const tr = treasures(r.events);
    if (d.item) { assert.deepEqual(tr.map((e) => [e.unit, e.item]), [[0, want]]); return; }
    assert.equal(tr.length, 0);
  }
  assert.fail('no seed gave the item');
});

test('Treasure Box: a box holding item 0x86 -> gold (k = rand(3) draws, multiplier max(2, m + ability bonus)); one use, then reset', () => {
  const s = treasureBattle([P(12, 2, 1)]);
  s.objects![0].item = 0x86; s.objects![0].byte = undefined;
  // k = 2: m = 1 * state(0) * rand(3) * ... = 0 -> multiplier 2 -> 2 * 50 * 5
  const ev = land(s, 2, 1, [[2, 3], [1, 3], [2, 3]]);
  assert.deepEqual(treasures(ev).map((t) => t.gold), [500]);
  assert.deepEqual(names(ev), ['objectDestroyed', 'treasure', 'message']);
  assert.deepEqual([s.objects![0].alive, cellOf(s, 2, 1).i], [false, undefined]);
  assert.equal(land(s, 2, 1, []).length, 0);
});

test('gimmick 47: rand(5) == 0 -> the grass strikes its area (power 50); else the item choice resets the byte and the unit heals 50 %', () => {
  const s = treasureBattle([P(GT.GIMMICK_47, 2, 1)]);
  s.units[0].hp = 10;
  // rand(5) = 3 -> choice rand(2) = 0 (item 5, byte 0) -> outcome 0: byte := 50, heal floor(maxHp * 50 / 100)
  let ev = land(s, 2, 1, [[3, 5], [0, 2]]);
  const heal = ev.find((e) => e.type === 'objectHeal') as Extract<BattleEvent, { type: 'objectHeal' }>;
  assert.deepEqual([heal.amount, s.units[0].hp, s.objects![0].byte, s.objects![0].alive], [Math.floor(s.units[0].maxHp / 2), 10 + heal.amount, 50, true]);
  assert.equal(treasures(ev).length, 0);
  // rand(5) = 0 -> the object's hit on its own cell (object damage draws: the discarded rand(21) and the spread)
  const hp = s.units[0].hp;
  ev = [];
  s.units[0].x = 2; s.units[0].y = 1;
  onLanded(s, s.units[0], { u32: (() => { let k = 0; return () => (k++ === 0 ? 0 : 0x80000000); })() }, (e) => ev.push(e));
  assert.deepEqual(names(ev), ['objectChanged', 'objectStrike', 'objectHit', 'message']);
  assert.ok(s.units.length < 2 || s.units[0].hp < hp);
});

// ---------------- hashing, cloning, determinism ----------------

test('hash and clone: object state, lift and changed cells are hashed; clones are independent; replay is deterministic', () => {
  const map = mkMap(7, 3, [P(4, 3, 1), P(25, 5, 1), P(GT.LIFT, 1, 2, { facing: 0 })], (m) => { m.cells[1 * 7 + 5].t = 1; });
  const s = battle(map, [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)], {}, 3);
  const h0 = hashState(s);
  const c = cloneState(s);
  assert.equal(hashState(c), h0);
  c.objects![0].state = 1;
  assert.notEqual(hashState(c), h0);
  assert.equal(s.objects![0].state, 0);
  const d = cloneState(s); setObjectLift(d, 2, false);
  assert.notEqual(hashState(d), h0);
  const e = cloneState(s); e.map.cells[0] = { ...e.map.cells[0], t: 9 };
  assert.notEqual(hashState(e), h0);
  assert.equal(s.map.cells[0].t, T_PLAIN);
  // determinism through a battle with destruction and burning
  const acts = [{ type: 'attack' as const, unit: 0, dir: 1 as const }, { type: 'endTurn' as const }];
  const a = replay(setup(map, [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)]), 3, acts);
  const b = replay(setup(map, [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)]), 3, acts);
  assert.equal(hashState(a), hashState(b));
  assert.notEqual(hashState(a), h0);
  assert.equal(a.objects![0].alive, false);
});

test('without gimmick data nothing changes: static Cell.g / Cell.o path, no objects, attack options keep an empty object list', () => {
  const plain: GameData = { ...fixtureData, realMovement: true };
  const map = mkMap(5, 3, [], (m) => { m.cells[1 * 5 + 2].g = 1; m.cells[1 * 5 + 2].o = 4; });
  const s = newBattle({ data: plain, map, rules: R, units: [U(0, 0, 0, 0, 1), U(1, 1, 1, 4, 1)] }, 1);
  assert.equal(s.objects, undefined);
  assert.ok(!keys(reachableCells(s, 0)).includes('2,1'));
  assert.equal(hashState(s).length, 16);
  const s2 = newBattle(setup(mkMap(5, 3, [P(4, 2, 1)]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 4, 1)], {}, { gimmicks: false }), 1);
  assert.equal(s2.objects, undefined);
});

// ---------------- adapters ----------------

test('adapters: gimmickDataFrom / dataFromTables read the decoded tables; placements keep facing, mode 2 cells and parameters', () => {
  const j = {
    types: [{ id: 0, name: 'x', passClass: 1, category: 2, liftInit: 1, objA: 5, objB: 100, elemA: 31, elemB: 31, armyA: 1, tagC: 7, armyB: 20, tagD: 20, initState: 2,
      w1c_f: 3, w20_d: 4, w1c_h: 1, w18_d: 148 }],
    props: [{ nnn: 0, lift: 0 }, { nnn: 1, lift: 5 }], ranges: [1, 2, 4, 8, 16], liftProps: [1],
  };
  const g = gimmickDataFrom(j, { '0': { draws: [2], outcomes: [[[[1, 2]], [[3, 4], [5, 6]]]] } });
  assert.deepEqual([g.types[0].footprint, g.types[0].area, g.types[0].groundOnly, g.types[0].linked], [3, 4, 1, 148]);
  assert.deepEqual(g.propLift, [0, 5]);
  assert.deepEqual(g.exclusions!['0'].outcomes[0][1], [{ x: 3, y: 4 }, { x: 5, y: 6 }]);
  const pl = placementsFromGimmicks([{ type: 0, x: 1, y: 2, facing: null, mode: 2, cells: [{ x: 3, y: 4 }] }, { type: 0, x: 0, y: 0, facing: 2, mode: 3, params: [1] }]);
  assert.deepEqual([pl[0].facing, pl[0].cells, pl[0].params, pl[1].facing, pl[1].params], [-1, [{ x: 3, y: 4 }], [], 2, [1]]);
  const tables = { Pokemon: [{ index: 0, name: 'A', hp: 1, atk: 1, def: 1, spd: 1, type1: 0, type2: 31, move: 0, mov: 3, ability1: 511, ability2: 511, ability3: 511 }],
    Waza: [{ index: 0, name: 'W', type: 0, power: 1, accuracy: 100, range: 0 }], WazaRange: [{ index: 0, mask: 1 }], Gimmicks: j };
  const rules = { typeChart: { n: 1, code: [[0]], dualCombine: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], codeMult: [1, 0, 0.5, 2, 4, 0, 0.25] },
    terrainAffinity: [[0]], accuracyStage: { num: [1], den: [1] }, statStage: { normal: [[1, 1]] }, flankTables: { '0': [0] },
    rangeGeometry: { offsets: [[0, 0]], seedCounts: [1], seedRows: [[0, 0]], heightLimit: 3, alwaysAllowedMoves: [] } };
  const gd = dataFromTables(tables, rules);
  assert.equal(gd.gimmicks!.types.length, 1);
});

// ---------------- rolling objects (kind 1) ----------------

test('roll: side relative to the attack facing and the distance table (0 -> 1, cap 4)', () => {
  assert.deepEqual(relativeSide(2, 2, 2, 1, 0), { rel: 0, diag: false });
  assert.deepEqual(relativeSide(2, 2, 3, 1, 0), { rel: 0, diag: true });
  assert.deepEqual(relativeSide(2, 2, 3, 2, 0), { rel: 1, diag: false });
  assert.deepEqual(relativeSide(2, 2, 2, 3, 0), { rel: 2, diag: false });
  assert.deepEqual(relativeSide(2, 2, 1, 2, 0), { rel: 3, diag: false });
  for (const [f, x, y] of [[1, 3, 2], [2, 2, 3], [3, 1, 2]]) assert.equal(relativeSide(2, 2, x, y, f).rel, 0, 'facing ' + f);
  assert.equal(relativeSide(2, 2, 2, 3, 1).rel, 1);                 // facing East: south is on the right
  assert.equal(rollDistance(D, 2, 0, false), 2);
  assert.equal(rollDistance(D, 2, 0, true), 2);
  assert.equal(rollDistance(D, 2, 2, false), 1);                     // 0 -> 1
  assert.equal(rollDistance(D, 4, 0, false), 4);                     // cap
  assert.equal(rollDistance(D, 1, 1, false), 1);
});

test('roll: a struck Log slides away from the attacker and stays; old cell freed, new cell blocked', () => {
  const s = battle(mkMap(8, 3, [P(GT.LOG, 3, 1, { facing: 0, mode: 0 })]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 0)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  const ev = r.events.find((e) => e.type === 'objectRolled');
  assert.deepEqual(ev, { type: 'objectRolled', object: 0, objType: GT.LOG, from: { x: 3, y: 1 }, path: [{ x: 4, y: 1 }], end: 'stay' });
  const o = r.state.objects![0];
  assert.deepEqual([o.x, o.y, o.alive], [4, 1, true]);
  assert.deepEqual([cellOf(r.state, 3, 1).i, cellOf(r.state, 3, 1).g], [undefined, 0]);
  assert.deepEqual([cellOf(r.state, 4, 1).i, cellOf(r.state, 4, 1).g], [0, 1]);
});

test('roll: a Log stops at a unit, hits it and breaks; a second Log in the path only breaks the first', () => {
  const s = battle(mkMap(8, 3, [P(GT.LOG, 3, 1, { mode: 0 })]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 4, 1)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  assert.deepEqual(names(r.events).filter((n) => n.indexOf('object') === 0), ['objectRolled', 'objectHit']);
  const hit = r.events.find((e) => e.type === 'objectHit') as Extract<BattleEvent, { type: 'objectHit' }>;
  assert.equal(hit.target, 1);
  assert.ok(hit.damage >= 1);
  const t = r.state.units.find((u) => u.id === 1);
  assert.equal(t ? s.units[1].hp - t.hp : -1, hit.damage);
  assert.equal(r.state.objects![0].alive, false);
  assert.deepEqual([cellOf(r.state, 3, 1).i, cellOf(r.state, 3, 1).g], [undefined, 0]);
  const two = battle(mkMap(8, 3, [P(GT.LOG, 3, 1, { mode: 0 }), P(GT.LOG, 4, 1, { mode: 0 })]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 7, 0)]);
  const r2 = step(two, { type: 'attack', unit: 0, dir: 1 });
  assert.deepEqual(names(r2.events).filter((n) => n.indexOf('object') === 0), ['objectRolled']);
  assert.deepEqual([r2.state.objects![0].alive, r2.state.objects![1].alive], [false, true]);
});

test('roll: a Log broken on water terrain leaves pass class 3', () => {
  const s = battle(mkMap(8, 3, [P(GT.LOG, 3, 1, { mode: 0 })], (m) => { m.cells[1 * 8 + 3].t = 2; }), [U(0, 0, 0, 2, 1), U(1, 1, 1, 4, 1)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  assert.equal(cellOf(r.state, 3, 1).g, 3);
});

test('roll: a Pokemari Ball rolls to the void / edge, hits every unit on the way and is gone', () => {
  const s = battle(mkMap(9, 3, [P(GT.POKEMARI_BALL, 3, 1)], (m) => { m.cells[1 * 9 + 7].t = 26; }), [U(0, 0, 0, 2, 1), U(1, 1, 1, 4, 1), U(2, 1, 1, 6, 1), U(3, 1, 1, 8, 2)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  const ev = r.events.find((e) => e.type === 'objectRolled') as Extract<BattleEvent, { type: 'objectRolled' }>;
  assert.deepEqual(ev.path, [{ x: 4, y: 1 }, { x: 5, y: 1 }, { x: 6, y: 1 }]);
  assert.equal(ev.end, 'break');
  assert.deepEqual(r.events.filter((e) => e.type === 'objectHit').map((e) => (e as { target: number }).target), [1, 2]);
  assert.equal(r.state.objects![0].alive, false);
  assert.equal(cellOf(r.state, 3, 1).g, 0);
});

test('roll: a Boulder rolls along its cell list until a blocked cell, sparing units of its own type (elemA)', () => {
  const pl = [P(93, 1, 1, { mode: 2, cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 }, { x: 5, y: 1 }] }), P(WALL, 4, 1)];
  const s = battle(mkMap(8, 3, pl), [U(0, 0, 0, 1, 0), U(1, 1, 1, 2, 1), U(2, 1, 0, 3, 1), U(3, 1, 1, 7, 2)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 2 });
  const ev = r.events.find((e) => e.type === 'objectRolled') as Extract<BattleEvent, { type: 'objectRolled' }>;
  assert.deepEqual(ev.path, [{ x: 2, y: 1 }, { x: 3, y: 1 }]);       // (4,1) holds a wall (class 1)
  const hits = r.events.filter((e) => e.type === 'objectHit') as Extract<BattleEvent, { type: 'objectHit' }>[];
  assert.deepEqual(hits.map((h) => [h.target, h.hit]), [[1, false], [2, true]]);     // Dummymon is type 1 = the boulder's elemA
  assert.equal(r.state.objects![0].alive, false);
});

test('objectDamage: average Link / Atk of the field, power = initByte, typeless neutral; immune -> 1 without draws; skill 21 misses', () => {
  const s = battle(mkMap(6, 3, []), [U(0, 0, 0, 0, 0), U(1, 1, 1, 5, 2)]);
  const st = stageTables(D);
  const atk = Math.floor((battleStat('atk', statInput(D, s.units[0], 'atk'), st) + battleStat('atk', statInput(D, s.units[1], 'atk'), st)) / 2);
  const def = battleStat('def', statInput(D, s.units[1], 'def'), st);
  const pre = Math.floor(Math.floor(Math.floor(80 * atk * 2) / def) / 18) + 2;      // no warlords: L = 0 -> T = 2
  const rng = streamOf(mathRand, [1, 2]);
  const r = objectDamage(D, s.units, s.units[1], 31, 80, rng);
  assert.equal(r.code, 0);
  assert.ok(r.damage >= 1 && Math.abs(r.damage - pre) <= Math.max(10, Math.ceil(pre * 0.1)) + 1, r.damage + ' vs ' + pre);
  // an invented immune pair: type 0 against type 0 gives code 1 -> f30 = 0.0 -> damage 1, no spread draws
  const d2: GameData = { ...D, typeChart: { ...D.typeChart, code: [1].concat(D.typeChart.code.slice(1)) }, species: D.species.map((x) => x.id === 1 ? { ...x, types: [0] } : x) };
  const rng2 = streamOf(mathRand, [1, 2]); const before = JSON.stringify(rng2);
  const im = objectDamage(d2, s.units, s.units[1], 0, 80, rng2);
  assert.deepEqual([im.damage, im.code], [1, 1]);
  assert.equal(JSON.stringify(rng2), before);
  assert.deepEqual(objectDamage(D, s.units, s.units[1], 31, 80, rng, true), { damage: 0, hit: false, code: 5, effectiveness: 0 });
});

// ---------------- Screens (kind 9) ----------------

test('screen: a struck Screen opens its room (points: terrain 23 -> 27, 24 -> 7), frees its cell, and a type 66 Screen takes the other 66 with it', () => {
  const room = [{ x: 4, y: 0 }, { x: 5, y: 0 }, { x: 4, y: 1 }, { x: 5, y: 1 }];
  const pl = [P(66, 3, 1, { mode: 2, cells: room }), P(66, 6, 2, { mode: 2, cells: room }), P(67, 0, 2, { mode: 2, cells: [{ x: 0, y: 0 }] })];
  const map = mkMap(7, 3, pl, (m) => { m.cells[0 * 7 + 4].t = 23; m.cells[0 * 7 + 5].t = 24; m.cells[1 * 7 + 4].t = 23; m.cells[0].t = 23; });
  const s = battle(map, [U(0, 0, 0, 2, 1), U(1, 1, 1, 6, 0)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  const ds = r.events.filter((e) => e.type === 'objectDestroyed') as Extract<BattleEvent, { type: 'objectDestroyed' }>[];
  assert.deepEqual(ds.map((e) => [e.object, e.objType]), [[0, 66], [1, 66]]);
  const tc = r.events.find((e) => e.type === 'terrainChanged') as Extract<BattleEvent, { type: 'terrainChanged' }>;
  assert.equal(tc.reason, 'screen');
  assert.deepEqual(tc.cells.map((c) => [c.x, c.y, c.terrain]), [[4, 0, 27], [4, 1, 27], [5, 0, 7]]);
  assert.deepEqual([cellOf(r.state, 3, 1).g, cellOf(r.state, 3, 1).i], [0, undefined]);
  assert.deepEqual([cellOf(r.state, 6, 2).g, cellOf(r.state, 6, 2).i], [1, undefined]);     // the second Screen's cell keeps its pass class (only)
  assert.equal(cellOf(r.state, 0, 0).t, 23);                                                // the type 67 room stays hidden
  assert.equal(r.state.objects![2].alive, true);
});

// ---------------- KO drop of Treasure Boxes ----------------
test('unitStrength (mode 1): H + floor(3 * (A + D + S) / 5) at grade 2, stage 4; current HP, grade and stages are ignored', () => {
  const s = newBattle(setup(mkMap(6, 3, []), [U(0, 0, 0, 1, 1), { ...U(1, 1, 0, 3, 1), link: 50, bonus: [5, 5, 5, 5], grade: 4, hp: 1 }]), 1);
  // species 0 (60 / 50 / 40 / 30) at link 100: 60 + floor(3 * 120 / 5) = 132
  assert.equal(unitStrength(s.data, s.units[0]), 132);
  // link 50, bonus 5: H floor(50 * 65 / 100) = 32, A 27, D 22, S 17 -> 32 + floor(3 * 66 / 5) = 71 (grade 4 and HP 1 do not count)
  assert.equal(unitStrength(s.data, s.units[1]), 71);
  // mode 0 (Hero): the HP term is floor(H * curHP / maxHP): unit 1 has HP 1 -> floor(32 / maxHP) + 39; unit 0 at full HP = mode 1
  const u1 = s.units[1];
  assert.equal(unitStrength(s.data, u1, 0), Math.floor(32 / u1.maxHp) + 39);
  assert.equal(unitStrength(s.data, s.units[0], 0), 132);
  s.units[0].hp = Math.floor(s.units[0].maxHp / 2);
  assert.equal(unitStrength(s.data, s.units[0], 0), Math.floor((60 * s.units[0].hp) / s.units[0].maxHp) + 72);
});

/** Killer (side 0) at (1, 1), victim (side 1) at (3, 1), a second side-1 unit at (5, 2). The victim is removed first, as the core's KO does. */
function dropBattle(objects: GimmickPlacement[], victim: Partial<UnitSetup> = {}, extra: Partial<Setup> = {}): { s: BattleState; v: BattleState['units'][number] } {
  const s = newBattle({ ...setup(mkMap(6, 3, objects), [U(0, 0, 0, 1, 1), { ...U(1, 1, 0, 3, 1), warlord: 0, ...victim }, U(2, 1, 1, 5, 2)], extra), data: DT }, 1);
  const v = s.units[1];
  s.units = s.units.filter((u) => u.id !== 1);
  return { s, v };
}
const drops = (evs: BattleEvent[]) => evs.filter((e) => e.type === 'objectCreated') as Extract<BattleEvent, { type: 'objectCreated' }>[];

test('KO drop: the victim\'s held item goes into a type-14 box on its own cell (score 0xFFFFFFFF sorts first); the victim loses it', () => {
  const { s, v } = dropBattle([], { item: 5 });
  const ev: BattleEvent[] = [];
  const r = seqRng([]);
  koDrop(s, s.units[0], v, r, (e) => ev.push(e));
  assert.equal(r.left(), 0);
  assert.deepEqual(drops(ev).map((d) => [d.cell.x, d.cell.y, d.from.x, d.from.y, d.item, d.byte, d.unit]), [[3, 1, 3, 1, 5, 0, 1]]);
  const o = s.objects![s.objects!.length - 1];
  assert.deepEqual([o.type, o.state, o.lift, o.facing, o.handle, o.item, cellOf(s, 3, 1).i], [14, 0, true, 0, 0x1f, 5, s.objects!.length - 1]);
  assert.equal(v.item, -1);
  // stepping on it gives the item (the box handler, item 5 holdable -> held)
  const got = land(s, 3, 1, []);
  assert.deepEqual(treasures(got).map((t) => [t.item, t.to]), [[5, 'held']]);
});

test('KO drop: occupied / excluded cells are skipped; the nearest class-0 cell to the killer wins; a warlord victim without an item drops a gold box', () => {
  // the victim's cell holds a registered instance (a map box) -> not a candidate; gimmick 54 record point (2, 0) and a rock (2, 2) are excluded too
  const { s, v } = dropBattle([P(12, 3, 1), P(54, 5, 0, { mode: 2, cells: [{ x: 2, y: 0 }] }), P(6, 2, 2)]);
  const ev: BattleEvent[] = [];
  // gold base: A = trunc((132 + 136) / 2) = 134 (killer and the other side-1 unit), w = 13: floor(floor(floor((134 * 334 + 52000) / 1000) * 13 / 30) * 13 / 10) = 53;
  // rand(4) = 3, rand(100) = 10 < 50 -> -3 -> byte 50
  const r = seqRng([[3, 4], [10, 100]]);
  koDrop(s, s.units[0], v, r, (e) => ev.push(e));
  assert.equal(r.left(), 0);
  // (2, 1) is 1 step from the killer: (255 - 1) << 16 + 0x10, the best class-0 cell
  assert.deepEqual(drops(ev).map((d) => [d.cell.x, d.cell.y, d.item, d.byte]), [[2, 1, -1, 50]]);
  const got = land(s, 2, 1, [[0, 3]]);   // k = rand(3) = 0 -> multiplier 2 -> 2 * 50 * 5
  assert.deepEqual(treasures(got).map((t) => t.gold), [500]);
});

test('KO drop: banner win types are removed (design choice), so a Map.dat winA of 2 / 3 no longer lets the last unit of an army drop', () => {
  const b = dropBattle([], { item: 5 }, { battleConfig: 1 });
  b.s.units = b.s.units.filter((u) => u.side === 0);
  const ev: BattleEvent[] = [];
  koDrop(b.s, b.s.units[0], b.v, seqRng([]), (e) => ev.push(e));
  assert.deepEqual(drops(ev), []);
});

test('KO drop fallback: a victim without a warlord: gold value row, rand(100) class by PurchaseMethod, the warlord-less Item bit 0x14:8, rand(n)', () => {
  const it = items.map((x) => ({ ...x, purchase: 0, dropFlag: false }));
  it[5] = { ...it[5], purchase: 2, dropFlag: true };
  it[7] = { valid: true, rank: 0, holdable: true, purchase: 2, dropFlag: false };   // class 2 but no bit 8: not for a warlord-less unit
  const data: GameData = { ...DT, items: it, gimmicks: { ...gdata, dropTable: { thresholds: [10, 20, 30, 40, 50, 60],
    weights: [[100, 0, 0, 0, 0], [100, 0, 0, 0, 0], [100, 0, 0, 0, 0], [100, 0, 0, 0, 0], [100, 0, 0, 0, 0], [0, 0, 100, 0, 0], [100, 0, 0, 0, 0]] } } };
  const s = newBattle({ ...setup(mkMap(6, 3, []), [U(0, 0, 0, 1, 1), { ...U(1, 1, 0, 3, 1), warlord: -1 }, U(2, 1, 1, 5, 2)]), data }, 1);
  const v = s.units[1];
  s.units = s.units.filter((u) => u.id !== 1);
  // gold value as the gold-box test: 53 - 3 = 50 -> row 5 (5 thresholds <= 50); rand(100) = 40: sums 0, 0, 100 -> class 2; candidates [5] -> rand(1)
  const ev: BattleEvent[] = [];
  const r = seqRng([[3, 4], [10, 100], [40, 100], [0, 1]]);
  koDrop(s, s.units[0], v, r, (e) => ev.push(e));
  assert.equal(r.left(), 0);
  assert.deepEqual(drops(ev).map((d) => [d.item, d.byte]), [[5, 0]]);
  // rand(100) = 0 stops at column 0 (running sum 0 >= 0): class 0 -> items 0 and 6 fail (no bit 8) -> none -> Potion (0), no rand(n)
  const s2 = newBattle({ ...setup(mkMap(6, 3, []), [U(0, 0, 0, 1, 1), { ...U(1, 1, 0, 3, 1), warlord: -1 }, U(2, 1, 1, 5, 2)]), data }, 1);
  const v2 = s2.units[1]; s2.units = s2.units.filter((u) => u.id !== 1);
  const ev2: BattleEvent[] = [];
  const r2 = seqRng([[3, 4], [10, 100], [0, 100]]);
  koDrop(s2, s2.units[0], v2, r2, (e) => ev2.push(e));
  assert.equal(r2.left(), 0);
  assert.deepEqual(drops(ev2).map((d) => d.item), [0]);
});

test('gimmick 48: every step-on teleports the unit to a random free cell of the area (one rand(n)); a nested arrival there; gimmick 109: nothing', () => {
  const m = mkMap(5, 5, [P(48, 2, 2)]);
  const s = newBattle(setup(m, [U(0, 0, 0, 2, 2), U(1, 1, 1, 3, 3)]), 1);
  const area = maskCells(s.data, 5, 5, 0x1ff, 2, 2, -1).filter((c) => c !== 2 * 5 + 2 && c !== 3 * 5 + 3);
  const ev: BattleEvent[] = [];
  const r = seqRng([[4, area.length]]);
  onLanded(s, s.units[0], r, (e) => ev.push(e));
  assert.equal(r.left(), 0);
  const tr = ev.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>;
  assert.deepEqual([tr.kind, s.units[0].y * 5 + s.units[0].x], ['teleport', area[4]]);
  assert.equal(s.objects![0].alive, true);                         // no state change: the next step-on teleports again
  const box = newBattle(setup(mkMap(5, 5, [P(109, 2, 2)]), [U(0, 0, 0, 2, 2), U(1, 1, 1, 4, 4)]), 1);
  const ev2: BattleEvent[] = [];
  onLanded(box, box.units[0], seqRng([]), (e) => ev2.push(e));
  assert.equal(ev2.length, 0);
});

test('KO drop gates: the player\'s army, the last unit of an army, a killer of the same army and event flag 0x2C (which also skips map type-13 boxes) drop nothing', () => {
  const none = (s: BattleState, killer: BattleState['units'][number] | undefined, v: BattleState['units'][number]): void => {
    const ev: BattleEvent[] = [];
    koDrop(s, killer, v, seqRng([]), (e) => ev.push(e));
    assert.equal(ev.length, 0);
  };
  let b = dropBattle([], { side: 0, item: 5 });
  none(b.s, b.s.units[1], b.v);                                       // victim in the player's army (side 0)
  b = dropBattle([], { item: 5 }, { playerSide: 1 });
  none(b.s, b.s.units[0], b.v);                                       // Setup.playerSide moves it
  b = dropBattle([], { item: 5 });
  b.s.units = b.s.units.filter((u) => u.side === 0);
  none(b.s, b.s.units[0], b.v);                                       // no other live unit in the victim's army (win type 0)
  b = dropBattle([], { item: 5 });
  none(b.s, b.s.units[1], b.v);                                       // killer of the victim's army
  b = dropBattle([P(13, 0, 0)], { item: 5 }, { noTreasure: true });
  none(b.s, b.s.units[0], b.v);
  assert.equal(b.s.objects!.length, 0);                               // the type-13 record was not placed
  // no killer (object / status KO): distance 0 for every cell, the victim's cell still first
  b = dropBattle([], { item: 5 });
  const ev: BattleEvent[] = [];
  koDrop(b.s, undefined, b.v, seqRng([]), (e) => ev.push(e));
  assert.deepEqual(drops(ev).map((d) => [d.cell.x, d.cell.y]), [[3, 1]]);
});

// ---- C2: kind-1 nodes, kind-2 status tiles, arrival terrain status, the Camera ----
T(102, { name: 'gimmick 102', passClass: 1, armyA: 4, tagC: 1, objA: 28, liftInit: 1, elemA: 1, initByte: 80, area: 19, effect: 0x29 });   // class 4 kind 1 ->
T(100, { name: 'gimmick 100', passClass: 1, armyA: 4, tagC: 3, objA: 28, liftInit: 1, initByte: 20, area: 19, effect: 0x37 });           // class 4 kind 3 ->
T(GT.FIREBALL_98, { name: 'gimmick 98', armyA: 0, tagC: 2, objA: 49, liftInit: 1, initByte: 80, effect: 0x37 });                           // step-on kind 2 ->
T(GT.FIREBALL_95, { name: 'gimmick 95', armyA: 0, tagC: 2, objA: 48, liftInit: 1, effect: 53 });                                           // kind 2 ->, 0x35
T(GT.CAMERA, { name: 'Camera', passClass: 1, category: 2, armyA: 4, tagC: 0, objA: 30, liftInit: 1, area: 19, linked: 116 });            // class 4 kind 0 ->
T(116, { name: 'gimmick 116', passClass: 1, category: 2, objA: 32 });
const ST_ON = { status: true };
const arrive = (s: BattleState, id: number, x: number, y: number, rng: { u32(): number } = seqRng([])): BattleEvent[] => {
  // most boards here hold one army, which newBattle ends at once; the placement skips the arrival after the battle end (ctx +0x75A8), so reopen it
  const ev: BattleEvent[] = []; const u = s.units.find((v) => v.id === id)!; u.x = x; u.y = y; s.over = false; onLanded(s, u, rng, (e) => ev.push(e)); return ev;
};

test('node (class 4 kind 1): a unit entering the area takes the object hit alone, then w14_f with no source unless it has a status or is immune', () => {
  const mk = () => newBattle(setup(mkMap(5, 3, [P(102, 2, 1)]), [U(0, 0, 0, 0, 0), U(1, 1, 0, 3, 0), U(2, 1, 1, 4, 2)], {}, ST_ON), 1);
  let s = mk();
  let ev = arrive(s, 0, 1, 1, streamOf(mathRand, mathRand.init(3)));
  const hits = ev.filter((e) => e.type === 'objectHit') as Extract<BattleEvent, { type: 'objectHit' }>[];
  assert.deepEqual(hits.map((e) => e.target), [0]);                          // unit 1 also stands in the area: not hit
  assert.equal(s.units[0].status, 5);                                        // burn (0x29), no chance roll for a non-unit source
  assert.ok(names(ev).indexOf('objectHit') < names(ev).indexOf('statusInflicted'));
  ev = arrive(s, 0, 1, 2, streamOf(mathRand, mathRand.init(4)));             // a burnt unit is hit again but gets nothing more
  assert.equal(names(ev).filter((n) => n === 'statusInflicted').length, 0);
  s = mk();
  arrive(s, 2, 3, 2, streamOf(mathRand, mathRand.init(3)));                  // a Fire type: hit, burn ineligible
  assert.equal(s.units.find((u) => u.id === 2)!.status, 0);
  s = mk();
  assert.equal(names(arrive(s, 0, 0, 2)).length, 0);                         // outside the area: nothing
});

test('recovery site by area (class 4 kind 3, from the loop): a node heals and cures a unit that enters its area', () => {
  const s = newBattle(setup(mkMap(5, 3, [P(100, 2, 1)]), [U(0, 0, 0, 0, 0)], {}, ST_ON), 1);
  const u = s.units[0]; u.hp = 10; u.status = 3;
  const ev = arrive(s, 0, 1, 0, streamOf(mathRand, mathRand.init(5)));
  assert.ok(names(ev).indexOf('objectHeal') >= 0);
  assert.equal(u.status, 0);
});

test('gimmick 98: rand(7) picks a status from with no source; the gimmick 98 object is destroyed either way', () => {
  const mk = () => newBattle(setup(mkMap(4, 1, [P(GT.FIREBALL_98, 2, 0)]), [U(0, 0, 0, 0, 0)], {}, ST_ON), 1);
  let s = mk();
  let rng = seqRng([[4, 7]]);                                                // 0x29 burn
  let ev = arrive(s, 0, 2, 0, rng);
  assert.equal(s.units[0].status, 5);
  assert.equal(rng.left(), 0);
  assert.ok(names(ev).indexOf('objectDestroyed') >= 0);
  assert.equal(cellOf(s, 2, 0).i, undefined);
  s = mk(); s.units[0].status = 6;                                           // a unit with a status: no draw, nothing, still destroyed
  rng = seqRng([]);
  ev = arrive(s, 0, 2, 0, rng);
  assert.equal(s.units[0].status, 6);
  assert.ok(names(ev).indexOf('objectDestroyed') >= 0);
  s = mk();
  rng = seqRng([[1, 7], [2, 3]]);                                            // 0x26 sleep: count 4 - rand(3)
  arrive(s, 0, 2, 0, rng);
  assert.deepEqual([s.units[0].status, s.units[0].statusCount], [2, 2]);
});

test('kind-2 status tile: only type 95 applies 0x35 (status 8, count 4 - rand(4)); the instance stays', () => {
  const s = newBattle(setup(mkMap(4, 1, [P(GT.FIREBALL_95, 2, 0)]), [U(0, 0, 0, 0, 0)], {}, ST_ON), 1);
  const rng = seqRng([[1, 4]]);
  arrive(s, 0, 2, 0, rng);
  assert.deepEqual([s.units[0].status, s.units[0].statusCount], [8, 3]);
  assert.equal(cellOf(s, 2, 0).i !== undefined, true);
});

test('arrival terrain: poison terrain 7 poisons, terrain 22 burns, even over another status; Poison / Fire types, fliers and the same status are spared', () => {
  const map = () => mkMap(5, 1, [], (m) => { m.cells[1].t = 7; m.cells[2].t = 22; });
  const s = newBattle(setup(map(), [U(0, 0, 0, 0, 0), U(1, 0, 1, 3, 0), U(2, 0, 5, 4, 0)], {}, ST_ON), 1);
  const u = s.units[0];
  u.status = 2; u.statusCount = 3;
  arrive(s, 0, 1, 0);
  assert.equal(u.status, 3);                                                 // poison replaces sleep (non-unit source)
  arrive(s, 0, 2, 0);
  assert.equal(u.status, 5);                                                 // burn replaces poison
  arrive(s, 0, 1, 0);
  assert.equal(u.status, 3);
  arrive(s, 1, 2, 0);
  assert.equal(s.units[1].status, 0);                                        // Fire type
  arrive(s, 2, 1, 0);
  assert.equal(s.units[2].status, 0);                                        // Levitate: the terrain step is skipped
  const r = newBattle(setup(map(), [U(0, 0, 0, 0, 0)], {}, { status: false }), 1);
  arrive(r, 0, 1, 0);
  assert.equal(r.units[0].status, 0);                                        // Rules.status = false
});

test('Camera: a unit in its area is carried to a shuffled free gimmick 116 point, then the arrival routine runs again there', () => {
  const crane = P(116, 0, 0, { mode: 2, cells: [{ x: 5, y: 0 }, { x: 5, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 0 }] });
  const mk = () => newBattle(setup(mkMap(7, 3, [crane, P(GT.CAMERA, 2, 1)], (m) => { m.cells[2 * 7 + 6].t = 7; }), [U(0, 0, 0, 0, 2), U(1, 1, 0, 5, 0)], {}, ST_ON), 1);
  const s = mk();
  // candidates a b c = (5,2), (6,2), (6,0) ((5,0) holds unit 1); for i = 0..2 swap i with rand(3): j = 1, 1, 2 -> [b, a, c]
  const rng = seqRng([[1, 3], [1, 3], [2, 3]]);
  const ev = arrive(s, 0, 1, 2, rng);
  const t = ev.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>;
  assert.equal(t.kind, 'crane');
  assert.deepEqual([s.units[0].x, s.units[0].y], [6, 2]);
  assert.equal(s.units[0].status, 3);                                        // the re-run arrival: poison terrain at the drop cell
  const r = newBattle(setup(mkMap(7, 3, [P(GT.CAMERA, 2, 1)]), [U(0, 0, 0, 0, 2)], {}, ST_ON), 1);
  assert.equal(names(arrive(r, 0, 1, 2)).length, 0);                         // no gimmick 116 on the map (31_04): nothing
});

test('arrival slot release: a Trap / type-82 slot is freed when the unit arrives on a cell without an instance of that type', () => {
  const s = newBattle(setup(mkMap(4, 1, [P(GT.TRAP, 3, 0)]), [U(0, 0, 0, 0, 0)]), 1);
  s.units[0].gimmickSlots = [{ obj: 0, value: 0 }, { obj: -1, value: 0 }, { obj: -1, value: 0 }, { obj: -1, value: 0 }];
  arrive(s, 0, 1, 0);
  assert.equal(s.units[0].gimmickSlots![0].obj, -1);
});

// ---------------- turn tick handlers ----------------
/** A u32 that randInt maps to k out of n. */
const pick = (k: number, n: number): number => k === 0 ? 0 : Math.ceil((k * 2 ** 32) / n);
const tick = (s: BattleState, vals: number[], rest = 0, tc = 0): { ev: BattleEvent[]; n: number } => {
  const ev: BattleEvent[] = []; const r = scripted(vals, rest);
  gimmickTurnTick(s, (e) => ev.push(e), r, tc);
  return { ev, n: r.n };
};
/** Tick variants of types the C2 tests define without a class-2 slot (they redefine them at module level): swapped in for one test only. */
const TICK_TYPES: [number, Partial<GimmickType>][] = [
  [GT.FIREBALL_98, { name: 'gimmick 98', armyA: 0, tagC: 2, armyB: 2, objA: 49, liftInit: 1, area: 19 }],
  [100, { name: 'gimmick 100', passClass: 1, armyA: 4, tagC: 3, armyB: 2, tagD: 5, objA: 28, liftInit: 1, linked: 102, linked2: 103 }],
  [102, { name: 'gimmick 102', passClass: 1, armyA: 4, tagC: 1, armyB: 2, tagD: 5, objA: 28, liftInit: 1, linked: 103, linked2: 100 }],
  [GT.CAMERA, { name: 'Camera', passClass: 1, armyA: 4, tagC: 0, armyB: 2, objA: 30, liftInit: 1, linked: 116, area: 2 }],
];
function withTickTypes(fn: () => void): void {
  const saved = TICK_TYPES.map(([id]) => types[id]);
  for (const [id, o] of TICK_TYPES) T(id, o);
  try { fn(); } finally { TICK_TYPES.forEach(([id], k) => { types[id] = saved[k]; }); }
}
const row = (n: number, y = 0) => Array.from({ length: n }, (_, x) => ({ x, y }));

test('Volcano (first loop at counter 0): shuffled points, roll per cell, the last four forced, at most 5 strikes, counter 2 + rand(2)', () => {
  // 6 points: the shuffle with all draws 0 gives x = 5, 0, 1, 2, 3, 4; x = 5 (empty) rand(3) = 0 and x = 0 (unit) rand(2) = 0 miss, i >= 2 are forced
  const s = battle(mkMap(7, 3, [P(GT.VOLCANO, 6, 2, { mode: 2, cells: row(6) })]), [U(0, 0, 0, 0, 0), U(1, 1, 1, 0, 2)]);
  assert.equal(s.objects![0].handle, 3);                     // creator: Volcano 3
  s.objects![0].handle = 1;
  const r = tick(s, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, pick(1, 2)]);
  assert.deepEqual(r.ev.filter((e) => e.type === 'objectStrike').map((e) => (e as { cells: { x: number }[] }).cells[0].x), [1, 2, 3, 4]);
  assert.deepEqual([s.objects![0].handle, r.n], [3, 13]);
  // 8 empty points, every roll strikes: 5 strikes, then the counter (8 + 5 + 1 draws)
  const b = battle(mkMap(9, 3, [P(GT.VOLCANO, 8, 2, { mode: 2, cells: row(8) })]), [U(0, 0, 0, 0, 2), U(1, 1, 1, 1, 2)]);
  b.objects![0].handle = 1;
  const r2 = tick(b, [0, 0, 0, 0, 0, 0, 0, 0, pick(2, 3), pick(2, 3), pick(2, 3), pick(2, 3), pick(2, 3), 0]);
  assert.deepEqual([r2.ev.filter((e) => e.type === 'objectStrike').length, r2.n, b.objects![0].handle], [5, 14, 2]);
  // counter 1: unless the turn counter is 2, rand(5) > 2 postpones, else the warning
  const w = battle(mkMap(7, 3, [P(GT.VOLCANO, 6, 2, { mode: 2, cells: row(6) })]), [U(0, 0, 0, 0, 0), U(1, 1, 1, 0, 2)]);
  w.objects![0].handle = 2;
  assert.deepEqual(names(tick(w, [0]).ev), ['objectWarning', 'message']);
  w.objects![0].handle = 2;
  const r3 = tick(w, [pick(4, 5), pick(1, 5)]);
  assert.deepEqual([r3.ev.length, w.objects![0].handle], [0, 3]);
});

test('fire gimmick cadence (audit 2026-11-28): the Volcano erupts only when its counter reaches 0 (2 or 3 ticks apart at the fastest), gimmick 25 never changes', () => {
  // Volcano creator counter 3, rolls all 0: tick 1 (3 -> 2) nothing, tick 2 (-> 1, turn counter != 2, rand(5) = 0 not > 2) warning only, tick 3 erupts, counter := 2 + rand(2) = 2
  const s = battle(mkMap(7, 3, [P(GT.VOLCANO, 6, 2, { mode: 2, cells: row(6) })]), [U(0, 0, 0, 0, 0), U(1, 1, 1, 0, 2)]);
  const strikes: number[] = [], warns: number[] = [];
  for (let t = 1; t <= 9; t++) {
    const ev = tick(s, [], 0, 3).ev;     // all draws 0: every roll misses except the forced last four; counter := 2 after an eruption
    if (ev.some((e) => e.type === 'objectStrike')) strikes.push(t);
    if (ev.some((e) => e.type === 'objectWarning')) warns.push(t);
  }
  assert.deepEqual(strikes, [3, 5, 7, 9]);                     // never on consecutive ticks
  assert.deepEqual(warns, [2, 4, 6, 8]);                       // the warning is the tick before each eruption
  // gimmick 25 (type 25) has no tick handler: it stays lit for the whole battle (its counter only saturates at 0)
  const p = battle(mkMap(5, 1, [P(GT.PILLAR_A, 2, 0)]), [U(0, 0, 0, 0, 0), U(1, 1, 1, 4, 0)]);
  for (let t = 0; t < 12; t++) assert.deepEqual(tick(p, [0, 0, 0, 0, 0, 0, 0, 0]).ev, []);
  assert.equal(p.objects![0].state, 0);
});

test('battle messages (I): a first-time message shows while its record is not set and sets it; Setup.seen pre-sets records', () => {
  const msgs = (ev: BattleEvent[]) => ev.filter((e) => e.type === 'message') as Extract<BattleEvent, { type: 'message' }>[];
  const map = () => mkMap(7, 3, [P(GT.VOLCANO, 6, 2, { mode: 2, cells: row(6) })]);
  const w = battle(map(), [U(0, 0, 0, 0, 0), U(1, 1, 1, 0, 2)]);
  w.objects![0].handle = 2;
  assert.deepEqual(msgs(tick(w, [0]).ev), [{ type: 'message', id: 0x77, objType: GT.VOLCANO, record: 0x193 }]);
  assert.deepEqual(w.seen, [0x193]);
  w.objects![0].handle = 2;
  assert.deepEqual(names(tick(w, [0]).ev), ['objectWarning']);         // shown once per save
  const v = battle(map(), [U(0, 0, 0, 0, 0), U(1, 1, 1, 0, 2)], { seen: [0x193] });
  v.objects![0].handle = 2;
  assert.deepEqual(msgs(tick(v, [0]).ev), []);
  assert.deepEqual(cloneState(w).seen, [0x193]);
});

test('gimmick 26: burns out at 0 (terrain 27, class 0, counter 2 + rand(2)), marked 2 at counter 1, relights at 0 when no unit stands there', () => {
  const s = battle(mkMap(5, 1, [P(GT.PILLAR_B, 2, 0)]), [U(0, 0, 0, 0, 0), U(1, 1, 1, 4, 0)]);
  const o = s.objects![0];
  o.handle = 1;
  const burn = tick(s, [pick(1, 2)]).ev.find((e) => e.type === 'objectChanged') as { tick?: boolean; reason: string };
  assert.deepEqual([burn.reason, burn.tick], ['burnt', true]);   // the tick burn-out plays no effect (the lab skips w18_c), unlike an attack burn
  assert.deepEqual([o.state, cellOf(s, 2, 0).t, cellOf(s, 2, 0).g, o.handle], [1, 27, 0, 3]);
  o.handle = 2; tick(s, []);
  assert.equal(o.state, 2);                                   // first loop at counter 1
  s.units[0].x = 2;                                           // a unit on the cell: no relight, the counter stays 0
  assert.equal(tick(s, []).n, 0);
  assert.deepEqual([o.state, o.handle], [2, 0]);
  s.units[0].x = 0;
  tick(s, [pick(2, 3)]);
  assert.deepEqual([o.state, cellOf(s, 2, 0).t, cellOf(s, 2, 0).g, o.handle], [0, 1, 2, 5]);
});

test('gimmick 51 (step-on, tick): cracks, then breaks into water and shoves a non-Water unit; re-forms on a tick with no unit on it', () => {
  const s = battle(mkMap(3, 3, [P(GT.GIMMICK_51, 1, 1)]), [U(0, 0, 0, 1, 1), U(1, 1, 1, 2, 2)]);
  const o = s.objects![0], u = s.units[0];
  const land = (vals: number[]) => { const ev: BattleEvent[] = []; onLanded(s, u, scripted(vals) as never, (e) => ev.push(e)); return ev; };
  assert.deepEqual(land([]).filter((e) => e.type !== 'message').map((e) => (e as { reason?: string }).reason), ['cracked']);
  const ev = land([0, pick(3, 5)]);
  assert.deepEqual([o.state, o.lift, o.handle, cellOf(s, 1, 1).t, cellOf(s, 1, 1).g], [2, false, 5, 2, 3]);
  const tr = ev.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>;
  assert.equal(tr.kind, 'ice');
  assert.notDeepEqual([u.x, u.y], [1, 1]);
  o.handle = 1; tick(s, []);
  assert.deepEqual([o.state, o.lift, cellOf(s, 1, 1).t, cellOf(s, 1, 1).g], [0, true, 27, 0]);
  // a Water-type unit (species 2) stays on the broken ice
  const w = battle(mkMap(3, 3, [P(GT.GIMMICK_51, 1, 1, )]), [U(0, 0, 2, 1, 1), U(1, 1, 1, 2, 2)]);
  w.objects![0].state = 1;
  onLanded(w, w.units[0], scripted([0]) as never, () => {});
  assert.deepEqual([w.units[0].x, w.units[0].y, w.objects![0].state], [1, 1, 2]);
  w.objects![0].handle = 1; tick(w, []);
  assert.equal(w.objects![0].state, 2);                      // still occupied: no re-forming
});

test('vine gimmick: extends at tick 1 and retracts at the next unless a unit stands on it; the parts are the instances on points 0 / 1', () => {
  const s = battle(mkMap(5, 1, [P(GT.VINE, 0, 0, { mode: 2, cells: row(3).slice(1) }), P(45, 1, 0), P(46, 2, 0)]), [U(0, 0, 0, 4, 0), U(1, 1, 1, 3, 0)]);
  assert.equal(s.objects![0].handle, 1);
  assert.equal(tick(s, []).n, 0);
  assert.deepEqual([0, 1, 2].map((x) => cellOf(s, x, 0).g), [0, 0, 0]);
  assert.deepEqual(s.objects!.map((o) => [o.state, o.lift]), [[1, true], [1, true], [1, true]]);
  s.units[1].x = 2;                                          // on segment 1: no retract
  tick(s, []);
  assert.equal(s.objects![0].state, 1);
  s.units[1].x = 3;
  tick(s, []);
  assert.deepEqual([0, 1, 2].map((x) => cellOf(s, x, 0).g), [1, 1, 1]);
  assert.deepEqual(s.objects!.map((o) => [o.state, o.lift]), [[0, false], [0, false], [0, false]]);
});

test('gimmick 95 moves onto an eligible unit and hits it; the spawner 94 puts a new one in the lowest free slot, counter 0', () => withTickTypes(() => {
  const s = battle(mkMap(5, 3, [P(GT.FIREBALL_98, 2, 1), P(GT.FIREBALL_SPAWNER, 0, 0, { mode: 2, cells: [{ x: 0, y: 2 }, { x: 1, y: 2 }] })]), [U(0, 0, 0, 3, 1), U(1, 1, 1, 4, 0)]);
  const r = tick(s, [], 0);
  const mv = r.ev.find((e) => e.type === 'objectMoved') as Extract<BattleEvent, { type: 'objectMoved' }>;
  assert.deepEqual(mv.path, [{ x: 3, y: 1 }]);
  const made = r.ev.find((e) => e.type === 'objectCreated') as Extract<BattleEvent, { type: 'objectCreated' }>;
  assert.deepEqual([made.object, made.reason, made.cell], [0, 'spawn', { x: 1, y: 2 }]);   // shuffle (0, 0): (1,2) first; slot 0 was freed by the hit
  assert.deepEqual([s.objects![0].type, s.objects![0].handle, cellOf(s, 1, 2).i], [GT.FIREBALL_98, 0, 0]);
}));

test('Pokemari Ball dropper (after the tick): rand(2) picks the gimmick 89, a shuffled free point gets a Ball with pass class 1; none at 4 Balls', () => {
  T(GT.BALL_DROPPER, { name: 'Dropper', passClass: 1, category: 2, objA: 100, linked: GT.GIMMICK_89, linked2: GT.POKEMARI_BALL });
  T(GT.GIMMICK_89, { name: 'gimmick 89', passClass: 1, objA: 75, liftInit: 1 });
  const pts = row(4, 2);
  const s = battle(mkMap(5, 3, [P(GT.BALL_DROPPER, 0, 0, { mode: 2, cells: pts }), P(GT.GIMMICK_89, 4, 0), P(GT.GIMMICK_89, 4, 1), P(WALL, 3, 2)]), [U(0, 0, 0, 2, 2), U(1, 1, 1, 4, 2)]);
  const r = tick(s, [pick(1, 2), 0, 0]);                     // rand(2) = 1: the 2nd gimmick 89; shuffle of [(0,2), (1,2)] with (0, 0) -> (1,2) first
  const made = r.ev.find((e) => e.type === 'objectCreated') as Extract<BattleEvent, { type: 'objectCreated' }>;
  assert.deepEqual([made.object, made.objType, made.reason, made.source, made.cell], [4, GT.POKEMARI_BALL, 'dropped', 2, { x: 1, y: 2 }]);
  assert.deepEqual([cellOf(s, 1, 2).i, cellOf(s, 1, 2).g, r.n], [4, 1, 3]);
  // no free point (unit, wall, ball, and a Ball placed on (0,2)): nothing is drawn
  const full = battle(mkMap(5, 3, [P(GT.BALL_DROPPER, 0, 0, { mode: 2, cells: pts.slice(1) }), P(GT.GIMMICK_89, 4, 0), P(WALL, 3, 2), P(GT.POKEMARI_BALL, 1, 2)]), [U(0, 0, 0, 2, 2), U(1, 1, 1, 4, 2)]);
  assert.equal(tick(full, []).n, 0);
  // four Balls exist: the dropper returns at once
  const four = battle(mkMap(5, 3, [P(GT.BALL_DROPPER, 0, 0, { mode: 2, cells: pts }), ...row(4, 0).map((c) => P(GT.POKEMARI_BALL, c.x, 0))]), [U(0, 0, 0, 2, 2), U(1, 1, 1, 4, 2)]);
  assert.equal(tick(four, []).n, 0);
});

test('Nodes: rand(3) 0 / 1 swaps to w18_d / w24_b in the same slot (creator draw), the slot counter := 1 + rand(2); Warps re-deal six', () => withTickTypes(() => {
  const s = battle(mkMap(3, 1, [P(100, 1, 0)]), [U(0, 0, 0, 0, 0), U(1, 1, 1, 2, 0)]);
  s.objects![0].handle = 1;
  const r = tick(s, [0, 0, pick(1, 2)]);
  assert.deepEqual([s.objects![0].type, s.objects![0].params[0], s.objects![0].handle, r.n], [102, 1, 2, 3]);
  assert.deepEqual(names(r.ev), ['objectDestroyed', 'objectCreated']);
  s.objects![0].handle = 1;
  const r2 = tick(s, [pick(2, 3), 0]);
  assert.deepEqual([s.objects![0].type, s.objects![0].handle, r2.n], [102, 1, 2]);
  // six warps: the shuffle (all 0) orders the cells x = 5, 0, 1, 2, 3, 4; colours 79, 80, 81 repeat; the ticking slot gets 2 + rand(3)
  const w = battle(mkMap(7, 1, row(6).map((c) => P(GT.GIMMICK_79, c.x, 0)), (m) => { m.h = 2; m.cells.push(...m.cells.map((c) => ({ ...c }))); }), [U(0, 0, 0, 6, 0), U(1, 1, 1, 6, 1)]);
  w.objects![2].handle = 1;
  const r3 = tick(w, [0, 0, 0, 0, 0, 0, pick(2, 3)]);
  const byX = [0, 1, 2, 3, 4, 5].map((x) => w.objects![cellOf(w, x, 0).i!].type);
  assert.deepEqual(byX, [80, 81, 79, 80, 81, 79]);
  assert.deepEqual([w.objects![2].handle, r3.n], [4, 7]);
}));

test('Camera walks up to 3 cells of its ring, facing along it, stopping before a unit; Statue walks 1..3 path cells and turns at the end', () => withTickTypes(() => {
  const ring = [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 1, y: 1 }];
  const mk = (ux: number) => battle(mkMap(5, 2, [P(GT.CAMERA, 1, 1, { mode: 2, cells: ring })]), [U(0, 0, 0, ux, 0), U(1, 1, 1, 4, 1)]);
  const s = mk(4);
  const r = tick(s, []);
  assert.deepEqual(r.ev.filter((e) => e.type === 'objectMoved').map((e) => (e as { facing: number }).facing), [1, 2, 3]);
  assert.deepEqual([s.objects![0].x, s.objects![0].y, cellOf(s, 1, 1).g, cellOf(s, 2, 1).g], [2, 1, 0, 1]);
  const b = mk(2);                                          // a unit on (2,0): one step only
  tick(b, []);
  assert.deepEqual([b.objects![0].x, b.objects![0].y], [1, 0]);
  const st = battle(mkMap(6, 1, [P(GT.STATUE, 0, 0, { mode: 2, cells: row(4) })]), [U(0, 0, 0, 4, 0), U(1, 1, 1, 5, 0)]);
  st.objects![0].handle = 1;
  const r2 = tick(st, [pick(2, 3), 0]);
  assert.deepEqual([st.objects![0].x, st.objects![0].state, st.objects![0].facing, st.objects![0].handle, cellOf(st, 0, 0).g, cellOf(st, 3, 0).g, r2.n], [3, 1, 1, 1, 0, 1, 2]);
  st.objects![0].handle = 1; st.units[0].x = 1;              // backwards; the unit on (1,0) stops it after one step
  tick(st, [pick(2, 3), 0]);
  assert.deepEqual([st.objects![0].x, st.objects![0].state, st.objects![0].facing], [2, 1, 3]);
}));

test('gimmick 70: a unit on a point is blown to a free cell within 2 that is >= 4 units lower and takes the Ground hit; gimmick 108 teleports a unit to the vault', () => {
  const s = battle(mkMap(5, 5, [P(GT.GIMMICK_70, 4, 4, { mode: 2, cells: [{ x: 2, y: 2 }] })], (m) => { m.cells[12].h = 500; }), [U(0, 0, 0, 2, 2), U(1, 1, 1, 0, 4)]);
  assert.equal(s.objects![0].handle, 0);
  const r = tick(s, [0], 0);
  const tr = r.ev.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>;
  assert.deepEqual([tr.kind, tr.to], ['gust', { x: 2, y: 1 }]);     // rand(k) = 0: the first ring cell, north
  assert.ok(r.ev.some((e) => e.type === 'objectHit'));
  // gimmick 108: points (0,0) vault (terrain 23), (3,0); a gimmick 109 and the cage dummy exist; |B| = 2: shuffles, rand(2), 20 spins, then the counter
  const rl = battle(mkMap(6, 3, [P(GT.ROULETTE, 5, 2, { mode: 2, cells: [{ x: 0, y: 0 }, { x: 3, y: 0 }] }), P(109, 5, 1), P(110, 4, 2, { mode: 2, cells: [{ x: 0, y: 0 }] })],
    (m) => { m.cells[0].t = 23; }), [U(0, 0, 0, 0, 2), U(1, 1, 1, 2, 2)]);
  assert.equal(rl.objects![0].handle, 2);
  rl.objects![0].handle = 1;
  const r2 = tick(rl, [], 0);
  const t2 = r2.ev.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>;
  assert.deepEqual([t2.kind, t2.to, cellOf(rl, 0, 0).t, rl.objects![2].state, r2.n], ['roulette', { x: 0, y: 0 }, 27, 1, 2 + 2 + 1 + 20 + 1]);
});

test('gimmick 108 jail (jail): once the vault is open the cage stays open, a unit inside is a normal pick and leaves to the free point; a later vault cell is no vault landing', () => {
  // the vault cell (0,0) is already plain (27) and the cage dummy is in state 1; unit 0 stands in it, the only free point is (3,0)
  const s = battle(mkMap(6, 3, [P(GT.ROULETTE, 5, 2, { mode: 2, cells: [{ x: 0, y: 0 }, { x: 3, y: 0 }] }), P(109, 5, 1), P(110, 4, 2, { mode: 2, cells: [{ x: 0, y: 0 }] })]),
    [U(0, 0, 0, 0, 0), U(1, 1, 1, 4, 0)]);
  s.objects![2].state = 1;
  s.objects![0].handle = 1;
  const r = tick(s, [0, 0, pick(1, 2)], 0);                              // B shuffles to [1, 0]; the start index 1 stays on unit 0 after the 20 spins
  const t = r.ev.find((e) => e.type === 'transported') as Extract<BattleEvent, { type: 'transported' }>;
  assert.deepEqual([t.kind, t.unit, t.to], ['roulette', 0, { x: 3, y: 0 }]);
  assert.equal(r.ev.some((e) => e.type === 'terrainChanged'), false);     // no 23 cell left: no vault landing, no ceiling fade
  assert.equal(s.objects![2].state, 1);
});

test('gimmick 112: units on the 2x2 rotate to cell (j - 1) mod 4 without RNG, then each Fence on the points swaps 114 <-> 115 with its pass class', () => {
  const wheel = P(GT.GIMMICK_112, 1, 1, { mode: 2, cells: [{ x: 5, y: 0 }, { x: 5, y: 4 }] });
  const mk = () => newBattle(setup(mkMap(8, 6, [wheel, P(114, 5, 0), P(115, 5, 4)]), [U(0, 0, 0, 0, 5), U(1, 0, 0, 1, 2), U(2, 1, 0, 2, 2), U(3, 1, 0, 7, 5)]), 1);
  const s = mk();
  const ev = arrive(s, 0, 1, 1);                                     // footprint j = 0 (1,1), 1 (1,2), 2 (2,2), 3 (2,1); seqRng([]) throws on any draw
  const turned = ev.find((e) => e.type === 'objectChanged' && e.reason === 'turned') as Extract<BattleEvent, { type: 'objectChanged' }>;
  assert.deepEqual(turned.units, [0, 1, 2]);
  assert.deepEqual([0, 1, 2].map((id) => s.units[id].x + ',' + s.units[id].y), ['2,1', '1,1', '1,2']);
  assert.deepEqual(ev.filter((e) => e.type === 'transported').map((e) => (e as { kind: string }).kind), ['wheel', 'wheel', 'wheel']);
  assert.deepEqual([s.objects![s.map.cells[5].i!].type, passClass(cellOf(s, 5, 0)), s.objects![s.map.cells[4 * 8 + 5].i!].type, passClass(cellOf(s, 5, 4))], [115, 0, 114, 1]);
  assert.deepEqual(names(ev).filter((n) => n.startsWith('object')), ['objectChanged', 'objectDestroyed', 'objectCreated', 'objectDestroyed', 'objectCreated']);
  // a unit on the footprint with +0xC bit 0 blocks the whole wheel
  const b = mk();
  b.units[2].noStatusKill = true;
  assert.equal(arrive(b, 0, 1, 1).length, 0);
});

test('gimmick 54: a unit on point 0 rides it to the last point (water behind, ice ahead), back again from there; blocked by a unit or an instance on the path', () => {
  const ice = P(54, 1, 1, { mode: 2, cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2 }] });
  const water = (m: MapDef) => { for (const [x, y] of [[2, 1], [3, 1], [3, 2]]) Object.assign(m.cells[y * 5 + x], { t: 2, g: 3 }); };
  const mk = (units: UnitSetup[] = [U(0, 0, 0, 0, 0), U(1, 1, 0, 4, 4)], extra: GimmickPlacement[] = []) => battle(mkMap(5, 5, [ice, ...extra], water), units);
  const s = mk();
  const ev = arrive(s, 0, 1, 1);                                     // seqRng([]) throws on any draw: no RNG
  const mv = ev.find((e) => e.type === 'objectMoved') as Extract<BattleEvent, { type: 'objectMoved' }>;
  assert.deepEqual([mv.rider, keys([mv.from]), mv.path.map((c) => c.x + ',' + c.y)], [0, ['1,1'], ['2,1', '3,1', '3,2']]);
  assert.deepEqual([s.units[0].x, s.units[0].y, s.objects![0].x, s.objects![0].y], [3, 2, 3, 2]);
  assert.deepEqual([[1, 1], [2, 1], [3, 1], [3, 2]].map(([x, y]) => [cellOf(s, x, y).t, cellOf(s, x, y).g, cellOf(s, x, y).i ?? -1].join()), ['2,3,-1', '2,3,-1', '2,3,-1', '27,0,0']);
  assert.deepEqual(ev.filter((e) => e.type === 'transported').map((e) => (e as { kind: string }).kind), ['drift']);   // the nested arrival on the ice does not drift it again (bit 0)
  assert.deepEqual(ev.filter((e) => e.type === 'message').map((e) => (e as { id: number }).id), [0x87]);
  // from the far end it drifts back to point 0; the first-time message is not repeated
  const back = arrive(s, 0, 3, 2);
  assert.deepEqual([s.units[0].x, s.units[0].y, s.objects![0].x, s.objects![0].y, cellOf(s, 1, 1).t, cellOf(s, 3, 2).t], [1, 1, 1, 1, 27, 2]);
  assert.equal(back.some((e) => e.type === 'message'), false);
  // another live unit on any point, or another instance on a point, blocks the drift
  const b = mk([U(0, 0, 0, 0, 0), U(1, 1, 0, 3, 2)]);
  assert.equal(arrive(b, 0, 1, 1).length, 0);
  const c = mk(undefined, [P(GT.TRAP, 3, 1)]);
  assert.equal(arrive(c, 0, 1, 1).length, 0);
});

test('gimmick 112 fence 115 -> 114 with a unit in the gap: it hops to a free area cell that fits the STEPPING unit (rand(n)); a +0xC unit or no cell keeps it open', () => {
  const wheel = P(GT.GIMMICK_112, 1, 1, { mode: 2, cells: [{ x: 5, y: 3 }] });
  const mk = () => newBattle(setup(mkMap(8, 6, [wheel, P(115, 5, 3)]), [U(0, 0, 0, 0, 5), U(1, 1, 0, 5, 3), U(2, 1, 0, 5, 2), U(3, 0, 0, 7, 5)]), 1);
  let s = mk();
  // area of (5,3) in table order (offsets 1..8): (5,2) holds unit 2 -> (6,2) (6,3) (6,4) (5,4) (4,4) (4,3) (4,2); rand(7) = 3 -> (5,4)
  const r = seqRng([[3, 7]]);
  const ev = arrive(s, 0, 1, 1, r);
  assert.equal(r.left(), 0);
  const hop = ev.find((e) => e.type === 'transported' && e.kind === 'fence') as Extract<BattleEvent, { type: 'transported' }>;
  assert.deepEqual([hop.unit, s.units[1].x, s.units[1].y], [1, 5, 4]);
  assert.deepEqual([s.objects![s.map.cells[3 * 8 + 5].i!].type, passClass(cellOf(s, 5, 3))], [114, 1]);
  s = mk();
  s.units[1].noStatusKill = true;
  arrive(s, 0, 1, 1);
  assert.deepEqual([s.objects![s.map.cells[3 * 8 + 5].i!].type, passClass(cellOf(s, 5, 3))], [115, 0]);
});

test('winning attack from a Treasure Box cell: the ROM skips the arrival once the victory check fired (Classic: no pickup); LEVEL RULES open the box before battleEnd', () => {
  const play = (levels: boolean) => {
    const s = newBattle({ ...setup(mkMap(6, 3, [P(12, 2, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 3, 1)], { battleConfig: 0 }, levels ? { levels: true } : {}), data: levels ? { ...DT, design: Object.fromEntries(DT.species.map((_, i) => [i, { index: i, base: { hp: 80, atk: 100, spa: 60, def: 50, sdf: 50, spe: 60 } }])) } as GameData : DT }, 1);
    s.objects![0].item = 5;
    s.units[1].hp = 1;
    return step(s, { type: 'attack', unit: 0, dir: 1 });
  };
  const classic = play(false);
  assert.ok(classic.state.over && classic.events.some((e) => e.type === 'battleEnd'));
  assert.equal(treasures(classic.events).length, 0);
  assert.equal(classic.state.spoils, undefined);
  const lv = play(true);
  const kinds = lv.events.map((e) => e.type);
  assert.ok(lv.state.over);
  assert.ok(kinds.indexOf('treasure') >= 0 && kinds.indexOf('treasure') < kinds.indexOf('battleEnd'), kinds.join());
  assert.ok(kinds.indexOf('message') < 0 || kinds.indexOf('message') < kinds.indexOf('battleEnd'));
  assert.deepEqual([lv.state.units[0].item, treasures(lv.events)[0].item], [5, 5]);
});

test('LEVELS item pickup timing (DQ-G12, ROM end-of-action, replaces the pickup-at-move-end design choice): move alone never opens the box; wait / attack / end of phase do; a winning attack still does', () => {
  const levelsData = { ...DT, design: Object.fromEntries(DT.species.map((_, i) => [i, { index: i, base: { hp: 80, atk: 100, spa: 60, def: 50, sdf: 50, spe: 60 } }])) } as GameData;
  const mk = () => {
    const s = newBattle({ ...setup(mkMap(7, 3, [P(12, 3, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 4, 1), U(2, 1, 1, 6, 0)], { battleConfig: 0 }, { levels: true }), data: levelsData }, 1);
    s.objects![0].item = 5;
    return s;
  };
  const moveOnto = (s: BattleState) => step(s, { type: 'move', unit: 0, to: { x: 3, y: 1 } });
  // move only: no pickup at the move; the box opens at the end of the phase (the unit did not act: ROM)
  let s = mk();
  const m = moveOnto(s);
  assert.equal(treasures(m.events).length, 0);
  assert.equal(m.state.units[0].item, -1);
  const e = step(m.state, { type: 'endTurn' });
  assert.equal(treasures(e.events).length, 1);
  assert.equal(e.state.units[0].item, 5);
  // move then wait: the box opens after `waited`
  s = mk();
  const w = step(moveOnto(s).state, { type: 'wait', unit: 0 });
  const wk = w.events.map((x) => x.type);
  assert.ok(wk.indexOf('waited') >= 0 && wk.indexOf('treasure') > wk.indexOf('waited'), wk.join());
  assert.equal(w.state.units[0].item, 5);
  // move then attack (target survives): the box opens after the damage, at the end of the action
  s = mk();
  const a = step(moveOnto(s).state, { type: 'attack', unit: 0, dir: 1 });
  const ak = a.events.map((x) => x.type);
  assert.ok(!a.state.over && ak.indexOf('damaged') >= 0 && ak.indexOf('treasure') > ak.indexOf('damaged'), ak.join());
  assert.equal(a.state.units[0].item, 5);
  // move then a winning attack: the last enemy falls, the box still opens before battleEnd
  s = mk();
  s.units[1].hp = 1; s.units = s.units.filter((x) => x.id !== 2);
  const win = step(moveOnto(s).state, { type: 'attack', unit: 0, dir: 1 });
  const wn = win.events.map((x) => x.type);
  assert.ok(win.state.over && wn.indexOf('treasure') >= 0 && wn.indexOf('treasure') < wn.indexOf('battleEnd'), wn.join());
  assert.equal(win.state.units[0].item, 5);
});

test('recovery site: an attack ends the action on the spring too (arrival at the action end, D 1c): same heal as a Wait, with or without a move first', () => {
  const RS: Partial<Rules> = { status: true };
  const mk = () => {
    const s = newBattle(setup(mkMap(6, 3, [P(28, 2, 1)]), [U(0, 0, 0, 1, 1), U(1, 1, 1, 3, 1), U(2, 1, 1, 5, 0)], {}, RS), 1);   // a second enemy keeps the battle going if the first falls
    s.units[0].hp = 1;
    return s;
  };
  const healed = (evs: BattleEvent[]): boolean => names(evs).includes('objectHeal');
  const w = moveEnd(mk(), 0, { x: 2, y: 1 });
  assert.ok(healed(w.events));
  // move, then attack (the enemy is adjacent east of the spring)
  const m = step(mk(), { type: 'move', unit: 0, to: { x: 2, y: 1 } });
  assert.ok(!healed(m.events));
  const a = step(m.state, { type: 'attack', unit: 0, dir: 1 });
  assert.ok(healed(a.events), 'attack after move');
  assert.equal(a.state.objects![0].state, 1);
  // attack without moving first, from a unit standing on a refilled spring (state 0)
  const s0 = mk(); s0.units[0].x = 2;
  const b = step(s0, { type: 'attack', unit: 0, dir: 1 });
  assert.ok(healed(b.events), 'attack in place');
});

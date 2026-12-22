// Roll softlock probe: Log / Boulder pushed into a one-cell land bridge and toward a Treasure Box. Tables invented like gimmicks.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, BattleState, GameData, GimmickData, GimmickPlacement, GimmickType, MapDef, Rules, Setup, UnitSetup } from '../src/index.ts';
import {
  newBattle, step, cloneState, hashState, reachableCells, passClass, rangeCells, attackTargets, validate, legalActions, mapFromGrid, dataFromTables,
  gimmickDataFrom, placementsFromGimmicks, footprintOf, liftHeight, setObjectLift, landingOf, toggleFloodGate, streamOf, mathRand, GT, replay,
  relativeSide, rollDistance, objectDamage, maskCells, stageTables, statInput, battleStat, onLanded, gimmickTurnTick, koDrop, unitStrength,
} from '../src/index.ts';
import { fixtureData, baseRules, T_PLAIN, T_WATER } from './fixture.ts';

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


/** 9x3 board: rows 0 and 2 are void (terrain 26), row 1 is a one-cell-wide land bridge. */
const corridor = (objs: GimmickPlacement[]): MapDef => mkMap(9, 3, objs, (m) => { for (let x = 0; x < 9; x++) { m.cells[x].t = 26; m.cells[18 + x].t = 26; } });
const rolled = (evs: BattleEvent[]) => evs.find((e) => e.type === 'objectRolled') as Extract<BattleEvent, { type: 'objectRolled' }> | undefined;

/** Both sides pass every turn until the battle is over (or `max` actions): returns the final state. */
function passAll(s0: BattleState, max = 400): BattleState {
  let s = s0;
  for (let k = 0; k < max && !s.over; k++) s = step(s, { type: 'endTurn' }).state;
  return s;
}

test('boulder against a Treasure Box on a one-cell bridge: the push breaks it (design choice, not ROM; the ROM leaves it standing) and the bridge opens', () => {
  const s = battle(corridor([P(GT.LOG, 3, 1, { mode: 0 }), P(12, 4, 1, { params: [0] })]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 8, 1)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  assert.deepEqual([rolled(r.events)!.path, rolled(r.events)!.end], [[], 'break']);
  assert.equal(r.state.objects![0].alive, false);
  assert.equal(passClass(cellOf(r.state, 3, 1)), 0);
  assert.equal(r.state.objects![1].alive, true);                    // the box is untouched
  assert.equal(r.events.filter((e) => e.type === 'objectHit').length, 0);
});

test('softlock: a Log pushed onto an empty bridge cell stays there as a class 1 cell; the push could repeat only while the next cell is free', () => {
  const s = battle(corridor([P(GT.LOG, 3, 1, { mode: 0 })]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 8, 1)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  assert.deepEqual(rolled(r.events)!.path, [{ x: 4, y: 1 }]);
  assert.equal(rolled(r.events)!.end, 'stay');
  assert.equal(passClass(cellOf(r.state, 4, 1)), 1);
  assert.equal(passClass(cellOf(r.state, 3, 1)), 0);
});

test('a Log pushed to a wall on a one-cell bridge breaks on the next push, so the bridge reopens', () => {
  const s = battle(corridor([P(GT.LOG, 3, 1, { mode: 0 }), P(WALL, 5, 1)]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 8, 1)]);
  const a = step(s, { type: 'attack', unit: 0, dir: 1 });
  assert.equal(a.state.objects![0].x, 4);                           // 3 -> 4, stops before the wall
  let st = step(step(step(a.state, { type: 'endTurn' }).state, { type: 'endTurn' }).state, { type: 'move', unit: 0, to: { x: 3, y: 1 } }).state;
  st = step(st, { type: 'attack', unit: 0, dir: 1 }).state;
  assert.equal(st.objects![0].alive, false);
  assert.equal(passClass(cellOf(st, 4, 1)), 0);
});

// ---------------- boulder / log physics (design choices, not ROM; docs/BOULDER_PHYSICS_PLAN.md) ----------------
/** 6x1 plain row, the roller on x = 3; unit 0 (side 0) on x = 2 pushes it east, unit 1 far away. */
const row = (objs: GimmickPlacement[], edit?: (m: MapDef) => void, w = 6): MapDef => mkMap(w, 3, objs, edit);
const push = (m: MapDef, enemyAt = { x: 0, y: 2 }, a = { x: 2, y: 1 }): { state: BattleState; events: BattleEvent[] } =>
  step(battle(m, [U(0, 0, 0, a.x, a.y), U(1, 1, 1, enemyAt.x, enemyAt.y)]), { type: 'attack', unit: 0, dir: 1 });
const BOULDER = 93;

test('edge fall: a Log or generated Boulder pushed off the board edge falls off for good and leaves the path clear', () => {
  for (const type of [GT.LOG, BOULDER]) {
    const r = push(row([P(type, 5, 1, { mode: 0 })]), { x: 0, y: 2 }, { x: 4, y: 1 });
    const e = rolled(r.events)!;
    assert.deepEqual([e.end, e.path, e.dir], ['edge', [], { x: 1, y: 0 }]);
    assert.equal(r.state.objects![0].alive, false);
    assert.equal(passClass(cellOf(r.state, 5, 1)), 0);                // the cell is free again
    assert.equal(r.events.filter((x) => x.type === 'objectHit').length, 0);
  }
});

test('edge fall: a roll that leaves the board after some cells reports those cells, then the edge', () => {
  const r = push(row([P(GT.LOG, 4, 1, { mode: 0 })]), { x: 0, y: 2 }, { x: 3, y: 1 });   // 1 cell: onto x = 5, it stays (no edge yet)
  assert.equal(rolled(r.events)!.end, 'stay');
  const s2 = step(step(step(r.state, { type: 'endTurn' }).state, { type: 'endTurn' }).state, { type: 'move', unit: 0, to: { x: 4, y: 1 } }).state;
  const r2 = step(s2, { type: 'attack', unit: 0, dir: 1 });
  assert.equal(rolled(r2.events)!.end, 'edge');
  assert.equal(passClass(cellOf(r2.state, 5, 1)), 0);
});

test('cliff fall: 1, 2 and 3 levels down breaks the roller on the lower cell (empty tile: assumption), nothing hit', () => {
  for (const lv of [1, 2, 3]) {
    const r = push(row([P(GT.LOG, 3, 1, { mode: 0 })], (m) => { m.cells[1 * 6 + 4].h = -100 * lv; }));
    const e = rolled(r.events)!;
    assert.deepEqual([e.end, e.path, e.fall], ['break', [{ x: 4, y: 1 }], lv]);
    assert.equal(r.state.objects![0].alive, false);
    assert.equal(passClass(cellOf(r.state, 3, 1)), 0);
    assert.equal(passClass(cellOf(r.state, 4, 1)), 0);               // nothing left on the landing cell
    assert.equal(r.events.filter((x) => x.type === 'objectHit').length, 0);
  }
});

test('cliff fall onto a unit: the unit takes the object attack (ROM rolling hit) and the roller breaks', () => {
  const r = push(row([P(BOULDER, 3, 1, { mode: 0 })], (m) => { m.cells[1 * 6 + 4].h = -200; }), { x: 4, y: 1 });
  const e = rolled(r.events)!;
  assert.deepEqual([e.end, e.fall], ['break', 2]);
  assert.equal(r.events.filter((x) => x.type === 'objectHit').length, 1);
  assert.equal(r.state.objects![0].alive, false);
});

test('a drop of less than one whole level (a slope) is no fall: the roller glides on and stays', () => {
  const r = push(row([P(GT.LOG, 3, 1, { mode: 0 })], (m) => { m.cells[1 * 6 + 4].h = -50; }));
  assert.deepEqual([rolled(r.events)!.end, rolled(r.events)!.fall], ['stay', undefined]);
});

test('going uphill is no fall', () => {
  const r = push(row([P(GT.LOG, 3, 1, { mode: 0 })], (m) => { m.cells[1 * 6 + 4].h = 300; }));
  assert.equal(rolled(r.events)!.end, 'stay');
});

test('water: a roller that enters a water cell sinks and is gone (the water cell is untouched)', () => {
  for (const type of [GT.LOG, BOULDER]) {
    const r = push(row([P(type, 3, 1, { mode: 0 })], (m) => { m.cells[1 * 6 + 4].t = T_WATER; }));
    const e = rolled(r.events)!;
    assert.deepEqual([e.end, e.path], ['sink', [{ x: 4, y: 1 }]]);
    assert.equal(r.state.objects![0].alive, false);
    assert.equal(passClass(cellOf(r.state, 4, 1)), 3);
    assert.equal(passClass(cellOf(r.state, 3, 1)), 0);
  }
});

test('item box: the roller breaks AT the box; the box stays intact and nothing is hit (types 12, 13, 14)', () => {
  for (const bt of [12, 13, 14]) {
    const r = push(row([P(GT.LOG, 3, 1, { mode: 0 }), P(bt, 4, 1, { params: [0] })]));
    const e = rolled(r.events)!;
    assert.deepEqual([e.end, e.path, e.blockedBy], ['break', [], { x: 4, y: 1 }]);
    assert.equal(r.state.objects![0].alive, false);
    assert.equal(r.state.objects![1].alive, true);
    assert.equal(r.state.map.cells[1 * 6 + 4].i, 1);                  // still registered on its cell
  }
});

test('a wall (not an item box) keeps the ROM stop: a push that cannot move still breaks (earlier design choice)', () => {
  const r = push(row([P(GT.LOG, 3, 1, { mode: 0 }), P(WALL, 4, 1)]));
  const e = rolled(r.events)!;
  assert.deepEqual([e.end, e.path, e.blockedBy], ['break', [], undefined]);
});

test('bridge: push off the side of a one-cell bridge into water sinks it, and the bridge is clear again', () => {
  const m = mkMap(6, 3, [P(GT.LOG, 3, 1, { mode: 0 })], (mm) => { for (let x = 0; x < 6; x++) { mm.cells[x].t = T_WATER; mm.cells[12 + x].t = T_WATER; } });
  const s = battle(m, [U(0, 0, 0, 3, 0), U(1, 1, 1, 0, 1)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 2 });             // from the north side, rolls south into the water
  assert.equal(rolled(r.events)!.end, 'sink');
  assert.equal(passClass(cellOf(r.state, 3, 1)), 0);
});

test('a Log into a Log keeps the ROM rule (the rolling Log breaks, the other stays)', () => {
  const r = push(row([P(GT.LOG, 3, 1, { mode: 0 }), P(GT.LOG, 4, 1, { mode: 0 })]));
  assert.equal(rolled(r.events)!.end, 'break');
  assert.equal(r.state.objects![1].alive, true);
});

test('scripted Boulder (mode 2) keeps the ROM path rule: it still breaks at the end of its record path', () => {
  const r = push(row([P(BOULDER, 3, 1, { mode: 2, cells: [{ x: 3, y: 1 }, { x: 4, y: 1 }, { x: 5, y: 1 }] })]));
  assert.deepEqual([rolled(r.events)!.end, rolled(r.events)!.path.length], ['break', 2]);
});

test('the softlock layout (one-cell bridge, box ahead) resolves by breaking at the box and the bridge stays open', () => {
  const s = battle(corridor([P(GT.LOG, 3, 1, { mode: 0 }), P(12, 4, 1, { params: [0] })]), [U(0, 0, 0, 2, 1), U(1, 1, 1, 8, 1)]);
  const r = step(s, { type: 'attack', unit: 0, dir: 1 });
  assert.equal(rolled(r.events)!.end, 'break');
  assert.deepEqual(rolled(r.events)!.blockedBy, { x: 4, y: 1 });
  assert.equal(passClass(cellOf(r.state, 3, 1)), 0);
  assert.equal(r.state.objects![1].alive, true);
});

test('determinism: the same push gives the same state hash', () => {
  const mk = () => push(row([P(GT.LOG, 3, 1, { mode: 0 })], (m) => { m.cells[1 * 6 + 4].h = -100; }), { x: 4, y: 1 });
  assert.equal(hashState(mk().state), hashState(mk().state));
});

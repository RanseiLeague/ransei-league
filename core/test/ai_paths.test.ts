// AI path field on the movement graph (core/src/ai_paths.ts) with INVENTED tables (the gimmick type ids are the rules' own constants, GT).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleState, GameData, GimmickData, GimmickPlacement, GimmickType, MapDef, Rules, Setup, UnitSetup } from '../src/index.ts';
import { newBattle, reduce, distanceField, graphDistanceField, hookEdges, switchWaypoint, chooseActions, simulateAI, aiStats, streamOf, mathRand, GT } from '../src/index.ts';
import { fixtureData, baseRules, T_PLAIN } from './fixture.ts';

const NONE = 20;
const mkType = (id: number, o: Partial<GimmickType>): GimmickType => ({ id, name: 'type' + id, passClass: 0, category: 0, liftInit: 0, objA: NONE * 5, objB: 100, elemA: 31, elemB: 31, armyA: NONE, tagC: NONE, armyB: NONE, tagD: NONE, initState: 0, footprint: 0, area: 0, groundOnly: 0, linked: 148, initByte: 0, ...o });
const types: GimmickType[] = [];
for (let i = 0; i < 150; i++) types.push(mkType(i, {}));
const T = (id: number, o: Partial<GimmickType>): void => { types[id] = mkType(id, o); };
const WALL = 143;
T(WALL, { name: 'Wall', passClass: 1, objA: 3 });
T(GT.LIFT, { name: 'Lift', armyA: 0, tagC: 0, objA: 85, liftInit: 1 });
T(GT.GIMMICK_74, { name: 'Ramp', armyA: 0, tagC: 0, objA: 90, liftInit: 1, groundOnly: 1 });
T(GT.GIMMICK_79, { name: 'Warp', armyA: 0, tagC: 0, objA: 47, liftInit: 1, area: 19 });
T(GT.CUBE, { name: 'Cube', armyA: 0, tagC: 0, objA: 83, liftInit: 1 });
T(GT.GIMMICK_68, { name: 'Passage', armyA: 0, tagC: 0, objA: 89, liftInit: 1, groundOnly: 1 });
T(GT.GIMMICK_91, { name: 'gimmick 91', passClass: 1, category: 2, armyA: 3, tagC: 5, objA: 76, liftInit: 1 });
T(GT.GIMMICK_92, { name: 'gimmick 92', armyA: 0, tagC: 10, objA: 5, liftInit: 1, groundOnly: 1, linked: 93 });
const ranges: number[] = new Array(30).fill(1);
ranges[19] = 0x1ff;
const gdata: GimmickData = { types, ranges, liftProps: [], propLift: new Array(100).fill(0), rollTable: [[1, 0, 0, 0, 0]] };
const species = fixtureData.species.concat([{ id: 5, name: 'Floatmon', hp: 50, atk: 40, def: 40, spd: 30, types: [0], mov: 4, jumper: false, move: 0, ability: 0, canSwim: false }]);
const terrains = fixtureData.terrains.slice();
for (let i = terrains.length; i < 28; i++) terrains.push({ id: i, name: 'terrain ' + i, blocks: false, water: false });
const D: GameData = { ...fixtureData, realMovement: true, terrains, species, gimmicks: gdata };
const R: Rules = { ...baseRules, abilities: false, status: false };
const P = (type: number, x: number, y: number, o: Partial<GimmickPlacement> = {}): GimmickPlacement => ({ type, x, y, facing: -1, mode: 3, cells: [], params: [0], ...o });
const mkMap = (w: number, h: number, objects: GimmickPlacement[]): MapDef => ({ w, h, cells: Array.from({ length: w * h }, () => ({ h: 0, t: T_PLAIN })), objects });
const U = (id: number, side: number, sp: number, x: number, y: number): UnitSetup => ({ id, side, species: sp, warlord: -1, x, y });
const battle = (map: MapDef, units: UnitSetup[], seed = 1, extra: Partial<Setup> = {}): BattleState => newBattle({ data: D, map, rules: R, units, ...extra }, seed);
const wallCol = (x: number, h: number): GimmickPlacement[] => Array.from({ length: h }, (_, y) => P(WALL, x, y));
const goals = (s: BattleState, u: { side: number }) => s.units.filter((e) => e.side !== u.side).map((e) => ({ x: e.x, y: e.y }));
const at = (f: number[], s: BattleState, x: number, y: number): number => f[y * s.map.w + x];

// 7 x 3, a wall at x = 3; side 0 walks from the west, the foe stands east
const west = (objs: GimmickPlacement[]) => battle(mkMap(7, 3, [...wallCol(3, 3), ...objs]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 1)]);

test('walking field is cut by the wall; each hook edge type reconnects it (ramp, warp, gimmick 68, cube)', () => {
  const none = west([]);
  assert.equal(at(distanceField(none, none.units[0], goals(none, none.units[0])), none, 0, 1), -1);
  assert.equal(at(graphDistanceField(none, none.units[0], goals(none, none.units[0])), none, 0, 1), -1);
  const cases: [string, GimmickPlacement[]][] = [
    ['ramp', [P(GT.GIMMICK_74, 2, 1, { cells: [{ x: 5, y: 1 }] })]],
    ['passage', [P(GT.GIMMICK_68, 2, 1, { cells: [{ x: 5, y: 1 }] })]],
    ['warp', [P(GT.GIMMICK_79, 2, 1, { params: [0] }), P(GT.GIMMICK_79, 5, 1, { params: [0] })]],
    ['cube', [P(GT.CUBE, 2, 1, { cells: [{ x: 2, y: 1 }, { x: 5, y: 1 }] })]],
  ];
  for (const [name, objs] of cases) {
    const s = west(objs), u = s.units[0], g = goals(s, u);
    assert.equal(at(distanceField(s, u, g), s, 0, 1), -1, name + ': plain field is cut');
    const f = graphDistanceField(s, u, g);
    assert.ok(at(f, s, 0, 1) > 0, name + ': graph field reaches the foe');
    assert.equal(at(f, s, 2, 1), at(f, s, 0, 1) - 2, name + ': the hook cell is the waypoint, two steps from the start');
    assert.ok(hookEdges(s, u).length >= 1, name + ': an edge');
  }
});

test('lift edge exists when the destination can be entered; a cube whose far cell the unit cannot stand on gives no edge (the core does not move the cube, the unit would be stranded)', () => {
  const m = battle(mkMap(7, 3, [P(GT.LIFT, 2, 1, { facing: 1 })]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 1)]);
  assert.deepEqual(hookEdges(m, m.units[0]), [{ from: 1 * 7 + 2, to: [1 * 7 + 3] }]);
  const c = west([P(GT.CUBE, 2, 1, { cells: [{ x: 2, y: 1 }, { x: 3, y: 1 }] })]);   // the far point is a wall cell
  assert.equal(hookEdges(c, c.units[0]).length, 0);
});

test('a flyer is not carried by a ground-only hook (gimmick 74), so the ramp is no edge for it', () => {
  const s = battle(mkMap(7, 3, [...wallCol(3, 3), P(GT.GIMMICK_74, 2, 1, { cells: [{ x: 5, y: 1 }] })]), [U(0, 0, 5, 0, 1), U(1, 1, 1, 6, 1)]);
  assert.equal(hookEdges(s, s.units[0]).length, 0);
  assert.ok(at(distanceField(s, s.units[0], goals(s, s.units[0])), s, 0, 1) >= 0);   // it flies over the wall (pass class 1 is passable for flyers)
});

test('the AI walks onto the gimmick 74 and is carried over the wall (it had no walking path)', () => {
  const s = west([P(GT.GIMMICK_74, 2, 1, { cells: [{ x: 5, y: 1 }] })]);
  const acts = chooseActions(s, 0, streamOf(mathRand, mathRand.init(3)));
  assert.deepEqual(acts.slice(0, 2).map((a) => a.type), ['move', 'wait']);
  let t = s; for (const a of acts) t = reduce(t, a);
  assert.deepEqual([t.units[0].x, t.units[0].y], [5, 1]);
});

test('switch waypoint: the gimmick 92 is the next waypoint when the doors that close the corridor open from it; nothing when no switch helps', () => {
  const doors = [0, 1, 2].map((y) => P(GT.GIMMICK_91, 3, y));
  const sw = P(GT.GIMMICK_92, 1, 1, { mode: 2, cells: [{ x: 3, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 2 }] });
  const s = battle(mkMap(7, 3, [...doors, sw]), [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 1)]);
  assert.equal(at(graphDistanceField(s, s.units[0], goals(s, s.units[0])), s, 0, 1), -1);
  const acts = chooseActions(s, 0, streamOf(mathRand, mathRand.init(3)));
  const first = acts[0] as { type: string; to?: { x: number; y: number } };
  assert.deepEqual([first.type, first.to], ['move', { x: 1, y: 1 }]);
  assert.equal(acts[1].type, 'wait');
  let t = s; for (const a of acts) t = reduce(t, a);
  assert.ok(at(distanceField(t, t.units[0], goals(t, t.units[0])), t, 1, 1) >= 0, 'the corridor is open now');
  const none = west([]);
  assert.equal(switchWaypoint(none, none.units[0], [{ x: 1, y: 1, to: { x: 1, y: 1 } }]), null);
});

test('determinism and identity: a connected map gives the same actions with the graph field off; a trap map (a ramp each way) always ends in a decision, and stalls without the field', () => {
  const us = () => [U(0, 0, 0, 0, 1), U(1, 1, 1, 6, 1), U(2, 0, 0, 0, 0), U(3, 1, 1, 6, 2)];
  const connected = mkMap(7, 3, [P(GT.GIMMICK_74, 2, 1, { cells: [{ x: 5, y: 1 }] })]);
  for (let seed = 1; seed <= 24; seed++) {
    aiStats.graphOff = false; const a = simulateAI({ data: D, map: connected, rules: R, units: us() }, seed, seed, {}, 400).actions;
    aiStats.graphOff = true; const b = simulateAI({ data: D, map: connected, rules: R, units: us() }, seed, seed, {}, 400).actions;
    aiStats.graphOff = false;
    const c = simulateAI({ data: D, map: connected, rules: R, units: us() }, seed, seed, {}, 400).actions;
    assert.deepEqual(a, b, 'identity, seed ' + seed);
    assert.deepEqual(a, c, 'determinism, seed ' + seed);
  }
  const trap = mkMap(7, 3, [...wallCol(3, 3), P(GT.GIMMICK_74, 2, 1, { cells: [{ x: 5, y: 1 }, { x: 5, y: 0 }, { x: 5, y: 2 }] }), P(GT.GIMMICK_74, 4, 1, { cells: [{ x: 1, y: 1 }, { x: 1, y: 0 }, { x: 1, y: 2 }] })]);   // a landing list, as the real ramps have: an enemy on the first point does not seal it
  const units = [U(0, 0, 0, 0, 1), U(1, 1, 0, 6, 1), U(2, 0, 0, 0, 0), U(3, 1, 0, 6, 0)];
  const RD: Rules = { ...R, timeout: 'draw', turnLimit: 120 };   // a timeout is a draw (winner < 0)
  const won = (graphOff: boolean, seed: number): boolean => { aiStats.graphOff = graphOff; const st = simulateAI({ data: D, map: trap, rules: RD, units }, seed, seed, {}, 1500).state; aiStats.graphOff = false; return st.over && st.winner >= 0; };
  let decided = 0, stalled = 0;
  for (let seed = 1; seed <= 12; seed++) {
    if (won(false, seed)) decided++;
    if (!won(true, seed)) stalled++;
  }
  assert.equal(decided, 12);
  assert.equal(stalled, 12);
});

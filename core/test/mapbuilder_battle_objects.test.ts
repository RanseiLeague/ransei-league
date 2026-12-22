// Generated placements in a BATTLE: what labs/mapbuilder/mechobjects.js `placeMechanics` writes (type, x, y, facing, mode, cells, params) is loaded by the core and drives the rules of each
// supported kind: warps (79 / 80), gimmick 51, gimmick 54, hot spring (28), gimmick 25. Tables are INVENTED (as in gimmicks.test.ts); only the type ids are the game's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, BattleState, GameData, GimmickData, GimmickPlacement, GimmickType, MapDef, Rules, Setup, UnitSetup } from '../src/index.ts';
import { newBattle, step, passClass, onLanded, streamOf, mathRand, GT } from '../src/index.ts';
import { fixtureData, baseRules, T_PLAIN } from './fixture.ts';
// @ts-ignore plain JS lab modules
import { placeMechanics } from '../../labs/mapbuilder/mechobjects.js';

const mkType = (id: number, o: Partial<GimmickType>): GimmickType => ({ id, name: 'type' + id, passClass: 0, category: 0, liftInit: 0, objA: 100, objB: 100, elemA: 31, elemB: 31, armyA: 20, tagC: 20, armyB: 20, tagD: 20, initState: 0, footprint: 0, area: 0, groundOnly: 0, linked: 148, initByte: 0, ...o });
const types: GimmickType[] = Array.from({ length: 150 }, (_, i) => mkType(i, {}));
const T = (id: number, o: Partial<GimmickType>) => { types[id] = mkType(id, o); };
T(25, { name: 'pillar', passClass: 2, armyA: 1, tagC: 8, objA: 9, objB: 43, elemA: 1, elemB: 2, liftInit: 1 });
T(26, { name: 'pillar b', passClass: 2, armyA: 1, tagC: 8, objA: 9, objB: 43, elemA: 1, elemB: 2, liftInit: 1 });
T(28, { name: 'spring', armyA: 0, tagC: 3, objA: 91, objB: 92, liftInit: 1, groundOnly: 1, initByte: 30, effect: 0x37 });
T(GT.GIMMICK_51, { name: 'gimmick-51', armyA: 0, tagC: 0, armyB: 2, tagD: 5, objA: 81, liftInit: 1, elemA: 5, area: 19, groundOnly: 1 });
T(54, { name: 'drift', armyA: 0, tagC: 0, objA: 82, liftInit: 1, groundOnly: 1 });
T(GT.GIMMICK_79, { name: 'warp', armyA: 0, tagC: 0, objA: 47, liftInit: 1, area: 19 });
T(GT.GIMMICK_80, { name: 'warp', armyA: 0, tagC: 0, objA: 47, liftInit: 1, area: 19 });
const ranges: number[] = new Array(30).fill(1); ranges[19] = 0x1ff;
const gdata: GimmickData = { types, ranges, liftProps: [], propLift: new Array(100).fill(0), rollTable: [[1, 0, 0, 0, 0], [3, 0, 0, 0, 0], [2, 1, 0, 1, 2], [0, 0, 0, 0, 0], [9, 0, 0, 0, 0]] } as unknown as GimmickData;
const terrains = fixtureData.terrains.slice(); for (let i = terrains.length; i < 28; i++) terrains.push({ id: i, name: 't' + i, blocks: false, water: false });
const D: GameData = { ...fixtureData, realMovement: true, terrains, gimmicks: gdata };
const R: Rules = { ...baseRules, abilities: false, status: false };

const W = 13, cross = (x: number, y: number) => (x >= 4 && x <= 8 && y === 6) || (x === 6 && y >= 3 && y <= 9);   // a water cross (the lane of a gimmick 54)
const board = (water: (x: number, y: number) => boolean = () => false): any => ({ W, H: W, cells: Array.from({ length: W * W }, (_, i) => ({ play: true, t: water(i % W, Math.floor(i / W)) ? 2 : 27, h9: Array(9).fill(0), prop: false })) });
const zones = [[W + 1, W + 2, 2 * W + 1, 2 * W + 2], [(W - 3) * W + W - 3, (W - 3) * W + W - 2, (W - 2) * W + W - 3, (W - 2) * W + W - 2]];
const gen = (seed: number, theme: string, kind: string, water?: (x: number, y: number) => boolean): GimmickPlacement[] => placeMechanics({ ...board(water), zones, seed, themes: [theme] }).objects.filter((o: any) => o.kind === kind);
const mkMap = (objects: GimmickPlacement[], edit?: (m: MapDef) => void): MapDef => { const m: MapDef = { w: W, h: W, cells: Array.from({ length: W * W }, () => ({ h: 0, t: T_PLAIN })), objects }; edit?.(m); return m; };
const U = (id: number, side: number, species: number, x: number, y: number): UnitSetup => ({ id, side, species, warlord: -1, x, y });
const battle = (map: MapDef, units: UnitSetup[]): BattleState => newBattle({ data: D, map, rules: R, units } as Setup, 1);
const strip = (o: any): GimmickPlacement => { const { kind, ...p } = o; return p; };

test('generated warps: a unit that steps on one end is carried next to the other end of the same pair', () => {
  let n = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const w = gen(seed, 'gym-electric', 'warp').map(strip), pairs = [79, 80].map((t) => w.filter((o) => o.type === t)).filter((p) => p.length === 2);
    assert.ok(pairs.length >= 1);
    for (const [a, b] of pairs) {
      const s = battle(mkMap(w), [U(0, 0, 0, a.x, a.y), U(1, 1, 1, W - 1, 0)]);   // the unit starts ON the warp: arrival is processed by onLanded as at the end of an action
      const ev: BattleEvent[] = []; onLanded(s, s.units[0], streamOf(mathRand, mathRand.init(3)), (e) => ev.push(e));
      const tr = ev.find((e) => e.type === 'transported') as { kind: string } | undefined;
      assert.equal(tr?.kind, 'warp', `seed ${seed}`);
      const u = s.units[0]; assert.ok(Math.max(Math.abs(u.x - b.x), Math.abs(u.y - b.y)) <= 1 && !(u.x === a.x && u.y === a.y), `lands by the partner (seed ${seed})`); n++;
    }
  }
  assert.ok(n >= 12);
});

test('generated gimmick 51: every placed cell loads as ice and cracks when stepped on', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const ice = gen(seed, '37', 'gimmick-51').map(strip); if (!ice.length) continue;
    const s = battle(mkMap(ice), [U(0, 0, 0, ice[0].x, ice[0].y), U(1, 1, 1, W - 1, 0)]);
    assert.equal(s.objects!.length, ice.length);
    const ev: BattleEvent[] = []; onLanded(s, s.units[0], streamOf(mathRand, mathRand.init(2)), (e) => ev.push(e));
    assert.ok(ev.some((e) => (e as { reason?: string }).reason === 'cracked'), `cracks (seed ${seed})`);
    return;
  }
  assert.fail('no gimmick 51 generated');
});

test('generated gimmick 54: the unit on point 0 rides the lane to its last point', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const d = gen(seed, '37', 'gimmick-54', cross).map(strip); if (!d.length) continue;
    const pts = d[0].cells as { x: number; y: number }[];
    const s = battle(mkMap(d, (m) => { for (let i = 0; i < W * W; i++) if (cross(i % W, Math.floor(i / W))) Object.assign(m.cells[i], { t: 2, g: 3 }); }), [U(0, 0, 0, pts[0].x, pts[0].y), U(1, 1, 1, W - 1, 0)]);
    const ev: BattleEvent[] = []; onLanded(s, s.units[0], streamOf(mathRand, mathRand.init(2)), (e) => ev.push(e));
    const last = pts[pts.length - 1];
    assert.deepEqual([s.units[0].x, s.units[0].y], [last.x, last.y], `seed ${seed}`);
    return;
  }
  assert.fail('no gimmick 54 generated');
});

test('generated hot spring: a hurt unit that steps on it is healed, the spring is spent', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const h = gen(seed, '33', 'hot-spring').map(strip); if (!h.length) continue;
    const s = battle(mkMap(h), [U(0, 0, 0, h[0].x, h[0].y), U(1, 1, 1, W - 1, 0)]);
    s.units[0].hp = 1; const ev: BattleEvent[] = []; onLanded(s, s.units[0], streamOf(mathRand, mathRand.init(3)), (e) => ev.push(e));
    assert.ok(s.units[0].hp > 1, `healed (seed ${seed})`); assert.equal(s.objects![0].state, 1);
    return;
  }
  assert.fail('no hot spring generated');
});

test('generated gimmick 25: loads as class 2 and a super effective hit burns it once', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const p = gen(seed, '33', 'gimmick-25').map(strip); if (!p.length) continue;
    const s0 = battle(mkMap(p), [U(0, 0, 0, 0, 0), U(1, 1, 1, W - 1, W - 1)]);
    for (const o of p) assert.equal(passClass(s0.map.cells[o.y * W + o.x]), 2, 'pillar class');
    // an attacker next to the first pillar, facing it (species 0 is super effective against element 1): the pillar burns, once
    const o = p[0], dirs: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]], at = dirs.findIndex(([dx, dy]) => { const x = o.x - dx, y = o.y - dy; return x >= 0 && y >= 0 && x < W && y < W && !p.some((q) => q.x === x && q.y === y); });
    const [dx, dy] = dirs[at], s = battle(mkMap(p), [U(0, 0, 0, o.x - dx, o.y - dy), U(1, 1, 1, W - 1, W - 1)]);
    const r = step(s, { type: 'attack', unit: 0, dir: at });
    const ch = r.events.find((e) => e.type === 'objectChanged') as { reason: string; state: number } | undefined;
    assert.deepEqual([ch?.reason, ch?.state], ['burnt', 1], `seed ${seed}`);
    return;
  }
  assert.fail('no pillar generated');
});

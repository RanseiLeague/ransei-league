// Landing rules of the leave-the-arena moves (src/away.ts landingCell / looseCell / restoreAway A, Q12): when the cell a unit returns to is occupied or illegal, it lands on the nearest free legal cell
// (ties toward the cell it left from), for the strike landing, the battle-end return and the carried Sky Drop target. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';
import { restoreAway, landingCell, looseCell } from '../src/away.ts';
import { cellAt } from '../src/grid.ts';

const mk = (index: number): SpeciesDesign => ({ index, base: { hp: 80, atk: 80, spa: 80, def: 70, sdf: 70, spe: 60 } });
const design = { 0: mk(0), 1: mk(1), 2: mk(2), 3: mk(3), 4: mk(4) };
const row = (id: string, extra: object) => ({ id, name: id, type: 'Normal', category: 'physical', power: 60, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, ...extra });
const ROWS = [row('plain', {}), row('fly', { side_effects: [{ kind: 'away', hide: 'airborne' }] }), row('drop', { side_effects: [{ kind: 'away', hide: 'airborne', carry: true }] })];
const data: GameData = withDesignMoves({ ...fixtureData, design } as GameData, ROWS);
const lv = (units: UnitSetup[], w = 8, h = 8) => newBattle({ ...makeSetup(flatMap(w, h), units, { levels: true }), data }, 5);
const mine = (id: number, x: number, y: number, mv = 'fly'): UnitSetup => ({ ...unit(id, 0, 0, x, y), level: 50, moves: [mv] });
const foe = (id: number, x: number, y: number): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp: 900, moves: ['plain'] });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const atk = (unitId: number, dir = 2) => ({ type: 'attack', unit: unitId, dir, moveSlot: 0 }) as const;
const END = { type: 'endTurn' } as const;
const at = (st: BattleState, id: number): any => st.units.find((x) => x.id === id);
const put = (st: BattleState, id: number, x: number, y: number): void => { const u = at(st, id); u.x = x; u.y = y; };
const man = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const noOverlap = (st: BattleState): boolean => new Set(st.units.map((u) => `${u.x},${u.y}`)).size === st.units.length;
/** Unit 0 (at 1,1, facing south) uses a leave move on the foe at (1,2); returns the state at the foe's phase (the unit is away). */
const away = (extra: UnitSetup[] = [], mv = 'fly', w = 8, h = 8) => step(lv([mine(0, 1, 1, mv), foe(1, 1, 2), ...extra], w, h), atk(0), R0);
/** the foe's phase ends: the away unit lands and strikes at the start of the next phase of side 0. */
const back = (st: BattleState) => step(step(st, END, R0).state, END, R0);
const ret = (ev: BattleEvent[], id = 0) => kinds(ev, 'returned').find((e) => e.unit === id) as Record<string, any>;

test('nothing in the way: it lands on the cell it left from (the nearest free cell next to the target, ties toward its origin)', () => {
  const u = away();
  const b = back(u.state);
  assert.deepEqual(ret(b.events).to, { x: 1, y: 1 });
});

test('the cell it left from is taken by an ALLY during the away turn: it lands on the nearest other free cell next to the target', () => {
  const u = away([mine(2, 5, 5, 'plain')]);
  put(u.state, 2, 1, 1);                                              // an ally steps onto the origin
  const b = back(u.state);
  const to = ret(b.events).to;
  assert.equal(man(to, { x: 1, y: 2 }), 1); assert.notDeepEqual(to, { x: 1, y: 1 });
  assert.deepEqual(to, { x: 0, y: 2 });                                // ring-1 tie: same distance to the origin, then row, then column
  assert.ok(noOverlap(b.state));
});

test('the cell it left from is taken by an ENEMY: same rule', () => {
  const u = away([foe(2, 6, 6)]);
  put(u.state, 2, 1, 1);
  const b = back(u.state);
  assert.deepEqual(ret(b.events).to, { x: 0, y: 2 }); assert.ok(noOverlap(b.state));
});

test('two units return in the same phase: deterministic order (order of use), distinct cells, the second takes the next best cell', () => {
  const s = lv([mine(0, 1, 1), mine(2, 1, 3), foe(1, 1, 2)]);
  const a = step(s, atk(0), R0).state, b = step(a, atk(2, 0), R0).state;   // both leave, same target
  assert.equal(b.away!.length, 2);
  put(b, 1, 4, 4);                                                    // the target walked away: both land near (4, 4)
  const r = back(b);
  const t0 = ret(r.events, 0).to, t2 = ret(r.events, 2).to;
  assert.equal(man(t0, { x: 4, y: 4 }), 1); assert.equal(man(t2, { x: 4, y: 4 }), 1);
  assert.notDeepEqual(t0, t2); assert.ok(noOverlap(r.state));
  assert.deepEqual(kinds(r.events, 'returned').map((e) => e.unit), [0, 2]);   // unit 0 used its move first, so it lands first
  assert.deepEqual(t0, { x: 4, y: 3 });                                // nearest to its origin (1, 1) among the four neighbours (tie: row first)
  assert.deepEqual(t2, { x: 3, y: 4 });                                // origin (1, 3): the next best free neighbour
  const again = back(b);                                              // same input, same landing (no rng)
  assert.deepEqual(kinds(again.events, 'returned').map((e) => e.to), kinds(r.events, 'returned').map((e) => e.to));
});

test('all four neighbours of the target are full: the search widens to the next ring', () => {
  const fill = [foe(2, 7, 7), foe(3, 7, 6), foe(4, 6, 7), foe(5, 6, 6)];
  const u = away(fill);
  put(u.state, 1, 4, 4); put(u.state, 2, 3, 4); put(u.state, 3, 5, 4); put(u.state, 4, 4, 3); put(u.state, 5, 4, 5);
  const b = back(u.state);
  const to = ret(b.events).to;
  assert.equal(man(to, { x: 4, y: 4 }), 2); assert.ok(noOverlap(b.state));
});

test('board edge: a target in the corner is approached from the in-bounds neighbours only', () => {
  const u = away();
  put(u.state, 1, 0, 0);
  const b = back(u.state);
  const to = ret(b.events).to;
  assert.ok(to.x >= 0 && to.y >= 0 && to.x < 8 && to.y < 8); assert.equal(man(to, { x: 0, y: 0 }), 1);
  assert.deepEqual(to, { x: 1, y: 0 });                               // (1,0) and (0,1) are equally far from the origin (1,1): row first
});

test('walls, void and water the unit cannot enter are never a landing cell', () => {
  const u = away();
  const wall = { x: 1, y: 1 }, water = { x: 0, y: 2 };
  const c0 = cellAt(u.state, wall.x, wall.y) as any, c1 = cellAt(u.state, water.x, water.y) as any;
  c0.g = 1; c1.t = 2;                                                 // pass class 1 (blocked) and terrain WATER (class 3, a ground unit may not stand on it)
  const to = landingCell(u.state, at(u.state, 0) ?? ({ ...(u.state.away![0].unit) } as any), { x: 1, y: 2 }, { x: 1, y: 1 }) as any;
  assert.ok(to); assert.notDeepEqual(to, wall); assert.notDeepEqual(to, water); assert.equal(man(to, { x: 1, y: 2 }), 1);
  const b = back(u.state);
  const r = ret(b.events).to; assert.notDeepEqual(r, wall); assert.notDeepEqual(r, water);
});

test('hazards: among cells at the same distance the unit avoids a harmful cell effect (fire pool); landing is not a step, so arrival hazards do not fire', () => {
  const u = away();
  const s = u.state; s.cellFx = { [1 * 8 + 1]: [{ id: 1, kind: 'fire_pool', side: 1, unit: 1, turns: 3, level: 1, born: 0 }] };   // its own origin (1,1) became a fire pool
  const b = back(s);
  const to = ret(b.events).to;
  assert.notDeepEqual(to, { x: 1, y: 1 }); assert.equal(man(to, { x: 1, y: 2 }), 1);
  assert.deepEqual(to, { x: 0, y: 2 });
});

test('no legal cell anywhere (every free cell is a wall): the unit is placed on the nearest free cell of any terrain, never lost', () => {
  const u = away();
  const s = u.state;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) (cellAt(s, x, y) as any).g = 1;
  assert.equal(landingCell(s, s.away![0].unit, { x: 1, y: 2 }, { x: 1, y: 1 }), null);
  assert.ok(looseCell(s, { x: 1, y: 2 }, { x: 1, y: 1 }));
  const b = back(s);
  const r = ret(b.events);
  assert.ok(r, 'it still returned'); assert.ok(at(b.state, 0), 'the unit is on the board'); assert.ok(at(b.state, 0).hp > 0); assert.ok(noOverlap(b.state)); assert.equal(b.state.away, undefined);
});

test('the board is completely full: nobody is lost, the unit stays away and tries again (no crash); restoreAway keeps it too', () => {
  const s0 = lv([mine(0, 0, 0), foe(1, 1, 0)], 2, 1);                  // a 2 x 1 board
  const u = step(s0, { type: 'attack', unit: 0, dir: 1, moveSlot: 0 }, R0);
  assert.equal(u.state.away!.length, 1);
  const st = u.state;
  st.units.push({ ...at(st, 1), id: 9, x: 0, y: 0 });                  // another unit takes the freed cell: 2 cells, 2 units, plus the away one
  const b = back(st);
  assert.equal(b.state.away!.length, 1, 'still away');
  const c = JSON.parse(JSON.stringify(b.state)); const ev: BattleEvent[] = [];
  restoreAway(c, (e) => ev.push(e));
  assert.equal(c.away!.length, 1, 'kept, not deleted');
});

test('battle-end return (restoreAway): the origin is taken -> nearest free legal cell to the origin; no strike', () => {
  const u = away([foe(2, 6, 6)]);
  put(u.state, 2, 1, 1);
  const c = JSON.parse(JSON.stringify(u.state)) as BattleState; const ev: BattleEvent[] = [];
  restoreAway(c, (e) => ev.push(e));
  const r = ret(ev); assert.equal(r.reason, 'battleEnd');
  assert.equal(man(r.to, { x: 1, y: 1 }), 1); assert.ok(noOverlap(c)); assert.equal(c.away, undefined);
  assert.equal(kinds(ev, 'damaged').length, 0);
});

test('Sky Drop: the carried target is dropped on its own cell when free; if an ally / enemy stands there, on the nearest free legal cell; the user lands next to it', () => {
  const free = back(away([], 'drop').state);
  assert.deepEqual(ret(free.events).carriedTo, { x: 1, y: 2 });
  const u = away([foe(2, 6, 6)], 'drop');
  put(u.state, 2, 1, 2);                                               // an enemy took the carried unit's cell during the away turn
  const b = back(u.state);
  const r = ret(b.events);
  assert.notDeepEqual(r.carriedTo, { x: 1, y: 2 }); assert.equal(man(r.carriedTo, { x: 1, y: 2 }), 1);
  assert.ok(at(b.state, 1)); assert.ok(noOverlap(b.state));
  assert.equal(man(r.to, r.carriedTo), 1);
});

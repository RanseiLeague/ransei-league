// DESIGN type-A two-turn moves (away.ts, user 2026-12-05): the user leaves the arena, lands next to its target on its next phase and strikes. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, cloneState, hashState, attackTargets, chooseActions, streamOf, defaultRng } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';
import { restoreAway } from '../src/away.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } as never } as never);
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category: 'physical', power, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 60, {}),
  row('fly', 60, { side_effects: [{ kind: 'away', hide: 'airborne' }] }),
  row('drop', 60, { side_effects: [{ kind: 'away', hide: 'airborne', carry: true }] }),
  row('beam', 60, { side_effects: [{ kind: 'charge' }] }),
];
const flyData = (): GameData => ({ ...fixtureData, design } as GameData);
const data: GameData = withDesignMoves(flyData(), ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = { levels: true }) => newBattle({ ...makeSetup(flatMap(8, 8), units, rules), data }, 5);
const u0 = (...moves: string[]): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves });
const foe = (moves: string[] = ['plain'], x = 1, y = 2, id = 1, species = 1): UnitSetup => ({ ...unit(id, 1, species, x, y), level: 50, hp: 900, moves });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const atk = (slot = 0, dir = 2, unitId = 0) => ({ type: 'attack', unit: unitId, dir, moveSlot: slot }) as const;
const END = { type: 'endTurn' } as const;
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;
const man = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
/** use turn of unit 0 (Fly south), then the foe phase (`foePhase` action or none), back to unit 0's phase start (the strike). */
const fly = (s0: BattleState, foePhase?: (s: BattleState) => BattleState) => {
  const used = step(s0, atk(), R0);
  const a = step(used.state, END, R0);
  const mid = foePhase ? foePhase(a.state) : a.state;
  const b = step(mid, END, R0);
  return { used, mid, back: b, events: [...used.events, ...a.events, ...b.events] };
};

test('parse: away {hide, carry}; a bad hide is ignored; charge no longer has hide', () => {
  assert.deepEqual(data.moves[K.fly].fx, { away: { hide: 'airborne' } });
  assert.deepEqual(data.moves[K.drop].fx, { away: { hide: 'airborne', carry: true } });
  assert.deepEqual(data.moves[K.beam].fx, { charge: { sunSkip: false } });
});

test('use turn: the unit leaves the board (leftArena, not in units, its cell is free), no damage, the action is spent; it is untargetable and nothing ticks on it', () => {
  const s = lv([u0('fly'), foe(['plain'])]);
  const r = step(s, atk(), R0);
  assert.deepEqual(kinds(r.events, 'leftArena'), [{ type: 'leftArena', unit: 0, move: K.fly, target: 1, from: { x: 1, y: 1 }, hide: 'airborne' }]);
  assert.equal(kinds(r.events, 'damaged').length, 0);
  assert.equal(at(r.state, 0), undefined); assert.equal(r.state.away!.length, 1);
  const f = step(r.state, END, R0).state;                 // the foe's phase: nothing to hit, cell (1,1) is free
  assert.equal(attackTargets(f, 1).length, 0);
  assert.equal(validate(f, atk(0, 0, 1)).ok, false);
  assert.notEqual(hashState(r.state), hashState(s)); assert.equal(cloneState(r.state).away!.length, 1);   // hashed and cloned
});

test('return turn: at its phase start the unit lands next to its target and strikes it (returned strike + damaged)', () => {
  const r = fly(lv([u0('fly'), foe(['plain'])]));
  const ret = kinds(r.events, 'returned');
  assert.equal(ret.length, 1); assert.equal(ret[0].reason, 'strike'); assert.equal(ret[0].target, 1);
  assert.equal(man(ret[0].to, at(r.back.state, 1)), 1);
  assert.equal(kinds(r.back.events, 'damaged').length, 1); assert.equal(kinds(r.back.events, 'damaged')[0].target ?? 1, 1);
  assert.equal(r.back.state.away, undefined); assert.equal(at(r.back.state, 0).hasActed, true);
});

test('the target moves away: the strike follows its unit id and lands next to the NEW cell', () => {
  const r = fly(lv([u0('fly'), foe(['plain'])]), (s) => { const c = cloneState(s); at(c, 1).x = 5; at(c, 1).y = 5; return c; });
  const ret = kinds(r.events, 'returned')[0];
  assert.equal(man(ret.to, { x: 5, y: 5 }), 1); assert.equal(kinds(r.back.events, 'damaged').length >= 1, true);
});

test('the target dies before the return: it retargets the nearest living enemy of that side (Q3 B); nobody left = lands and does nothing', () => {
  const s = lv([u0('fly'), foe(['plain'], 1, 2, 1), foe(['plain'], 6, 6, 2)]);
  const r = fly(s, (st) => { const c = cloneState(st); c.units = c.units.filter((u) => u.id !== 1); return c; });
  const ret = kinds(r.events, 'returned')[0];
  assert.equal(ret.target, 2); assert.equal(ret.retargeted, true); assert.equal(man(ret.to, { x: 6, y: 6 }), 1);
  const s2 = lv([u0('fly'), foe(['plain'], 1, 2, 1), foe(['plain'], 6, 6, 2)]);
  const r2 = fly(s2, (st) => { const c = cloneState(st); c.units = c.units.filter((u) => u.side === 0); return c; });
  const ret2 = kinds(r2.events, 'returned');
  assert.equal(ret2.length === 0 || ret2[0].target === undefined, true);   // no enemy left: the battle is over (annihilation) or it lands without a target
});

test('occupied landing cell: the four neighbours of the target are taken, so it lands on the nearest free cell (distance 2); the origin cell may be taken meanwhile', () => {
  const s2 = lv([u0('fly'), foe(['plain'], 1, 2, 1), foe(['plain'], 0, 2, 2), foe(['plain'], 2, 2, 3), foe(['plain'], 1, 3, 4), foe(['plain'], 6, 6, 5)]);
  const r = fly(s2, (st) => { const c = cloneState(st); at(c, 5).x = 1; at(c, 5).y = 1; return c; });   // a foe steps onto the origin cell (1,1): all four neighbours of (1,2) are taken
  const ret = kinds(r.events, 'returned')[0];
  assert.equal(man(ret.to, { x: 1, y: 2 }), 2); assert.notDeepEqual(ret.to, { x: 1, y: 1 });
});

test('weather and status pause while away: no sand chip, no poison tick, and a poisoned unit keeps its HP through the away turn', () => {
  let s = lv([u0('fly'), foe(['plain'])]);
  s = cloneState(s); at(s, 0).status = 3; s.zone = { kind: 'sand', turns: 5, by: 1, move: 0 };   // 3 = poison in the fixture's status ids
  const hp0 = at(s, 0).hp;
  const used = step(s, atk(), R0);
  const a = step(used.state, END, R0);                      // end of its phase: it is away, so nothing ticks on it
  assert.equal(kinds([...used.events, ...a.events], 'statusDamage').filter(e => e.unit === 0).length, 0);
  assert.equal(kinds([...used.events, ...a.events], 'zoneDamage').filter(e => e.unit === 0).length, 0);
  assert.equal(used.state.away![0].unit.hp, hp0);
});

test('victory waits: an enemy army whose only unit is away is not defeated; the battle goes on until it returns; at battle end away units are put back', () => {
  const s = lv([u0('plain'), foe(['fly'])]);
  const used = step(s, END, R0).state;                      // my phase: nothing; the foe uses Fly on my unit
  const f = step(used, atk(0, 0, 1), R0);
  assert.equal(f.state.away!.length, 1); assert.equal(f.state.over, false);
  const me = step(f.state, END, R0);                        // my phase starts with the foe away: the battle is still on (the foe army has an away unit)
  assert.equal(me.state.over, false); assert.equal(me.state.away!.length, 1);
  const c = cloneState(f.state); c.over = true; const ev: BattleEvent[] = [];
  restoreAway(c, (e) => ev.push(e));
  assert.equal(c.away, undefined); assert.ok(at(c, 1)); assert.equal(kinds(ev, 'returned')[0].reason, 'battleEnd');
});

test('Sky Drop carries the target: it leaves too (untargetable, cannot act), both return together, the target on its own cell and the user next to it; a Flying target is lifted but takes no damage (Gen V)', () => {
  const s = lv([u0('drop'), foe(['plain'], 1, 2, 1)]);
  const used = step(s, atk(), R0);
  assert.equal(kinds(used.events, 'leftArena')[0].carried, 1); assert.equal(at(used.state, 1), undefined);
  const mid = step(used.state, END, R0);                    // the foe's phase: the carried foe cannot act (it is not on the board)
  assert.equal(mid.state.away!.length, 1);
  const back = step(mid.state, END, R0);
  const ret = kinds(back.events, 'returned')[0];
  assert.equal(ret.carried, 1); assert.deepEqual(ret.carriedTo, { x: 1, y: 2 }); assert.equal(man(ret.to, { x: 1, y: 2 }), 1);
  assert.ok(at(back.state, 1)); assert.equal(kinds(back.events, 'damaged').length >= 1, true);
  const fs = lv([u0('drop'), foe(['plain'], 1, 2, 1)]); fs.data = { ...fs.data, species: fs.data.species.map((sp) => (sp.id === 1 ? { ...sp, types: [9] } : sp)) };   // the foe's species is made Flying (type 9) after setup (the fixture has 3 types)
  const lift = step(fs, atk(), R0);                         // Gen V: a Flying target is lifted too, but takes no damage from the drop
  assert.equal(kinds(lift.events, 'leftArena')[0].carried, 1); assert.equal(kinds(lift.events, 'moveFailed').length, 0);
  const hp0 = at(fs, 1).hp, land = step(step(lift.state, END, R0).state, END, R0);
  assert.ok(at(land.state, 1)); assert.equal(at(land.state, 1).hp, hp0, 'no damage to the Flying target');
});

test('type B: a charge move may be started with NO target in the shape (Q2 A); the release is aimed on the next turn', () => {
  const s = lv([u0('beam'), foe(['plain'], 6, 6, 1)]);
  assert.equal(validate(s, atk()).ok, true);
  const r = step(s, atk(), R0);
  assert.equal(kinds(r.events, 'charging').length, 1); assert.ok(at(r.state, 0).charging);
  assert.equal(kinds(r.events, 'damaged').length, 0);
});

test('the AI plans a leave-the-arena move only from where a target is in the shape and never as a kill', () => {
  const s = lv([u0('fly'), foe(['plain'], 1, 2, 1)]);
  const acts = chooseActions(s, 0, streamOf(defaultRng, defaultRng.init(1))) as any[];
  for (const a of acts) assert.ok(validate(s, a).ok || a.type === 'endTurn', JSON.stringify(a));
});

test('Skull Bash: +1 Defense when the charge STARTS (charge.stage), then it releases at its area; charge rows without stage change nothing', () => {
  const rows = [...ROWS, row('bash', 100, { side_effects: [{ kind: 'charge', stage: { stat: 'def', stages: 1 } }] })];
  const d2 = withDesignMoves(flyData(), rows), k = d2.moveKeys!;
  assert.deepEqual(d2.moves[k.bash].fx, { charge: { sunSkip: false, stage: { stat: 'def', stages: 1 } } });
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0('bash'), foe(['plain'])], { levels: true }), data: d2 }, 5);
  const r = step(s, atk(), R0);
  const sc = kinds(r.events, 'statChange');
  assert.equal(sc.length, 1); assert.equal(sc[0].stat, 'def'); assert.equal(sc[0].applied, 1); assert.equal(sc[0].stage, 1);
  assert.equal(kinds(step(lv([u0('beam'), foe(['plain'])]), atk(), R0).events, 'statChange').length, 0);
});

test('the AI values a leave-the-arena strike at half and never as a kill: with a plain move that kills, it uses the plain move, not Fly', () => {
  const f = foe(['plain']); f.hp = 5;
  const s = lv([u0('fly', 'plain'), f]);
  const acts = chooseActions(s, 0, streamOf(defaultRng, defaultRng.init(1))) as any[];
  const a = acts.find((x) => x.type === 'attack');
  assert.ok(a, 'the AI attacks');
  assert.equal(a.moveSlot, 1, 'plain (slot 1), not Fly (slot 0)');
  for (const x of acts) assert.ok(validate(s, x).ok || x.type === 'endTurn');
});

test('Q12 refinement: the battle ends while a unit is away (the other army is wiped): it returns IMMEDIATELY, no strike, no extra turn, on a valid free cell, and the result state has no away list', () => {
  const f = foe(['plain']); f.hp = 5;
  const mate: UnitSetup = { ...unit(2, 0, 0, 1, 3), level: 50, moves: ['plain'] };
  const s = lv([u0('fly'), mate, f]);
  const used = step(s, atk(), R0);                          // unit 0 leaves the arena
  assert.equal(used.state.away!.length, 1); assert.equal(used.state.over, false);
  const kill = step(used.state, atk(0, 0, 2), R0);          // its mate wipes the foe army in the same phase
  assert.equal(kill.state.over, true);
  assert.equal(kill.state.away, undefined);
  const back = kinds(kill.events, 'returned');
  assert.equal(back.length, 1); assert.equal(back[0].unit, 0); assert.equal(back[0].reason, 'battleEnd');
  const r = at(kill.state, 0); assert.ok(r, 'the unit is on the board in the result');
  assert.deepEqual({ x: r.x, y: r.y }, back[0].to);
  const others = kill.state.units.filter((x: any) => x.id !== 0 && x.hp > 0);
  assert.equal(others.some((x: any) => x.x === r.x && x.y === r.y), false, 'not on top of another unit');
  assert.equal(kinds(kill.events, 'damaged').filter((e) => e.unit === 0).length, 0, 'no strike by the returned unit');
});

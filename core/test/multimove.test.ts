// LEVEL RULES slice E1 (design choice, not ROM): several moves per unit in battle (moveSlot action, legal actions, AI over slots, result fields). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newBattle, step, streamOf, sfc32, validate, legalActions, chooseActions, simulateAI, hashState, estimateDamage, buildDamageCtx, resolveSlots, moveKeysFromDesign, moveOptions, moveClassOf,
  ResultTracker, resolveLevelsConfig, unitMoveId,
} from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit, skirmishSetup } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const data: GameData = { ...fixtureData, design, moveKeys: { tackle: 0, zap: 1, sweep: 2, bolt: 3, blast: 4, 'not-in-rom': -1 } };
const cfg = resolveLevelsConfig();
const lv = (units: UnitSetup[], rules: object = {}) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true, ...rules }), data }, 5);
const u0 = (extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, ...extra });
const foe = (id = 1, x = 1, y = 2, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, ...extra });   // species 1 (type 1)

test('slots: ids, slugs via moveKeys, duplicates / unknown dropped, never empty (own move fallback), 4 slots, active move = first slot', () => {
  assert.deepEqual(resolveSlots(data, [3, 'zap', 3, 'nope', 'not-in-rom', 99], 0), [3, 1, null, null]);
  assert.deepEqual(resolveSlots(data, undefined, 2), [2, null, null, null]);
  assert.deepEqual(resolveSlots(data, ['nope'], 4), [4, null, null, null]);
  assert.deepEqual(resolveSlots(data, [0, 1, 2, 3, 4], 0), [0, 1, 2, 3]);
  const s = lv([u0({ moves: ['bolt', 'tackle'] }), foe()]);
  assert.deepEqual(s.units[0].moves, [3, 0, null, null]); assert.equal(s.units[0].moveId, 3);
  assert.deepEqual(s.units[1].moves, [1, null, null, null]);                           // no moves given: the species' own move
  assert.equal(unitMoveId(s, s.units[0]), 3);
  assert.deepEqual(moveKeysFromDesign({ data: [{ id: 'quick-attack', rom_move: 'Poke' }, { id: 'new', rom_move: null }, { id: 'x', rom_move: 'Nope' }] }, fixtureData.moves), { 'quick-attack': 0 });
});

test('flag off: no moves / moveId on units, moveSlot is rejected, legal actions carry no moveSlot, AI battles are byte-identical (golden)', () => {
  const s = newBattle(skirmishSetup(), 1);
  assert.ok(s.units.every(u => u.moves === undefined && u.moveId === undefined));
  assert.ok(legalActions(s).every(a => !('moveSlot' in a)));
  const att = legalActions(s).find(a => a.type === 'attack');
  if (att) assert.equal(validate(s, { ...att, moveSlot: 0 } as never).ok, false);
  const o = [1, 2, 3, 9].map(seed => { const r = simulateAI(skirmishSetup(), seed); return hashState(r.state) + ':' + r.actions.length + ':' + JSON.stringify(r.actions).length; });
  assert.equal(o.join('|'), 'f0e06d33e4e21eb5:27:901|44f4a85011e96bce:28:935|39f3a5a076f83593:20:680|a8a30a82d021f540:21:724');
});

test('legal actions: every known move is offered with its own shape (adjacent move, 2-away move), tagged with moveSlot; empty slots are not', () => {
  // attacker at (1,1) facing north; foe at (1,3) = two cells south. Move 3 hits exactly 2 cells away, move 0 only the adjacent cell.
  const s = lv([u0({ moves: [0, 3] }), foe(1, 1, 3)]);
  const atk = legalActions(s).filter(a => a.type === 'attack');
  assert.ok(atk.every(a => (a as { moveSlot?: number }).moveSlot !== undefined));
  assert.deepEqual([...new Set(atk.map(a => (a as { moveSlot: number }).moveSlot))], [1]);   // from here only slot 1 (move 3, two cells away) reaches the foe: facing south
  assert.ok(atk.some(a => a.type === 'attack' && a.dir === 2 && a.moveSlot === 1));
  // after moving next to the foe, slot 0 (adjacent) becomes available too
  const s2 = lv([u0({ moves: [0, 3] }), foe(1, 1, 2)]);
  const slots = new Set(legalActions(s2).filter(a => a.type === 'attack').map(a => (a as { moveSlot: number }).moveSlot));
  assert.ok(slots.has(0));
});

test('validate: the checks run for the chosen move (shape / target), bad or empty slots are rejected', () => {
  const s = lv([u0({ moves: [0, 3] }), foe(1, 1, 3)]);
  const south = { type: 'attack', unit: 0, dir: 2 } as const;
  assert.equal(validate(s, { ...south, moveSlot: 1 }).ok, true);                          // move 3 reaches two cells
  const r0 = validate(s, { ...south, moveSlot: 0 }); assert.equal(r0.ok, false);          // move 0 is adjacent only: no target
  assert.equal(validate(s, { ...south, moveSlot: 2 }).ok, false);                         // empty slot
  assert.equal(validate(s, { ...south, moveSlot: 9 }).ok, false);
  assert.equal(validate(s, { ...south, moveSlot: -1 }).ok, false);
  assert.equal(s.units[0].moveId, 0);                                                     // validation does not change the active move
});

test('choosing a move changes damage: power, type (chart), category and accuracy come from the chosen move; the active move follows', () => {
  const base = [u0({ moves: [0, 1] }), foe(1, 1, 2, { hp: 500 })];
  const hitWith = (slot: number) => {
    const s = lv(base);
    const mv = fixtureData.moves[s.units[0].moves![slot] as number];
    const est = estimateDamage(s.units[0], s.units[1], mv, { ...buildDamageCtx(s, s.units[0], s.units[1], mv) });
    const r = step(s, { type: 'attack', unit: 0, dir: 2, moveSlot: slot });
    const att = r.events.find(e => e.type === 'attacked') as Extract<BattleEvent, { type: 'attacked' }>;
    const dmg = r.events.find(e => e.type === 'damaged') as Extract<BattleEvent, { type: 'damaged' }>;
    return { att, dmg, est, state: r.state, mv };
  };
  const a = hitWith(0), b = hitWith(1);
  assert.equal(a.att.move, 0); assert.equal(b.att.move, 1);
  assert.notEqual(a.dmg.effectiveness, b.dmg.effectiveness);                              // type 0 vs type 1 = super effective, type 1 vs type 1 neutral
  assert.ok(a.dmg.damage !== b.dmg.damage);
  assert.equal(a.state.units[0].moveId, 0); assert.equal(b.state.units[0].moveId, 1);      // the last used move is the active one
  // physical (type 0 Normal) vs special (type 1) read different stat pairs in the formula trace
  assert.equal(moveClassOf(cfg, fixtureData.moves[0]), 'physical'); assert.equal(moveClassOf(cfg, fixtureData.moves[1]), 'special');
  assert.equal(moveClassOf(cfg, { ...fixtureData.moves[0], power: 0 }), 'status');
});

test('moveOptions: each known move with its own attack options and category; empty without slots', () => {
  const s = lv([u0({ moves: [0, 1, 3] }), foe(1, 1, 2)]);
  const o = moveOptions(s, 0, cfg);
  assert.deepEqual(o.map(x => x.slot), [0, 1, 2]); assert.deepEqual(o.map(x => x.moveId), [0, 1, 3]);
  assert.deepEqual(o.map(x => x.category), ['physical', 'special', 'special']);   // type 0 / 1 / 1 by the type rule
  assert.ok(o[0].attacks.length > 0 && o[1].attacks.length > 0);                   // adjacent foe: move 0 and the line-of-2 reach it
  assert.equal(o[2].attacks.length, 0);                                            // move 3 covers only two cells away
  assert.equal(s.units[0].moveId, 0);
  assert.deepEqual(moveOptions(newBattle({ ...makeSetup(flatMap(8, 8), [unit(0, 0, 0, 1, 1), foe()]), data }, 1), 0, cfg), []);
});

test('AI: picks the stronger move among the slots (and reordering the slots follows it); weaker-only still attacks; deterministic', () => {
  for (const order of [[0, 1], [1, 0]]) {
    const s = lv([u0({ moves: order }), foe(1, 1, 2, { hp: 900 })]);
    const best = order.findIndex(m => m === 0);                                           // move 0 (type 0) is super effective against type 1
    const acts = chooseActions(s, 0, { u32: () => 1234567 });
    const a = acts.find(x => x.type === 'attack') as { moveSlot?: number } | undefined;
    assert.ok(a, JSON.stringify(acts));
    const vals = order.map(m => { const mv = fixtureData.moves[m]; return estimateDamage(s.units[0], s.units[1], mv, buildDamageCtx(s, s.units[0], s.units[1], mv)); });
    assert.ok(vals[best] > vals[1 - best]);
    assert.equal(a!.moveSlot, best, 'order ' + order);
  }
  // only the 2-away move reaches the foe from the start cell if the unit cannot move closer: a walled-in unit still picks the one that can hit
  const s = lv([u0({ moves: [0, 3] }), foe(1, 1, 3, { hp: 900 })]);
  const acts = chooseActions(s, 0, { u32: () => 7 });
  const act = acts.find(x => x.type === 'attack') as { moveSlot?: number } | undefined;
  assert.ok(act && act.moveSlot !== undefined);
  // determinism with the same aiRng stream
  const run = (seed: number) => { const r = simulateAI({ ...makeSetup(flatMap(8, 8), [u0({ moves: [0, 1, 3] }), { ...unit(2, 0, 2, 2, 1), level: 40, moves: [2, 4] }, foe(1, 6, 6), foe(3, 6, 5, { moves: [1, 0] })], { levels: true }), data }, seed); return hashState(r.state) + JSON.stringify(r.actions); };
  assert.equal(run(4), run(4)); assert.notEqual(run(4), '');
});

test('AI battle to the end under the levels flag: actions carry moveSlot, every action is legal, a side wins', () => {
  const setup = { ...makeSetup(flatMap(8, 8), [u0({ moves: [0, 1, 3] }), { ...unit(2, 0, 2, 2, 1), level: 40, moves: [2, 4] }, foe(1, 6, 6), foe(3, 6, 5, { moves: [1, 0] })], { levels: true }), data };
  const r = simulateAI(setup, 11);
  assert.ok(r.state.over);
  assert.ok(r.actions.filter(a => a.type === 'attack').length > 0);
  assert.ok(r.actions.filter(a => a.type === 'attack').every(a => (a as { moveSlot?: number }).moveSlot !== undefined));
  let s = newBattle(setup, 11);
  for (const a of r.actions) { assert.equal(validate(s, a).ok, true); s = step(s, a).state; }
  assert.equal(hashState(s), hashState(r.state));
});

test('result fields: fielded = all player units, kills {victimIndex, killerUid, alive}, movesUsed; won; the pair feeds applyBattleResult shape', () => {
  const s0 = lv([u0({ moves: [0, 1] }), { ...unit(2, 0, 2, 6, 6), level: 30 }, foe(1, 1, 2, { hp: 1 }), foe(3, 7, 7)]);
  const tr = new ResultTracker(s0, 0, (id) => 100 + id);
  const r = step(s0, { type: 'attack', unit: 0, dir: 2, moveSlot: 1 });
  tr.feed(r.state, r.events);
  assert.ok(r.events.some(e => e.type === 'ko'));
  const res = tr.result(r.state);
  assert.deepEqual(res.fielded, [100, 102]);
  assert.deepEqual(res.kills, [{ victimIndex: 0, killerUid: 100, alive: [100, 102] }]);   // enemy index 0 = the first enemy unit (id 1)
  assert.deepEqual(res.movesUsed, { 100: { 1: 1 } });
  assert.equal(res.won, false);                                                            // the second foe is still alive
  // finish the battle: the second foe dies, won
  let s = r.state; const tr2 = tr;
  s.units.find(u => u.id === 3)!.hp = 1; s.units.find(u => u.id === 3)!.x = 1; s.units.find(u => u.id === 3)!.y = 2;
  s = { ...s, units: s.units.map(u => ({ ...u })) };
  s.units.find(u => u.id === 0)!.hasActed = false; s.units.find(u => u.id === 0)!.hasMoved = false;   // a second action of the same unit for the test
  const r2 = step(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 0 });
  tr2.feed(r2.state, r2.events);
  const res2 = tr2.result(r2.state);
  assert.equal(res2.kills.length, 2); assert.equal(res2.kills[1].victimIndex, 1);
  assert.equal(res2.won, r2.state.over && r2.state.winner === 0);
  assert.deepEqual(res2.movesUsed, { 100: { 1: 1, 0: 1 } });
});

test('moveStats (telemetry v2): uses, hits and damage per move id, enemy damage only, hits <= uses', () => {
  const s0 = lv([u0({ moves: [0, 1] }), foe(1, 1, 2, { hp: 1 }), foe(3, 7, 7)]);
  const tr = new ResultTracker(s0, 0);
  const r = step(s0, { type: 'attack', unit: 0, dir: 2, moveSlot: 1 });
  tr.feed(r.state, r.events);
  const dm = r.events.filter((e): e is Extract<BattleEvent, { type: 'damaged' }> => e.type === 'damaged' && e.unit === 0 && e.target === 1);
  const res = tr.result(r.state), st = res.moveStats[1];
  assert.equal(st.uses, 1);
  assert.equal(st.hits, dm.some(e => e.hit && !e.blocked) ? 1 : 0);
  assert.equal(st.damage, dm.filter(e => e.hit && !e.blocked).reduce((a, e) => a + e.damage, 0));
  assert.ok(st.hits <= st.uses);
  assert.deepEqual(Object.keys(res.moveStats), ['1']);   // only moves the player used
});

test('TUTORIAL AI (Rules.tutorialSide): that side never attacks at 100 % skip, deterministic, other side and other battles unchanged', () => {
  const mk = (rules: object) => ({ ...makeSetup(flatMap(8, 8), [u0({ moves: [0, 1, 3] }), foe(1, 3, 1, { moves: [0, 1] })], { levels: true, ...rules }), data });
  const rivalDamage = (rules: object, seed: number): number => {
    let s = newBattle(mk(rules), seed), dmg = 0, g = 0; const rng = streamOf(sfc32, sfc32.init(seed));
    while (!s.over && g++ < 60) for (const a of chooseActions(s, s.side, rng)) { const r = step(s, a); s = r.state; for (const e of r.events) if (e.type === 'damaged' && e.target === 0) dmg += e.damage; if (s.over) break; }
    return dmg;
  };
  assert.ok(rivalDamage({}, 3) > 0);                                              // a normal rival does hurt the player
  assert.equal(rivalDamage({ tutorialSide: 1, tutorialSkipPct: 100 }, 3), 0);     // the tutorial rival never attacks
  assert.equal(rivalDamage({ tutorialSide: 1, tutorialSkipPct: 100 }, 3), rivalDamage({ tutorialSide: 1, tutorialSkipPct: 100 }, 3));
  assert.equal(rivalDamage({ tutorialSide: 1, tutorialSkipPct: 0 }, 3), rivalDamage({}, 3));   // 0 % skip = the normal AI exactly
});

test('ENERGY is neutral under the level rules: unit grade (the ROM Energy / item 23 value) changes nothing in a levels battle', () => {
  const run = (grade: number) => { const r = simulateAI({ ...makeSetup(flatMap(8, 8), [u0({ moves: [0, 1, 3], grade }), foe(1, 3, 1, { moves: [0, 1], grade: 4 - grade })], { levels: true }), data }, 9); return JSON.stringify(r.state.units.map(u => [u.id, u.hp, u.maxHp, u.x, u.y])) + ':' + JSON.stringify(r.actions); };
  assert.equal(run(0), run(4)); assert.equal(run(1), run(3));
});

test('TUTORIAL AI prefers a non-damaging move: uses it while it is useful (stage < +2), never at the cap; the normal AI and other sides are unchanged', () => {
  const moves = [...fixtureData.moves, { ...fixtureData.moves[0], id: fixtureData.moves.length, power: 0, stageEffect: { stat: 'atk', stages: 1, target: 'user', chance: 100 } }];
  const buff = moves.length - 1, d2: GameData = { ...data, moves, moveKeys: { ...data.moveKeys, buff } };
  const mk2 = (rules: object, stage = 0) => { const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves: ['tackle'] }), foe(1, 1, 2, { moves: ['tackle', 'buff'] })], { levels: true, ...rules }), data: d2 }, 5); if (stage) s.units[1].stg = { ...(s.units[1].stg ?? {}), atk: stage } as never; return s; };
  const slotsUsed = (s: ReturnType<typeof mk2>, seed: number) => chooseActions({ ...s, side: 1 }, 1, streamOf(sfc32, sfc32.init(seed))).filter(a => a.type === 'attack').map(a => (a as { moveSlot?: number }).moveSlot);
  for (let seed = 1; seed <= 20; seed++) assert.deepEqual(slotsUsed(mk2({ tutorialSide: 1, tutorialDmgPct: 0, tutorialWaitPct: 0 }), seed), [1]);   // always the buff, although a kill-free damaging attack is available
  for (let seed = 1; seed <= 20; seed++) assert.deepEqual(slotsUsed(mk2({ tutorialSide: 1, tutorialDmgPct: 0, tutorialWaitPct: 0 }, 2), seed).filter(x => x === 1), []);   // at +2 the buff is pointless: never repeated
  for (let seed = 1; seed <= 20; seed++) assert.ok(!slotsUsed(mk2({}), seed).includes(1));                       // the normal AI hits with the damaging move
  assert.deepEqual(slotsUsed(mk2({ tutorialSide: 0, tutorialDmgPct: 0 }), 3), slotsUsed(mk2({}), 3));            // the tutorial flag on the OTHER side leaves this side's AI alone
});

test('TUTORIAL AI wait turns: at 100 % wait the tutorial side never attacks or uses a status move', () => {
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves: ['tackle'] }), foe(1, 1, 2, { moves: ['tackle'] })], { levels: true, tutorialSide: 1, tutorialWaitPct: 100 }), data }, 5);
  for (let seed = 1; seed <= 20; seed++) assert.ok(!chooseActions({ ...s, side: 1 }, 1, streamOf(sfc32, sfc32.init(seed))).some(a => a.type === 'attack'));
});

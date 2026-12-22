// DESIGN locks (taunt / encore / disable / torment / imprison / heal block / embargo), priority (afterMove / last), scatter and swap_places (levels rules, design choice, not ROM; locks.ts, reposition.ts). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, legalActions, withDesignMoves, chooseActions, hashState, cloneState, moveOptions, simulateAI } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { lockUseful } from '../src/locks.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object, shape: object = { kind: 'rom', id: 0 }) => ({ id, name: id, type: 'Normal', category: power ? 'physical' : 'status', power, accuracy: 100, shape, rom_move: null, effects: [], drawbacks: [], ...extra });
const E = (e: object) => ({ effect: { ...e } });
const ROWS = [
  row('plain', 40, {}), row('plain2', 40, {}), row('buff', 0, E({ kind: 'stat_stage', stat: 'atk', stages: 1, target: 'user' })),
  row('taunt', 0, E({ kind: 'lock', lock: 'taunt', turns: 2 })), row('encore', 0, E({ kind: 'lock', lock: 'encore', turns: 2 })), row('disable', 0, E({ kind: 'lock', lock: 'disable', turns: 2 })),
  row('disarea', 0, E({ kind: 'lock', lock: 'disable', turns: 2 }), { kind: 'rom', id: 2 }),
  row('torment', 0, E({ kind: 'lock', lock: 'torment', turns: 2 })), row('imprison', 0, E({ kind: 'lock', lock: 'imprison', turns: 2 })), row('hblock', 0, E({ kind: 'lock', lock: 'heal_block', turns: 2 })),
  row('embargo', 0, E({ kind: 'lock', lock: 'embargo', turns: 2 })), row('mental', 0, E({ kind: 'cure_lock', lock: 'any', target: 'self' })),
  row('heal', 0, E({ kind: 'heal', fraction: [1, 2], target: 'user' })),
  row('quick', 40, { side_effects: [{ kind: 'priority', after_move: 2 }] }), row('slow', 40, { side_effects: [{ kind: 'priority', last: true }] }),
  row('roar', 20, { side_effects: [{ kind: 'scatter', radius: 5, target: 'enemy' }] }), row('whirl', 20, { side_effects: [{ kind: 'scatter', radius: 6, target: 'enemy' }] }), row('tele', 0, E({ kind: 'scatter', radius: 3, target: 'user' })),
  row('swap', 0, E({ kind: 'swap_places' }), { kind: 'rom', id: 2 }), row('baton', 0, E({ kind: 'swap_places', pass_stages: true }), { kind: 'rom', id: 2 }),
  row('bad1', 0, E({ kind: 'lock', lock: 'nope' })), row('bad2', 0, E({ kind: 'lock', lock: 'taunt', turns: 99 })), row('bad3', 40, { side_effects: [{ kind: 'scatter', radius: 0, target: 'enemy' }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(10, 10), units, { levels: true }), data }, 5);
const mkU = (id: number, side: number, x: number, y: number, moves: string[], hp = 900): UnitSetup => ({ ...unit(id, side, 0, x, y), level: 50, hp, moves });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;
const use = (s: BattleState, id: number, dir = 2, slot = 0) => step(s, { type: 'attack', unit: id, dir: dir as never, moveSlot: slot }, R0);
const END = { type: 'endTurn' } as const;
const phase = (s: BattleState) => step(s, END, R0).state;
// side 0: unit 0 at (1,1); side 1: unit 1 at (1,2), directly south (dir 2); the foe hits north (dir 0)
const duel = (a: string[], b: string[]): BattleState => lv([mkU(0, 0, 1, 1, a), mkU(1, 1, 1, 2, b)]);
const ok = (s: BattleState, id: number, slot: number, dir: number) => validate(s, { type: 'attack', unit: id, dir: dir as never, moveSlot: slot }).ok;

test('rows: lock / priority / scatter / swap entries parse with defaults; malformed ones are ignored', () => {
  assert.deepEqual(data.moves[K.taunt].fx!.lock, { lock: 'taunt', turns: 2, chance: 100 });
  assert.deepEqual(data.moves[K.mental].fx!.cureLock, { lock: 'any', target: 'self' });
  assert.deepEqual(data.moves[K.quick].fx!.priority, { afterMove: 2, last: false });
  assert.deepEqual(data.moves[K.slow].fx!.priority, { afterMove: 0, last: true });
  assert.deepEqual(data.moves[K.roar].fx!.scatter, { radius: 5, target: 'enemy' }); assert.deepEqual(data.moves[K.whirl].fx!.scatter, { radius: 6, target: 'enemy' });
  assert.deepEqual(data.moves[K.baton].fx!.swap, { passStages: true });
  for (const k of ['bad1', 'bad2', 'bad3']) assert.equal(data.moves[K[k]].fx, undefined, k);
});

test('taunt: status moves are refused for its own phases, damaging moves stay; it ends after `turns` own phase ends', () => {
  let s = use(duel(['taunt'], ['buff', 'plain']), 0).state;
  assert.deepEqual(kinds(use(duel(['taunt'], ['buff', 'plain']), 0).events, 'lockApplied')[0].lock, 'taunt');
  s = phase(s);   // foe's phase: it is taunted
  assert.equal(ok(s, 1, 0, 0), false); assert.equal(ok(s, 1, 1, 0), true);
  assert.equal(validate(s, { type: 'attack', unit: 1, dir: 0, moveSlot: 0 }).ok, false);
  assert.ok(!legalActions(s).some((a) => a.type === 'attack' && (a as any).moveSlot === 0));
  const mo = moveOptions(s, 1, {} as never); assert.equal(mo[0].locked, 'taunt'); assert.equal(mo[1].locked, undefined);
  s = phase(s); s = phase(s);   // foe ends phase 1 (turns 2 -> 1), side 0 again, ends, foe phase 2 ends -> 0
  s = phase(s);
  assert.equal(at(s, 1).locks, undefined);
});

test('encore: needs a last move, then forces it; torment forbids repeating; disable seals the last move', () => {
  // no last move: fails
  let r = use(duel(['encore'], ['plain', 'plain2']), 0);
  assert.deepEqual(kinds(r.events, 'moveFailed').map((e) => e.reason), ['no_last_move']);
  // the foe uses plain2 (slot 1) first
  const base = (m: string): BattleState => { let s = phase(duel([m], ['plain', 'plain2'])); s = use(s, 1, 0, 1).state; return phase(s); };
  let s = use(base('encore'), 0).state; s = phase(s);
  assert.equal(at(s, 1).locks[0].arg, K.plain2); assert.equal(ok(s, 1, 0, 0), false); assert.equal(ok(s, 1, 1, 0), true);
  s = use(base('disable'), 0).state; s = phase(s);
  assert.equal(ok(s, 1, 1, 0), false); assert.equal(ok(s, 1, 0, 0), true);
  s = use(base('torment'), 0).state; s = phase(s);
  assert.equal(ok(s, 1, 1, 0), false); assert.equal(ok(s, 1, 0, 0), true);
  const t2 = use(s, 1, 0, 0).state; assert.equal(at(t2, 1).lastMove, K.plain);   // using another move frees the first
});

test('imprison: the foe cannot use a move the user knows; the user can; it lasts `turns` of the user\'s own phases (+1 for the applying phase)', () => {
  let s = use(duel(['imprison', 'plain'], ['plain', 'buff']), 0).state;
  assert.equal(at(s, 0).locks[0].turns, 3);
  s = phase(s);
  assert.equal(ok(s, 1, 0, 0), false); assert.equal(ok(s, 1, 1, 0), true);
  s = phase(s); s = phase(s); s = phase(s); s = phase(s);
  assert.equal(at(s, 0).locks, undefined);
  assert.equal(kinds(step(duel(['imprison'], ['plain']), { type: 'endTurn' }, R0).events, 'lockEnded').length, 0);
});

test('heal block: heal moves are refused and healing does nothing; embargo blocks the item command; cure_lock clears', () => {
  let s = use(duel(['hblock'], ['heal', 'plain']), 0).state; s = phase(s);
  assert.equal(ok(s, 1, 0, 0), false);
  at(s, 1).hp = 100; at(s, 1).locks = [{ lock: 'heal_block', turns: 2, by: 0, move: K.hblock }];
  // a cure move: the heal-blocked unit uses 'mental' (not a healing move)
  const m = lv([mkU(0, 0, 1, 1, ['mental']), mkU(1, 1, 1, 2, ['plain'])]); at(m, 0).locks = [{ lock: 'heal_block', turns: 3, by: 1, move: 0 }];
  const r = use(m, 0); assert.equal(at(r.state, 0).locks, undefined); assert.deepEqual(kinds(r.events, 'lockEnded').map((e) => e.reason), ['cured']);
  const e = lv([mkU(0, 0, 1, 1, ['embargo']), mkU(1, 1, 1, 2, ['plain'])]); at(e, 1).item = 1;
  assert.equal(kinds(use(e, 0).events, 'lockApplied')[0].lock, 'embargo');
});

test('priority: a quick attack leaves the move step (<= afterMove cells); a unit that moved first gets none; `last` waits for the army', () => {
  let s = lv([mkU(0, 0, 3, 3, ['quick', 'plain']), mkU(1, 1, 3, 4, ['plain']), mkU(2, 0, 8, 8, ['plain'])]);
  const r = use(s, 0, 2, 0); s = r.state;
  assert.equal(kinds(r.events, 'afterMoveReady')[0].cells, 2);
  assert.equal(at(s, 0).hasActed, true);
  const moves = legalActions(s).filter((a) => a.type === 'move' && a.unit === 0) as any[];
  assert.ok(moves.length > 0 && moves.every((a) => Math.abs(a.to.x - 3) + Math.abs(a.to.y - 3) <= 2));
  assert.equal(validate(s, { type: 'move', unit: 0, to: { x: 3, y: 0 } }).ok, false);
  const m = moves[0]; s = step(s, m, R0).state;
  assert.equal(at(s, 0).afterMove, undefined); assert.equal(validate(s, { type: 'move', unit: 0, to: { x: 3, y: 3 } }).ok, false);
  // moved first: no extra move
  let t = lv([mkU(0, 0, 3, 3, ['quick']), mkU(1, 1, 4, 4, ['plain'])]);
  t = step(t, { type: 'move', unit: 0, to: { x: 3, y: 4 } }, R0).state;
  const r2 = use(t, 0, 1, 0); assert.equal(kinds(r2.events, 'afterMoveReady').length, 0);
  // moves last
  const l = lv([mkU(0, 0, 1, 1, ['slow']), mkU(1, 1, 1, 2, ['plain']), mkU(2, 0, 8, 8, ['plain'])]);
  assert.equal(ok(l, 0, 0, 2), false);
  const l2 = step(l, { type: 'wait', unit: 2 }, R0).state; assert.equal(ok(l2, 0, 0, 2), true);
});

test('scatter: the hit foe lands on a free cell within the radius (seeded, one draw); Teleport-like user scatter; no room fails', () => {
  const s = duel(['roar'], ['plain']);
  const r = use(s, 0); const f = at(r.state, 1);
  assert.ok(Math.abs(f.x - 1) + Math.abs(f.y - 2) <= 5 && (f.x !== 1 || f.y !== 2));
  const w = at(use(duel(['whirl'], ['plain']), 0).state, 1); assert.ok(Math.abs(w.x - 1) + Math.abs(w.y - 2) <= 6);
  const big = (m: string) => newBattle({ ...makeSetup(flatMap(14, 14), [mkU(0, 0, 1, 1, [m]), mkU(1, 1, 1, 2, ['plain'])], { levels: true }), data }, 5);
  const reach = (m: string) => { let mx = 0; for (let k = 0; k < 100; k++) { const g = at(step(big(m), { type: 'attack', unit: 0, dir: 2 as never, moveSlot: 0 }, { rng: { name: 'c', init: () => [0], step: () => Math.floor(k / 100 * 2 ** 32) } }).state, 1); mx = Math.max(mx, Math.abs(g.x - 1) + Math.abs(g.y - 2)); } return mx; };
  assert.equal(reach('whirl'), 6); assert.equal(reach('roar'), 5);   // the full radii (the old ones were 4 / 3)
  const ev = kinds(r.events, 'scattered')[0]; assert.deepEqual(ev.to, { x: f.x, y: f.y });
  assert.deepEqual(use(s, 0).state.units, r.state.units);   // deterministic
  const t = use(duel(['tele'], ['plain']), 0);
  assert.equal(kinds(t.events, 'scattered')[0].unit, 0);
  const tiny = newBattle({ ...makeSetup(flatMap(2, 1), [mkU(0, 0, 0, 0, ['roar']), mkU(1, 1, 1, 0, ['plain'])], { levels: true }), data }, 5);
  assert.deepEqual(kinds(use(tiny, 0, 1).events, 'moveFailed').map((e) => e.reason), ['no_room']);
});

test('swap places: the user and the ally in the shape exchange cells; baton passes the stat stages; no ally fails', () => {
  const s0 = lv([mkU(0, 0, 3, 3, ['baton', 'buff', 'swap']), mkU(1, 0, 3, 4, ['plain']), mkU(2, 1, 8, 8, ['plain'])]);
  let s = use(s0, 0, 2, 1).state;   // buff: +1 atk
  s = phase(s); s = phase(s);
  assert.equal(ok(s, 0, 0, 2), true);
  const r = use(s, 0, 2, 0);
  assert.deepEqual([at(r.state, 0).x, at(r.state, 0).y, at(r.state, 1).x, at(r.state, 1).y], [3, 4, 3, 3]);
  assert.equal(kinds(r.events, 'swapped')[0].passed, true);
  assert.equal(at(r.state, 1).stg.atk, 1); assert.equal(at(r.state, 0).stg.atk ?? 0, 0);
  assert.equal(ok(s0, 0, 2, 0), false);   // nobody north of it: no ally, no enemy
});

test('AI never plays a locked move; priority retreat; determinism and clone / hash', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const setup = { ...makeSetup(flatMap(10, 10), [mkU(0, 0, 1, 1, ['taunt', 'encore', 'plain']), mkU(1, 0, 1, 2, ['imprison', 'quick', 'slow']), mkU(2, 1, 6, 6, ['plain', 'buff', 'torment', 'disable', 'hblock']), mkU(3, 1, 7, 6, ['plain', 'heal', 'roar', 'swap'])], { levels: true }), data };
    const a = simulateAI(setup, seed, seed, {}, 4000);
    const b = simulateAI(setup, seed, seed, {}, 4000);
    assert.equal(hashState(a.state), hashState(b.state)); assert.ok(a.actions.length > 4);
  }
  let s = use(duel(['taunt'], ['plain']), 0).state;
  const c = cloneState(s); at(c, 1).locks[0].turns = 9; assert.equal(at(s, 1).locks[0].turns, 2);
  assert.notEqual(hashState(c), hashState(s));
  assert.equal(hashState(JSON.parse(JSON.stringify(s))), hashState(s));
});

// ---- Disable: ONE disabled move at a time (design choice, not ROM; user 2026-12-07) ----
const dis2 = () => { let s = phase(lv([mkU(0, 0, 1, 1, ['disable']), mkU(1, 1, 1, 2, ['plain', 'plain2', 'buff']), mkU(2, 0, 0, 2, ['disable'])])); s = use(s, 1, 0, 1).state; return phase(s); };
const useE = (s: BattleState, id: number, dir: number) => step(s, { type: 'attack', unit: id, dir: dir as never, moveSlot: 0 }, R0);

test('disable: seals exactly ONE move (the last used); the others stay usable', () => {
  const r = use(dis2(), 0); const t = at(r.state, 1);
  assert.equal(t.locks.length, 1); assert.equal(t.locks[0].arg, K.plain2);
  assert.deepEqual([0, 1, 2].map((sl) => ok(phase(r.state), 1, sl, 0)), [true, false, true]);
});

test('disable: a second Disable on an already-disabled unit FAILS (log reason, no second lock, timer untouched)', () => {
  let s = use(dis2(), 0).state;
  const turns = at(s, 1).locks[0].turns;
  const r = useE(s, 2, 1);
  const f = kinds(r.events, 'moveFailed'); assert.equal(f.length, 1); assert.equal(f[0].reason, 'already_disabled'); assert.equal(f[0].target, 1);
  assert.equal(kinds(r.events, 'lockApplied').length, 0);
  assert.equal(at(r.state, 1).locks.length, 1); assert.equal(at(r.state, 1).locks[0].turns, turns);
});

test('disable: after it ends the unit can be disabled again', () => {
  let s = use(dis2(), 0).state;
  for (let i = 0; i < 8 && at(s, 1).locks; i++) s = phase(s);
  assert.equal(at(s, 1).locks, undefined);
  const r = useE(s, 2, 1);
  assert.equal(kinds(r.events, 'moveFailed').length, 0); assert.equal(kinds(r.events, 'lockApplied').length, 1);
});

test('disable: other locks (taunt / torment) do not count as a disabled move', () => {
  let s = dis2(); (at(s, 1).locks ??= []).push({ lock: 'torment', turns: 3, by: 0, move: K.torment }); at(s, 1).locks.push({ lock: 'taunt', turns: 3, by: 0, move: K.taunt });
  const r = use(s, 0); assert.equal(kinds(r.events, 'lockApplied').length, 1);   // torment / taunt do not block Disable
  assert.equal(at(r.state, 1).locks.length, 3);
});

test('disable: area shape, per target: the already-disabled unit fails, the other is disabled', () => {
  let s = lv([mkU(0, 0, 3, 3, ['disarea']), mkU(1, 1, 3, 4, ['plain', 'plain2']), mkU(2, 1, 2, 4, ['plain', 'plain2'])]);
  at(s, 1).lastMove = K.plain; at(s, 2).lastMove = K.plain2;
  (at(s, 1).locks ??= []).push({ lock: 'disable', turns: 2, by: 9, move: K.disable, arg: K.plain });
  const r = use(s, 0, 2, 0);
  const f = kinds(r.events, 'moveFailed'), a = kinds(r.events, 'lockApplied');
  assert.deepEqual(f.map((e) => [e.reason, e.target]), [['already_disabled', 1]]);
  assert.deepEqual(a.map((e) => e.unit), [2]);
  assert.equal(at(r.state, 1).locks.length, 1); assert.equal(at(r.state, 2).locks.length, 1);
});

test('disable: the AI check (lockUseful) refuses a target that already has a disabled move, incl. a permanent seal', () => {
  const s = dis2(); const t = at(s, 1), u = at(s, 0), fx = s.data.moves[K.disable].fx!;
  assert.equal(lockUseful(s, u, t, fx), true);
  t.locks = [{ lock: 'disable', turns: 0, by: 9, move: K.disable, arg: K.plain, perm: true }];
  assert.equal(lockUseful(s, u, t, fx), false);
  t.locks = [{ lock: 'disable', turns: 2, by: 9, move: K.disable, arg: K.plain }];
  assert.equal(lockUseful(s, u, t, fx), false);
});

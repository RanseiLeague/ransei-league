// STRUGGLE (levels rules, design choice, not ROM): the virtual attack of a unit with no usable move. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streamOf, sfc32 } from '../src/rng.ts';
import { newBattle, step, validate, legalActions, withDesignMoves, chooseActions, hashState, moveOptions } from '../src/index.ts';
import { moveIgnoresType } from '../src/damage.ts';
import { struggleSlot, choosableSlots } from '../src/locks.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30) };
const row = (id: string, power: number, extra: object, shape: object = { kind: 'rom', id: 0 }) => ({ id, name: id, type: 'Normal', category: power ? 'physical' : 'status', power, accuracy: 100, shape, rom_move: null, effects: [], drawbacks: [], ...extra });
const E = (e: object) => ({ effect: { ...e } });
const ROWS = [row('plain', 40, {}), row('plain2', 40, {}), row('taunt', 0, E({ kind: 'lock', lock: 'taunt', turns: 3 })), row('buff', 0, E({ kind: 'stat_stage', stat: 'atk', stages: 1, target: 'user' })), row('disable', 0, E({ kind: 'lock', lock: 'disable', turns: 3 }))];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!, SID = data.struggleId!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(10, 10), units, { levels: true }), data }, 5);
const mkU = (id: number, side: number, x: number, y: number, moves: string[], hp = 800): UnitSetup => ({ ...unit(id, side, 0, x, y), level: 50, hp, moves });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;
const seal = (u: any, ids: number[]) => { u.locks = ids.map((m) => ({ lock: 'disable', turns: 0, by: 9, move: K.disable, arg: m, perm: true })); };
const cfg = { physicalTypes: [], categoryByMove: {} } as never;

test('Struggle exists as the last move: typeless, physical, power 50, never misses, recoil 1/4 max HP, 4-neighbour shape; in no move list', () => {
  const m = data.moves[SID];
  assert.equal(SID, data.moves.length - 1); assert.equal(m.typeless, true); assert.equal(m.power, 50); assert.equal(m.dmgClass, 'physical');
  assert.equal(m.fx!.neverMiss, true); assert.deepEqual(m.fx!.recoilMax, [1, 4]);
  const s = lv([mkU(0, 0, 3, 3, ['plain']), mkU(1, 1, 3, 2, ['plain'])]);
  assert.equal(at(s, 0).moves.includes(SID), false);
});

test('available exactly when no known move is usable; first empty slot, else an extra entry; gone when a move is usable again', () => {
  const s = lv([mkU(0, 0, 3, 3, ['plain', 'plain2']), mkU(1, 1, 3, 2, ['plain'])]);
  const u = at(s, 0);
  assert.equal(struggleSlot(s, u), undefined); assert.ok(!moveOptions(s, 0, cfg).some((o) => o.moveId === SID));
  seal(u, [K.plain]); assert.equal(struggleSlot(s, u), undefined);   // one usable move left
  seal(u, [K.plain, K.plain2]);
  const empty = u.moves.indexOf(null); assert.ok(empty >= 0);
  assert.equal(struggleSlot(s, u), empty);
  const o = moveOptions(s, 0, cfg).find((x) => x.moveId === SID)!; assert.equal(o.slot, empty); assert.ok(o.attacks.length > 0);
  assert.ok(legalActions(s).some((a) => a.type === 'attack' && a.unit === 0 && a.moveSlot === empty));
  // four slots all sealed: an extra entry past the list
  const f = lv([mkU(0, 0, 3, 3, ['plain', 'plain2', 'taunt', 'buff']), mkU(1, 1, 3, 2, ['plain'])]); const fu = at(f, 0);
  seal(fu, [K.plain, K.plain2, K.taunt, K.buff]); assert.equal(fu.moves.indexOf(null), -1);
  assert.equal(struggleSlot(f, fu), fu.moves.length);
  assert.deepEqual(choosableSlots(f, fu).map((c) => c.id), [SID]);
  assert.equal(validate(f, { type: 'attack', unit: 0, dir: 0 as never, moveSlot: fu.moves.length }).ok, true);
  // a usable move again: Struggle disappears
  fu.locks = fu.locks.slice(0, 3); assert.equal(struggleSlot(f, fu), undefined);
  assert.equal(validate(f, { type: 'attack', unit: 0, dir: 0 as never, moveSlot: fu.moves.length }).ok, false);
});

test('Taunt on a unit with only status moves leaves it no usable move: Struggle is offered', () => {
  const s = lv([mkU(0, 0, 3, 3, ['buff']), mkU(1, 1, 3, 2, ['plain'])]); const u = at(s, 0);
  assert.equal(struggleSlot(s, u), undefined);
  u.locks = [{ lock: 'taunt', turns: 2, by: 1, move: K.taunt }]; assert.equal(struggleSlot(s, u), u.moves.indexOf(null));
});

test('hits the 4 NESW cells (ally included), nothing diagonal; recoil is 1/4 of the user max HP, once; no last-move record', () => {
  let s = lv([mkU(0, 0, 3, 3, ['plain']), mkU(1, 1, 3, 2, ['plain']), mkU(2, 0, 4, 3, ['plain']), mkU(3, 1, 2, 4, ['plain']), mkU(4, 1, 2, 3, ['plain'])]);
  seal(at(s, 0), [K.plain]); const slot = struggleSlot(s, at(s, 0))!;
  const r = step(s, { type: 'attack', unit: 0, dir: 0 as never, moveSlot: slot }, R0);
  const hit = kinds(r.events, 'damaged').map((e) => e.target).sort();
  assert.deepEqual(hit, [1, 2, 4]);   // north foe, east ally (friendly fire), west foe; the diagonal foe 3 is untouched
  const rc = kinds(r.events, 'recoil'); assert.equal(rc.length, 1); assert.equal(rc[0].amount, Math.floor(at(s, 0).maxHp / 4));
  assert.equal(at(r.state, 0).hp, at(s, 0).hp - rc[0].amount);
  assert.equal(at(r.state, 0).lastMove, undefined); assert.equal(at(r.state, 0).usedMoves, undefined);
  assert.equal(at(r.state, 0).moves.includes(SID), false);
});

test('typeless: the damage pipeline skips the type chart and STAB for it (moveIgnoresType), not for a normal move', () => {
  assert.equal(moveIgnoresType(data.moves[SID]), true); assert.equal(moveIgnoresType(data.moves[K.plain]), false);
  const s = lv([mkU(0, 0, 3, 3, ['plain']), mkU(1, 1, 3, 2, ['plain'])]); seal(at(s, 0), [K.plain]);
  const r = step(s, { type: 'attack', unit: 0, dir: 0 as never, moveSlot: struggleSlot(s, at(s, 0))! }, R0);
  assert.ok(kinds(r.events, 'damaged')[0].damage > 0);
});

test('AI: a unit with a usable move never uses Struggle; with none it attacks with Struggle; deterministic', () => {
  const run = (sealed: boolean) => { const s = lv([mkU(0, 1, 3, 3, ['plain']), mkU(1, 0, 3, 2, ['plain'])]); if (sealed) seal(at(s, 0), [K.plain]); s.side = 1 as never; return s; };
  const plan = (s: BattleState) => { const rng = streamOf(sfc32, sfc32.init(3)); return chooseActions(s, 1, rng) as any[]; };
  const free = plan(run(false)), locked = plan(run(true));
  const sl = struggleSlot(run(true), at(run(true), 0))!;
  assert.ok(free.some((a) => a.type === 'attack' && a.unit === 0 && a.moveSlot === 0));
  assert.ok(!free.some((a) => a.type === 'attack' && a.moveSlot === sl && a.unit === 0 && at(run(false), 0).moves[sl] === null));
  assert.ok(locked.some((a) => a.type === 'attack' && a.unit === 0 && a.moveSlot === sl), JSON.stringify(locked));
  assert.deepEqual(plan(run(true)), locked);   // same seed, same plan
  let st = run(true); for (const a of locked) { assert.ok(validate(st, a).ok); st = step(st, a, R0).state; }
});

test('no lock restricts Struggle (an Encore on a taunted status move would otherwise forbid it); Struggle is not "last used"', () => {
  const s = lv([mkU(0, 0, 3, 3, ['buff']), mkU(1, 1, 3, 2, ['plain'])]); const u = at(s, 0);
  u.locks = [{ lock: 'taunt', turns: 2, by: 1, move: K.taunt }, { lock: 'encore', turns: 2, by: 1, move: K.taunt, arg: K.buff }, { lock: 'torment', turns: 2, by: 1, move: K.taunt }];
  const slot = struggleSlot(s, u)!; assert.notEqual(slot, undefined);
  const r = step(s, { type: 'attack', unit: 0, dir: 0 as never, moveSlot: slot }, R0);
  assert.equal(kinds(r.events, 'attacked').length, 1); assert.equal(at(r.state, 0).lastMove, undefined);
});

test('the recoil can knock the user out: it is capped at the HP it has left', () => {
  const s = lv([mkU(0, 0, 3, 3, ['plain']), mkU(1, 1, 3, 2, ['plain'], 9000)]); seal(at(s, 0), [K.plain]); at(s, 0).hp = 1;
  const r = step(s, { type: 'attack', unit: 0, dir: 0 as never, moveSlot: struggleSlot(s, at(s, 0))! }, R0);
  assert.equal(kinds(r.events, 'recoil')[0].amount, 1); assert.ok(kinds(r.events, 'ko').some((e) => e.unit === 0));
});

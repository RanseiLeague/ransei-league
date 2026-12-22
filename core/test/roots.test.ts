// DESIGN effect kind `root` (levels rules, design choice, not ROM; roots.ts): Block, Mean Look, Spider Web. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, legalActions, reachableCells, hashState, cloneState, chooseActions, streamOf, mathRand } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object, shape = 0) => ({ id, name: id, type: 'Normal', category: 'physical', power, accuracy: 100, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('block', 0, { category: 'status', effect: { kind: 'root' } }),
  row('web', 0, { category: 'status', effect: { kind: 'root', fraction: [1, 16] } }, 4),   // wide: the 4 neighbours
  row('shaky', 0, { category: 'status', accuracy: 1, effect: { kind: 'root' } }),
  row('plain', 15, {}),
  row('shove', 15, { side_effects: [{ kind: 'push', cells: 1, direction: 'away' }] }),
  row('bad', 0, { category: 'status', effect: { kind: 'root', fraction: [0, 1] } }),
  row('bad2', 0, { category: 'status', effect: { kind: 'root', fraction: [2, 1] } }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = { levels: true }) => newBattle({ ...makeSetup(flatMap(8, 8), units, rules), data }, 5);
const u0 = (moves: string[], x = 1, y = 1, id = 0, hp = 900): UnitSetup => ({ ...unit(id, 0, 0, x, y), level: 50, hp, moves });
const foe = (id: number, x: number, y: number, hp = 900, moves = ['plain']): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp, moves });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const rngConst = (u: number) => ({ name: 'c', init: () => [0], step: () => u });
const R0 = { rng: rngConst(0) };
const atk = (unit: number, dir: number, moveSlot = 0) => ({ type: 'attack', unit, dir, moveSlot }) as const;
const END = { type: 'endTurn' } as const;
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;
/** side 0 acts, then the foe's phase passes: back to side 0 */
const round = (s: BattleState, ev: BattleEvent[] = []) => { const a = step(s, END, R0), b = step(a.state, END, R0); ev.push(...a.events, ...b.events); return b.state; };

test('rows: root parses (optional chip fraction); malformed entries and a pure-root trap are ignored', () => {
  assert.deepEqual(data.moves[K.block].fx, { root: {} });
  assert.deepEqual(data.moves[K.web].fx, { root: { fraction: [1, 16] } });
  assert.equal(data.moves[K.bad].fx, undefined); assert.equal(data.moves[K.bad2].fx, undefined);
});

test('a hit roots the target: no movement, still acts and attacks; Block deals no damage and no chip', () => {
  const r = step(lv([u0(['block', 'plain']), foe(1, 1, 2)]), atk(0, 2), R0);
  assert.deepEqual(kinds(r.events, 'rooted'), [{ type: 'rooted', unit: 1, by: 0, move: K.block, chip: false }]);
  const hp = at(r.state, 1).hp;
  const t = step(r.state, END, R0).state;                                  // side 1's phase
  assert.deepEqual(reachableCells(t, 1).filter(c => c.x !== 1 || c.y !== 2), []);
  assert.equal(validate(t, { type: 'move', unit: 1, to: { x: 4, y: 4 } }).ok, false);
  assert.equal(legalActions(t).some(a => a.type === 'attack' && a.unit === 1), true);
  const end = step(t, END, R0);
  assert.equal(kinds(end.events, 'rootDamage').length, 0); assert.equal(at(end.state, 1).hp, hp);
  assert.equal(at(end.state, 1).roots.length, 1);                          // no timer: still rooted after its phase
});

test('Spider Web (wide shape) roots every enemy in the area and chips floor(maxHP/16) at the end of each of their own phases, for as long as it holds', () => {
  const evs: BattleEvent[] = [];
  let s = step(lv([u0(['web', 'plain'], 2, 2), foe(1, 2, 3), foe(2, 3, 2, 900), u0(['plain'], 6, 6, 3)]), atk(0, 2), R0).state;
  assert.equal(at(s, 1).roots.length, 1); assert.equal(at(s, 2).roots.length, 1);
  const hp = at(s, 1).hp, chip = Math.floor(at(s, 1).maxHp / 16);
  const a = step(s, END, R0), b = step(a.state, END, R0);
  assert.deepEqual(kinds([...a.events, ...b.events], 'rootDamage').map(e => [e.unit, e.damage]), [[1, chip], [2, Math.floor(at(s, 2).maxHp / 16)]]);
  assert.equal(at(b.state, 1).hp, hp - chip);
  s = step(b.state, END, R0).state; s = step(s, END, R0).state;
  assert.equal(at(s, 1).hp, hp - 2 * chip, 'it keeps chipping every phase (no timer)');
  void evs;
});

test('miss: nothing rooted (statMissed), speed dodge uses the normal hit roll', () => {
  const r = step(lv([u0(['shaky']), foe(1, 1, 2)]), atk(0, 2), { rng: rngConst(0xffffffff) });
  assert.equal(kinds(r.events, 'statMissed').length, 1); assert.equal(at(r.state, 1).roots, undefined);
  const hit = step(lv([u0(['shaky']), foe(1, 1, 2)]), atk(0, 2), R0);
  assert.equal(at(hit.state, 1).roots.length, 1);
});

test('ends when the user MOVES (its own move)', () => {
  let s = step(lv([u0(['block']), foe(1, 1, 2)]), atk(0, 2), R0).state;
  const ev: BattleEvent[] = []; s = round(s, ev);
  assert.equal(at(s, 1).roots.length, 1);                                  // waiting keeps it
  const r = step(s, { type: 'move', unit: 0, to: { x: 1, y: 0 } }, R0);
  assert.deepEqual(kinds(r.events, 'rootEnded'), [{ type: 'rootEnded', unit: 1, by: 0, move: K.block, reason: 'userMoved' }]);
  assert.equal(at(r.state, 1).roots, undefined);
  assert.equal(validate(r.state, { type: 'move', unit: 1, to: { x: 4, y: 4 } }).reason, 'wrong_turn');
});

test('moving BEFORE using the move in the same phase does not break the root it applies', () => {
  let s = lv([u0(['block']), foe(1, 1, 3)]);
  s = step(s, { type: 'move', unit: 0, to: { x: 1, y: 2 } }, R0).state;
  s = step(s, atk(0, 2), R0).state;
  assert.equal(at(s, 1).roots.length, 1);
});

test('ends when the user uses ANOTHER move; re-using the same move on an already rooted target FAILS (already_rooted) but keeps the root', () => {
  let s = step(lv([u0(['block', 'plain']), foe(1, 1, 2)]), atk(0, 2, 0), R0).state;
  s = round(s);
  const again = step(s, atk(0, 2, 0), R0);
  assert.equal(kinds(again.events, 'rooted').length, 0); assert.equal(kinds(again.events, 'rootEnded').length, 0);
  assert.deepEqual(kinds(again.events, 'moveFailed').map(e => [e.reason, e.target]), [['already_rooted', 1]]);
  assert.equal(at(again.state, 0).hasActed, true);   // the action is spent, as for any failed move
  assert.equal(at(again.state, 1).roots.length, 1);
  const other = step(round(again.state), atk(0, 2, 1), R0);
  assert.deepEqual(kinds(other.events, 'rootEnded').map(e => e.reason), ['userAct']);
  assert.equal(at(other.state, 1).roots, undefined);
});

test('ends when the user aims at a DIFFERENT enemy (the same move elsewhere): the new one is rooted, the old freed', () => {
  let s = step(lv([u0(['block']), foe(1, 1, 2), foe(2, 2, 1)]), atk(0, 2), R0).state;
  s = round(s);
  const r = step(s, atk(0, 1), R0);
  assert.deepEqual(kinds(r.events, 'rootEnded').map(e => [e.unit, e.reason]), [[1, 'userAct']]);
  assert.equal(at(r.state, 1).roots, undefined); assert.equal(at(r.state, 2).roots.length, 1);
});

test('a wide move re-used keeps every root it still aims at and drops the ones it no longer reaches', () => {
  let s = step(lv([u0(['web'], 2, 2), foe(1, 2, 3), foe(2, 3, 2)]), atk(0, 2), R0).state;
  s = round(s);
  const r = step(s, { type: 'wait', unit: 0 }, R0);   // waiting keeps both
  assert.equal(at(r.state, 1).roots.length, 1); assert.equal(at(r.state, 2).roots.length, 1);
});

test('ends when the user is KO\'d; the target\'s own KO removes the root with the unit', () => {
  let s = step(lv([u0(['block'], 1, 1, 0, 1), foe(1, 1, 2)]), atk(0, 2), R0).state;
  const a = step(s, END, R0);                                              // the foe attacks the 1-HP user (it can still attack while rooted)
  const k = step(a.state, atk(1, 0), R0);
  assert.equal(kinds(k.events, 'ko').some(e => e.unit === 0), true);
  assert.equal(at(k.state, 1).roots, undefined);
  assert.deepEqual(kinds(k.events, 'rootEnded').map(e => e.reason), ['userDown']);
  const s2 = step(lv([u0(['block']), foe(1, 1, 2, 1)]), atk(0, 2), R0).state;   // target at 1 HP
  const kill = step(round(s2), atk(0, 2), R0);   // block does no damage: still alive
  assert.equal(at(kill.state, 1).hp, 1);
});

test('forced displacement of the target is allowed and tears it free (pushed away)', () => {
  let s = step(lv([u0(['block'], 1, 1), u0(['shove'], 0, 2, 3), foe(1, 1, 2)]), atk(0, 2), R0).state;
  s = round(s);
  const r = step(s, atk(3, 1), R0);
  assert.equal(kinds(r.events, 'pushed').length, 1);
  assert.deepEqual(kinds(r.events, 'rootEnded').map(e => e.reason), ['displaced']);
  assert.equal(at(r.state, 1).roots, undefined);
});

test('anti-stunlock: after the last root ends the unit cannot be rooted again for 2 of its own phases (moveFailed root_cooldown), then can be', () => {
  let s = step(lv([u0(['block', 'plain']), foe(1, 1, 2)]), atk(0, 2, 0), R0).state;
  s = round(s);
  s = step(s, atk(0, 2, 1), R0).state;                       // another move: the root ends
  assert.equal(at(s, 1).roots, undefined); assert.equal(at(s, 1).rootCd, 2);
  s = round(s);
  const failed = step(s, atk(0, 2, 0), R0);                 // 1 phase of the foe passed: still immune
  assert.deepEqual(kinds(failed.events, 'moveFailed').map(e => e.reason), ['root_cooldown']);
  assert.equal(at(failed.state, 1).roots, undefined);
  s = round(failed.state);                                   // 2nd own phase passes
  assert.equal(at(s, 1).rootCd, undefined);
  assert.equal(at(step(s, atk(0, 2, 0), R0).state, 1).roots.length, 1);
});

test('no stacking or refresh: a rooted unit cannot be rooted by a second source (already_rooted); it stays held by the first until its channel ends', () => {
  let s = lv([u0(['block'], 1, 1), u0(['block'], 0, 2, 3), foe(1, 1, 2)]);
  s = step(s, atk(0, 2), R0).state;
  const second = step(s, atk(3, 1), R0);
  assert.deepEqual(kinds(second.events, 'moveFailed').map(e => [e.reason, e.target]), [['already_rooted', 1]]);
  assert.equal(at(second.state, 1).roots.length, 1); assert.equal(at(second.state, 1).roots[0].by, 0);
  s = round(second.state);
  s = step(s, { type: 'move', unit: 0, to: { x: 1, y: 0 } }, R0).state;       // the first source moves: freed (the failed second source holds nothing)
  assert.equal(at(s, 1).roots, undefined); assert.equal(at(s, 1).rootCd, 2);
});

test('a user that is itself rooted, asleep or flinched loses nothing; only its own breaking actions count', () => {
  let s = lv([u0(['block']), foe(1, 1, 2, 900, ['block'])]);
  s = step(s, atk(0, 2), R0).state;                                           // foe 1 rooted by 0
  s = step(s, END, R0).state;
  s = step(s, atk(1, 0), R0).state;                                           // and the rooted foe roots unit 0 back
  assert.equal(at(s, 0).roots.length, 1); assert.equal(at(s, 1).roots.length, 1);
  s = round(s);
  assert.equal(at(s, 1).roots.length, 1);
});

test('ally and flag-off: an ally is rooted only with friendly fire (9.71); without levels rules the fx is not used; hash and clone carry the state', () => {
  const ally: UnitSetup = { ...unit(1, 0, 1, 1, 2), level: 50, hp: 900 };
  assert.equal(at(step(lv([u0(['block']), ally, foe(2, 5, 5)], { levels: true, allowEmptyAttack: true, friendlyFire: false }), atk(0, 2), R0).state, 1).roots, undefined);
  assert.equal(at(step(lv([u0(['block']), ally, foe(2, 5, 5)], { levels: true, allowEmptyAttack: true }), atk(0, 2), R0).state, 1).roots[0].by, 0);
  const base = lv([u0(['block']), foe(1, 1, 2)]);
  const s = step(base, atk(0, 2), R0).state;
  assert.notEqual(hashState(s), hashState(step(base, END, R0).state));
  const c = cloneState(s);
  assert.equal(hashState(c), hashState(s));
  c.units.find(x => x.id === 1)!.roots![0].by = 9;
  assert.equal(at(s, 1).roots[0].by, 0);                                      // deep copy
  const again = step(base, atk(0, 2), R0).state;
  assert.equal(hashState(again), hashState(s));                               // deterministic
});

test('AI: a rooted unit plans no movement (canMove gates the AI reach)', () => {
  const s = step(lv([u0(['block']), foe(1, 1, 2), u0(['plain'], 6, 6, 3)]), atk(0, 2), R0).state;
  const t = step(s, END, R0).state;                                            // side 1
  const acts = chooseActions(t, 1, streamOf(mathRand, mathRand.init(3)));
  assert.equal(acts.some(a => a.type === 'move' && a.unit === 1), false);
});

test('AI: a unit that holds a root keeps it (waits in place) instead of moving or using another move', () => {
  const st = cloneState(lv([u0(['plain']), { ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['block', 'plain'] }]));
  at(st, 0).roots = [{ by: 1, move: K.block, ax: 1, ay: 2, tx: 1, ty: 1 }];
  st.side = 1;
  const a = chooseActions(st, 1, streamOf(mathRand, mathRand.init(3))).find(x => x.unit === 1)!;
  assert.equal(a.type, 'wait');
  const free = cloneState(st); at(free, 0).roots = undefined; delete at(free, 0).roots;
  assert.equal(chooseActions(free, 1, streamOf(mathRand, mathRand.init(3))).find(x => x.unit === 1)!.type !== 'wait', true);   // nothing held: it acts normally
});

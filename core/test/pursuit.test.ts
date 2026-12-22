// DESIGN Pursuit stance (levels rules, design choice, not ROM). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, hashState, reachableCells, pursuitZone } from '../src/index.ts';
import { levelSpeedOf } from '../src/damage.ts';
import { moveUsable } from '../src/locks.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category: power ? 'physical' : 'status', power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, effects: [], drawbacks: [], ...extra });
const ROWS = [
  row('plain', 40, {}),
  row('pursuit', 50, { side_effects: [{ kind: 'dash', cells: 3 }, { kind: 'pursuit' }] }),
  row('plain50', 50, { side_effects: [{ kind: 'dash', cells: 3 }] }),
  row('block', 0, { effect: { kind: 'root' } }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], map = flatMap(10, 10)) => newBattle({ ...makeSetup(map, units, { levels: true }), data }, 5);
const mkU = (id: number, side: number, x: number, y: number, moves: string[], extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, side, 0, x, y), level: 50, hp: 900, moves, ...extra });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const at = (st: BattleState, id: number) => st.units.find((x) => x.id === id) as any;
const stance = (s: BattleState, id = 0) => step(s, { type: 'attack', unit: id, dir: 0 as never, moveSlot: 0 }, R0);
const end = (s: BattleState) => step(s, { type: 'endTurn' }, R0);
/** the reachable cell of `id` outside the stance zone of unit `by`, as far from it as possible */
const flee = (s: BattleState, id: number, by = 0) => { const z = pursuitZone(s, at(s, by), K.pursuit); return reachableCells(s, id).filter((c) => !z.has(c.y * 10 + c.x)).sort((a, b) => (Math.abs(b.x - at(s, by).x) + Math.abs(b.y - at(s, by).y)) - (Math.abs(a.x - at(s, by).x) + Math.abs(a.y - at(s, by).y)))[0]; };
const mv = (s: BattleState, id: number, x: number, y: number) => step(s, { type: 'move', unit: id, to: { x, y } }, R0);
// side 0 pursuer at (4,4); side 1 prey at (4,5) (adjacent, south)
const base = (extra: UnitSetup[] = [], preyMoves = ['plain'], preyExtra: Partial<UnitSetup> = {}) => lv([mkU(0, 0, 4, 4, ['pursuit']), mkU(1, 1, 4, 5, preyMoves, preyExtra), ...extra]);

test('row: the pursuit marker parses beside the dash; no target is needed to use it', () => {
  assert.equal(data.moves[K.pursuit].fx!.pursuit, true); assert.deepEqual(data.moves[K.pursuit].fx!.dash, { cells: 3, after: false });
  assert.equal(validate(lv([mkU(0, 0, 4, 4, ['pursuit']), mkU(1, 1, 9, 9, ['plain'])]), { type: 'attack', unit: 0, dir: 0 as never, moveSlot: 0 }).ok, true);
});
test('the move sets a stance instead of attacking: no damage, the stance is stored and hashed', () => {
  const s0 = base(), r = stance(s0);
  assert.deepEqual(kinds(r.events, 'pursuitSet').map((e) => e.unit), [0]); assert.equal(kinds(r.events, 'damaged').length, 0);
  assert.deepEqual(at(r.state, 0).pursuit, { move: K.pursuit, x: 4, y: 4 }); assert.equal(at(r.state, 1).hp, 900);
  assert.notEqual(hashState(r.state), hashState(s0));
});
test('an enemy that leaves reach is struck FIRST at double power, then its move goes on; the stance is used up', () => {
  const s0 = base([], ['plain'], {});
  const st = end(stance(s0).state).state;   // enemy phase
  const far = flee(st, 1);
  assert.ok(far, 'a far cell exists');
  const r = mv(st, 1, far.x, far.y);
  const ks = r.events.map((e) => e.type);
  assert.ok(ks.indexOf('pursuitStrike') >= 0 && ks.indexOf('pursuitStrike') < ks.indexOf('damaged') && ks.indexOf('damaged') < ks.indexOf('moved'));
  const dmg = kinds(r.events, 'damaged')[0].damage;
  assert.equal(at(r.state, 0).pursuit, undefined);   // consumed
  assert.equal(at(r.state, 1).x, far.x);   // it survived and went on
  // double the authored power: the same hit with the plain 50-power dash move (not a stance) deals about half
  const same = lv([mkU(0, 0, 4, 4, ['plain50']), mkU(1, 1, 4, 5, ['plain'])]);
  const h = step(same, { type: 'attack', unit: 0, dir: 2 as never, moveSlot: 0 }, R0);
  const one = kinds(h.events, 'damaged')[0].damage;
  assert.ok(dmg >= one * 2 - 3 && dmg <= one * 2 + 3 && dmg > one, `${dmg} vs ${one}`);
});
test('the strike dashes: an enemy 3 cells away that flees out of the zone is caught before it leaves', () => {
  const s0 = lv([mkU(0, 0, 4, 1, ['pursuit']), mkU(1, 1, 4, 4, ['plain'])]);
  const st = end(stance(s0).state).state, far = flee(st, 1);
  assert.ok(pursuitZone(st, at(st, 0), K.pursuit).has(4 * 10 + 4));
  const r = mv(st, 1, far.x, far.y);
  assert.deepEqual(kinds(r.events, 'dashed').map((e) => [e.unit, e.phase]), [[0, 'before']]);
  assert.equal(at(r.state, 0).x, 4); assert.equal(at(r.state, 0).y, 3);   // landed next to the enemy's start cell
});
test('moving but staying inside the reach does not trigger it; stance stays', () => {
  const st = end(stance(base()).state).state;
  const near = reachableCells(st, 1).filter((c) => Math.abs(c.x - 4) + Math.abs(c.y - 4) === 2 && (c.x === 4 || c.y === 4))[0];
  const r = mv(st, 1, near.x, near.y);
  assert.equal(kinds(r.events, 'pursuitStrike').length, 0); assert.ok(at(r.state, 0).pursuit);
});
test('an ally never triggers it (only enemy movement counts)', () => {
  const s0 = lv([mkU(0, 0, 4, 4, ['pursuit']), mkU(2, 0, 4, 5, ['plain']), mkU(1, 1, 9, 9, ['plain'])]);
  let st = stance(s0).state; const far = flee(st, 2);
  const r = mv(st, 2, far.x, far.y); assert.equal(kinds(r.events, 'pursuitStrike').length, 0); assert.ok(at(r.state, 0).pursuit);
});
test('nobody flees: the stance is wasted when the user\'s army starts its next phase', () => {
  let s = stance(base()).state; s = end(s).state; const r = end(s);
  assert.deepEqual(kinds(r.events, 'pursuitEnded').map((e) => e.reason), ['wasted']); assert.equal(at(r.state, 0).pursuit, undefined);
});
test('chase blocked: the dash path is blocked, the stance stays up for the next enemy', () => {
  // pursuer boxed in by allies on three sides and the enemy to the south: no dash; enemy 3 away is out of its un-dashed reach, so use one that is adjacent and unreachable? -> block the strike by a wall of units
  const s0 = lv([mkU(0, 0, 0, 0, ['pursuit']), mkU(2, 0, 1, 0, ['plain']), mkU(3, 0, 0, 1, ['plain']), mkU(1, 1, 4, 0, ['plain'])]);
  const st = end(stance(s0).state).state;   // enemy at (4,0): in zone only through a dash along the top row, blocked by the ally at (1,0)
  assert.equal(pursuitZone(st, at(st, 0), K.pursuit).has(4), false);
  const far = reachableCells(st, 1).filter((c) => c.x !== 4 || c.y !== 0).sort((a, b) => b.x + b.y - a.x - a.y)[0];
  const r = mv(st, 1, far.x, far.y);
  assert.equal(kinds(r.events, 'pursuitStrike').length, 0); assert.ok(at(r.state, 0).pursuit);
});
test('a rooted enemy cannot flee (it cannot move at all)', () => {
  const s0 = lv([mkU(0, 0, 4, 4, ['block', 'pursuit']), mkU(1, 1, 4, 5, ['plain'])]);
  let s = step(s0, { type: 'attack', unit: 0, dir: 2 as never, moveSlot: 0 }, R0).state;
  assert.ok(at(s, 1).roots);
  const st = end(s).state;
  assert.equal(validate(st, { type: 'move', unit: 1, to: { x: 8, y: 8 } }).ok, false);
});
test('two stances: resolved in unit-speed order, each independent; the first strike that KOs ends the interrupt', () => {
  const s0 = lv([mkU(0, 0, 4, 3, ['pursuit']), mkU(2, 0, 3, 4, ['pursuit']), mkU(1, 1, 4, 4, ['plain'], { hp: 900 })]);
  let s = stance(s0, 0).state; s = stance(s, 2).state; s = end(s).state;
  const far = flee(s, 1);
  const r = mv(s, 1, far.x, far.y);
  const strikes = kinds(r.events, 'pursuitStrike'); assert.equal(strikes.length, 2);
  assert.ok(at(r.state, 0).pursuit === undefined && at(r.state, 2).pursuit === undefined);
  const sp0 = levelSpeedOf(s, at(s, 0)), sp2 = levelSpeedOf(s, at(s, 2));   // deterministic: level speed (fastest first), then unit id
  assert.equal(strikes[0].unit, sp2 > sp0 ? 2 : 0);
  // a KO ends the interrupt: the second stance stays up
  const k0 = lv([mkU(0, 0, 4, 3, ['pursuit']), mkU(2, 0, 3, 4, ['pursuit']), mkU(1, 1, 4, 4, ['plain'], { hp: 1 })]);
  let k = stance(k0, 0).state; k = stance(k, 2).state; k = end(k).state;
  const far2 = flee(k, 1);
  const r2 = mv(k, 1, far2.x, far2.y);
  assert.equal(kinds(r2.events, 'pursuitStrike').length, 1); assert.equal(at(r2.state, 1), undefined);
  assert.equal([0, 2].filter((i) => at(r2.state, i).pursuit).length, 1);
});
test('a user that cannot act (asleep) does not strike; a displaced user loses the stance at the check', () => {
  const s0 = base(); let s = end(stance(s0).state).state;
  at(s, 0).status = 2;   // asleep
  const far = flee(s, 1);
  const r = mv(s, 1, far.x, far.y); assert.equal(kinds(r.events, 'pursuitStrike').length, 0); assert.ok(at(r.state, 0).pursuit);
  let s2 = end(stance(base()).state).state; at(s2, 0).x = 3;   // forced elsewhere
  const r2 = mv(s2, 1, far.x, far.y); assert.deepEqual(kinds(r2.events, 'pursuitEnded').map((e) => e.reason), ['displaced']);
});
test('the AI never plans with the stance move', () => {
  const s = lv([mkU(0, 0, 4, 4, ['pursuit', 'plain']), mkU(1, 1, 4, 5, ['plain'])]);
  assert.equal(validate(s, { type: 'attack', unit: 0, dir: 2 as never, moveSlot: 0 }).ok, true);   // a player may
  assert.equal(moveUsable(s, at(s, 0), K.pursuit), false); assert.equal(moveUsable(s, at(s, 0), K.plain), true);   // the AI's gate
});

// ---- AI vs Pursuit (ai.ts pursuitDanger): Normal / Hard do not leave a stance zone into a heavy strike, Easy ignores stances
import { chooseActions } from '../src/index.ts';
const aiCase = (diff?: 'easy' | 'normal' | 'hard', hp = 40) => {
  const s0 = newBattle({ ...makeSetup(flatMap(10, 10), [mkU(0, 0, 4, 4, ['pursuit']), mkU(1, 1, 4, 6, ['plain'], { hp }), mkU(2, 0, 8, 6, ['plain'], { hp: 5 })], { levels: true, ...(diff ? { aiDifficulty: diff } : {}) } as any), data }, 5);
  const st = end(stance(s0).state).state;   // the stance is up, side 1 (the AI) to play
  return st;
};
test('AI vs Pursuit: a unit in a stance zone does not leave it into a strike that would kill it (Normal / Hard), Easy walks out', () => {
  for (const [d, leaves] of [['easy', true], ['normal', false], ['hard', false], [undefined, false]] as const) {
    const st = aiCase(d as any), z = pursuitZone(st, at(st, 0), K.pursuit), acts = chooseActions(st, 1, R0.rng as any);
    const m = acts.find((a) => a.type === 'move') as any, out = m ? !z.has(m.to.y * 10 + m.to.x) : false;
    assert.equal(out, leaves, `${d}: ${JSON.stringify(acts)}`);
  }
});
test('AI vs Pursuit: with no stance on the board every difficulty plans the same (Normal stays byte-identical)', () => {
  const mk2 = (d?: 'easy' | 'normal' | 'hard') => newBattle({ ...makeSetup(flatMap(10, 10), [mkU(0, 0, 4, 4, ['pursuit']), mkU(1, 1, 4, 6, ['plain'], { hp: 40 }), mkU(2, 0, 8, 6, ['plain'], { hp: 5 })], { levels: true, ...(d ? { aiDifficulty: d } : {}) } as any), data }, 5);
  const plans = [undefined, 'easy', 'normal', 'hard'].map((d) => JSON.stringify(chooseActions(end(mk2(d as any)).state, 1, R0.rng as any)));
  assert.equal(new Set(plans).size, 1, plans.join('\n'));
});

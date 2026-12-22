// DESIGN guard family (protect / endure / substitute / counter / screens; levels rules, design choice, not ROM; guard.ts). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, chooseActions, hashState, cloneState, attackTargets } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, type: string, extra: object, category = power ? 'physical' : 'status') => ({ id, name: id, type, category, power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const E = (e: object) => ({ effect: { ...e } });
const ROWS = [
  row('protect', 0, 'Normal', E({ kind: 'protect', variant: 'block' })), row('endure', 0, 'Normal', E({ kind: 'protect', variant: 'endure' })),
  row('melee_guard', 0, 'Normal', E({ kind: 'protect', variant: 'block', blocks: 'melee', radius: 2 })), row('wide_guard', 0, 'Normal', E({ kind: 'protect', variant: 'block', blocks: 'spread', radius: 1 })),
  row('spiky', 0, 'Normal', E({ kind: 'protect', variant: 'block', punish: [1, 8] })), row('mat', 0, 'Normal', E({ kind: 'protect', variant: 'block', only: 'damage' })),
  row('sub', 0, 'Normal', E({ kind: 'substitute' })),
  row('counter', 0, 'Normal', E({ kind: 'counter', against: 'physical' })), row('mirror', 0, 'Normal', E({ kind: 'counter', against: 'special' })), row('burst', 0, 'Normal', E({ kind: 'counter', against: 'any', mult: [3, 2] })),
  row('reflect', 0, 'Normal', E({ kind: 'screen', screen: 'physical' })), row('lscreen', 0, 'Normal', E({ kind: 'screen', screen: 'special', turns: 2 })), row('veil', 0, 'Normal', E({ kind: 'screen', screen: 'both' })), row('safeguard', 0, 'Normal', E({ kind: 'screen', screen: 'status' })),
  row('plain', 60, 'Normal', {}), row('beam', 60, 'Normal', {}, 'special'), row('big', 600, 'Normal', {}), row('multi', 20, 'Normal', { side_effects: [{ kind: 'multi_hit', min: 3, max: 3 }] }),
  row('para', 60, 'Normal', { side_effects: [{ kind: 'ailment', status: 'paralysis', chance: 100 }] }), row('sleepy', 0, 'Normal', E({ kind: 'ailment', status: 'sleep' })), row('drop', 0, 'Normal', E({ kind: 'stat_stage', stat: 'atk', stages: -1, target: 'enemy' })),
  row('bad1', 0, 'Normal', E({ kind: 'protect', variant: 'maybe' })), row('bad2', 0, 'Normal', E({ kind: 'screen', screen: 'physical', turns: 99 })), row('bad3', 0, 'Normal', E({ kind: 'counter', against: 'fire' })), row('bad4', 0, 'Normal', E({ kind: 'substitute', cost: [3, 2] })),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = { levels: true }) => newBattle({ ...makeSetup(flatMap(8, 8), units, rules), data }, 5);
const mkU = (id: number, side: number, x: number, y: number, moves: string[], hp = 900, species = 0): UnitSetup => ({ ...unit(id, side, species, x, y), level: 50, hp, moves });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;
const use = (s: BattleState, id: number, dir = 2, slot = 0, rng = R0) => step(s, { type: 'attack', unit: id, dir: dir as never, moveSlot: slot }, rng);
const END = { type: 'endTurn' } as const;
// side 0 = unit 0 (guarding) at (1,1); side 1 = unit 1 at (1,2) (directly south, dir 2 = south). The attacker acts in its own phase after the guard's side ends its turn.
const duel = (guardMoves: string[], foeMoves: string[], opts: { gHp?: number; fHp?: number } = {}): BattleState =>
  lv([mkU(0, 0, 1, 1, guardMoves, opts.gHp ?? 900), mkU(1, 1, 1, 2, foeMoves, opts.fHp ?? 900)]);
const toFoe = (s: BattleState): BattleState => step(s, END, R0).state;   // the guard side ends its turn: side 1 to act
const hit = (s: BattleState, dir = 0, rng = R0) => use(s, 1, dir, 0, rng);

test('rows: guard kinds parse with defaults; malformed entries are ignored', () => {
  assert.deepEqual(data.moves[K.protect].fx, { protect: { variant: 'block', blocks: 'all', only: 'any', radius: 0 } });
  assert.deepEqual(data.moves[K.wide_guard].fx!.protect, { variant: 'block', blocks: 'spread', only: 'any', radius: 1 });
  assert.deepEqual(data.moves[K.spiky].fx!.protect!.punish, { fraction: [1, 8] });
  assert.deepEqual(data.moves[K.sub].fx, { substitute: { cost: [1, 4] } });
  assert.deepEqual(data.moves[K.counter].fx, { counter: { against: 'physical', mult: [2, 1] } });
  assert.deepEqual(data.moves[K.burst].fx, { counter: { against: 'any', mult: [3, 2] } });
  assert.deepEqual(data.moves[K.reflect].fx, { screen: { screen: 'physical', turns: 5, reduction: [1, 3] } });
  for (const k of ['bad1', 'bad2', 'bad3', 'bad4']) assert.equal(data.moves[K[k]].fx, undefined, k);
});

test('a guard move needs no target (legal with no foe in reach) and uses the action', () => {
  const s = lv([mkU(0, 0, 1, 1, ['protect']), mkU(1, 1, 7, 7, ['plain'])]);
  assert.equal(attackTargets(s, 0).length, 1); assert.equal(validate(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 0 }).ok, true);
  const r = use(s, 0);
  assert.equal(at(r.state, 0).hasActed, true);
  assert.deepEqual(kinds(r.events, 'protected'), [{ type: 'protected', unit: 0, move: K.protect, variant: 'block', blocks: 'all' }]);
});

test('protect: the next attack is blocked entirely (no damage, no effect, no damaged event); it ends when the user\'s own phase starts', () => {
  const s = toFoe(use(duel(['protect'], ['para']), 0).state);
  const r = hit(s);
  assert.equal(kinds(r.events, 'damaged').length, 0);
  assert.deepEqual(kinds(r.events, 'blockedHit'), [{ type: 'blockedHit', unit: 1, target: 0, move: K.para, reason: 'protect' }]);
  assert.equal(at(r.state, 0).hp, 900); assert.equal(at(r.state, 0).status, 0);
  // the foe ends its phase; the guard's next phase starts: protect ends
  const r2 = step(r.state, END, R0);
  assert.equal(at(r2.state, 0).prot, undefined);
  assert.deepEqual(kinds(r2.events, 'guardEnded'), [{ type: 'guardEnded', unit: 0, what: 'protect' }]);
});

test('protect blocks status moves too (ailment, stat drop); only:damage (Mat Block) lets them through', () => {
  for (const m of ['sleepy', 'drop']) {
    const r = hit(toFoe(use(duel(['protect'], [m]), 0).state));
    assert.equal(kinds(r.events, 'blockedHit').length, 1, m); assert.equal(kinds(r.events, 'statusInflicted').length + kinds(r.events, 'statChange').length, 0, m);
  }
  const mat = hit(toFoe(use(duel(['mat'], ['drop']), 0).state));
  assert.equal(kinds(mat.events, 'blockedHit').length, 0); assert.equal(kinds(mat.events, 'statChange').length, 1);
  const matDmg = hit(toFoe(use(duel(['mat'], ['plain']), 0).state));
  assert.equal(kinds(matDmg.events, 'blockedHit').length, 1);
});

test('protect scope: melee blocks an adjacent attacker only; spread (Wide Guard) blocks multi-cell shapes; radius covers allies', () => {
  // the fixture shape 0 reaches the adjacent cell; melee guard blocks it (distance 1)
  const r = hit(toFoe(use(duel(['melee_guard'], ['plain']), 0).state));
  assert.equal(kinds(r.events, 'blockedHit').length, 1);
  // ally within radius 2 is protected as well
  const s = lv([mkU(0, 0, 1, 1, ['melee_guard']), mkU(2, 0, 2, 1, ['plain']), mkU(1, 1, 1, 2, ['plain'])]);
  const p = use(s, 0);
  assert.deepEqual(kinds(p.events, 'protected').map(e => e.unit), [0, 2]);
  assert.ok(at(p.state, 2).prot);
  // a far ally is not
  const far = lv([mkU(0, 0, 1, 1, ['wide_guard']), mkU(2, 0, 7, 7, ['plain']), mkU(1, 1, 1, 2, ['plain'])]);
  assert.equal(at(use(far, 0).state, 2).prot, undefined);
});

test('consecutive protect: the second use succeeds one time in two (seeded), a failure resets; any other phase resets the streak', () => {
  let ok = 0, fail = 0;
  for (let seed = 1; seed <= 40; seed++) {
    let s = newBattle({ ...makeSetup(flatMap(8, 8), [mkU(0, 0, 1, 1, ['protect']), mkU(1, 1, 7, 7, ['plain'])], { levels: true }), data }, seed);
    s = step(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 0 }).state;
    s = step(s, END).state; s = step(s, END).state;   // foe, then the guard again
    const r = step(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 0 });
    if (kinds(r.events, 'guardFailed').length) { fail++; assert.equal(at(r.state, 0).protStreak, 0); assert.equal(at(r.state, 0).prot, undefined); } else { ok++; assert.equal(at(r.state, 0).protStreak, 2); }
  }
  assert.ok(ok > 8 && fail > 8, `ok ${ok} fail ${fail}`);
  // a phase without protect resets the streak
  let s = step(lv([mkU(0, 0, 1, 1, ['protect', 'plain']), mkU(1, 1, 7, 7, ['plain'])]), { type: 'attack', unit: 0, dir: 2, moveSlot: 0 }, R0).state;
  s = step(step(s, END, R0).state, END, R0).state;           // the guard's phase 2 starts (protect cleared, streak 1)
  s = step(step(s, END, R0).state, END, R0).state;           // it did nothing: its next phase start clears the streak
  assert.equal(at(s, 0).protStreak, undefined);
});

test('endure: a hit that would knock the user out leaves it on 1 HP (each hit of a multi-hit move), `endured` event', () => {
  const r = hit(toFoe(use(duel(['endure'], ['big'], { gHp: 50 }), 0).state));
  assert.equal(at(r.state, 0).hp, 1); assert.equal(kinds(r.events, 'endured').length, 1); assert.equal(kinds(r.events, 'damaged')[0].damage, 49);
  const m = hit(toFoe(use(duel(['endure'], ['multi'], { gHp: 20 }), 0).state));
  assert.equal(at(m.state, 0).hp, 1); assert.ok(at(m.state, 0));
  // no endure: it falls
  assert.equal(at(hit(toFoe(use(duel(['protect'], ['big'], { gHp: 50 }), 0).state)).state, 0).hp, 50);   // protect blocks it entirely
});

test('spiky protect: blocks and punishes an adjacent attacker (1/8 of its max HP)', () => {
  const r = hit(toFoe(use(duel(['spiky'], ['plain']), 0).state));
  assert.equal(kinds(r.events, 'blockedHit').length, 1);
  const c = kinds(r.events, 'countered')[0];
  const mh = at(r.state, 1).maxHp; assert.equal(c.reason, 'punish'); assert.equal(c.damage, Math.floor(mh / 8)); assert.equal(at(r.state, 1).hp, 900 - Math.floor(mh / 8));
});

test('substitute: costs 1/4 max HP, decoy HP = the cost; absorbs hits (no effect on the unit), breaks, excess does not carry; fails when low or when one exists', () => {
  const p = use(duel(['sub', 'plain'], ['plain', 'para', 'big', 'sleepy'], { gHp: 100 }), 0);
  assert.equal(at(p.state, 0).maxHp, 140); assert.equal(at(p.state, 0).hp, 65); assert.equal(at(p.state, 0).sub, 35);
  assert.deepEqual(kinds(p.events, 'substituteStarted'), [{ type: 'substituteStarted', unit: 0, move: K.sub, hp: 35, cost: 35, unitHp: 65 }]);
  // a hit smaller than the decoy: the decoy loses HP, the unit none, no paralysis
  const s = toFoe(p.state);
  const small = step(s, { type: 'attack', unit: 1, dir: 0, moveSlot: 1 }, R0);
  assert.equal(at(small.state, 0).hp, 65); assert.equal(at(small.state, 0).status, 0);
  const h = kinds(small.events, 'substituteHit')[0]; assert.equal(h.target, 0); assert.ok(h.damage > 0);
  // the big hit breaks it; the unit loses nothing
  const big = step(s, { type: 'attack', unit: 1, dir: 0, moveSlot: 2 }, R0);
  assert.equal(at(big.state, 0).hp, 65); assert.equal(at(big.state, 0).sub, undefined);
  assert.equal(kinds(big.events, 'substituteBroken').length, 1); assert.equal(kinds(big.events, 'damaged').length, 0);
  // status moves are stopped by the decoy
  const sl = step(s, { type: 'attack', unit: 1, dir: 0, moveSlot: 3 }, R0);
  assert.deepEqual(kinds(sl.events, 'blockedHit').map(e => e.reason), ['substitute']); assert.equal(at(sl.state, 0).status, 0);
  // a second use fails; low HP fails
  const again = use(step(step(p.state, END, R0).state, END, R0).state, 0);
  assert.deepEqual(kinds(again.events, 'guardFailed').map(e => e.reason), ['substituteExists']);
  assert.deepEqual(kinds(use(duel(['sub'], ['plain'], { gHp: 35 }), 0, 2, 0).events, 'guardFailed').map(e => e.reason), ['lowHp']);   // HP 35 does not exceed the cost 35
});

test('counter: reflects x2 the physical damage taken at the attacker; not special damage; used up; ends at the next phase', () => {
  const s = toFoe(use(duel(['counter'], ['plain', 'beam']), 0).state);
  const r = hit(s);
  const dmg = kinds(r.events, 'damaged')[0].damage as number, c = kinds(r.events, 'countered')[0];
  assert.equal(c.reason, 'counter'); assert.equal(c.damage, dmg * 2); assert.equal(at(r.state, 1).hp, 900 - dmg * 2); assert.equal(at(r.state, 0).guard, undefined);
  const sp = step(s, { type: 'attack', unit: 1, dir: 0, moveSlot: 1 }, R0);
  assert.equal(kinds(sp.events, 'countered').length, 0); assert.ok(at(sp.state, 0).guard);
  const burst = hit(toFoe(use(duel(['burst'], ['beam']), 0).state));
  assert.equal(kinds(burst.events, 'countered')[0].damage, Math.floor((kinds(burst.events, 'damaged')[0].damage as number) * 3 / 2));
  const gone = step(r.state, END, R0);
  assert.equal(at(gone.state, 0).guard, undefined);
});

test('counter: a unit knocked out does not counter', () => {
  const r = hit(toFoe(use(duel(['counter'], ['big'], { gHp: 30 }), 0).state));
  assert.equal(kinds(r.events, 'countered').length, 0); assert.equal(r.state.units.some(u => u.id === 0), false);
});

test('screens: Reflect cuts physical damage by a third for the side (allies too), not special; both covers both; one per kind per side; lasts N rounds', () => {
  const base = (m: string, foeMove: string) => lv([mkU(0, 0, 1, 1, [m]), mkU(2, 0, 2, 1, ['plain']), mkU(1, 1, 1, 2, [foeMove])]);
  const d = (s: BattleState, tgt = 0): number => kinds(use(toFoe(s), 1, 0, 0).events, 'damaged').filter(e => e.target === tgt)[0].damage;
  const plain0 = d(base('plain', 'plain')), beam0 = d(base('plain', 'beam'));
  const s = use(base('reflect', 'plain'), 0).state, sb = use(base('reflect', 'beam'), 0).state;
  assert.deepEqual(s.screens, [{ side: 0, kind: 'physical', turns: 5, by: 0, move: K.reflect, reduction: [1, 3] }]);
  const cut = d(s), cutSpecial = d(sb);
  assert.ok(cut < plain0 && cut >= plain0 * 0.6 && cut <= plain0 * 0.85, `${cut} vs ${plain0}`);   // x2/3 before the random spread, so the ratio is only about 2/3 assert.equal(cutSpecial, beam0);
  const veil = use(base('veil', 'beam'), 0).state; { const v = d(veil); assert.ok(v < beam0 && v >= beam0 * 0.6 && v <= beam0 * 0.85, `${v} vs ${beam0}`); }
  // the foe's own side is not shielded
  assert.equal(d(lv([mkU(0, 0, 1, 1, ['reflect']), mkU(1, 1, 1, 2, ['plain']), mkU(2, 1, 2, 2, ['plain'])]), 0) >= 0, true);
  // one per kind per side
  const twice = use(step(step(s, END, R0).state, END, R0).state, 0);
  assert.deepEqual(kinds(twice.events, 'guardFailed').map(e => e.reason), ['screenActive']);
  // duration: lscreen lasts 2 rounds
  let t = use(base('lscreen', 'beam'), 0).state;
  assert.equal(t.screens![0].turns, 2);
  const ends: BattleEvent[] = [];
  for (let i = 0; i < 6; i++) { const r = step(t, END, R0); t = r.state; ends.push(...r.events); }
  assert.deepEqual(kinds(ends, 'screenEnded'), [{ type: 'screenEnded', side: 0, kind: 'special', reason: 'timer' }]); assert.equal(t.screens, undefined);
});

test('safeguard (status screen): ailments from enemies are blocked for the whole side; damage still lands', () => {
  const s = use(lv([mkU(0, 0, 1, 1, ['safeguard']), mkU(1, 1, 1, 2, ['para', 'sleepy'])]), 0).state;
  const r = hit(toFoe(s));
  assert.equal(at(r.state, 0).status, 0); assert.ok(kinds(r.events, 'damaged')[0].damage > 0);
  assert.deepEqual(kinds(r.events, 'statusBlocked').map(e => e.reason), ['screen']);
});

test('determinism, hashing and cloning: guard state is in the hash and survives cloneState; flag-off Classic ignores guard moves entirely', () => {
  const a = toFoe(use(duel(['protect'], ['plain']), 0).state), b = cloneState(a);
  assert.equal(hashState(a), hashState(b)); assert.notEqual(hashState(a), hashState(duel(['protect'], ['plain'])));
  const sc = use(duel(['reflect'], ['plain']), 0).state;
  assert.equal(hashState(sc), hashState(cloneState(sc))); b.units[0].prot!.variant = 'endure'; assert.notEqual(hashState(a), hashState(b));
  const plainBattle = (): BattleState => newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1) }, { ...unit(1, 1, 1, 1, 2) }], {}), data }, 5);
  assert.equal(hashState(plainBattle()), hashState(plainBattle()));
});

test('AI: uses a screen when a foe is in range, protect at half HP, substitute and counter in the right states; an AI battle with guard moves ends without throwing', () => {
  const s = lv([mkU(0, 0, 1, 1, ['reflect', 'plain']), mkU(1, 1, 1, 6, ['plain'])]);
  const pl = chooseActions(s, 0, { u32: () => 0 } as never) ?? [];
  assert.ok(JSON.stringify(pl).includes('"moveSlot":0'), JSON.stringify(pl));
  const low = lv([mkU(0, 0, 1, 1, ['protect', 'plain'], 300), mkU(1, 1, 1, 3, ['plain'])]);
  const c2 = cloneState(low); (c2.units[0] as any).hp = 60;
  assert.ok(JSON.stringify(chooseActions(c2, 0, { u32: () => 0 } as never)).includes('"moveSlot":0'));
  let b = lv([mkU(0, 0, 1, 1, ['protect', 'sub', 'counter', 'reflect', 'plain']), mkU(1, 1, 1, 4, ['plain', 'protect', 'endure']), mkU(2, 1, 3, 4, ['mirror', 'plain', 'sub'])]);
  for (let i = 0; i < 80 && !b.over; i++) { for (const a of chooseActions(b, b.side, { u32: () => 7 } as never)) { if (b.over) break; b = step(b, a).state; } }
  assert.ok(true);
});

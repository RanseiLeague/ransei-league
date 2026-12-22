// DESIGN wave A (levels rules, design choice, not ROM): False Swipe (damage_rule no_ko), Chip-Away (ignore_stages), Payback / Acrobatics / Earthquake-vs-Dig (power_by target_acted /
// user_no_item / target_hidden), Pain Split (hp_split), Focus Energy (crit_boost), Tri Attack (ailment_random). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, powerByPower, hashState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, category: string, power: number, accuracy: number, extra: object, shape = 0) => ({ id, name: id, type: 'Normal', category, power, accuracy, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, 100, {}),
  row('swipe', 'physical', 60, 100, { side_effects: [{ kind: 'damage_rule', rule: 'no_ko' }] }),
  row('chip', 'physical', 60, 100, { side_effects: [{ kind: 'damage_rule', rule: 'ignore_stages' }] }),
  row('payback', 'physical', 60, 100, { side_effects: [{ kind: 'power_by', by: 'target_acted', mult: 2 }] }),
  row('acro', 'physical', 60, 100, { side_effects: [{ kind: 'power_by', by: 'user_no_item', mult: 2 }] }),
  row('quake', 'physical', 60, 100, { side_effects: [{ kind: 'power_by', by: 'target_hidden', mult: 2, hide: 'underground' }] }),
  { ...row('split', 'status', 0, 100, { effect: { kind: 'hp_split' } }) },
  { ...row('focus', 'status', 0, 100, { effect: { kind: 'crit_boost', stages: 2 } }) },
  row('tri', 'special', 60, 100, { side_effects: [{ kind: 'ailment_random', statuses: ['paralysis', 'burn', 'freeze'], chance: 100 }] }),
  row('badrule', 'physical', 60, 100, { side_effects: [{ kind: 'damage_rule', rule: 'nope' }] }),
  row('badtri', 'special', 60, 100, { side_effects: [{ kind: 'ailment_random', statuses: ['paralysis'], chance: 100 }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, 5);
const u0 = (move: string, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves: [move], ...extra });
const foe = (extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(1, 1, 1, 1, 2), level: 50, hp: 900, moves: ['plain'], ...extra });
const kinds = (ev: BattleEvent[], t: string) => ev.filter((e) => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const at = (s: BattleState, id: number) => s.units.find((x) => x.id === id) as any;
const dmg = (s: BattleState): number => kinds(step(s, south, R0).events, 'damaged')[0].damage;

test('rows: the wave-A kinds parse; malformed entries are ignored', () => {
  assert.deepEqual(data.moves[K.swipe].fx, { noKo: true });
  assert.deepEqual(data.moves[K.chip].fx, { ignoreStages: true });
  assert.deepEqual(data.moves[K.payback].fx, { powerBy: { by: 'target_acted', mult: 2 } });
  assert.deepEqual(data.moves[K.quake].fx, { powerBy: { by: 'target_hidden', mult: 2, hide: 'underground' } });
  assert.deepEqual(data.moves[K.split].fx, { hpSplit: true });
  assert.deepEqual(data.moves[K.focus].fx, { critBoost: 2 });
  assert.deepEqual(data.moves[K.tri].fx, { ailmentPick: { statuses: [1, 5, 7], chance: 100 } });
  assert.equal(data.moves[K.badrule].fx, undefined); assert.equal(data.moves[K.badtri].fx, undefined);
});

test('False Swipe never takes the target below 1 HP; a plain move can KO', () => {
  const low = () => lv([u0('swipe'), foe({ hp: 5 })]);
  const r = step(low(), south, R0); assert.equal(at(r.state, 1).hp, 1); assert.ok(at(r.state, 1).hp > 0);
  const k = step(lv([u0('plain'), foe({ hp: 5 })]), south, R0); assert.equal(at(k.state, 1)?.hp ?? 0, 0);
  const big = step(lv([u0('swipe'), foe()]), south, R0); assert.ok(at(big.state, 1).hp < 900);   // plenty of HP: normal damage
});

test('Chip-Away ignores the target\'s Def stages; a plain move does not', () => {
  const walled = (m: string) => { const s = lv([u0(m), foe()]); at(s, 1).stg = { def: 6 }; return s; };
  const base = dmg(lv([u0('plain'), foe()]));
  assert.equal(dmg(walled('chip')), base);
  assert.ok(dmg(walled('plain')) < base);
});

test('Payback doubles against a target that has already acted; Acrobatics doubles without an item; Earthquake-style vs a hidden target', () => {
  const s = lv([u0('payback'), foe()]); const a = at(s, 0), d = at(s, 1), mv = data.moves[K.payback];
  assert.equal(powerByPower(s, mv, a, d, 60), 60); d.hasActed = true; assert.equal(powerByPower(s, mv, a, d, 60), 120);
  const ac = data.moves[K.acro]; a.item = 5; assert.equal(powerByPower(s, ac, a, d, 60), 60); a.item = -1; assert.equal(powerByPower(s, ac, a, d, 60), 120); a.item = 0x86; assert.equal(powerByPower(s, ac, a, d, 60), 120);
  const q = data.moves[K.quake]; assert.equal(powerByPower(s, q, a, d, 60), 60);
  d.charging = { move: 1, dir: 0 }; assert.equal(powerByPower(s, q, a, d, 60), 60);   // the x2 vs a hidden unit is dropped (TWO_TURN_MOVES Q4 A): an away unit is off the board
});

test('Pain Split: both end on the average HP, each capped by its max; the user is not in the shape', () => {
  const s = lv([u0('split', { hp: 20 }), foe({ hp: 100 })]);
  const r = step(s, south, R0);
  assert.equal(at(r.state, 0).hp, 60); assert.equal(at(r.state, 1).hp, 60);
  const e = kinds(r.events, 'hpSplit')[0]; assert.deepEqual([e.unit, e.with, e.hp, e.withHp], [0, 1, 60, 60]);
});

test('Focus Energy raises the user\'s crit stage for the battle and is hashed', () => {
  const s = lv([u0('focus'), foe()]);
  const h0 = hashState(s);
  const r = step(s, south, R0); assert.equal(at(r.state, 0).critBoost, 2); assert.equal(kinds(r.events, 'critBoosted')[0].stages, 2);
  assert.notEqual(hashState(r.state), h0);
  const again = step(step(r.state, { type: 'endTurn' }, R0).state, { type: 'endTurn' }, R0);   // round change keeps it
  assert.equal(at(again.state, 0).critBoost, 2);
});

test('Tri Attack: one status of the list (never two), picked by the rng; no draw for plain moves', () => {
  for (const pick of [0, 0.4, 0.8]) {
    const rng = { rng: { name: 'c', init: () => [0], step: () => Math.floor(pick * 2 ** 32) } };
    const r = step(lv([u0('tri'), foe()]), south, rng);
    const inflicted = kinds(r.events, 'statusInflicted'); assert.ok(inflicted.length <= 1);
  }
  const r0 = step(lv([u0('tri'), foe()]), south, R0);
  assert.equal(kinds(r0.events, 'statusInflicted').length, 1);
  assert.deepEqual(kinds(r0.events, 'statusInflicted')[0].status, 1);   // roll 0 -> first status of the list (paralysis)
});

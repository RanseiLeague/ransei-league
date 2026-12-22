// DESIGN effect kind `power_by_hp` (levels rules, design choice, not ROM; fxstate.ts hpScaledPower). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, chooseActions, flailPower, hpScaledPower, estimateDamage, buildDamageCtx } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object) => ({ id, name: id, type: 'Normal', category: 'special', power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [
  row('plain150', 150, {}),
  row('eruption', 150, { side_effects: [{ kind: 'power_by_hp', formula: 'user_hp_fraction' }] }),
  row('crush', 120, { side_effects: [{ kind: 'power_by_hp', formula: 'target_hp_fraction' }] }),
  row('flail', 20, { side_effects: [{ kind: 'power_by_hp', formula: 'low_hp_user' }] }),
  row('bad', 50, { side_effects: [{ kind: 'power_by_hp', formula: 'whatever' }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, 5);
const u0 = (move: string, hp?: number): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves: [move], ...(hp !== undefined ? { hp } : {}) });
const foe = (hp?: number): UnitSetup => ({ ...unit(1, 1, 1, 1, 2), level: 50, ...(hp !== undefined ? { hp } : {}) });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const dmg = (units: UnitSetup[]) => kinds(step(lv(units), south, R0).events, 'damaged')[0].damage as number;
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;

test('rows: power_by_hp parses; an unknown formula is ignored', () => {
  assert.deepEqual(data.moves[K.eruption].fx, { hpPower: 'user_hp_fraction' });
  assert.deepEqual(data.moves[K.flail].fx, { hpPower: 'low_hp_user' });
  assert.equal(data.moves[K.bad].fx, undefined);
});

test('flail table (Gen V): 48 x HP / max thresholds', () => {
  assert.deepEqual([1, 2, 5, 10, 17, 33, 48].map(p => flailPower(p, 48)), [200, 150, 100, 80, 40, 20, 20]);
  assert.equal(flailPower(0, 100), 200);
});

test('user_hp_fraction: full HP = the authored power, half HP = about half the damage, 1 HP is still a hit', () => {
  const full = dmg([u0('eruption'), foe()]), plain = dmg([u0('plain150'), foe()]);
  assert.equal(full, plain);
  const maxHp = at(lv([u0('eruption'), foe()]), 0).maxHp;
  const half = dmg([u0('eruption', Math.floor(maxHp / 2)), foe()]);
  assert.ok(half < 0.65 * full && half > 0.4 * full, `half ${half} vs full ${full}`);
  assert.ok(dmg([u0('eruption', 1), foe()]) >= 1);
});

test('target_hp_fraction: the damage follows the TARGET\'s remaining HP, not the user\'s', () => {
  const maxT = at(lv([u0('crush'), foe()]), 1).maxHp;
  const full = dmg([u0('crush'), foe()]), part = dmg([u0('crush'), foe(Math.floor(maxT / 4))]);
  assert.ok(part < full / 2, `${part} vs ${full}`);
  assert.equal(dmg([u0('crush', 5), foe()]), full);
});

test('low_hp_user (Flail): power 20 at high HP, 200 near 1 HP; the authored power is ignored', () => {
  const s = lv([u0('flail'), foe()]);
  const u = at(s, 0), t = at(s, 1);
  const ctxAt = (hp: number) => { u.hp = hp; return buildDamageCtx(s, u, t, data.moves[K.flail]).powerOverride; };
  assert.equal(ctxAt(u.maxHp), 20); assert.equal(ctxAt(1), 200);
  assert.ok(dmg([u0('flail', 1), foe()]) > 5 * dmg([u0('flail'), foe()]));
});

test('AI estimate and preview use the same power; a plain move has no override; flag-off game ignores the fx', () => {
  const s = lv([u0('eruption', 10), foe()]);
  const u = at(s, 0), t = at(s, 1), mv = data.moves[K.eruption];
  const ctx = buildDamageCtx(s, u, t, mv);
  assert.equal(ctx.powerOverride, hpScaledPower(mv, u, t, 150));
  assert.equal(buildDamageCtx(s, u, t, data.moves[K.plain150]).powerOverride, undefined);
  assert.ok(estimateDamage(u, t, mv, ctx) < estimateDamage(u, t, data.moves[K.plain150], buildDamageCtx(s, u, t, data.moves[K.plain150])));
  const off = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), moves: ['eruption'] } as UnitSetup, unit(1, 1, 1, 1, 2)]), data }, 5);
  assert.equal(buildDamageCtx(off, at(off, 0), at(off, 1), mv).powerOverride, undefined);
  assert.ok(chooseActions(lv([u0('eruption'), foe()]), 0, { u32: () => 0 } as never).some(a => a.type === 'attack'));
});

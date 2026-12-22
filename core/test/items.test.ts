// Using items in battle. INVENTED data: a small Item table with the shipped layout (category / effect / kind / value / duration).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, GameData, ItemDef, MoveDef, Unit, UnitSetup } from '../src/index.ts';
import { ST, newBattle, itemUsable, useItem, applyItem, onMoveEffects, onUnitTurnEnd, statusTick, NO_ITEM, itemOf, GRACE_TERRAINS } from '../src/index.ts';
import { fixtureData, flatMap, baseRules } from './fixture.ts';

const it = (effect: number, kind = 28, value = 0, duration = 0, category = 0): ItemDef => ({ valid: true, rank: 0, holdable: true, category, effect, kind, value, duration });
const items: ItemDef[] = Array.from({ length: 134 }, () => ({ ...it(0), valid: false }));
items[0] = it(10, 28, 20); items[3] = it(10, 28, 0); items[4] = it(10, 28, 0); items[11] = it(11, 18); items[13] = it(11, 20); items[16] = it(11, 28);
items[17] = it(18, 18, 0, 3); items[5] = it(19, 28, 0, 3); items[47] = it(5, 28, 1, 0, 1); items[23] = it(13, 28, 1); items[31] = it(8, 28, 1, 3);
const mv = (id: number, eff: number): MoveDef => ({ id, name: 'M' + id, type: 0, power: 40, acc: 100, shape: 0, category: 2, effects: [{ id: eff, chance: 0 }] });
const moves: MoveDef[] = [mv(0, 64), mv(1, 47), mv(2, 51)];
const sp = (id: number) => ({ id, name: 'S', hp: 200, atk: 50, def: 50, spd: 30, types: [0], mov: 1, jumper: false, move: id, ability: -1, canSwim: false });
const data: GameData = { ...fixtureData, moves, species: [sp(0), sp(1), sp(2)], items, tables: { ...fixtureData.tables, terrainAffinity: Array.from({ length: 17 }, () => Array.from({ length: 28 }, () => 0)) },
  typeChart: { ...fixtureData.typeChart, n: 17, code: new Array(17 * 17).fill(0) } };
const us = (id: number, side: number, s: number, x: number, y: number, extra: Partial<UnitSetup> = {}): UnitSetup => ({ id, side, species: s, warlord: -1, x, y, ...extra });
const mk = (a: Partial<UnitSetup> = {}, b: Partial<UnitSetup> = {}, sa = 0) =>
  newBattle({ data, map: flatMap(8, 8), rules: baseRules, units: [us(0, 0, sa, 0, 0, a), us(1, 1, 0, 0, 1, b), us(2, 0, 0, 7, 7), us(3, 1, 0, 6, 7)] }, 1);
const unit = (s: { units: Unit[] }, id: number) => s.units.find((u) => u.id === id) as Unit;

test('use gates: consumables only, heal needs missing HP, cure needs the matching status, equipment never', () => {
  const b = mk(); const u = unit(b, 0);
  assert.equal(itemUsable(b, u, 0), false);                 // full HP
  u.hp = 100; assert.equal(itemUsable(b, u, 0), true);
  assert.equal(itemUsable(b, u, 47), false);                // Category 1 (equipment)
  assert.equal(itemUsable(b, u, 11), false); u.status = ST.PARALYSIS; assert.equal(itemUsable(b, u, 11), true); assert.equal(itemUsable(b, u, 13), false);
  assert.equal(itemUsable(b, u, 16), true);
  u.hp = u.maxHp; u.status = ST.NONE; assert.equal(itemUsable(b, u, 4), false); u.status = ST.BURN; assert.equal(itemUsable(b, u, 4), true);
  assert.equal(itemUsable(b, u, 23), false);                // item 23: roster energy not modelled
});

test('heal items: value, 0 = to max HP, capped; held item consumed (warlord slot -> 0x86); Full Restore also cures', () => {
  const ev: BattleEvent[] = [];
  const b = mk({ item: 0, hp: 100 }); let u = unit(b, 0);
  assert.ok(useItem(b, u, (e) => ev.push(e))); assert.equal(u.hp, 120); assert.equal(u.item, NO_ITEM); assert.equal(itemOf(b, u), NO_ITEM);
  assert.equal(useItem(b, u, () => {}), false);             // nothing left
  const b2 = mk({ item: 3, hp: 5 }); u = unit(b2, 0); assert.ok(useItem(b2, u, () => {})); assert.equal(u.hp, u.maxHp);
  const b3 = mk({ item: 4, hp: 5 }); u = unit(b3, 0); u.status = ST.POISON; assert.ok(useItem(b3, u, (e) => ev.push(e)));
  assert.equal(u.hp, u.maxHp); assert.equal(u.status, ST.NONE);
  assert.ok(ev.some((e) => e.type === 'itemUsed' && e.amount === 20));
});

test('cure items: wrong status keeps the item, right status cures and consumes', () => {
  const b = mk({ item: 13 }); const u = unit(b, 0); u.status = ST.BURN;
  assert.equal(useItem(b, u, () => {}), false); assert.equal(u.item, 13);
  u.status = ST.BAD_POISON; assert.ok(useItem(b, u, () => {})); assert.equal(u.status, ST.NONE); assert.equal(u.item, NO_ITEM);
});

test('Grace / Block items: use consumes the held item, sets the active slot + 3-phase timer; Grace heals on its terrain', () => {
  const b = mk({ item: 17 }); let u = unit(b, 0);
  assert.ok(useItem(b, u, () => {})); assert.equal(u.blockKind, 18); assert.equal(u.blockTimer, 3); assert.equal(u.item, NO_ITEM);
  const map = flatMap(8, 8, (m) => { m.cells[0].t = GRACE_TERRAINS[5][0]; });
  const g = newBattle({ data: { ...data, terrains: Array.from({ length: 32 }, (_, k) => ({ id: k, name: 't' + k, blocks: false, water: false })) }, map, rules: baseRules, units: [us(0, 0, 0, 0, 0, { item: 5, hp: 100 }), us(1, 1, 0, 7, 7)] }, 1);
  u = unit(g, 0); assert.ok(useItem(g, u, () => {})); assert.equal(u.item, NO_ITEM); assert.equal(u.activeItem, 5);
  onUnitTurnEnd(g, u, true, () => {}); assert.equal(u.hp, 100 + Math.floor(u.maxHp / 3));
  for (let i = 0; i < 3; i++) statusTick(g, 0); assert.equal(u.blockTimer, 0);
});

test('move effect 47 destroys the target item, 51 makes the attacker use it (usable cat 10 / 11 / 13 / 19 only)', () => {
  const ev: BattleEvent[] = [];
  const rng = { next: () => 0 } as never;
  let b = mk({ hp: 100 }, { item: 0 }); let a = unit(b, 0), d = unit(b, 1);
  onMoveEffects(b, a, d, moves[2], true, 1, rng, (e) => ev.push(e));
  assert.equal(a.hp, 120); assert.equal(d.item, NO_ITEM); assert.ok(ev.some((e) => e.type === 'itemDestroyed'));
  b = mk({}, { item: 0 }); a = unit(b, 0); d = unit(b, 1);                    // attacker at full HP cannot use it: target keeps it
  onMoveEffects(b, a, d, moves[2], true, 1, rng, () => {}); assert.equal(d.item, 0);
  b = mk({}, { item: 47 }, 2); a = unit(b, 0); d = unit(b, 1);                // equipment is not taken by 51
  onMoveEffects(b, a, d, moves[2], true, 1, rng, () => {}); assert.equal(d.item, 47);
  b = mk({}, { item: 47 }, 1); a = unit(b, 0); d = unit(b, 1);                // 47 destroys anything
  onMoveEffects(b, a, d, moves[1], true, 1, rng, () => {}); assert.equal(d.item, NO_ITEM);
  assert.equal(applyItem(b, a, 31, () => {}), false);                          // item 31: effect not wired
});

test('item action: validate / step / legalActions; does not end the action', async () => {
  const { step, validate, legalActions } = await import('../src/index.ts');
  const b = mk({ item: 0, hp: 100 });
  assert.equal(validate(b, { type: 'item', unit: 0 }).ok, true);
  assert.ok(legalActions(b).some((a) => a.type === 'item'));
  const r = step(b, { type: 'item', unit: 0 });
  assert.equal(unit(r.state, 0).hp, 120); assert.equal(unit(r.state, 0).hasActed, false);
  assert.equal(validate(r.state, { type: 'item', unit: 0 }).ok, false);
  assert.ok(r.events.some((e) => e.type === 'itemUsed'));
});

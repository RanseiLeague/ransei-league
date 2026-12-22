// DESIGN effect kinds `charge` and `recharge` (levels rules, design choice, not ROM; fxstate.ts, ROM effect 23 for the recharge). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, legalActions, chooseActions, attackTargets, hashState, cloneState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, extra: object, type = 'Normal') => ({ id, name: id, type, category: 'physical', power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 60, {}), row('water', 60, {}, 'Water'),
  row('beam', 60, { side_effects: [{ kind: 'charge' }] }),
  row('dive', 60, { side_effects: [{ kind: 'away', hide: 'underwater' }] }, 'Water'),
  row('solar', 60, { side_effects: [{ kind: 'charge', sunSkip: true }] }),
  row('hyper', 60, { side_effects: [{ kind: 'recharge' }] }),
  row('both', 60, { side_effects: [{ kind: 'charge' }, { kind: 'recharge' }] }),
  row('bad', 60, { side_effects: [{ kind: 'away', hide: 'moon' }, { kind: 'charge', sunSkip: 'yes' }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = { levels: true }) => newBattle({ ...makeSetup(flatMap(8, 8), units, rules), data }, 5);
const u0 = (...moves: string[]): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves });
const foe = (moves: string[] = ['plain'], x = 1, y = 2, id = 1): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp: 900, moves });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const atk = (slot = 0, dir = 2) => ({ type: 'attack', unit: 0, dir, moveSlot: slot }) as const;
const END = { type: 'endTurn' } as const;
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;
const toMyPhase = (s: BattleState): { state: BattleState; events: BattleEvent[] } => { const a = step(s, END, R0), b = step(a.state, END, R0); return { state: b.state, events: [...a.events, ...b.events] }; };
const withZone = (s: BattleState, kind: string): BattleState => { const c = cloneState(s); c.zone = { kind: kind as never, turns: 5, by: 0, move: 0 }; return c; };

test('rows: charge {sunSkip?}, away {hide?, carry?} and recharge parse (recharge adds the ROM effect 23); malformed entries are ignored', () => {
  assert.deepEqual(data.moves[K.beam].fx, { charge: { sunSkip: false } });
  assert.deepEqual(data.moves[K.dive].fx, { away: { hide: 'underwater' } });   // type A (away.ts), no longer a charge with hide
  assert.deepEqual(data.moves[K.solar].fx, { charge: { sunSkip: true } });
  assert.deepEqual(data.moves[K.hyper].fx, { recharge: true }); assert.deepEqual(data.moves[K.hyper].effects, [{ id: 23, chance: 100 }]);
  assert.deepEqual(data.moves[K.both].fx, { charge: { sunSkip: false }, recharge: true });
  assert.equal(data.moves[K.bad].fx, undefined); assert.equal(data.moves[K.beam].effects, undefined);
});

test('turn 1: the attack only charges (charging event, no attacked / damage), the action is spent, the facing is stored', () => {
  const r = step(lv([u0('beam'), foe()]), atk(), R0);
  assert.deepEqual(kinds(r.events, 'charging'), [{ type: 'charging', unit: 0, move: K.beam, dir: 2 }]);
  assert.equal(kinds(r.events, 'attacked').length + kinds(r.events, 'damaged').length, 0);
  assert.deepEqual(at(r.state, 0).charging, { move: K.beam, dir: 2 }); assert.equal(at(r.state, 0).hasActed, true);
  assert.equal(at(r.state, 1).hp, 900);
  const mv = step(lv([u0('beam'), foe()]), { type: 'move', unit: 0, to: { x: 0, y: 2 } }, R0).state;   // it may move first, then charge at the foe to its east
  assert.deepEqual(at(step(mv, atk(0, 1), R0).state, 0).charging, { move: K.beam, dir: 1 });
});

test('turn 2: locked to the move: any facing (no target needed), no wait, no other slot; release = chargedHit, attacked, damage, state cleared', () => {
  const s = toMyPhase(step(lv([u0('beam', 'plain'), foe()]), atk(), R0).state).state;
  assert.equal(at(s, 0).charging.move, K.beam);
  const acts = legalActions(s).filter(a => 'unit' in a && a.unit === 0);
  assert.equal(acts.some(a => a.type === 'wait'), false);
  assert.deepEqual(acts.filter(a => a.type === 'attack').map(a => (a as any).moveSlot), [0, 0, 0, 0]);
  assert.equal(validate(s, { type: 'wait', unit: 0 }).ok, false);
  assert.equal(validate(s, atk(1)).ok, false);
  assert.equal(validate(s, atk(0, 0)).ok, true);                      // north: nothing there, still legal
  const r = step(s, atk(), R0);
  assert.deepEqual(kinds(r.events, 'chargedHit'), [{ type: 'chargedHit', unit: 0, move: K.beam, instant: false }]);
  assert.equal(kinds(r.events, 'damaged').length, 1); assert.equal(at(r.state, 0).charging, undefined);
  assert.ok(at(r.state, 1).hp < 900);
  const empty = step(s, atk(0, 0), R0);                               // released at nothing: spent, no damage
  assert.equal(kinds(empty.events, 'damaged').length, 0); assert.equal(at(empty.state, 0).charging, undefined);
  assert.equal(attackTargets(s, 0).length, 4);
});

test('an idle charging unit releases in its stored facing when the phase ends', () => {
  const s = toMyPhase(step(lv([u0('beam'), foe()]), atk(), R0).state).state;
  const r = step(s, END, R0);
  assert.equal(kinds(r.events, 'chargedHit').length, 1); assert.ok(at(r.state, 1).hp < 900); assert.equal(at(r.state, 0).charging, undefined);
});

test('a lost action loses the charge: flinch, sleep (chargeCancelled); the unit is free again', () => {
  const base = step(lv([u0('beam'), foe()]), atk(), R0).state;
  const fl = cloneState(step(base, END, R0).state); at(fl, 0).flinch = 2;   // set during the foe's phase (the Levels flinch counter is cleared at the end of the unit's own phase)
  const a = step(fl, END, R0);
  assert.deepEqual(kinds(a.events, 'chargeCancelled'), [{ type: 'chargeCancelled', unit: 0, move: K.beam, reason: 'flinch' }]); assert.equal(at(a.state, 0).charging, undefined);
  const sl = cloneState(base); at(sl, 0).status = 2; at(sl, 0).statusCount = 3;
  const b = toMyPhase(sl);
  assert.deepEqual(kinds(b.events, 'chargeCancelled').map(e => e.reason), ['incapacitated']);
});

test('power-up variant (sunSkip): instant in harsh sunlight (chargedHit instant), charges otherwise; half power in rain / sand / hail', () => {
  const sun = step(withZone(lv([u0('solar'), foe()]), 'sun'), atk(), R0);
  assert.deepEqual(kinds(sun.events, 'chargedHit'), [{ type: 'chargedHit', unit: 0, move: K.solar, instant: true }]);
  assert.equal(kinds(sun.events, 'charging').length, 0); assert.equal(kinds(sun.events, 'damaged').length, 1);
  assert.equal(at(sun.state, 0).charging, undefined);
  const calm = step(toMyPhase(step(lv([u0('solar'), foe()]), atk(), R0).state).state, atk(), R0);
  const rain = step(withZone(toMyPhase(step(lv([u0('solar'), foe()]), atk(), R0).state).state, 'rain'), atk(), R0);
  const d = (r: { events: BattleEvent[] }) => kinds(r.events, 'damaged')[0].damage as number;
  assert.ok(d(rain) < 0.6 * d(calm) && d(rain) > 0.45 * d(calm), `${d(rain)} vs ${d(calm)}`);   // about half (the Gen V base keeps a +2 constant)
  assert.equal(kinds(calm.events, 'chargedHit')[0].instant, false);
});

test('recharge: after a hit the user cannot act on its next phase (actionSkipped recharge), then acts again; reuses the ROM effect 23 timer', () => {
  const s = step(lv([u0('hyper', 'plain'), foe()]), atk(), R0).state;
  const t = toMyPhase(s);
  assert.deepEqual(kinds(t.events, 'actionSkipped'), [{ type: 'actionSkipped', unit: 0, reason: 'recharge' }]);
  assert.equal(legalActions(t.state).some(a => 'unit' in a && a.unit === 0), false);
  assert.equal(chooseActions(t.state, 0, { u32: () => 0 } as never).filter(a => 'unit' in a).length, 0);
  const u = toMyPhase(t.state);
  assert.equal(kinds(u.events, 'actionSkipped').length, 0);
  assert.equal(legalActions(u.state).some(a => a.type === 'attack' && a.unit === 0), true);
});

test('charge + recharge: charge turn, hit, then a recharge turn; the charge turn itself does not recharge', () => {
  let s = step(lv([u0('both'), foe()]), atk(), R0).state;
  assert.equal(legalActions(toMyPhase(s).state).some(a => a.type === 'attack'), true);   // turn 2: free to release (no recharge timer yet)
  s = step(toMyPhase(s).state, atk(), R0).state;                                          // release hits: recharge set
  assert.equal(legalActions(toMyPhase(s).state).some(a => 'unit' in a && a.unit === 0), false);
});

test('AI: a charge move is worth half (it still picks it when it is the only attack), releases a charge at the best facing, never waits while charging', () => {
  let s = lv([u0('beam'), foe()]);
  const plan = chooseActions(s, 0, { u32: () => 0 } as never);
  assert.equal(plan.some(a => a.type === 'attack'), true);
  s = step(s, atk(), R0).state;
  const t = toMyPhase(s).state;
  const rel = chooseActions(t, 0, { u32: () => 0 } as never);
  assert.equal(rel.some(a => a.type === 'wait' && a.unit === 0), false);
  assert.equal(rel.some(a => a.type === 'attack' && a.unit === 0), true);
  assert.equal(at(rel.reduce((st, a) => step(st, a as never, R0).state, t), 0).charging, undefined);
  const far = toMyPhase(step(lv([u0('beam'), foe(['plain'], 6, 6)], { levels: true, allowEmptyAttack: true }), atk(), R0).state).state;   // nothing in reach: releases in place in the stored facing
  const rf = chooseActions(far, 0, { u32: () => 0 } as never);
  assert.equal(rf.some(a => a.type === 'attack' && a.unit === 0 && a.dir === 2), true);
});

test('flag off: charge fx not read; hash / clone carry the charge; deterministic', () => {
  const off = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...unit(0, 0, 0, 1, 1), moves: ['beam'] } as UnitSetup, unit(1, 1, 1, 1, 2)]), data }, 5);
  assert.equal(kinds(step(off, { type: 'attack', unit: 0, dir: 2 }, R0).events, 'charging').length, 0);
  const a = step(lv([u0('beam'), foe()]), atk(), R0).state, b = step(lv([u0('beam'), foe()]), atk(), R0).state;
  assert.equal(hashState(a), hashState(b));
  const c = cloneState(a); c.units[0].charging!.dir = 0; assert.equal(at(a, 0).charging.dir, 2);
  const plain = step(lv([u0('plain'), foe()]), atk(), R0).state;
  assert.notEqual(hashState(a), hashState(plain));
});

test('U10: Dive (underwater), Dig (underground) and Sky Drop (airborne) are authored as leave-the-arena (away) moves, like Fly (type A)', async () => {
  const { readFileSync } = await import('node:fs'), root = new URL('../../', import.meta.url).pathname, J = (f: string) => JSON.parse(readFileSync(root + f, 'utf8')).data;
  const rows: any[] = [...J('data/design/moves.json'), ...J('data/design/rom_move_fx.json')], hideOf = (id: string) => rows.filter(r => r.id === id).flatMap(r => r.side_effects ?? []).find((e: any) => e.kind === 'away')?.hide;
  assert.deepEqual(['fly', 'dive', 'dig', 'sky-drop'].map(hideOf), ['airborne', 'underwater', 'underground', 'airborne']);
  assert.equal(J('data/design/moves.json').find((r: any) => r.id === 'dive').power, 80);   // Gen V
});

// ---- Solar Beam audit vs Gen V (2026-12-05): current behaviour pinned as tests ----
test('Solar Beam audit: being hit while charging does not cancel it; the release still fires', () => {
  const base = step(lv([u0('solar'), foe(['plain'])]), atk(), R0).state;
  const foeTurn = step(base, END, R0).state;                       // the foe's phase: it hits the charging unit
  const hit = step(foeTurn, { type: 'attack', unit: 1, dir: 0, moveSlot: 0 }, R0);
  assert.ok(at(hit.state, 0).hp < at(base, 0).hp, JSON.stringify(hit.events.map(e => e.type)));
  assert.deepEqual(at(hit.state, 0).charging && at(hit.state, 0).charging.move, K.solar);
  assert.equal(kinds(hit.events, 'chargeCancelled').length, 0);
});

test('Solar Beam audit: the target is chosen at release (facing + shape then), the unit may MOVE first on the release turn', () => {
  const s0 = cloneState(toMyPhase(step(lv([u0('solar'), foe()]), atk(), R0).state).state); at(s0, 1).x = 4; at(s0, 1).y = 1;   // the foe left the shape after the charge
  const s = s0;
  assert.equal(at(s, 1).hp, 900);
  const mv = step(s, { type: 'move', unit: 0, to: { x: 3, y: 1 } }, R0).state;                // move up to the foe, then release east
  const r = step(mv, atk(0, 1), R0);
  assert.equal(kinds(r.events, 'chargedHit').length, 1); assert.ok(at(r.state, 1).hp < 900);
});

test('Solar Beam audit: weather decides at release, not at the charge: sun starting mid-charge = full power, rain starting mid-charge = half; sun at the charge turn = instant', () => {
  const calmS = toMyPhase(step(lv([u0('solar'), foe()]), atk(), R0).state).state;
  const dmg = (st: BattleState) => kinds(step(st, atk(), R0).events, 'damaged')[0].damage as number;
  const plainD = dmg(calmS), sunD = dmg(withZone(calmS, 'sun')), rainD = dmg(withZone(calmS, 'rain')), hailD = dmg(withZone(calmS, 'hail')), sandD = dmg(withZone(calmS, 'sand'));
  assert.equal(sunD, plainD);
  for (const d of [rainD, hailD, sandD]) assert.ok(d < 0.6 * plainD && d > 0.45 * plainD);
});

test('Solar Beam audit: the target fainting or leaving the area never refunds the charge (released at nothing = spent)', () => {
  const s = toMyPhase(step(lv([u0('solar'), foe()]), atk(), R0).state).state;
  const c = cloneState(s); at(c, 1).x = 7; at(c, 1).y = 7;          // target gone from the shape
  const r = step(c, atk(), R0);
  assert.equal(kinds(r.events, 'damaged').length, 0); assert.equal(at(r.state, 0).charging, undefined);
});

// ---- Gen V recharge for the two ROM moves Rock Wrecker / Roar of Time (user 2026-12-05, design choice, not ROM): authored in data/design/rom_move_fx.json, merged into the ROM row `side_effects`
test('data: Rock Wrecker and Roar of Time carry the recharge kind (like Hyper Beam / Giga Impact); the 6 audit accuracies match Gen V', async () => {
  const { readFileSync } = await import('node:fs');
  const rd = (f: string) => JSON.parse(readFileSync(new URL('../../data/design/' + f, import.meta.url), 'utf8')).data as any[];
  const fx = rd('rom_move_fx.json'), mv = rd('moves.json');
  for (const id of ['rock-wrecker', 'roar-of-time']) assert.deepEqual(fx.find((r) => r.id === id)?.side_effects, [{ kind: 'recharge' }], id);
  assert.ok(mv.find((r) => r.id === 'hyper-beam').side_effects.some((e: any) => e.kind === 'recharge'));
  const acc: Record<string, number> = { 'focus-blast': 70, 'power-gem': 100, psywave: 80, whirlwind: 100, 'mean-look': 100, 'rage-powder': 100 };
  for (const [id, a] of Object.entries(acc)) assert.equal(mv.find((r) => r.id === id).accuracy, a, id);
});

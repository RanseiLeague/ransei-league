// DESIGN wave-1 effect kinds (levels rules, design choice, not ROM; core/src/fxmore.ts): multi-stat, random stat, stage ops, cure, heal / regen, fixed damage, power_by, self-KO, Perish Song, Yawn, Attract. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, hashState, simulateAI, powerByPower } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, category: string, power: number, accuracy: number, extra: object, shape = 0) => ({ id, name: id, type: 'Normal', category, power, accuracy, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const st = (effect: object) => row('x', 'status', 0, 100, { effect });
const ROWS = [
  row('plain', 'physical', 60, 100, {}),
  { ...st({ kind: 'stat_stage', changes: [{ stat: 'atk', stages: 1 }, { stat: 'spa', stages: 1 }], target: 'user' }), id: 'growth' },
  { ...st({ kind: 'stat_stage', changes: [{ stat: 'atk', stages: -1 }, { stat: 'def', stages: -1 }], target: 'enemy' }), id: 'tickle', accuracy: 80 },
  { ...row('memento', 'status', 0, 100, { effect: { kind: 'stat_stage', changes: [{ stat: 'atk', stages: -2 }, { stat: 'spa', stages: -2 }], target: 'enemy' }, side_effects: [{ kind: 'self_ko' }] }), id: 'memento' },
  { ...st({ kind: 'stat_random', stages: 2, count: 1, target: 'user' }), id: 'acupressure' },
  { ...st({ kind: 'stage_op', op: 'reset', target: 'shape' }), id: 'haze' },
  { ...st({ kind: 'stage_op', op: 'set', stat: 'atk', stage: 6, cost: [1, 2] }), id: 'bellydrum' },
  { ...st({ kind: 'stage_op', op: 'copy' }), id: 'psychup' },
  { ...st({ kind: 'stage_op', op: 'swap' }), id: 'heartswap' },
  { ...st({ kind: 'stage_op', op: 'swap', only: ['atk', 'spa'] }), id: 'powerswap' },
  { ...st({ kind: 'stage_op', op: 'invert' }), id: 'topsy' },
  row('clearsmog', 'special', 50, 100, { side_effects: [{ kind: 'stage_op', op: 'reset', target: 'enemy' }] }),
  { ...st({ kind: 'cure', status: 'any', target: 'allies' }), id: 'healbell' },
  { ...st({ kind: 'cure', status: ['poison', 'bad_poison', 'burn', 'paralysis'], target: 'self' }), id: 'refresh' },
  { ...row('rest', 'status', 0, 100, { effect: { kind: 'heal', fraction: [1, 1], target: 'user' }, side_effects: [{ kind: 'self_ailment', status: 'sleep', turns: 2 }] }), id: 'rest' },
  { ...st({ kind: 'heal', fraction: [1, 2], target: 'allies' }), id: 'healpulse' },
  { ...st({ kind: 'regen', fraction: [1, 16], turns: 3, target: 'user' }), id: 'aquaring' },
  { ...st({ kind: 'regen', fraction: [1, 2], turns: 1, delay: 1, target: 'user' }), id: 'wish' },
  row('dragonrage', 'special', 40, 100, { side_effects: [{ kind: 'fixed_damage', amount: 40 }] }),
  row('seismic', 'physical', 40, 100, { side_effects: [{ kind: 'fixed_damage', amount: 'level' }] }),
  row('superfang', 'physical', 40, 100, { side_effects: [{ kind: 'fixed_damage', amount: 'target_hp_fraction', fraction: [1, 2] }] }),
  row('endeavor', 'physical', 40, 100, { side_effects: [{ kind: 'fixed_damage', amount: 'to_match_hp' }] }),
  row('gambit', 'physical', 40, 100, { side_effects: [{ kind: 'fixed_damage', amount: 'user_hp_fraction', fraction: [1, 1] }, { kind: 'self_ko' }] }),
  row('psywave', 'special', 40, 100, { side_effects: [{ kind: 'fixed_damage', amount: 'level_random' }] }),
  row('hex', 'special', 50, 100, { side_effects: [{ kind: 'power_by', by: 'target_status', mult: 2 }] }),
  row('facade', 'physical', 50, 100, { side_effects: [{ kind: 'power_by', by: 'user_status', status: ['burn', 'poison', 'paralysis'], mult: 2 }] }),
  row('storedpower', 'special', 20, 100, { side_effects: [{ kind: 'power_by', by: 'user_stages', per: 20 }] }),
  row('return', 'physical', 20, 100, { side_effects: [{ kind: 'power_by', by: 'level', max: 102 }] }),
  row('frustration', 'physical', 20, 100, { side_effects: [{ kind: 'power_by', by: 'level_inverse', max: 102 }] }),
  row('lowkick', 'physical', 20, 100, { side_effects: [{ kind: 'power_by', by: 'weight_target' }] }),
  row('gyroball', 'physical', 20, 100, { side_effects: [{ kind: 'power_by', by: 'speed_target_ratio' }] }),
  row('electroball', 'special', 20, 100, { side_effects: [{ kind: 'power_by', by: 'speed_user_ratio' }] }),
  row('dragonrage', 'special', 20, 100, { side_effects: [{ kind: 'fixed_damage', amount: 40 }] }),
  row('heavyslam', 'physical', 20, 100, { side_effects: [{ kind: 'power_by', by: 'weight_ratio' }] }),
  row('explosion', 'physical', 150, 100, { side_effects: [{ kind: 'self_ko' }] }),
  { ...st({ kind: 'perish', turns: 2 }), id: 'perishsong' },
  { ...st({ kind: 'yawn' }), id: 'yawn' },
  { ...st({ kind: 'attract' }), id: 'attract' },
  { ...st({ kind: 'bogus' }), id: 'junk' },
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = {}) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true, ...rules }), data }, 5);
const u0 = (move: string, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves: [move], ...extra });
const foe = (id = 1, x = 1, y = 2, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp: 900, moves: ['plain'], ...extra });
const ally = (id = 2, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, 0, 2, 1, 2), level: 50, hp: 100, moves: ['plain'], ...extra });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const END = { type: 'endTurn' } as const;
const at = (s: BattleState, id: number) => s.units.find(x => x.id === id) as any;
const setStg = (s: BattleState, id: number, stg: object) => { at(s, id).stg = { ...stg }; return s; };

test('rows: every wave-1 kind parses; malformed entries are ignored', () => {
  assert.deepEqual(data.moves[K.growth].stageList!.map(e => [e.stat, e.stages, e.target]), [['atk', 1, 'user'], ['spa', 1, 'user']]);
  assert.equal(data.moves[K.growth].stageEffect!.stat, 'atk');
  assert.deepEqual(data.moves[K.tickle].stageList!.map(e => e.stat), ['atk', 'def']);
  assert.deepEqual(data.moves[K.memento].fx, { selfKo: true }); assert.equal(data.moves[K.memento].stageList!.length, 2);
  assert.deepEqual(data.moves[K.acupressure].fx, { random: { stages: 2, count: 1, target: 'user' } });
  assert.deepEqual(data.moves[K.bellydrum].fx, { ops: [{ op: 'set', stat: 'atk', stage: 6, cost: [1, 2] }] });
  assert.deepEqual(data.moves[K.healbell].fx, { cure: { status: 'any', target: 'allies' } });
  assert.deepEqual(data.moves[K.refresh].fx, { cure: { status: [3, 4, 5, 1], target: 'self' } });
  assert.deepEqual(data.moves[K.rest].fx, { heal: [1, 1], selfAilment: { status: 2, turns: 2, cureFirst: true } });
  assert.deepEqual(data.moves[K.healpulse].fx, { healShape: { fraction: [1, 2], self: false } });
  assert.deepEqual(data.moves[K.wish].fx, { regen: { fraction: [1, 2], turns: 1, delay: 1, target: 'self' } });
  assert.deepEqual(data.moves[K.seismic].fx, { fixed: { mode: 'level' } });
  assert.deepEqual(data.moves[K.hex].fx, { powerBy: { by: 'target_status', status: 'any', mult: 2 } });
  assert.deepEqual(data.moves[K.perishsong].fx, { perish: { turns: 2 } });
  assert.deepEqual(data.moves[K.yawn].fx, { yawn: { turns: 1 } });
  assert.equal(data.moves[K.junk].fx, undefined);
});

test('multi-stat: one use changes every listed stat; the enemy list rolls accuracy once', () => {
  let r = step(lv([u0('growth'), foe()]), south, R0);
  assert.deepEqual(kinds(r.events, 'statChange').map(e => [e.stat, e.stage]), [['atk', 1], ['spa', 1]]);
  assert.deepEqual(at(r.state, 0).stg, { atk: 1, spa: 1 });
  r = step(lv([u0('tickle'), foe()]), south, R0);
  assert.deepEqual(at(r.state, 1).stg, { atk: -1, def: -1 }); assert.equal(kinds(r.events, 'statMissed').length, 0);
  r = step(lv([u0('tickle'), foe()]), south, { rng: { name: 'c', init: () => [0], step: () => 0xffffffff } });
  assert.equal(kinds(r.events, 'statMissed').length, 1); assert.equal(at(r.state, 1).stg, undefined);   // one roll, one miss, nothing changed
});

test('random stat: raises one main stat that is not at +6, seeded; fails when all are capped', () => {
  let r = step(lv([u0('acupressure'), foe()]), south, R0);
  const c = kinds(r.events, 'statChange'); assert.equal(c.length, 1); assert.equal(c[0].applied, 2); assert.equal(c[0].stat, 'atk');   // roll 0 -> first candidate
  const full = lv([u0('acupressure'), foe()]); setStg(full, 0, { atk: 6, def: 6, spa: 6, sdf: 6, spe: 5 });
  r = step(full, south, R0); assert.equal(at(r.state, 0).stg.spe, 6); assert.equal(kinds(r.events, 'statChange')[0].stat, 'spe');   // only candidate
  r = step(r.state, { type: 'endTurn' }, R0);
  const capped = lv([u0('acupressure'), foe()]); setStg(capped, 0, { atk: 6, def: 6, spa: 6, sdf: 6, spe: 6 });
  r = step(capped, south, R0); assert.equal(kinds(r.events, 'moveFailed')[0].reason, 'stat_max');
});

test('stage ops: Haze resets the shape, Belly Drum pays half HP for +6, copy / swap / invert', () => {
  let s = lv([u0('haze'), foe()]); setStg(s, 0, { atk: 2 }); setStg(s, 1, { def: -3, spe: 1 });
  let r = step(s, south, R0);
  assert.deepEqual(at(r.state, 0).stg, {}); assert.deepEqual(at(r.state, 1).stg, {}); assert.equal(kinds(r.events, 'stagesChanged').length, 2);
  s = lv([u0('bellydrum', { hp: 100 }), foe()]);
  r = step(s, south, R0);
  assert.equal(at(r.state, 0).stg.atk, 6); assert.equal(at(r.state, 0).hp, 100 - Math.floor(at(s, 0).maxHp / 2)); assert.equal(kinds(r.events, 'recoil').length, 1);
  s = lv([u0('bellydrum', { hp: 10 }), foe()]); r = step(s, south, R0);   // HP <= half: fails, no cost
  assert.equal(kinds(r.events, 'moveFailed')[0].reason, 'hp_low'); assert.equal(at(r.state, 0).hp, 10);
  s = lv([u0('psychup'), foe()]); setStg(s, 1, { atk: 2, spe: -1 }); r = step(s, south, R0);
  assert.deepEqual(at(r.state, 0).stg, { atk: 2, def: 0, spa: 0, sdf: 0, spe: -1, acc: 0, eva: 0 }); assert.deepEqual(at(r.state, 1).stg, { atk: 2, spe: -1 });
  s = lv([u0('heartswap'), foe()]); setStg(s, 0, { atk: 1 }); setStg(s, 1, { def: 3 }); r = step(s, south, R0);
  assert.equal(at(r.state, 0).stg.def, 3); assert.equal(at(r.state, 0).stg.atk, 0); assert.equal(at(r.state, 1).stg.atk, 1); assert.equal(at(r.state, 1).stg.def, 0);
  s = lv([u0('powerswap'), foe()]); setStg(s, 0, { atk: 1, def: 2 }); setStg(s, 1, { atk: -2, spa: 4 }); r = step(s, south, R0);
  assert.deepEqual([at(r.state, 0).stg.atk, at(r.state, 0).stg.spa, at(r.state, 0).stg.def], [-2, 4, 2]); assert.deepEqual([at(r.state, 1).stg.atk, at(r.state, 1).stg.spa], [1, 0]);
  s = lv([u0('topsy'), foe()]); setStg(s, 1, { atk: 2, def: -1 }); r = step(s, south, R0);
  assert.deepEqual([at(r.state, 1).stg.atk, at(r.state, 1).stg.def], [-2, 1]);
  s = lv([u0('clearsmog'), foe()]); setStg(s, 1, { atk: 2 }); r = step(s, south, R0);   // damaging: damage first, then the reset
  assert.equal(kinds(r.events, 'damaged')[0].damage > 0, true); assert.deepEqual(at(r.state, 1).stg, {});
});

test('cure / Rest / party heal: Heal Bell cures the user and allies in the shape, Refresh only listed statuses, Rest heals fully and sleeps', () => {
  let s = lv([u0('healbell'), ally(), foe(1, 1, 3)]); at(s, 0).status = 3; at(s, 2).status = 5; at(s, 1).status = 5;   // the foe stays burnt
  let r = step(s, south, R0);
  assert.equal(at(r.state, 0).status, 0); assert.equal(at(r.state, 2).status, 0); assert.equal(at(r.state, 1).status, 5);
  assert.deepEqual(kinds(r.events, 'statusCured').map(e => [e.unit, e.reason]), [[0, 'move'], [2, 'move']]);
  s = lv([u0('refresh'), foe()]); at(s, 0).status = 6; r = step(s, south, R0); assert.equal(at(r.state, 0).status, 6);   // confusion is not listed
  s = lv([u0('refresh'), foe()]); at(s, 0).status = 4; r = step(s, south, R0); assert.equal(at(r.state, 0).status, 0);
  s = lv([u0('rest', { hp: 5 }), foe()]); at(s, 0).status = 5; r = step(s, south, R0);
  assert.equal(at(r.state, 0).hp, at(s, 0).maxHp); assert.equal(at(r.state, 0).status, 2); assert.equal(at(r.state, 0).statusCount, 2);
  s = lv([u0('healpulse'), ally(2, { hp: 30 }), foe(1, 1, 3)]); r = step(s, south, R0);
  const want = Math.min(at(s, 2).maxHp - 30, Math.floor(at(s, 2).maxHp / 2));
  assert.equal(kinds(r.events, 'healedBy')[0].amount, want); assert.equal(at(r.state, 2).hp, 30 + want);
});

test('regen: heals at the end of its own phases for N phases; Wish waits one phase', () => {
  let s = lv([u0('aquaring', { hp: 40 }), foe()]); const mx = at(s, 0).maxHp;
  let r = step(s, south, R0); assert.equal(kinds(r.events, 'regenSet').length, 1);
  r = step(r.state, END, R0);
  const t1 = kinds(r.events, 'regenTick'); assert.equal(t1.length, 1); assert.equal(t1[0].amount, Math.max(1, Math.floor(mx / 16))); assert.equal(at(r.state, 0).regen.turns, 2);
  s = lv([u0('wish', { hp: 40 }), foe()]); r = step(s, south, R0); r = step(r.state, END, R0);
  assert.equal(kinds(r.events, 'regenTick').length, 0);   // the phase it was used in: delay 1 skipped
  assert.equal(at(r.state, 0).regen.delay, 0);
});

test('fixed damage: flat, level, fraction of target HP, Endeavor, Final Gambit, Psywave; immunity still applies', () => {
  const dmg = (move: string, e: Partial<UnitSetup> = {}, f: Partial<UnitSetup> = {}) => { const r = step(lv([u0(move, e), foe(1, 1, 2, { hp: 900, ...f })]), south, R0); return { r, d: kinds(r.events, 'damaged')[0].damage }; };
  assert.equal(dmg('dragonrage').d, 40);
  assert.equal(dmg('seismic').d, 50);
  assert.equal(dmg('superfang').d, 450);
  assert.equal(dmg('superfang', {}, { hp: 1 }).d, 1);
  const e = dmg('endeavor', { hp: 30 }); assert.equal(e.d, 900 - 30);
  const e2 = dmg('endeavor', { hp: 30 }, { hp: 20 }); assert.equal(e2.d, 0); assert.equal(kinds(e2.r.events, 'moveFailed')[0].reason, 'not_higher');
  const g = dmg('gambit', { hp: 33 }); assert.equal(g.d, 33); assert.equal(at(g.r.state, 0), undefined); assert.equal(kinds(g.r.events, 'selfKo').length, 1);
  const p = dmg('psywave'); assert.equal(p.d, 25);   // roll 0 -> 50 % of level 50
  assert.equal(dmg('dragonrage', {}, { hp: 20 }).d, 40);
});

test('power_by: status doubles, Stored Power, level (Return / Frustration), weight bands via base-stat total', () => {
  const dmg = (move: string, e: Partial<UnitSetup> = {}, f: Partial<UnitSetup> = {}, pre?: (s: BattleState) => void) => { const s = lv([u0(move, e), foe(1, 1, 2, f)]); if (pre) pre(s); return kinds(step(s, south, R0).events, 'damaged')[0].damage; };
  const base = dmg('hex'), hexed = dmg('hex', {}, {}, s => { at(s, 1).status = 3; });
  assert.ok(hexed > base * 1.8 && hexed <= base * 2.1, `${base} -> ${hexed}`);
  assert.ok(dmg('facade', {}, {}, s => { at(s, 0).status = 3; }) > dmg('facade'));
  assert.ok(dmg('storedpower', {}, {}, s => setStg(s, 0, { atk: 2, spa: 2 })) > dmg('storedpower') * 2);
  const pw = (move: string, level: number, s = lv([u0(move, { level }), foe(1, 1, 2, { species: 4 })])) => powerByPower(s, data.moves[K[move]], at(s, 0), at(s, 1), 20);
  assert.equal(pw('return', 80), 81); assert.equal(pw('return', 1), 1); assert.equal(pw('frustration', 80), 21); assert.equal(pw('frustration', 1), 101);
  const lk = (sp: number) => { const s = lv([u0('lowkick'), foe(1, 1, 2, { species: sp })]); return powerByPower(s, data.moves[K.lowkick], at(s, 0), at(s, 1), 20); };
  assert.equal(lk(0), 80); assert.equal(lk(2), 60);   // base-stat totals 420 and 390 (weight stand-in)
});

test('Gen V Speed-ratio power (Gyro Ball / Electro Ball): a faster target raises Gyro Ball, a faster user raises Electro Ball; both stay in 1..150 / 40..150; Dragon Rage is a fixed 40', () => {
  const pw = (move: string, a: number, d: number) => { const s = lv([u0(move, { species: a }), foe(1, 1, 2, { species: d })]); return powerByPower(s, data.moves[K[move]], at(s, 0), at(s, 1), 20) as number; };
  for (const [a, d] of [[0, 2], [2, 0], [0, 4], [4, 0]]) {
    const g = pw('gyroball', a, d), g2 = pw('gyroball', d, a), e = pw('electroball', a, d), e2 = pw('electroball', d, a);
    assert.ok(g >= 1 && g <= 150 && e >= 40 && e <= 150, `${g} ${e}`);
    assert.ok((g - g2) * (e2 - e) >= 0, 'Gyro Ball and Electro Ball move in opposite directions');
  }
  const r = step(lv([u0('dragonrage'), foe()]), south, R0);
  assert.equal(kinds(r.events, 'damaged')[0].damage, 40);
});

test('self-KO: the user faints after hit or miss; Memento drops the enemy stats then faints', () => {
  let r = step(lv([u0('explosion'), foe()]), south, R0);
  assert.equal(at(r.state, 0), undefined); assert.equal(kinds(r.events, 'selfKo').length, 1); assert.equal(kinds(r.events, 'ko')[0].unit, 0); assert.ok(kinds(r.events, 'damaged')[0].damage > 0);
  r = step(lv([u0('explosion'), foe()]), south, { rng: { name: 'c', init: () => [0], step: () => 0xffffffff } });   // missed: still faints
  assert.equal(at(r.state, 0), undefined);
  r = step(lv([u0('memento'), foe()]), south, R0);
  assert.deepEqual(at(r.state, 1).stg, { atk: -2, spa: -2 }); assert.equal(at(r.state, 0), undefined);
});

test('Perish Song: every unit in the shape and the user count down at their own phase ends and faint at 0', () => {
  let r = step(lv([u0('perishsong'), foe()]), south, R0);
  assert.deepEqual(kinds(r.events, 'perishSet').map(e => [e.unit, e.count]), [[0, 2], [1, 2]]);
  r = step(r.state, END, R0);   // side 0 phase ends: unit 0 counts 2 -> 1
  assert.deepEqual(kinds(r.events, 'perishCount').map(e => [e.unit, e.count]), [[0, 1]]);
  r = step(r.state, END, R0);   // side 1 phase ends: unit 1 counts 2 -> 1
  assert.equal(at(r.state, 1).perish, 1);
  r = step(r.state, END, R0);   // side 0: unit 0 reaches 0 and faints; the battle is over only when a side is gone
  assert.equal(at(r.state, 0), undefined); assert.equal(kinds(r.events, 'ko')[0].unit, 0);
});

test('Yawn: sleep at the end of the target\'s own phase; a status in between cancels it silently', () => {
  let r = step(lv([u0('yawn'), foe()]), south, R0);
  assert.equal(kinds(r.events, 'yawnSet').length, 1); assert.equal(at(r.state, 1).yawn.turns, 1);
  r = step(r.state, END, R0); assert.equal(at(r.state, 1).status, 0);   // side 0's phase end: nothing
  r = step(r.state, END, R0);   // side 1's phase end: it falls asleep
  assert.equal(at(r.state, 1).status, 2); assert.equal(kinds(r.events, 'yawnEnded')[0].asleep, true); assert.equal(at(r.state, 1).yawn, undefined);
  const burnt = lv([u0('yawn'), foe()]); at(burnt, 1).status = 5;
  r = step(burnt, south, R0); assert.equal(kinds(r.events, 'moveFailed')[0].reason, 'already');
});

test('Attract: opposite genders only; the infatuated unit loses its action on a coin flip each phase; ends when the source falls', () => {
  const g = (a: string, b: string) => lv([u0('attract', { gender: a as 'male' }), foe(1, 1, 2, { gender: b as 'male' })]);
  assert.equal(kinds(step(g('male', 'male'), south, R0).events, 'moveFailed')[0].reason, 'immune');
  assert.equal(kinds(step(g('male', 'genderless'), south, R0).events, 'moveFailed')[0].reason, 'immune');
  let r = step(g('male', 'female'), south, R0);
  assert.equal(kinds(r.events, 'attractSet').length, 1); assert.deepEqual(at(r.state, 1).attract, { by: 0, move: K.attract });
  r = step(r.state, END, R0);   // side 1 phase starts: roll 0 -> skipped
  assert.equal(kinds(r.events, 'actionSkipped').find(e => e.unit === 1)!.reason, 'attract');
  const stay = step(g('male', 'female'), south, R0); const rr = step(stay.state, END, { rng: { name: 'c', init: () => [0], step: () => 0xffffffff } });
  assert.equal(kinds(rr.events, 'actionSkipped').length, 0);
});

test('AI battles with the new state are deterministic', () => {
  for (let k = 0; k < 6; k++) {
    const setup = { ...makeSetup(flatMap(8, 8), [u0('perishsong'), { ...u0('yawn'), id: 2, x: 2, y: 1 }, foe(1, 1, 2), foe(3, 2, 2)], { levels: true, turnLimit: 25 }), data };
    assert.equal(hashState(simulateAI(setup, 50 + k).state), hashState(simulateAI(setup, 50 + k).state));
  }
});

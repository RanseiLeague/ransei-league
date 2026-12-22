// LEVEL RULES 9.26 (design choice, not ROM): the Gen V effect kinds of design-only moves: ailment, flinch, recoil, drain, healing, multi-hit, crit, one-hit KO. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, chooseActions, hashState, simulateAI, cloneState, streamOf, defaultRng, setSkillCounter, SE } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';
import { moveLockReason, moveUsable } from '../src/locks.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, category: string, power: number, accuracy: number, extra: object, shape = 1) => ({ id, name: id, type: 'Normal', category, power, accuracy, shape: { kind: 'rom', id: shape }, rom_move: null, ...extra });
const ROWS = [
  row('plain', 'physical', 60, 100, {}),
  row('drainer', 'special', 60, 100, { side_effects: [{ kind: 'drain', fraction: [1, 2] }] }),
  row('recoiler', 'physical', 100, 100, { side_effects: [{ kind: 'recoil', fraction: [1, 3] }] }),
  row('recover', 'status', 0, 0, { effect: { kind: 'heal', fraction: [1, 2], target: 'user' } }, 0),
  row('burner', 'special', 60, 100, { side_effects: [{ kind: 'ailment', status: 'burn', chance: 30, target: 'enemy' }] }),
  row('sleeper', 'status', 0, 60, { effect: { kind: 'ailment', status: 'sleep', chance: 100, target: 'enemy' } }),
  row('biter', 'physical', 60, 100, { side_effects: [{ kind: 'flinch', chance: 30 }] }),
  row('slapper', 'physical', 15, 85, { side_effects: [{ kind: 'multi_hit', min: 2, max: 5 }] }),
  row('twice', 'physical', 30, 90, { side_effects: [{ kind: 'multi_hit', min: 2, max: 2 }] }),
  row('slasher', 'physical', 70, 100, { side_effects: [{ kind: 'crit', stage: 1 }] }),
  row('fissure', 'physical', 0, 30, { effect: { kind: 'ohko' } }),
  row('junk', 'physical', 60, 100, { side_effects: [{ kind: 'recoil', fraction: [0, 3] }, { kind: 'ailment', status: 'nope' }] }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = {}) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true, ...rules }), data }, 5);
const u0 = (extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, ...extra });
const foe = (id = 1, x = 1, y = 2, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, hp: 900, ...extra });   // lots of HP: one hit never KOs
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const rngConst = (u: number) => ({ name: 'c', init: () => [0], step: () => u });
const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
const unitOf = (st: { units: { id: number }[] }, id: number) => st.units.find(x => x.id === id) as any;

test('rows: fxOfRow parses every kind, ignores malformed entries, ROM-free moves have no fx', () => {
  assert.deepEqual(data.moves[K.drainer].fx, { drain: [1, 2] });
  assert.deepEqual(data.moves[K.recoiler].fx, { recoil: [1, 3] });
  assert.deepEqual(data.moves[K.recover].fx, { heal: [1, 2] });
  assert.deepEqual(data.moves[K.burner].fx, { ailments: [{ status: 5, chance: 30 }] });
  assert.deepEqual(data.moves[K.slapper].fx, { hits: { min: 2, max: 5 } });
  assert.deepEqual(data.moves[K.slasher].fx, { crit: 1 }); assert.deepEqual(data.moves[K.fissure].fx, { ohko: true });
  assert.equal(data.moves[K.plain].fx, undefined); assert.equal(data.moves[K.junk].fx, undefined);
});

test('drain heals the user by the fraction of the HP removed (not overkill); recoil hurts it and can KO it; plain moves shift no seed', () => {
  let s = lv([u0({ moves: ['drainer'], hp: 10 }), foe()]);
  let r = step(s, south, { rng: rngConst(0) });
  const dmg = kinds(r.events, 'damaged')[0].damage, d = kinds(r.events, 'drained')[0];
  assert.equal(d.amount, Math.floor(dmg / 2)); assert.equal(unitOf(r.state, 0).hp, 10 + d.amount); assert.equal(d.hp, unitOf(r.state, 0).hp);
  s = lv([u0({ moves: ['drainer'], hp: 10 }), foe(1, 1, 2, { hp: 1 })]);   // target has 1 HP: drain is of the 1 HP actually removed
  r = step(s, south, { rng: rngConst(0) }); assert.equal(kinds(r.events, 'drained')[0].amount, 1 - 0 > 0 ? Math.max(1, Math.floor(1 / 2)) : 0);
  s = lv([u0({ moves: ['recoiler'] }), foe()]);
  r = step(s, south, { rng: rngConst(0xffffffff) });   // a high draw: no base crit
  const rd = kinds(r.events, 'damaged')[0].damage, rc = kinds(r.events, 'recoil')[0];
  assert.equal(rc.amount, Math.floor(rd / 3)); assert.equal(unitOf(r.state, 0).hp, unitOf(s, 0).hp - rc.amount);
  s = lv([u0({ moves: ['recoiler'], hp: 1 }), foe(1, 1, 2, { hp: 900 })]);   // the user dies of its own recoil
  r = step(s, south, { rng: rngConst(0) }); assert.equal(r.state.units.some(u => u.id === 0), false); assert.equal(kinds(r.events, 'ko')[0].unit, 0);
  r = step(lv([u0({ moves: ['plain'] }), foe()]), south, { rng: rngConst(0) });
  for (const k of ['drained', 'recoil', 'healed', 'multiHit', 'ohko', 'statusInflicted', 'flinched']) assert.equal(kinds(r.events, k).length, 0);
});

test('healing move: no target needed, floor(max HP x fraction) capped at the missing HP, amount 0 when full', () => {
  const s = lv([u0({ moves: ['recover'], hp: 5 }), foe(1, 6, 6)]);
  assert.equal(validate(s, south).ok, true);                       // nobody in range: still usable
  const r = step(s, south, { rng: rngConst(0) });
  const h = kinds(r.events, 'healed')[0], mx = unitOf(s, 0).maxHp;
  assert.equal(h.amount, Math.min(Math.floor(mx / 2), mx - 5)); assert.equal(unitOf(r.state, 0).hp, 5 + h.amount);
  const full = step(lv([u0({ moves: ['recover'] }), foe(1, 6, 6)]), south, { rng: rngConst(0) });
  assert.equal(kinds(full.events, 'healed')[0].amount, 0);
  assert.equal(kinds(r.events, 'damaged').length, 0);
});

test('ailments: damaging move rolls the chance per hit enemy; status move needs the accuracy roll; one status at a time; type immunity blocks', () => {
  const wet = { species: 4 };   // species 4 is Water-type (species 1 is Fire: burn immune)
  const s = lv([u0({ moves: ['burner', 'sleeper'] }), foe(1, 1, 2, wet)]);
  let r = step(s, south, { rng: rngConst(0) }); assert.deepEqual(kinds(r.events, 'statusInflicted').map(e => [e.unit, e.status, e.by]), [[1, 5, 0]]); assert.equal(unitOf(r.state, 1).status, 5);
  r = step(s, south, { rng: rngConst(0xffffffff) }); assert.equal(kinds(r.events, 'statusInflicted').length, 0);   // 30 %: a high draw does not inflict
  r = step(s, { ...south, moveSlot: 1 }, { rng: rngConst(0) }); const si = kinds(r.events, 'statusInflicted')[0]; assert.equal(si.status, 2); assert.ok(si.count >= 2 && si.count <= 4);
  r = step(s, { ...south, moveSlot: 1 }, { rng: rngConst(0xffffffff) }); assert.equal(kinds(r.events, 'statMissed').length, 1); assert.equal(unitOf(r.state, 1).status, 0);   // missed (60 %)
  const had = lv([u0({ moves: ['burner'] }), foe(1, 1, 2, { ...wet, status: 3 })]);   // already poisoned: unchanged
  r = step(had, south, { rng: rngConst(0) }); assert.equal(unitOf(r.state, 1).status, 3);
  const fire = lv([u0({ moves: ['burner'] }), foe(1, 1, 2, { species: 1 })]);   // species 1 = type 1 (Fire in the type ids): burn immune
  r = step(fire, south, { rng: rngConst(0) }); assert.equal(unitOf(r.state, 1).status, 0); assert.deepEqual(kinds(r.events, 'statusBlocked').map(e => e.reason), ['type']);
});

test('flinch: the ROM flinch (the target loses its next phase action) on a chance roll after damage', () => {
  const s = lv([u0({ moves: ['biter'] }), foe()]);
  let r = step(s, south, { rng: rngConst(0) }); assert.deepEqual(kinds(r.events, 'flinched').map(e => [e.unit, e.by, e.delayed]), [[1, 0, true]]); assert.equal(unitOf(r.state, 1).flinch, 2);
  r = step(s, south, { rng: rngConst(0xffffffff) }); assert.equal(kinds(r.events, 'flinched').length, 0);
});

test('multi-hit: 2..5 uses 35 / 35 / 15 / 15, fixed counts stay fixed, every hit its own damaged event, stops when the target faints', () => {
  const s = lv([u0({ moves: ['slapper', 'twice'] }), foe()]);
  const hitsFor = (u: number) => { const r = step(s, south, { rng: rngConst(u) }); return [kinds(r.events, 'multiHit')[0], kinds(r.events, 'damaged').length] as const; };
  assert.deepEqual([hitsFor(0)[0].hits, hitsFor(0)[1]], [2, 2]);
  assert.equal(hitsFor(Math.floor(0.4 * 2 ** 32))[0].hits, 3); assert.equal(hitsFor(Math.floor(0.75 * 2 ** 32))[0].hits, 4); assert.equal(hitsFor(0xffffffff)[0].hits, 5);   // note: draws 0.4 etc. also hit the accuracy roll
  const two = step(s, { ...south, moveSlot: 1 }, { rng: rngConst(0) }); assert.deepEqual([kinds(two.events, 'multiHit')[0].hits, kinds(two.events, 'damaged').length], [2, 2]);
  const weak = lv([u0({ moves: ['twice'] }), foe(1, 1, 2, { hp: 1 })]);
  const k = step(weak, south, { rng: rngConst(0) }); assert.equal(kinds(k.events, 'damaged').length, 1); assert.equal(kinds(k.events, 'ko').length, 1);   // fainted on hit 1: no more hits
});

test('crit: every damaging levels hit rolls the Gen V base 1/16 (x2); a crit stage raises it (stage 1 = 1/8); a low draw crits, a high one does not', () => {
  const s = lv([u0({ moves: ['slasher', 'plain'] }), foe()]);
  const at = (slot: number, u: number) => kinds(step(s, { ...south, moveSlot: slot }, { rng: rngConst(u) }).events, 'damaged')[0];
  const f = (x: number) => Math.floor(x * 2 ** 32);
  assert.equal(at(0, 0).crit, true); assert.equal(at(0, 0xffffffff).crit, false);
  assert.equal(at(1, 0).crit, true); assert.equal(at(1, 0xffffffff).crit, false);   // plain: base 1/16
  assert.equal(at(1, f(0.07)).crit, false); assert.equal(at(1, f(0.05)).crit, true);   // plain: 1/16 = 0.0625
  assert.equal(at(0, f(0.1)).crit, true); assert.equal(at(0, f(0.13)).crit, false);   // slasher stage 1: 1/8 = 0.125
  assert.ok(at(0, 0).damage > at(0, 0xffffffff).damage);
});

test('one-hit KO: fails against a higher level (no roll), accuracy 30 + level difference, the target loses all HP', () => {
  const s = lv([u0({ moves: ['fissure'], level: 40 }), foe(1, 1, 2, { level: 50 })]);
  assert.deepEqual(kinds(step(s, south, { rng: rngConst(0) }).events, 'ohko').map(e => e.result), ['failed']);
  const eq = lv([u0({ moves: ['fissure'], level: 50 }), foe()]);                       // equal level: 30 %
  assert.deepEqual(kinds(step(eq, south, { rng: rngConst(0xffffffff) }).events, 'ohko').map(e => e.result), ['missed']);
  const r = step(eq, south, { rng: rngConst(0) });
  assert.deepEqual(kinds(r.events, 'ohko').map(e => e.result), ['ko']); assert.equal(r.state.units.some(u => u.id === 1), false); assert.equal(kinds(r.events, 'ko')[0].unit, 1);
  const hi = lv([u0({ moves: ['fissure'], level: 90 }), foe(1, 1, 2, { level: 50 })]);   // +40 levels: 70 %
  assert.deepEqual(kinds(step(hi, south, { rng: rngConst(Math.floor(0.69 * 2 ** 32)) }).events, 'ohko').map(e => e.result), ['ko']);
  assert.deepEqual(kinds(step(hi, south, { rng: rngConst(Math.floor(0.71 * 2 ** 32)) }).events, 'ohko').map(e => e.result), ['missed']);
});

test('AI: a unit at half HP heals in place; a strong unit uses the one-hit KO on a much lower level; otherwise unchanged; deterministic', () => {
  const rng = () => ({ u32: () => 0 }) as never;
  const hurt = lv([u0({ moves: ['plain', 'recover'], hp: 20 }), foe(1, 1, 3)]);
  const a = chooseActions(hurt, 0, rng());
  assert.deepEqual(a.filter(x => x.type === 'attack').map(x => (x as any).moveSlot), [1]);
  assert.deepEqual(chooseActions(hurt, 0, rng()), a);
  const healthy = lv([u0({ moves: ['plain', 'recover'] }), foe(1, 1, 3)]);
  assert.ok(!chooseActions(healthy, 0, rng()).some(x => x.type === 'attack' && (x as any).moveSlot === 1));
  const strong = lv([u0({ moves: ['fissure'], level: 90 }), foe(1, 1, 2, { level: 40 })]);
  assert.deepEqual(chooseActions(strong, 0, rng()).filter(x => x.type === 'attack').map(x => (x as any).moveSlot), [0]);
  const burn = lv([u0({ moves: ['sleeper'] }), foe(1, 1, 2, { species: 4 })]);
  assert.deepEqual(chooseActions(burn, 0, rng()).filter(x => x.type === 'attack').map(x => (x as any).moveSlot), [0]);
  assert.equal(hashState(hurt), hashState(lv([u0({ moves: ['plain', 'recover'], hp: 20 }), foe(1, 1, 3)])));
});

test('fuzz: AI vs AI with every effect kind on both sides finishes, is reproducible, and never leaves a negative-HP unit', () => {
  const mv = ['drainer', 'recoiler', 'recover', 'burner', 'sleeper', 'biter', 'slapper', 'twice', 'slasher', 'fissure', 'plain'];
  const mkUnits = (k: number): UnitSetup[] => [0, 1, 2, 3].flatMap((i) => [
    { ...unit(i, 0, i % 5, 1 + i, 1), level: 30 + 7 * ((i + k) % 5), moves: [mv[(i + k) % mv.length], mv[(i * 3 + k + 4) % mv.length], 'plain'] },
    { ...unit(10 + i, 1, (i + 2) % 5, 1 + i, 6), level: 30 + 5 * ((i * 2 + k) % 6), moves: [mv[(i + 2 * k) % mv.length], mv[(i + k + 1) % mv.length]] },
  ]);
  for (let k = 0; k < 12; k++) {
    const setup = { ...makeSetup(flatMap(8, 8), mkUnits(k), { levels: true, turnLimit: 25 }), data };
    const a = simulateAI(setup, 100 + k), b = simulateAI(setup, 100 + k);
    assert.equal(hashState(a.state), hashState(b.state));
    assert.ok(a.state.units.every(u => u.hp > 0 && u.hp <= Math.max(u.maxHp, 900)));
  }
});

test('DQ-G10: a ROM move row with Gen V recoil / drain / multi-hit side effects gets MoveDef.fx and the fx runs; Levels skips the ROM recoil-Def (effect 25) channel', () => {
  const base = fixtureData.moves[1];
  const rom = (extra: object) => withDesignMoves({ ...fixtureData, design, moves: fixtureData.moves.map((m, i) => (i === 1 ? { ...m, power: 40, effects: [{ id: 25, chance: 0 }, ...(m.effects ?? [])] } : m)) },
    [{ index: 1, id: 'rom-move', name: base.name, type: 'Normal', category: 'physical', power: 40, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: base.name, gen5: { category: 'physical', type: 'Normal', power: 120, accuracy: 100 }, ...extra }]);
  const d1 = rom({ side_effects: [{ kind: 'recoil', fraction: [1, 3] }] });
  assert.deepEqual(d1.moves[1].fx, { recoil: [1, 3] });
  assert.deepEqual(rom({ side_effects: [{ kind: 'drain', fraction: [1, 2] }] }).moves[1].fx, { drain: [1, 2] });
  assert.deepEqual(rom({ side_effects: [{ kind: 'multi_hit', min: 2, max: 5 }] }).moves[1].fx, { hits: { min: 2, max: 5 } });
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [{ ...u0({ moves: [1 as never] }) }, foe()], { levels: true }), data: d1 }, 5);
  const r = step(s, south, { rng: rngConst(0) });
  const dmg = kinds(r.events, 'damaged')[0].damage, rc = kinds(r.events, 'recoil')[0];
  assert.equal(rc.amount, Math.min(unitOf(s, 0).hp, Math.max(1, Math.floor(dmg / 3))));
  assert.equal(kinds(r.events, 'stageEffect').length, 0);   // no ROM Def-drop channel in Levels
});

// ---- Fake Out (design choice, not ROM; user 2026-11-28): works only on the user's FIRST ATTACK of the battle
const FO_ROWS = [
  row('plain', 'physical', 60, 100, {}),
  row('fakeout', 'physical', 40, 100, { side_effects: [{ kind: 'priority', after_move: 2 }, { kind: 'first_attack' }, { kind: 'flinch', chance: 100 }] }),
  row('growly', 'status', 0, 100, { effect: { kind: 'stat_stage', stat: 'atk', stages: -1, target: 'enemy', chance: 100 } }),
];
const foData: GameData = withDesignMoves({ ...fixtureData, design }, FO_ROWS);
const fo = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data: foData }, 5);
const END_T = { type: 'endTurn' } as const;
test('Fake Out: parsed as priority + first-attack + guaranteed flinch; on the first attack it hits and flinches whatever the roll', () => {
  const k = foData.moveKeys!;
  assert.deepEqual([foData.moves[k.fakeout].fx?.firstAttack, foData.moves[k.fakeout].fx?.flinch, foData.moves[k.fakeout].fx?.priority?.afterMove], [true, 100, 2]);
  const s = fo([u0({ moves: ['fakeout', 'plain'] }), foe()]);
  assert.equal(unitOf(s, 0).attacked, undefined);   // a fresh battle starts clean
  const r = step(s, south, { rng: rngConst(0xffffffff) });
  assert.equal(kinds(r.events, 'moveFailed').length, 0); assert.equal(kinds(r.events, 'damaged').length, 1);
  assert.equal(kinds(r.events, 'flinched').length, 1); assert.equal(unitOf(r.state, 0).attacked, true);
  assert.equal(kinds(r.events, 'afterMoveReady').length, 1);   // still the priority move
});
test('Fake Out: after any damaging attack it fails with a message (not_first), deals nothing, grants no extra move; the flag survives cloning and changes the hash; a status move does not use it up', () => {
  let s = fo([u0({ moves: ['plain', 'fakeout', 'growly'] }), foe(1, 1, 2), foe(2, 6, 6)]);
  const a = step(s, { ...south, moveSlot: 2 }, { rng: rngConst(0) });   // a stat move first: not an attack
  assert.equal(unitOf(a.state, 0).attacked, undefined);
  const h0 = hashState(s);
  s = step(s, { ...south, moveSlot: 0 }, { rng: rngConst(0) }).state;   // plain damaging attack
  assert.equal(unitOf(s, 0).attacked, true); assert.notEqual(hashState(s), h0);
  assert.equal(unitOf(cloneState(s), 0).attacked, true);
  s = step(s, END_T, { rng: rngConst(0) }).state; s = step(s, END_T, { rng: rngConst(0) }).state;   // back to the user's phase
  const hp = unitOf(s, 1).hp, r = step(s, { ...south, moveSlot: 1 }, { rng: rngConst(0) });
  assert.deepEqual(kinds(r.events, 'moveFailed').map((e) => e.reason), ['not_first']);
  assert.equal(kinds(r.events, 'damaged').length, 0); assert.equal(unitOf(r.state, 1).hp, hp); assert.equal(kinds(r.events, 'flinched').length, 0);
  assert.equal(kinds(r.events, 'afterMoveReady').length, 0); assert.equal(unitOf(r.state, 0).hasActed, true);
});
test('Fake Out: the AI never chooses it once its user has attacked, and uses it as the first attack when it is the best (only) move', () => {
  const mk = (attacked: boolean) => { const s = fo([u0({ moves: ['fakeout'] }), foe(1, 1, 2, { hp: 90 })]); if (attacked) unitOf(s, 0).attacked = true; return s; };
  const plan = (s: ReturnType<typeof mk>) => chooseActions(s, 0, streamOf(defaultRng, defaultRng.init(3)));
  const first = plan(mk(false)).filter((a) => a.type === 'attack');
  assert.equal(first.length, 1);
  assert.equal(plan(mk(true)).filter((a) => a.type === 'attack').length, 0);
});

test('base crit: the Warrior Skill "block critical hits" (skill 40, skill 40 under Levels) on the defender cancels it, also at stage 0', () => {
  const saihai = Array.from({ length: 63 }, (_, i) => ({ id: i, name: 'S' + i, effects: [] as { id: number; arg: number }[], turns: 3, area: 0 }));
  saihai[23] = { ...saihai[23], effects: [{ id: SE.BLOCK_CRITS, arg: 0 }] };
  const d2: GameData = { ...data, saihai };
  const mk = (blocked: boolean) => {
    const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves: ['plain'] }), foe()], { levels: true }), data: d2 }, 5);
    if (blocked) setSkillCounter(unitOf(s, 1), 1, 40, 3);
    return kinds(step(s, south, { rng: rngConst(0) }).events, 'damaged')[0];
  };
  assert.equal(mk(false).crit, true); assert.equal(mk(true).crit, false);
});

// ---- Focus Punch (design choice, not ROM; user 2026-12-05): a one-turn attack usable only while the unit has NOT moved this phase (replaces the design charge row)
const FP_ROWS = [
  row('plain', 'physical', 60, 100, {}),
  row('focus', 'physical', 150, 100, { side_effects: [{ kind: 'unmoved_only' }] }),
  row('chargey', 'physical', 90, 100, { side_effects: [{ kind: 'charge' }] }),
];
const fpData: GameData = withDesignMoves({ ...fixtureData, design }, FP_ROWS);
test('Focus Punch: parsed as unmoved-only (no charge); usable at the start of the turn, hits in one turn', () => {
  const k = fpData.moveKeys!;
  assert.equal(fpData.moves[k.focus].fx?.unmovedOnly, true); assert.equal(fpData.moves[k.focus].fx?.charge, undefined);
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves: ['focus', 'plain'] }), foe()], { levels: true }), data: fpData }, 5);
  assert.equal(validate(s, south).ok, true);
  const r = step(s, south, { rng: rngConst(0) });
  assert.equal(kinds(r.events, 'damaged').length, 1); assert.equal(unitOf(r.state, 0).charging, undefined);
});
test('Focus Punch: after the unit has moved it is unusable (validate rejects, moveOptions greys it with reason moved, the AI never picks it); other moves still work', () => {
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves: ['focus', 'plain'] }), foe(1, 1, 2)], { levels: true }), data: fpData }, 5);
  const m = step(s, { type: 'move', unit: 0, to: { x: 0, y: 1 } } as never, { rng: rngConst(0) }).state;
  assert.equal(unitOf(m, 0).hasMoved, true);
  assert.equal(validate(m, { ...south, moveSlot: 0 }).ok, false);
  assert.equal(moveLockReason(m, unitOf(m, 0), fpData.moveKeys!.focus), 'moved');
  assert.equal(moveUsable(m, unitOf(m, 0), fpData.moveKeys!.focus), false);
  assert.equal(moveLockReason(m, unitOf(m, 0), fpData.moveKeys!.plain), null);
  assert.equal(moveLockReason(s, unitOf(s, 0), fpData.moveKeys!.focus), null);   // before moving
});
test('Focus Punch: the charge logic is untouched (a charge move still charges for a turn)', () => {
  const k = fpData.moveKeys!;
  assert.equal(fpData.moves[k.chargey].fx?.unmovedOnly, undefined);
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves: ['chargey'] }), foe()], { levels: true }), data: fpData }, 5);
  const r = step(s, south, { rng: rngConst(0) });
  assert.equal(kinds(r.events, 'damaged').length, 0); assert.ok(unitOf(r.state, 0).charging);
});
test('Focus Punch: the AI never walks and then punches (a foe only reachable after a walk is not attacked with it)', () => {
  const s = newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves: ['focus'] }), foe(1, 0, 3)], { levels: true }), data: fpData }, 5);
  const acts = chooseActions(s, 0, streamOf(defaultRng, defaultRng.init(1))) as any[];
  assert.equal(acts.some((a) => a.type === 'attack'), false);
  const near = newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves: ['focus'] }), foe(1, 0, 1)], { levels: true }), data: fpData }, 5);
  const acts2 = chooseActions(near, 0, streamOf(defaultRng, defaultRng.init(1))) as any[];
  assert.ok(acts2.some((a) => a.type === 'attack') && !acts2.some((a) => a.type === 'move'));
});

// ---- Last Resort (design choice, not ROM; Gen V rule, user 2026-12-05): usable only after every OTHER known move was used this battle; no charge
const LR_ROWS = [
  row('plain', 'physical', 60, 100, {}),
  row('other', 'physical', 50, 100, {}),
  row('lastr', 'physical', 140, 100, { side_effects: [{ kind: 'last_resort' }] }),
];
const lrData: GameData = withDesignMoves({ ...fixtureData, design }, LR_ROWS);
const lrBattle = (moves: string[]) => newBattle({ ...makeSetup(flatMap(8, 8), [u0({ moves }), foe()], { levels: true }), data: lrData }, 5);
test('Last Resort: parsed (no charge); locked with reason last_resort until every other known move has been used, then it hits in one turn', () => {
  const k = lrData.moveKeys!;
  assert.equal(lrData.moves[k.lastr].fx?.lastResort, true); assert.equal(lrData.moves[k.lastr].fx?.charge, undefined);
  let s = lrBattle(['lastr', 'plain', 'other']);
  const lock = () => moveLockReason(s, unitOf(s, 0), k.lastr);
  assert.equal(lock(), 'last_resort'); assert.equal(validate(s, { ...south, moveSlot: 0 }).ok, false); assert.equal(moveUsable(s, unitOf(s, 0), k.lastr), false);
  s = step(s, { ...south, moveSlot: 1 }, { rng: rngConst(0) }).state;   // plain used
  assert.deepEqual(unitOf(s, 0).usedMoves, [k.plain]); assert.equal(lock(), 'last_resort');
  s = step(s, END_T, { rng: rngConst(0) }).state; s = step(s, END_T, { rng: rngConst(0) }).state;   // back to the user's phase
  s = step(s, { ...south, moveSlot: 2 }, { rng: rngConst(0) }).state;   // other used
  s = step(s, END_T, { rng: rngConst(0) }).state; s = step(s, END_T, { rng: rngConst(0) }).state;
  assert.equal(lock(), null);
  const r = step(s, { ...south, moveSlot: 0 }, { rng: rngConst(0) });
  assert.equal(kinds(r.events, 'damaged').length, 1); assert.equal(unitOf(r.state, 0).charging, undefined);
  assert.notEqual(hashState(lrBattle(['lastr', 'plain'])), hashState(step(lrBattle(['lastr', 'plain']), { ...south, moveSlot: 1 }, { rng: rngConst(0) }).state));   // used moves are hashed
});
test('Last Resort: a unit with only Last Resort can never use it; the AI never plans it while locked', () => {
  const s = lrBattle(['lastr']);
  assert.equal(moveLockReason(s, unitOf(s, 0), lrData.moveKeys!.lastr), 'last_resort');
  const acts = chooseActions(lrBattle(['lastr', 'plain']), 0, streamOf(defaultRng, defaultRng.init(1))) as any[];
  for (const a of acts) if (a.type === 'attack') assert.equal(a.moveSlot, 1);
  assert.equal(acts.some((a) => a.type === 'attack'), true);
});

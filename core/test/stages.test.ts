// LEVEL RULES slice T2 (design choice, not ROM): Gen V stat stages, design-only moves, stat-stage move actions, AI use. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  newBattle, step, validate, legalActions, chooseActions, hitChance, streamOf, sfc32, simulateAI, hashState, estimateDamage, buildDamageCtx, explainDamage, levelStatInput, levelStat,
  stageMultiplier, applyStage, changeStage, stageOf, withDesignMoves, resolveLevelsConfig, effectivePower, moveOptions,
} from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, Unit } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit, skirmishSetup } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const ROWS = [
  { id: 'scratch', name: 'Scratch', type: 'Normal', category: 'physical', power: 40, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null },
  { id: 'leer', name: 'Leer', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'def', stages: -1, target: 'enemy', chance: 100 } },
  { id: 'screech', name: 'Screech', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'def', stages: -2, target: 'enemy', chance: 100 } },
  { id: 'fake-tears', name: 'Fake Tears', type: 'Water', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'spd', stages: -2, target: 'enemy', chance: 100 } },
  { id: 'wobble', name: 'Wobble', type: 'Normal', category: 'status', power: 0, accuracy: 40, shape: { kind: 'rom', id: 1 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'atk', stages: -1, target: 'enemy', chance: 100 } },
  { id: 'harden', name: 'Harden', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'def', stages: 1, target: 'user', chance: 100 } },
  { id: 'swords-dance', name: 'Swords Dance', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'atk', stages: 2, target: 'user', chance: 100 } },
  { id: 'amnesia', name: 'Amnesia', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'spd', stages: 2, target: 'user', chance: 100 } },
  { id: 'agility', name: 'Agility', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'spe', stages: 2, target: 'user', chance: 100 } },
  { id: 'sand-attack', name: 'Sand Attack', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'acc', stages: -1, target: 'enemy', chance: 100 } },
  { id: 'double-team', name: 'Double Team', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, effect: { kind: 'stat_stage', stat: 'eva', stages: 1, target: 'user', chance: 100 } },
  { id: 'mud-slap-ish', name: 'Mud Slap', type: 'Normal', category: 'special', power: 20, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, side_effects: [{ kind: 'stat_stage', stat: 'acc', stages: -1, target: 'enemy', chance: 100 }] },
  { id: 'psychic-ish', name: 'Psychic', type: 'Normal', category: 'special', power: 90, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, side_effects: [{ kind: 'stat_stage', stat: 'spd', stages: -1, target: 'enemy', chance: 10 }] },
  { id: 'close-combat-ish', name: 'Close Combat', type: 'Normal', category: 'physical', power: 120, accuracy: 100, shape: { kind: 'rom', id: 1 }, rom_move: null, side_effects: [{ kind: 'stat_stage', stat: 'def', stages: -1, target: 'user', chance: 100 }, { kind: 'stat_stage', stat: 'spd', stages: -1, target: 'user', chance: 100 }] },
  { id: 'rom-wrapper', name: 'Wrapper', type: 'Normal', category: 'physical', power: 30, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: 'Poke' },   // a ROM move: not added
  { id: 'bad-shape', name: 'Bad', type: 'Normal', category: 'physical', power: 30, accuracy: 100, shape: { kind: 'new', id: 'cone' }, rom_move: null },
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = {}, d: GameData = data) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true, ...rules }), data: d }, 5);
const u0 = (extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, ...extra });
const foe = (id = 1, x = 1, y = 2, extra: Partial<UnitSetup> = {}): UnitSetup => ({ ...unit(id, 1, 1, x, y), level: 50, ...extra });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, unknown>[];
const rngConst = (u: number) => ({ name: 'c', init: () => [0], step: () => u });   // every draw returns u

test('stage multipliers: Gen V (2+n)/2 and 2/(2-n), exact floors, caps at -6 / +6 with atLimit', () => {
  assert.deepEqual([-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map(stageMultiplier), [0.25, 2 / 7, 1 / 3, 0.4, 0.5, 2 / 3, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
  assert.equal(applyStage(100, 2), 200); assert.equal(applyStage(100, -2), 50); assert.equal(applyStage(101, -1), 67); assert.equal(applyStage(101, 1), 151); assert.equal(applyStage(77, -6), 19); assert.equal(applyStage(77, 6), 308);
  const u = { stg: undefined } as unknown as Unit;
  assert.equal(stageOf(u, 'atk'), 0);
  let c = changeStage(u, 'atk', 2); assert.deepEqual([c.before, c.after, c.applied, c.atLimit, c.direction], [0, 2, 2, false, 'rose']);
  c = changeStage(u, 'atk', 5); assert.deepEqual([c.after, c.applied, c.atLimit], [6, 4, false]);   // clamped: only 4 of the 5 applied
  c = changeStage(u, 'atk', 1); assert.deepEqual([c.after, c.applied, c.atLimit], [6, 0, true]);    // "won't go any higher"
  c = changeStage(u, 'def', -9); assert.deepEqual([c.after, c.applied, c.direction], [-6, -6, 'fell']);
  c = changeStage(u, 'def', -1); assert.equal(c.atLimit, true);
  assert.equal(stageOf(u, 'atk'), 6); assert.equal(stageOf(u, 'spe'), 0);
});

test('design-only moves become full MoveDefs: ids after the ROM moves, slug keys, resolved shape, Gen V power (no powerScale), class, stat effect; bad rows and ROM wrappers skipped; pure and idempotent', () => {
  const n = fixtureData.moves.length;
  assert.deepEqual(Object.keys(K).sort(), ['agility', 'amnesia', 'close-combat-ish', 'double-team', 'fake-tears', 'harden', 'leer', 'mud-slap-ish', 'psychic-ish', 'sand-attack', 'scratch', 'screech', 'struggle', 'swords-dance', 'wobble']);
  assert.equal(K.scratch, n); assert.equal(data.moves.length, n + 15); assert.equal(fixtureData.moves.length, n);   // input untouched
  const sc = data.moves[K.scratch]; assert.deepEqual([sc.type, sc.power, sc.levelPower, sc.acc, sc.shape, sc.dmgClass, sc.multiStrike], [0, 40, 40, 100, 0, 'physical', true]);
  const lr = data.moves[K.leer]; assert.deepEqual([lr.power, lr.shape, lr.stageEffect, lr.dmgClass], [0, 1, { stat: 'def', stages: -1, target: 'enemy', chance: 100 }, undefined]);
  assert.equal(data.moves[K.amnesia].stageEffect!.stat, 'sdf');                    // the design's `spd` = Special Defense
  assert.equal(data.moves[K['fake-tears']].type, 2);
  assert.equal(withDesignMoves(data, ROWS).moves.length, data.moves.length);        // idempotent
  assert.throws(() => withDesignMoves(data, 'x'));
  const real = '../_out/design/moves.json';
  const f = new URL(real, import.meta.url);
  if (existsSync(f)) {   // the real pack data: 36 early moves = 8 plain attacks + 28 stat moves (7 of them accuracy / evasion, 9.18), plus the 267 9.11 placeholders = plain hits (skipped when the pack is not built)
    const d = withDesignMoves({ ...fixtureData, shapes: Array.from({ length: 30 }, (_, i) => ({ id: i, mask: 1 << 1 })) }, JSON.parse(readFileSync(f, 'utf8')));
    const added = d.moves.slice(fixtureData.moves.length);
    assert.equal(added.length, 36 + 267 + 1);   // + Struggle (9.73) assert.equal(added.filter(m => m.stageEffect).length, 28); assert.equal(added.filter(m => m.power > 0).length, 8 + 267 + 1);
    assert.ok(['acc', 'eva'].every(st => added.some(m => m.stageEffect?.stat === st)));
    assert.ok(['leer', 'screech', 'agility', 'harden'].every(k => d.moveKeys![k] !== undefined));
  }
});

test('9.11 placeholder rows (out-of-pool Gen V moves) are plain damaging design-only moves: own type / class / power / accuracy, no stage effect, single front-cell shape', () => {
  const PH = (id: string, type: string, category: string, power: number, accuracy: number, gen5: string) => ({ id, name: id, type, category, power, accuracy, shape: { kind: 'rom', id: 1 }, shape_from_rom_move: 'Poke', rom_move: null, m1: 'placeholder', placeholder: { gen5_category: gen5, gen5_power: 0, reason: 'x' }, effects: [], drawbacks: [] });
  const d = withDesignMoves(fixtureData, [PH('pursuit', 'Dark', 'physical', 40, 100, 'physical'), PH('detect', 'Fighting', 'physical', 40, 100, 'status'), PH('psyshock-ish', 'Psychic', 'special', 80, 90, 'special')]);
  const k = d.moveKeys!, m = (id: string) => d.moves[k[id]];
  assert.deepEqual([m('pursuit').type, m('pursuit').dmgClass, m('pursuit').power, m('pursuit').levelPower, m('pursuit').acc, m('pursuit').stageEffect], [15, 'physical', 40, 40, 100, undefined]);
  assert.deepEqual([m('detect').type, m('detect').dmgClass, m('detect').power, m('detect').multiStrike, m('detect').shape], [6, 'physical', 40, true, 1]);   // status-only move: flat 40-power physical hit
  assert.deepEqual([m('psyshock-ish').dmgClass, m('psyshock-ish').levelPower, m('psyshock-ish').acc, m('psyshock-ish').rangeId], ['special', 80, 90, 1]);
});

test('the level stat takes the stage: Atk / Def / SpA / SpD / Speed each from their own stage; HP none; stages are per battle (a new battle starts at 0)', () => {
  const s = lv([u0(), foe()]); const a = s.units[0];
  const cfg = resolveLevelsConfig();
  const base = (k: 'atk' | 'def' | 'spa' | 'sdf' | 'spe') => levelStatInput(data, cfg, a, k).base;
  const before = { atk: base('atk'), def: base('def'), spa: base('spa'), sdf: base('sdf'), spe: base('spe') };
  a.stg = { atk: 2, def: -1, spa: 6, sdf: -6, spe: 1 };
  assert.equal(base('atk'), applyStage(before.atk, 2)); assert.equal(base('def'), applyStage(before.def, -1)); assert.equal(base('spa'), applyStage(before.spa, 6));
  assert.equal(base('sdf'), applyStage(before.sdf, -6)); assert.equal(base('spe'), applyStage(before.spe, 1));
  assert.equal(levelStatInput(data, cfg, a, 'hp').base, levelStat('hp', 80, 50, 0));
  assert.ok(lv([u0(), foe()]).units.every(u => u.stg === undefined));             // nothing carries over
});

test('damage uses the stages: attacker Atk / SpA, defender Def / SpD (physical vs special); the other pair is untouched', () => {
  const phys = fixtureData.moves[0], spec = fixtureData.moves[1];   // type 0 physical (Poke), type 1 special (Zap)
  const est = (s: ReturnType<typeof lv>, mv: typeof phys) => estimateDamage(s.units[0], s.units[1], mv, { ...buildDamageCtx(s, s.units[0], s.units[1], mv), flank: 0 });
  const s = lv([u0(), foe(1, 1, 2, { hp: 900 })]);
  const p0 = est(s, phys), z0 = est(s, spec);
  s.units[1].stg = { def: -2 }; assert.ok(est(s, phys) > p0); assert.equal(est(s, spec), z0);
  s.units[1].stg = { sdf: -2 }; assert.equal(est(s, phys), p0); assert.ok(est(s, spec) > z0);
  s.units[1].stg = { def: 2 }; assert.ok(est(s, phys) < p0);
  s.units[1].stg = {}; s.units[0].stg = { atk: 2 }; assert.ok(est(s, phys) > p0); assert.equal(est(s, spec), z0);
  s.units[0].stg = { spa: 2 }; assert.equal(est(s, phys), p0); assert.ok(est(s, spec) > z0);
  // exact: +2 Atk doubles the Atk stat in the trace
  s.units[0].stg = { atk: 2 };
  const tr = explainDamage(s.units[0], s.units[1], phys, buildDamageCtx(s, s.units[0], s.units[1], phys));
  s.units[0].stg = {};
  const tr0 = explainDamage(s.units[0], s.units[1], phys, buildDamageCtx(s, s.units[0], s.units[1], phys));
  assert.equal(tr.atk, applyStage(tr0.atk, 2));
  // Speed stage changes the hit chance (speed difference)
  s.units[0].stg = { spe: 2 };
  assert.ok(explainDamage(s.units[0], s.units[1], phys, buildDamageCtx(s, s.units[0], s.units[1], phys)).hitChance!.spdDiff > tr0.hitChance!.spdDiff);
});

test('self stat move: needs no target, resolves at once, +stage on the user, event for the UI, no damage; at the cap it reports atLimit', () => {
  const s = lv([u0({ moves: ['swords-dance', 0] }), foe(1, 6, 6)]);
  const act = { type: 'attack', unit: 0, dir: 0, moveSlot: 0 } as const;
  assert.equal(validate(s, act).ok, true);                                       // no enemy anywhere near: still legal
  assert.ok(legalActions(s).some(a => a.type === 'attack' && a.moveSlot === 0));
  const r = step(s, act);
  const sc = kinds(r.events, 'statChange');
  assert.equal(sc.length, 1);
  assert.deepEqual({ ...sc[0] }, { type: 'statChange', unit: 0, by: 0, move: K['swords-dance'], stat: 'atk', stages: 2, applied: 2, direction: 'rose', atLimit: false, stage: 2 });
  assert.equal(kinds(r.events, 'damaged').length, 0);
  assert.equal(r.state.units[0].stg!.atk, 2); assert.equal(r.state.units[0].hasActed, true);
  assert.equal(r.state.units[1].hp, s.units[1].hp);
  let st = r.state; const events: BattleEvent[] = [];
  for (let i = 0; i < 2; i++) { st = { ...st, units: st.units.map(u => ({ ...u, hasActed: false, hasMoved: false })) }; const rr = step(st, act); st = rr.state; events.push(...rr.events); }
  const last = kinds(events, 'statChange');
  assert.deepEqual([last[0].applied, last[0].stage, last[0].atLimit], [2, 4, false]);
  assert.deepEqual([last[1].applied, last[1].stage, last[1].atLimit], [2, 6, false]);
  st = { ...st, units: st.units.map(u => ({ ...u, hasActed: false, hasMoved: false })) };
  const capped = kinds(step(st, act).events, 'statChange')[0];
  assert.deepEqual([capped.applied, capped.stage, capped.atLimit], [0, 6, true]);
  assert.deepEqual(moveOptions(s, 0, resolveLevelsConfig())[0].category, 'status');
});

test('enemy stat move: single target in the move shape (validate), only enemies change, accuracy roll can miss, stage -N on the target', () => {
  const s = lv([u0({ moves: ['leer', 'wobble'] }), { ...unit(2, 0, 2, 2, 2), level: 50 }, foe(1, 1, 2)]);   // ally at (2,2) beside the foe at (1,2)
  const south = { type: 'attack', unit: 0, dir: 2, moveSlot: 0 } as const;
  assert.equal(validate(s, south).ok, true);
  assert.equal(validate(lv([u0({ moves: ['leer'] }), foe(1, 6, 6)]), { type: 'attack', unit: 0, dir: 2, moveSlot: 0 }).ok, false);   // nobody in the shape: no_target
  const hit = step(s, south, { rng: rngConst(0) });
  const sc = kinds(hit.events, 'statChange');
  assert.deepEqual(sc.map(e => [e.unit, e.by, e.stat, e.stages, e.direction, e.stage]), [[1, 0, 'def', -1, 'fell', -1]]);
  assert.equal(kinds(hit.events, 'damaged').length, 0);
  assert.equal(hit.state.units.find(u => u.id === 1)!.stg!.def, -1); assert.equal(hit.state.units.find(u => u.id === 2)!.stg, undefined);   // the ally in range is not touched
  // accuracy: wobble is 40 %, a high draw misses and emits statMissed, nothing changes
  const miss = step(s, { ...south, moveSlot: 1 }, { rng: rngConst(0xffffffff) });
  assert.equal(kinds(miss.events, 'statChange').length, 0);
  assert.deepEqual(kinds(miss.events, 'statMissed').map(e => [e.unit, e.target]), [[0, 1]]);
  assert.equal(miss.state.units.find(u => u.id === 1)!.stg, undefined);
  const hit2 = step(s, { ...south, moveSlot: 1 }, { rng: rngConst(0) });
  assert.equal(kinds(hit2.events, 'statChange').length, 1);
  // a two-stage debuff caps at -6 over repeated uses
  let st = hit.state;
  for (let i = 0; i < 8; i++) { st = { ...st, units: st.units.map(u => ({ ...u, hasActed: false, hasMoved: false })) }; st = step(st, south, { rng: rngConst(0) }).state; }
  assert.equal(st.units.find(u => u.id === 1)!.stg!.def, -6);
});

test('Treecko-style kit (Pound / Leer / Absorb as ROM ids and a slug): all selectable; Leer then the attack hits harder; the stat move deals no damage', () => {
  const kit = [0, 'leer', 1];   // ROM ids 0 and 1 stand for Pound / Absorb in the fixture
  const s = lv([u0({ moves: kit }), foe(1, 1, 2, { hp: 900 })]);
  assert.deepEqual(s.units[0].moves, [0, K.leer, 1, null]);
  const slots = new Set(legalActions(s).filter(a => a.type === 'attack').map(a => (a as { moveSlot: number }).moveSlot));
  assert.deepEqual([...slots].sort(), [0, 1, 2]);
  const dmg = (st: typeof s, slot: number) => kinds(step(st, { type: 'attack', unit: 0, dir: 2, moveSlot: slot }, { rng: rngConst(0) }).events, 'damaged')[0]?.damage as number;
  const plain = dmg(s, 0);
  const afterLeer = step(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 1 }, { rng: rngConst(0) }).state;
  const fresh = { ...afterLeer, units: afterLeer.units.map(u => ({ ...u, hasActed: false, hasMoved: false })) };
  assert.ok(dmg(fresh, 0) > plain, `${dmg(fresh, 0)} vs ${plain}`);
  assert.equal(afterLeer.units.find(u => u.id === 1)!.hp, 900);
});

test('AI: buffs when nothing can be attacked and the enemy is closing in (stage < +2); attacks instead when a target is in reach; stops at +2', () => {
  const far = lv([u0({ moves: ['swords-dance', 0] }), foe(1, 6, 6)]);                       // distance 10: too far, advance
  assert.equal(chooseActions(far, 0, { u32: () => 1 }).some(a => a.type === 'attack' && a.moveSlot === 0), false);
  const mid = lv([u0({ moves: ['swords-dance', 0] }), foe(1, 5, 5)]);                        // distance 8: about to engage, no attack possible
  const a = chooseActions(mid, 0, { u32: () => 1 }).find(x => x.type === 'attack') as { moveSlot: number } | undefined;
  assert.ok(a && a.moveSlot === 0, JSON.stringify(chooseActions(mid, 0, { u32: () => 1 })));
  mid.units[0].stg = { atk: 2 };
  assert.equal(chooseActions(mid, 0, { u32: () => 1 }).some(x => x.type === 'attack'), false);   // capped at +2 by the heuristic
  const near = lv([u0({ moves: ['swords-dance', 0] }), foe(1, 1, 2, { hp: 900 })]);
  const na = chooseActions(near, 0, { u32: () => 1 }).find(x => x.type === 'attack') as { moveSlot: number };
  assert.equal(na.moveSlot, 1);                                                              // a real attack beats the buff
  // an unhelpful stat (SpA with only physical attacks) is not used
  const odd = lv([u0({ moves: [K.amnesia, 0] }), foe(1, 5, 5)]);
  assert.ok(chooseActions(odd, 0, { u32: () => 1 }).some(x => x.type === 'attack' && x.moveSlot === 0));   // SpD buff is useful for anyone
  const spa = lv([u0({ moves: ['nasty', 0] }), foe(1, 5, 5)]);
  assert.equal(chooseActions(spa, 0, { u32: () => 1 }).some(x => x.type === 'attack' && x.moveSlot === 0), false);
});

test('AI: a unit with only a debuff move walks into range and uses it on the toughest foe; never below -2; never when a kill is available', () => {
  const s = lv([u0({ moves: ['leer'] }), foe(1, 3, 1), foe(3, 3, 3, { hp: 900 })]);
  const acts = chooseActions(s, 0, { u32: () => 1 });
  const at = acts.find(x => x.type === 'attack') as { moveSlot: number; dir: number } | undefined;
  assert.ok(at && at.moveSlot === 0);
  const walls = lv([u0({ moves: ['leer'] }), foe(1, 3, 1)]);
  walls.units[1].stg = { def: -2 };
  assert.equal(chooseActions(walls, 0, { u32: () => 1 }).some(x => x.type === 'attack'), false);
  // a kill is available with the damaging move: attack, not debuff
  const kill = lv([u0({ moves: ['leer', 0] }), foe(1, 1, 2, { hp: 1 })]);
  const ka = chooseActions(kill, 0, { u32: () => 1 }).find(x => x.type === 'attack') as { moveSlot: number };
  assert.equal(ka.moveSlot, 1);
  // a weak attack against the toughest foe at stage 0 with a Def debuff (physical user): the debuff comes first
  const weak = lv([u0({ moves: ['screech', 0] }), foe(1, 1, 2, { hp: 900 })]);
  const wa = chooseActions(weak, 0, { u32: () => 1 }).find(x => x.type === 'attack') as { moveSlot: number };
  assert.equal(wa.moveSlot, 0);
  weak.units[1].stg = { def: -2 };
  assert.equal((chooseActions(weak, 0, { u32: () => 1 }).find(x => x.type === 'attack') as { moveSlot: number }).moveSlot, 1);
  // determinism: a whole AI battle with stat moves replays identically, every action legal
  const setup = { ...makeSetup(flatMap(8, 8), [u0({ moves: ['swords-dance', 'leer', 0] }), { ...unit(2, 0, 2, 2, 1), level: 40, moves: ['harden', 2] }, foe(1, 6, 6, { moves: ['screech', 1] }), foe(3, 6, 5)], { levels: true }), data };
  const r1 = simulateAI(setup, 21), r2 = simulateAI(setup, 21);
  assert.equal(hashState(r1.state), hashState(r2.state)); assert.equal(JSON.stringify(r1.actions), JSON.stringify(r2.actions));
  let b = newBattle(setup, 21); for (const a of r1.actions) { assert.equal(validate(b, a).ok, true); b = step(b, a).state; }
  assert.ok(r1.actions.some(a => a.type === 'attack' && fixtureStatSlot(setup, a)));
});
function fixtureStatSlot(setup: ReturnType<typeof makeSetup> & { data: GameData }, a: { unit: number; moveSlot?: number }): boolean {
  const u = setup.units.find(x => x.id === a.unit)!; const key = u.moves?.[a.moveSlot ?? 0];
  const id = typeof key === 'string' ? setup.data.moveKeys![key] : key;
  return id !== undefined && id !== null && !!setup.data.moves[id as number].stageEffect;
}

test('flag off: stat-stage moves do nothing, no stg on units, AI battles identical to before (golden)', () => {
  const off = newBattle({ ...makeSetup(flatMap(8, 8), [unit(0, 0, 0, 1, 1), unit(1, 1, 1, 1, 2)]), data }, 1);
  assert.ok(off.units.every(u => u.stg === undefined && u.moves === undefined));
  const o = [1, 2, 3, 9].map(seed => { const r = simulateAI(skirmishSetup(), seed); return hashState(r.state) + ':' + r.actions.length + ':' + JSON.stringify(r.actions).length; });
  assert.equal(o.join('|'), 'f0e06d33e4e21eb5:27:901|44f4a85011e96bce:28:935|39f3a5a076f83593:20:680|a8a30a82d021f540:21:724');
});

test('levels: a move with no power does no damage (the Gen V base would still add 2), calcDamage returns 0 for it', () => {
  const s = lv([u0(), foe()]);
  const leer = data.moves[K.leer];
  assert.equal(estimateDamage(s.units[0], s.units[1], leer, buildDamageCtx(s, s.units[0], s.units[1], leer)), 0);
});

test('ACCURACY / EVASION moves (9.18): Sand Attack lowers the target accuracy stage, Double Team raises the user evasion stage; both feed the hit chance (-1 = 75 on a 100 % move); events carry stat acc / eva; the AI treats them like other buffs / debuffs', () => {
  const same = (m0: string, m1: string) => lv([u0({ moves: [m0, 0] }), { ...unit(1, 1, 0, 2, 1), level: 50, moves: [m1, 0] }]);   // same species, same level: no Speed difference
  // Sand Attack on an adjacent enemy: the enemy's accuracy stage -1
  const s = same('sand-attack', 'scratch');
  const r = step(s, { type: 'attack', unit: 0, dir: 1, moveSlot: 0 }), sc = kinds(r.events, 'statChange');
  assert.equal(sc.length, 1); assert.equal(sc[0].stat, 'acc'); assert.equal(sc[0].unit, 1); assert.equal(sc[0].stage, -1); assert.equal(sc[0].direction, 'fell');
  assert.equal(r.state.units[1].stg!.acc, -1);
  const scratch = data.moves[K['scratch']], hc = (st: typeof s, a: number, d: number) => hitChance(st.units[a], st.units[d], scratch, buildDamageCtx(st, st.units[a], st.units[d], scratch));
  assert.equal(hc(r.state, 1, 0).acc, 75);                                         // the slowed-down attacker now hits at 75
  assert.equal(hc(r.state, 0, 1).acc, 100);                                        // the user is unaffected
  // Double Team: +1 evasion on the user: the enemy's hit chance against it is 75, the user's own is not changed
  const s2 = same('double-team', 'scratch'), r2 = step(s2, { type: 'attack', unit: 0, dir: 1, moveSlot: 0 }), e2 = kinds(r2.events, 'statChange')[0];
  assert.deepEqual([e2.stat, e2.unit, e2.stage, e2.direction], ['eva', 0, 1, 'rose']);
  assert.equal(hc(r2.state, 1, 0).acc, 75); assert.equal(hc(r2.state, 0, 1).acc, 100);
  // both together: -1 accuracy on the enemy and +1 evasion on me = 60 (combined -2)
  const both = { ...r.state, units: r.state.units.map(u => (u.id === 0 ? { ...u, stg: { eva: 1 } } : u)) } as typeof s;
  assert.equal(hc(both, 1, 0).acc, 60);
  // stages are per battle: a new battle starts clean; the clone does not share the stage object
  assert.equal(lv([u0({ moves: ['sand-attack'] }), foe()]).units[1].stg, undefined);
  // AI: a Double Team-only unit buffs while the enemy closes in (like any user buff), a Sand Attack-only unit debuffs when no attack exists
  const far = lv([u0({ moves: ['double-team'] }), foe(1, 6, 1)]), plan = chooseActions(far, 0, streamOf(sfc32, sfc32.init(3)));
  assert.ok(plan.some(a => a.type === 'attack' && a.moveSlot === 0));
});

test('SECONDARY STAT EFFECTS (9.19): a damaging move with side_effects keeps its damage, applies the stage after `damaged` only when it hit; chance < 100 rolls once per hit enemy, 100 % draws nothing; user entries once per use', () => {
  assert.equal(data.moves[K['psychic-ish']].stageEffect, undefined);   // a damaging move is not a stat move
  assert.equal(data.moves[K['mud-slap-ish']].sideStages![0].stat, 'acc');
  const s = lv([u0({ moves: ['mud-slap-ish', 'psychic-ish', 'close-combat-ish'] }), foe(1, 1, 2, { hp: 900 })]);   // lots of HP: a base crit (draw 0) must not KO the target
  const south = (moveSlot: number) => ({ type: 'attack', unit: 0, dir: 2, moveSlot }) as const;
  const a = step(s, south(0), { rng: rngConst(0xffffffff) });   // 100 %: no chance roll, the hit roll is what decides (a high draw would miss the 100 % hit... accuracy 100 never misses)
  const evs = a.events.map(e => e.type); const di = evs.indexOf('damaged'), si = evs.indexOf('statChange');
  assert.ok(di >= 0 && si > di, 'statChange after damaged');
  assert.deepEqual(kinds(a.events, 'statChange').map(e => [e.unit, e.stat, e.stages]), [[1, 'acc', -1]]);
  assert.equal(a.state.units.find(u => u.id === 1)!.stg!.acc, -1);
  // chance 10: a low draw (0 -> roll 0 < 10) triggers, a high draw does not; the stage is the only difference besides the rng state
  const lo = step(s, south(1), { rng: rngConst(0) }), hi = step(s, south(1), { rng: rngConst(0xffffffff) });
  assert.equal(kinds(lo.events, 'statChange').length, 1); assert.equal(kinds(hi.events, 'statChange').length, 0);
  assert.equal(kinds(lo.events, 'damaged').length, 1); assert.equal(kinds(hi.events, 'damaged').length, 1);
  // user drops (two stats, one roll): on the user, never on the target
  const cc = step(s, south(2), { rng: rngConst(0) });
  assert.deepEqual(kinds(cc.events, 'statChange').map(e => [e.unit, e.stat, e.stages]), [[0, 'def', -1], [0, 'sdf', -1]]);
  assert.ok(kinds(cc.events, 'statChange').every(e => e.unit === 0));   // (the foe may be dead after 120 power)
  // a miss (accuracy stage -6 on the attacker) = no damage, no side effect
  const blind = lv([u0({ moves: ['mud-slap-ish'] }), foe(1, 1, 2)]); blind.units[0].stg = { acc: -6 };
  const m = step(blind, south(0), { rng: rngConst(0xffffffff) });
  assert.equal(kinds(m.events, 'damaged')[0].hit, false); assert.equal(kinds(m.events, 'statChange').length, 0);
  // flag off: nothing
  assert.equal(kinds(step(lv([u0({ moves: ['mud-slap-ish'] }), foe(1, 1, 2)], { levels: false }), { type: 'attack', unit: 0, dir: 2 } as never, { rng: rngConst(0) }).events, 'statChange').length, 0);
});

test('GEN V FOR ROM MOVES (9.22): a ROM row with Gen V facts gets the Gen V type / power (levelPower) / accuracy and its stat-stage side effects; the input is untouched and the call is idempotent; no gen5 = no change', () => {
  const romRow = { index: 0, id: 'poke', name: 'Poke', type: 'Normal', category: 'special', power: 20, accuracy: 100, rom_move: 'Poke', shape: { kind: 'rom', id: 0 },
    gen5: { category: 'special', type: 'Normal', power: 55, accuracy: 95 }, side_effects: [{ kind: 'stat_stage', stat: 'spe', stages: -1, target: 'enemy', chance: 100 }] };
  const d = withDesignMoves(fixtureData, [romRow, { ...romRow, index: 1, id: 'x', gen5: undefined, side_effects: undefined }]);
  assert.equal(d.moves.length, fixtureData.moves.length + 1);   // + Struggle (9.73)
  const m = d.moves[0], base = fixtureData.moves[0];
  assert.deepEqual([m.levelPower, m.acc, m.sideStages], [fixtureData.moves[0].power > 0 ? 55 : undefined, 95, fixtureData.moves[0].power > 0 ? [{ stat: 'spe', stages: -1, target: 'enemy', chance: 100 }] : undefined]);
  assert.equal(base.levelPower, undefined);   // input untouched
  assert.deepEqual(d.moves[1], fixtureData.moves[1]);
  assert.deepEqual(withDesignMoves(d, [romRow]).moves[0], m);
  // Ember rule: the effective power in Levels mode is the Gen V power (not the Conquest-scale ROM power, not ROM x powerScale) for any ROM move that has one
  if (base.power > 0) assert.equal(effectivePower(resolveLevelsConfig(undefined), m), 55);
});

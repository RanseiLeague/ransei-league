// LEVELS warrior skills as Gen V stages (design choice, NOT ROM): an Atk skill is +n Atk AND +n SpA, a Def skill +n Def AND +n SpD, on Unit.stg. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BattleEvent, BattleState, GameData, SaihaiDef, Setup, Unit, UnitSetup } from '../src/index.ts';
import { newBattle, step, cloneState, hashState, changeStage, stageOf, SE, skillCounter, levelStatInput, unitChannels, resolveLevelsConfig } from '../src/index.ts';
import { fixtureData, flatMap, baseRules } from './fixture.ts';

const sk = (id: number, effects: [number, number][], turns: number, area: number): SaihaiDef => ({ id, name: 'Invented ' + id, effects: effects.map(([e, arg]) => ({ id: e, arg })), turns, area });
const saihai: SaihaiDef[] = Array.from({ length: 63 }, (_, i) => sk(i, [[SE.ATK, 1]], 3, 0));
saihai[1] = sk(1, [[SE.ATK, 1]], 2, 0);
saihai[2] = sk(2, [[SE.DEF, 1]], 2, 0);
saihai[3] = sk(3, [[SE.DEF_DOWN, 2]], 2, 0);
saihai[4] = sk(4, [[SE.ATK, 1], [SE.DEF, 1], [SE.SPD, 1]], 2, 0);
saihai[5] = sk(5, [[SE.ATK, 5]], 2, 0);
saihai[6] = sk(6, [[SE.ATK, 1]], 2, 2);    // all allies
const warlords = Array.from({ length: 64 }, (_, i) => ({ id: i, name: 'Lord ' + i, skill: i < 63 ? i : -1 }));
const design = Object.fromEntries([0, 1, 2, 3, 4].map((i) => [i, { index: i, base: { hp: 80, atk: 100, spa: 100, def: 70, sdf: 70, spe: 60 } }]));
const data: GameData = { ...fixtureData, warlords, saihai, design };
const U = (id: number, side: number, x: number, y: number, warlord = 63, extra: Partial<UnitSetup> = {}): UnitSetup => ({ id, side, species: 0, warlord, x, y, ...extra });
const mk = (units: UnitSetup[], levels: boolean): BattleState => newBattle({ data, map: flatMap(8, 8), rules: { ...baseRules, ...(levels ? { levels: true } : {}) }, units } as Setup, 1);
const get = (s: BattleState, id: number): Unit => s.units.find((u) => u.id === id) as Unit;
const run = (s: BattleState, ...acts: Parameters<typeof step>[1][]): { s: BattleState; ev: BattleEvent[] } => {
  const ev: BattleEvent[] = [];
  for (const a of acts) { const r = step(s, a); s = r.state; ev.push(...r.events); }
  return { s, ev };
};
const SKILL = (unit: number) => ({ type: 'skill', unit }) as const;
const END = { type: 'endTurn' } as const;
const stg = (u: Unit) => [stageOf(u, 'atk'), stageOf(u, 'spa'), stageOf(u, 'def'), stageOf(u, 'sdf')];

test('levels: an Atk skill is +1 Atk AND +1 SpA, shown as statChange events, ROM channel untouched', () => {
  const { s, ev } = run(mk([U(0, 0, 1, 1, 1), U(1, 1, 6, 6)], true), SKILL(0));
  assert.deepEqual(stg(get(s, 0)), [1, 1, 0, 0]);
  assert.equal(get(s, 0).stages[0], 4);   // the ROM channel is not used under levels
  const ch = ev.filter((e) => e.type === 'statChange') as Extract<BattleEvent, { type: 'statChange' }>[];
  assert.deepEqual(ch.map((e) => [e.stat, e.applied, e.direction, e.move]), [['atk', 1, 'rose', -1], ['spa', 1, 'rose', -1]]);
});

test('levels: a Def skill is +1 Def AND +1 SpD; Def-down is -n on both', () => {
  let r = run(mk([U(0, 0, 1, 1, 2), U(1, 1, 6, 6)], true), SKILL(0));
  assert.deepEqual(stg(get(r.s, 0)), [0, 0, 1, 1]);
  r = run(mk([U(0, 0, 1, 1, 3), U(1, 1, 6, 6)], true), SKILL(0));
  assert.deepEqual(stg(get(r.s, 0)), [0, 0, -2, -2]);
});

test('levels: Speed effects still use the ROM channel; other stats untouched', () => {
  const { s } = run(mk([U(0, 0, 1, 1, 4), U(1, 1, 6, 6)], true), SKILL(0));
  assert.deepEqual(stg(get(s, 0)), [1, 1, 1, 1]);
  assert.equal(stageOf(get(s, 0), 'spe'), 0);
  assert.equal(unitChannels(s, get(s, 0))[SE.SPD], 1);
  assert.equal(unitChannels(s, get(s, 0))[SE.ATK], 0);
});

test('levels: the skill stacks with a move stage, caps at +6, and the cap swallows only what it must', () => {
  let s = mk([U(0, 0, 1, 1, 5), U(1, 1, 6, 6)], true);
  changeStage(get(s, 0), 'atk', 3);   // a move stage
  ({ s } = run(s, SKILL(0)));         // +5 requested: 3 + 5 -> 6 (3 applied), SpA 0 + 5
  assert.deepEqual(stg(get(s, 0)), [6, 5, 0, 0]);
  assert.deepEqual(get(s, 0).srcStg, { atk: 3, spa: 5 });
});

test('levels: the stages end with the skill, once, and a move stage is kept', () => {
  let s = mk([U(0, 0, 1, 1, 1), U(1, 1, 6, 6)], true);
  ({ s } = run(s, SKILL(0)));
  changeStage(get(s, 0), 'atk', 2); changeStage(get(s, 0), 'spa', -1);
  assert.deepEqual(stg(get(s, 0)), [3, 0, 0, 0]);
  assert.equal(skillCounter(get(s, 0), 0), 2);
  const r = run(s, END, END, END, END);   // two full rounds: the 2-turn skill runs out
  assert.equal(skillCounter(get(r.s, 0), 0), 0);
  assert.deepEqual(stg(get(r.s, 0)), [2, -1, 0, 0]);   // only the skill's +1 is gone
  assert.equal(get(r.s, 0).srcGrant, undefined); assert.equal(get(r.s, 0).srcStg, undefined);
  assert.equal(r.ev.filter((e) => e.type === 'statChange').length, 2);   // one fall per stat, no repeat
});

test('levels: recompute does not apply twice, clones carry the record, no leak into a new battle', () => {
  let s = mk([U(0, 0, 1, 1, 1), U(1, 1, 6, 6)], true);
  ({ s } = run(s, SKILL(0), END, END));   // several recomputes while the skill runs
  assert.deepEqual(stg(get(s, 0)), [1, 1, 0, 0]);
  const c = cloneState(s);
  assert.equal(hashState(c), hashState(s));
  run(c, END); assert.deepEqual(stg(get(s, 0)), [1, 1, 0, 0]);   // the clone is separate
  assert.deepEqual(get(c, 0).srcGrant, { atk: 1, spa: 1 }); assert.notEqual(get(c, 0).srcGrant, get(s, 0).srcGrant);
  assert.deepEqual(stg(get(mk([U(0, 0, 1, 1, 1), U(1, 1, 6, 6)], true), 0)), [0, 0, 0, 0]);
});

test('levels: the stage reaches the damage stat of Atk, SpA, Def and SpD alike', () => {
  const s0 = mk([U(0, 0, 1, 1, 4, { level: 50 }), U(1, 1, 6, 6)], true);
  const before = (['atk', 'spa', 'def', 'sdf'] as const).map((k) => levelStatInput(data, resolveLevelsConfig(s0.rules.levelsConfig), get(s0, 0), k).base);
  const { s } = run(s0, SKILL(0));
  const after = (['atk', 'spa', 'def', 'sdf'] as const).map((k) => levelStatInput(data, resolveLevelsConfig(s.rules.levelsConfig), get(s, 0), k).base);
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(after[i] / before[i] - 1.5) < 0.01, `stat ${i}: ${before[i]} -> ${after[i]}`);   // x1.5 (floor)
});

test('classic: skills keep the ROM 0..8 channels, Unit.stg untouched', () => {
  const { s, ev } = run(mk([U(0, 0, 1, 1, 1), U(1, 1, 6, 6)], false), SKILL(0));
  assert.equal(get(s, 0).stages[0], 5);
  assert.equal(get(s, 0).stg, undefined);
  assert.equal(ev.filter((e) => e.type === 'statChange').length, 0);
});

test('levels: an all-allies skill reaches every ally once', () => {
  const { s } = run(mk([U(0, 0, 1, 1, 6), U(2, 0, 2, 2), U(1, 1, 6, 6)], true), SKILL(0));
  assert.deepEqual(stg(get(s, 0)), [1, 1, 0, 0]); assert.deepEqual(stg(get(s, 2)), [1, 1, 0, 0]);
});

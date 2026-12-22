// MOVE TUTORS + RELEARNER core: pricing by stage x tier, pool weighting (never dead, no repeats), lessons (compatibility, 4-slot replace, forgotten), relearn scope, save round trip. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRun, pickStarter, pickWarrior, openNode, leaveNode, currentNode, parseTutorData, tutorPrice, pickTutorPool, tutorOffer, buyTutorLesson, relearnOffer, relearnRows, buyRelearn, relearnable, resolveMovePrompt, teachTm,
  encodeSave, decodeSave, parseLearnsets, parseEvolutionRules, STAGES } from '../src/index.ts';
import type { RunData, RunLevelsData, RunSpecies, RunWarlord, RunState, SpeciesDesign } from '../src/index.ts';

function fixture(withTutor = true): RunData {
  const species: RunSpecies[] = [];
  for (let l = 0; l < 12; l++) for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90, atk: 90, def: 90, spd: 90, types: [l % 8], catchRate: 100, legend: false, evolvesTo: s < 2 ? [species.length + 1] : [], valid: true });
  const warlords: RunWarlord[] = Array.from({ length: 60 }, (_, w) => ({ id: w, name: 'W' + w, group: w + 2, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map(() => 100) }));
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  const design: Record<number, SpeciesDesign> = {};
  for (const s of species) design[s.id] = { index: s.id, dex: 100 + s.id, base: { hp: 60, atk: 60, spa: 60, def: 60, sdf: 60, spe: 60 } };
  // every species: level-up moves tackle 1, a5 5, a10 10, a15 15, a20 20; form 0 / 1 / 2 share the list except form 2 also has 'late' at 30
  const learnsets = parseLearnsets({ data: species.map(s => ({ dex: 100 + s.id, level: [{ lv: 1, move: 'tackle' }, { lv: 5, move: 'a5' }, { lv: 10, move: 'a10' }, { lv: 15, move: 'a15' }, { lv: 20, move: 'a20' }, ...(s.id % 3 === 2 ? [{ lv: 30, move: 'late' }] : []), ...(s.id % 3 === 0 ? [{ lv: 12, move: 'only0' }] : [])], tm: [] })) });
  const evolutions = parseEvolutionRules({ data: species.filter(s => s.id % 3 < 2).map(s => ({ from: 100 + s.id, to: 101 + s.id, kind: 'level', level: 16 })) });
  const levels: RunLevelsData = { design, learnsets, evolutions, damagingMoves: new Set(['tackle']), tms: [{ slot: 'TM01', hm: false, move: 'tmmove', price: 6000 }] };
  // learners: PA = punch (4 moves) learnable by dex 100..105; PB = beam (4 moves) by dex 110..115; PC only a single learner
  const learners: Record<string, number[]> = {}; const mk = (p: string, dexes: number[]) => { for (const i of [1, 2, 3, 4]) learners[`${p}${i}`] = dexes; };
  mk('pa', [100, 101, 102, 103, 104, 105]); mk('pb', [110, 111, 112, 113, 114, 115]); mk('pc', [120]);
  const pool = (id: string) => ({ id, name: 'Pool ' + id, theme: id, moves: [1, 2, 3, 4].map(i => ({ slug: `${id}${i}`, key: `${id}${i}`, tier: (['utility', 'standard', 'standard', 'signature'] as const)[i - 1] })) });
  const tutor = withTutor ? parseTutorData({ price: { base_early: 1500, base_late: 5000, late_stage: 8, max: 6000, round: 50, tiers: { utility: 0.7, standard: 1.0, signature: 1.2 } }, relearner: { price_flat: 2000 }, min_ready: 4, pools: [pool('pa'), pool('pb'), pool('pc')], learners }) : undefined;
  return { species, warlords, items, levels, ...(tutor ? { tutor } : {}) };
}
const D = fixture();

/** A run standing on its first tutor node (stage >= 1) with `n` units of the given species, all level 20, 4 known moves, plenty of gold. */
function atTutor(seed: number, species: number[], data = D, kind: 'tutor' | 'relearner' = 'tutor'): RunState {
  const r = newRun(data, seed); pickStarter(r, data, 0); pickWarrior(r, data, 0);
  r.army = species.map((sp, i) => ({ uid: i + 1, species: sp, warlord: -1, link: 100, grade: 0, bonus: [15, 15, 15, 15], level: 20, xp: 8000, moves: ['tackle', 'a5', 'a10', 'a15'], happiness: 70 }));
  r.nextUid = 50; r.warriors = [];
  for (let s = 0; s < STAGES; s++) { const i = r.nodes[s].findIndex(n => n.type === kind); if (i >= 0) { r.stage = s; r.node = i; break; } }
  r.money = 100000; return r;
}

test('price: round50(base(stage) x tier) with base 1500 -> 5000 over 8 stages, capped at 6000; a fixed price wins', () => {
  const td = D.tutor!;
  assert.deepEqual([0, 1, 4, 8, 12].map(s => tutorPrice(td, s, 'standard')), [1500, 1950, 3250, 5000, 5000]);
  assert.deepEqual([0, 1, 4, 8, 12].map(s => tutorPrice(td, s, 'utility')), [1050, 1350, 2300, 3500, 3500]);
  assert.deepEqual([0, 1, 4, 8, 12].map(s => tutorPrice(td, s, 'signature')), [1800, 2350, 3900, 6000, 6000]);
  assert.equal(tutorPrice(td, 3, 'signature', 777), 777);
  assert.equal(parseTutorData({ ...JSON.parse('{"price":{"base_early":1,"base_late":2,"late_stage":1,"max":9,"tiers":{"utility":1,"standard":1,"signature":1}},"pools":[]}') }).relearnPrice, 2000);
});

test('pool pick: weighted to what the army can use, never a dead pool, never a repeat, deterministic; nothing usable = no pool', () => {
  const r = atTutor(5, [0, 1]);   // dex 100 / 101 learn only pool pa
  for (let seed = 1; seed < 100; seed++) { const run = atTutor(seed, [0, 1]); assert.equal(pickTutorPool(run, D, currentNode(run))!.id, 'pa'); }
  const both = atTutor(7, [0, 1, 10, 11, 12]); const seen = new Set<string>(); for (let k = 0; k < 60; k++) seen.add(pickTutorPool(both, D, { seed: k * 977 })!.id);
  assert.deepEqual([...seen].sort(), ['pa', 'pb']);   // pc (one learner with < 2 usable moves... it has 4 moves but nobody of the army is dex 120) is never drawn
  assert.deepEqual(pickTutorPool(r, D, { seed: 9 }), pickTutorPool(r, D, { seed: 9 }));
  r.usedPools = ['pa']; assert.equal(pickTutorPool(r, D, { seed: 9 }), null);   // pa used, nothing else usable by this army
  const nobody = atTutor(5, [30, 31]); assert.equal(pickTutorPool(nobody, D, { seed: 1 }), null);
  assert.equal(pickTutorPool(r, fixture(false), { seed: 9 }), null);   // no tutor data
  // opening the node stores the pool and marks it used; reopening (reload) never rerolls
  const run = atTutor(11, [0, 1, 10]); openNode(run, D); assert.equal(run.pending!.kind, 'tutor'); const id = (run.pending as { pool: string }).pool; assert.deepEqual(run.usedPools, [id]); openNode(run, D); assert.deepEqual(run.usedPools, [id]);
  const d2 = fixture(false), run2 = atTutor(11, [0], d2); openNode(run2, d2); assert.deepEqual(run2.pending, { kind: 'tutor', pool: null }); assert.equal(tutorOffer(run2, d2).lessons.length, 0);
});

test('offer: every pool move with its price by stage and per-unit compatibility (can / knows / cannot with the reason, level-up info); affordable follows the gold', () => {
  const run = atTutor(3, [0, 10]); openNode(run, D);
  const o = tutorOffer(run, D); assert.equal(o.mode, 'tutor'); assert.equal(o.stage, run.stage); assert.equal(o.lessons.length, 4);
  assert.deepEqual(o.lessons.map(l => l.price), [1, 2, 3, 4].map(i => tutorPrice(D.tutor!, run.stage, (['utility', 'standard', 'standard', 'signature'] as const)[i - 1])));
  const l0 = o.lessons[0]; assert.deepEqual(l0.units.map(u => [u.uid, u.status]), [[1, 'can'], [2, 'cannot']]); assert.match(l0.units[1].reason!, /no tutor lesson/);
  run.army[0].moves![3] = l0.move; assert.equal(tutorOffer(run, D).lessons[0].units[0].status, 'knows');
  run.money = 100; assert.ok(tutorOffer(run, D).lessons.every(l => !l.affordable));
});

test('buy: pays, teaches into a free slot or replaces a chosen one (the replaced move is remembered), unlimited lessons, never a duplicate, rejects with no change; leaving is free', () => {
  const run = atTutor(3, [0], D); run.army[0].moves = ['tackle', 'a5', null, null]; openNode(run, D);
  const o = tutorOffer(run, D), m = o.lessons.map(l => l.move), money = run.money;
  buyTutorLesson(run, D, 1, m[0]); assert.equal(run.money, money - o.lessons[0].price); assert.deepEqual(run.army[0].moves, ['tackle', 'a5', m[0], null]);
  buyTutorLesson(run, D, 1, m[1]); assert.deepEqual(run.army[0].moves, ['tackle', 'a5', m[0], m[1]]);
  const snap = JSON.stringify(run);
  assert.throws(() => buyTutorLesson(run, D, 1, m[0]), /already knows/); assert.throws(() => buyTutorLesson(run, D, 1, m[2]), /choose the move to replace/);
  assert.throws(() => buyTutorLesson(run, D, 1, m[2], 4), /choose the move to replace/); assert.throws(() => buyTutorLesson(run, D, 9, m[2], 0), /no such unit/); assert.throws(() => buyTutorLesson(run, D, 1, 'zzz', 0), /not in this pool/);
  assert.equal(JSON.stringify(run), snap);
  buyTutorLesson(run, D, 1, m[2], 1); assert.deepEqual(run.army[0].moves, ['tackle', m[2], m[0], m[1]]); assert.deepEqual(run.army[0].forgotten, ['a5']);   // a5 forgotten; relearnable below
  run.money = 10; assert.throws(() => buyTutorLesson(run, D, 1, m[3], 0), /not enough money/); assert.equal(run.money, 10);
  const run2 = atTutor(3, [0, 10], D); openNode(run2, D); const pool = tutorOffer(run2, D).lessons[0].move;
  const other = run2.pending!.kind === 'tutor' && (run2.pending as { pool: string }).pool === 'pa' ? 2 : 1; assert.throws(() => buyTutorLesson(run2, D, other, pool, 0), /cannot learn/);
  const before = run2.money; leaveNode(run2); assert.equal(run2.money, before); assert.equal(run2.pending, null);
  assert.throws(() => buyTutorLesson(run2, D, 1, pool, 0), /no tutor is open/);
});

test('relearner scope: level-up moves only (current species list <= level not held, minus unanswered prompts, plus forgotten line moves), flat price, forgotten stored by the forget flow, TM / tutor moves never', () => {
  const r = atTutor(4, [0], D, 'relearner'); const u = r.army[0]; u.level = 20; u.moves = ['tackle', 'a5', 'a10', 'a15'];
  // lv <= 20 rows of form 0: tackle 1, a5 5, a10 10, only0 12, a15 15, a20 20 ; held: tackle a5 a10 a15 -> only0, a20 (skipped)
  assert.deepEqual(relearnable({ level: 20, moves: u.moves, forgotten: [] }, D.levels!.learnsets[100]).map(x => [x.move, x.source]), [['a20', 'skipped'], ['only0', 'skipped']]);
  u.pendingMoves = [{ move: 'a20', lv: 20 }]; assert.deepEqual(relearnRows(D, u).map(x => x.move), ['only0']);   // the unanswered prompt stays free in the old flow
  assert.equal(resolveMovePrompt(u, 'a20', 0), true); assert.deepEqual(u.moves, ['a20', 'a5', 'a10', 'a15']); assert.deepEqual(u.forgotten, ['tackle']);   // the forget flow stores it
  assert.deepEqual(relearnRows(D, u).map(x => [x.move, x.source, x.price]), [['only0', 'skipped', 2000], ['tackle', 'forgot', 2000]]);
  // a TM / tutor move that is replaced is remembered but NOT offered (it is no level-up move of the line)
  u.moves = ['a20', 'a5', 'a10', 'tmmove']; u.forgotten = ['tmmove2', 'a15']; assert.deepEqual(relearnRows(D, u).map(x => x.move), ['a15', 'only0', 'tackle']);   // the TM move and 'tmmove2' are never offered; a15 is a level-up move it does not hold (offered once)
  u.moves = ['a20', 'a5', 'a10', 'a15']; u.forgotten = ['tmmove2']; assert.deepEqual(relearnRows(D, u).map(x => x.move), ['only0', 'tackle']);
  // after the evolution (form 1) the list follows the current species: only0 is form 0's, so it is gone; forgotten moves of the pre-evolution line stay offered
  u.species = 1; u.forgotten = ['only0']; assert.deepEqual(relearnRows(D, u).map(x => [x.move, x.source]), [['only0', 'forgot'], ['tackle', 'skipped']]);
  u.forgotten = []; assert.deepEqual(relearnRows(D, u).map(x => x.move), ['tackle']);
  // levels above the unit's level are not offered
  u.level = 4; u.moves = [null, null, null, null]; assert.deepEqual(relearnRows(D, u).map(x => x.move), ['tackle']);
});

test('relearner store: open node, flat 2000 per lesson (unlimited), 4-slot replace, forgotten bookkeeping, errors keep state; offers per unit', () => {
  const r = atTutor(4, [0, 10], D, 'relearner'); r.army[0].moves = ['a5', 'a10', 'a15', 'a20']; openNode(r, D); assert.deepEqual(r.pending, { kind: 'relearner' });
  const o = relearnOffer(r, D); assert.equal(o.price, 2000); assert.deepEqual(o.units[0].lessons.map(l => l.move), ['only0', 'tackle']); assert.deepEqual(o.units[1].lessons.map(l => l.move), ['a20']);   // form 1 has no only0
  const m0 = r.money; buyRelearn(r, D, 1, 'tackle', 0); assert.equal(r.money, m0 - 2000); assert.deepEqual(r.army[0].moves, ['tackle', 'a10', 'a15', 'a20']); assert.deepEqual(r.army[0].forgotten, ['a5']);
  buyRelearn(r, D, 1, 'a5', 1); assert.deepEqual(r.army[0].moves, ['tackle', 'a5', 'a15', 'a20']); assert.deepEqual(r.army[0].forgotten, ['a10']); assert.equal(r.money, m0 - 4000);   // a5 is back: no longer forgotten
  const snap = JSON.stringify(r); assert.throws(() => buyRelearn(r, D, 1, 'only0'), /choose the move to replace/); assert.throws(() => buyRelearn(r, D, 1, 'late', 0), /not a relearnable move/); assert.throws(() => buyRelearn(r, D, 7, 'only0', 0), /no such unit/);
  r.money = 1999; assert.throws(() => buyRelearn(r, D, 1, 'only0', 0), /not enough money/); assert.equal(JSON.stringify({ ...r, money: 0 }), JSON.stringify({ ...JSON.parse(snap), money: 0 }));
  assert.throws(() => buyTutorLesson(r, D, 1, 'pa1', 0), /no tutor is open/);
});

test('teachTm replace remembers the forgotten move too; save v4 round trip keeps pending tutor / relearner, usedPools and forgotten; v3 refused', () => {
  const r = atTutor(6, [0, 1, 10], D); openNode(r, D); buyTutorLesson(r, D, 1, tutorOffer(r, D).lessons[0].move, 2);
  r.army[1].moves = ['tackle', 'a5', 'a10', 'a15']; r.items['tm01'] = 1; const lv = D.levels!; (lv.learnsets[101].tm as (string | number)[]).push('tmmove'); teachTm(r, D, 2, 'tm01', 3); assert.deepEqual(r.army[1].forgotten, ['a15']);
  const txt = encodeSave(r, { screen: 'map', savedAt: 1 }), d = decodeSave(txt); assert.ok(d.ok); if (!d.ok) return;
  assert.equal(JSON.stringify(d.save.run), JSON.stringify(r)); assert.equal(d.save.run.pending!.kind, 'tutor'); assert.equal(d.save.run.usedPools!.length, 1); assert.deepEqual(d.save.run.army[0].forgotten, ['a10']);
  const rr = atTutor(4, [0], D, 'relearner'); openNode(rr, D); const t2 = encodeSave(rr, { screen: 'map' }); const d2 = decodeSave(t2); assert.ok(d2.ok); if (d2.ok) assert.deepEqual(d2.save.run.pending, { kind: 'relearner' });
  const v3 = JSON.parse(txt); v3.v = 3; assert.equal((decodeSave(JSON.stringify(v3)) as { message: string }).message, 'save version 3');
  const bad = JSON.parse(txt); bad.run.usedPools = [3]; bad.sum = undefined; assert.equal(decodeSave(JSON.stringify(bad)).ok, false);
});

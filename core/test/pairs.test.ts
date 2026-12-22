// PAIR RULE of the ROM-rules reference run (Rules.levels off: tests / goldens only). Levels runs have no pair rule: see warriors.test.ts (holder model, camps, cap).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRun, pickStarter, pickWarrior, openNode, pickWild, pickReward, pickRecruitWarrior, replacePair, declineRecruit, rewardOptions, runJumpTo, applyEvolution, checkEvolutions, validatePairs,
  usedWarriors, battleRequest, createRival, rivalStarterTier, checkRun, serializeRun, parseRun, simulateAveragePlayer, STAGES, MAX_ARMY } from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, RunState } from '../src/index.ts';

// Invented fixture (no game data). Types 0..7; type t is "super effective" on type t+1 (mod 8).
function fixture(): RunData {
  const species: RunSpecies[] = [];
  const add = (name: string, types: number[], base: number, evo: number[], catchRate = 100, evoT: { to: number; conds: { t: 'link'; q: number }[] }[] = []) =>
    species.push({ id: species.length, name, hp: base, atk: base, def: base, spd: base, types, catchRate, legend: false, evolvesTo: evo, evo: evoT, valid: true });
  for (let l = 0; l < 12; l++) { const id = species.length, t = [l % 8], base = 90 + (l % 4) * 5;
    add('S1_' + l, t, base, [id + 1], 100, [{ to: id + 1, conds: [{ t: 'link', q: 60 }] }]); add('S2_' + l, t, base + 20, [id + 2], 100, [{ to: id + 2, conds: [{ t: 'link', q: 80 }] }]); add('S3_' + l, t, base + 40, []); }
  for (let k = 0; k < 8; k++) add('Wild' + k, [k], 80 + k * 10, [], 255 - k * 30);
  const warlords: RunWarlord[] = [];
  for (let w = 0; w < 40; w++) warlords.push({ id: w, name: 'W' + w, group: w + 2, female: false, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map((_, i) => 60 + ((w * 13 + i * 17) % 41)) });
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  const typeEff = (a: number, d: number[]) => d.some(t => t === (a + 1) % 8) ? 200 : 100;
  return { species, warlords, items, typeEff };
}
const D = fixture();
const started = (seed: number): RunState => { const r = newRun(D, seed); pickStarter(r, D, 0); pickWarrior(r, D, 0); return r; };
const pairsOk = (r: RunState) => validatePairs(r);

test('[ROM rules] validatePairs / checkRun reject a Pokemon without a warrior and a warrior used twice', () => {
  const r = started(3); pairsOk(r); assert.equal(checkRun(JSON.parse(JSON.stringify(r))), null);
  const a = parseRun(serializeRun(r)); a.army[0].warlord = -1; assert.throws(() => validatePairs(a), /without a warrior/); assert.match(checkRun(a)!, /pair rule/);
  const b = runJumpTo(D, 4, { gym: 3 }); b.army[1].warlord = b.army[0].warlord; assert.throws(() => validatePairs(b), /two pairs/); assert.match(checkRun(b)!, /pair rule/);
  const c = parseRun(serializeRun(r)); c.rival!.team.push({ uid: 9, species: 0, warlord: c.army[0].warlord, link: 50, grade: 0, bonus: [0, 0, 0, 0] }); assert.throws(() => validatePairs(c), /two pairs/);
});
test('[ROM rules] rewards never offer a lone warrior; a legacy warrior option throws', () => {
  for (let seed = 1; seed <= 30; seed++) for (const gym of [0, 3, 7]) {
    const r = runJumpTo(D, seed, { gym }); for (const nd of r.nodes[gym]) assert.ok(!rewardOptions(r, D, nd).some(o => (o.kind as string) === 'warrior'));
  }
  const g = [1, 2, 3, 4, 5].find(i => runJumpTo(D, 5, { gym: i }).nodes[i].some(n => n.type === 'event'))!;
  const r = runJumpTo(D, 5, { gym: g }); r.node = r.nodes[g].findIndex(n => n.type === 'event'); openNode(r, D);
  (r.pending as any).options[0] = { kind: 'warrior', warlord: 30, unit: r.army[0].uid, link: 50 };
  assert.throws(() => pickReward(r, D, 0), /never a reward on its own/);
});
test('[ROM rules] a wild pick is followed by the warrior pick; offers exclude every used warrior (army + rival)', () => {
  const r = runJumpTo(D, 8, { gym: 2 }); r.node = r.nodes[2].findIndex(n => n.type === 'wild'); openNode(r, D);
  const n0 = r.army.length; pickWild(r, D, 0);
  const p = r.pending as any; assert.equal(p.kind, 'recruit'); assert.equal(r.army.length, n0, 'nothing joins before the warrior is chosen');
  const used = usedWarriors(r); assert.ok(p.warriors.length >= 1 && p.warriors.length <= 3); for (const w of p.warriors) assert.ok(!used.has(w));
  assert.throws(() => pickRecruitWarrior(r, D, 7)); pickRecruitWarrior(r, D, 0);
  assert.equal(r.army.length, n0 + 1); assert.equal(r.army.at(-1)!.warlord, p.warriors[0]); pairsOk(r);
});
test('[ROM rules] full army: replacePair swaps one whole pair (item refunded), declineRecruit skips; no replace without a pending warrior', () => {
  const mk = () => { const r = runJumpTo(D, 5, { gym: 4, army: Array.from({ length: 6 }, (_, i) => ({ species: i * 3 })) }); r.node = r.nodes[4].findIndex(n => n.type === 'wild'); openNode(r, D); return r; };
  const r = mk(); assert.equal(r.army.length, MAX_ARMY); assert.throws(() => replacePair(r, D, r.army[0].uid));
  pickWild(r, D, 0); assert.throws(() => replacePair(r, D, r.army[0].uid), /no full-army/);
  pickRecruitWarrior(r, D, 0); const w = (r.pending as any).warrior, sp = (r.pending as any).species; assert.equal(r.army.length, MAX_ARMY); assert.throws(() => pickRecruitWarrior(r, D, 1));
  r.army[1].item = 7; const out = r.army[1], before = r.items[7] ?? 0; replacePair(r, D, out.uid);
  assert.equal(r.army.length, MAX_ARMY); assert.ok(!r.army.includes(out)); assert.equal(r.items[7], before + 1);
  assert.deepEqual([r.army.at(-1)!.species, r.army.at(-1)!.warlord], [sp, w]); assert.ok(!r.army.some(u => u.warlord === out.warlord)); assert.equal(r.pending, null); pairsOk(r);
  const s = mk(), ser = serializeRun(s); pickWild(s, D, 1); pickRecruitWarrior(s, D, 0); declineRecruit(s); assert.equal(s.army.length, MAX_ARMY); assert.equal(s.pending, null); assert.deepEqual(s.army, parseRun(ser).army);
});
test('[ROM rules] evolution keeps the pair', () => {
  const r = runJumpTo(D, 3, { gym: 2, army: [{ species: 0, link: 90 }, { species: 3, link: 90 }] }); const ws = r.army.map(u => u.warlord);
  checkEvolutions(r, D, true); assert.ok(r.evolutions!.length > 0);
  for (const e of [...r.evolutions!]) applyEvolution(r, D, e.uid);
  assert.deepEqual(r.army.map(u => u.warlord), ws); assert.notEqual(r.army[0].species, 0); pairsOk(r);
});
test('[ROM rules] the rival is chosen once by type: tier 1 super effective, tier 2 not weak, tier 3 random (seeded)', () => {
  const sp = (t: number, k = 0) => D.species.find(s => s.name === 'S1_' + (t + 8 * k))!.id;   // first stage of type t (S1_0..11: type l % 8)
  const mk = (seed: number, triple: number[]) => ({ seed, start: { triple, starter: triple[0], warriors: [] }, army: [{ warlord: 0 } as any] });
  const P = sp(0);   // type 0: a type-7 species hits it super effectively (7 -> 0); type 0 hits type 1 super effectively
  const T1 = sp(7), N = sp(4), W = sp(1);
  assert.deepEqual([rivalStarterTier(D, T1, P), rivalStarterTier(D, N, P), rivalStarterTier(D, W, P)], [1, 2, 3]);
  for (let seed = 1; seed <= 20; seed++) {
    assert.equal(createRival(mk(seed, [P, T1, W]) as any, D).starter, T1);
    assert.equal(createRival(mk(seed, [P, N, W]) as any, D).starter, N);
    assert.equal(createRival(mk(seed, [P, T1, N]) as any, D).starter, T1);
  }
  const picks = new Set<number>(); for (let seed = 1; seed <= 40; seed++) { const a = createRival(mk(seed, [P, W, sp(1, 1)]) as any, D), b = createRival(mk(seed, [P, W, sp(1, 1)]) as any, D); assert.deepEqual(a, b); picks.add(a.starter); }
  assert.equal(picks.size, 2, 'tier 3: both weak starters come up across seeds');
  const nochart = { ...D, typeEff: undefined }; assert.equal(rivalStarterTier(nochart, W, P), 2);
});
test('[ROM rules] rival Pokemon always come with a warrior no pair of the run uses; the pool never runs dry in a full run', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { run } = simulateAveragePlayer(D, seed); pairsOk(run);
    assert.ok(run.rival!.team.length >= 2); assert.ok(run.rival!.team.every(u => u.warlord >= 0));
    assert.equal(usedWarriors(run).size, run.army.length + run.rival!.team.length);
  }
  const f = runJumpTo(D, 11, { gym: 6, army: Array.from({ length: 6 }, (_, i) => ({ species: i * 3 })) }); f.rival!.team = [];
  for (let i = 0; i < 6; i++) f.rival!.team.push({ uid: i + 1, species: 1, warlord: f.army.length + 20 + i, link: 50, grade: 0, bonus: [0, 0, 0, 0] });
  f.node = f.nodes[6].findIndex(n => n.type === 'wild'); openNode(f, D); pickWild(f, D, 0); assert.ok((f.pending as any).warriors.length >= 1);
});

test('[ROM rules] every enemy Pokemon carries a warrior: all stages and battle kinds, unique inside the battle, never a pair of the player or the rival', () => {
  for (const seed of [1, 2, 3, 4]) for (let stage = 0; stage < STAGES; stage++) {
    const r = runJumpTo(D, seed, { gym: stage, army: Array.from({ length: 1 + (seed + stage) % 6 }, (_, i) => ({ species: i * 3 })) });
    const taken = usedWarriors(r);
    r.nodes[stage].forEach((n, k) => {
      if (!['trainer', 'gym', 'elite', 'champion'].includes(n.type)) return;
      r.node = k; const q = battleRequest(r, D), ws = q.enemy.map(u => u.warlord);
      assert.ok(q.enemy.length >= 1); assert.ok(ws.every(w => w >= 0), `warrior-less enemy: seed ${seed} stage ${stage} node ${k}`);
      assert.equal(new Set(ws).size, ws.length);
      if (n.rival === undefined) assert.ok(ws.every((w, i) => !taken.has(w) || (i === 0 && q.leader === w)), 'enemy uses a player / rival warrior');
      if (q.leader >= 0) assert.equal(q.enemy[0].warlord, q.leader);
    });
  }
});

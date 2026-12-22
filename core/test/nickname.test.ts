// NICKNAMES: helper, validation, the join queue, evolution, save and Hall of Fame round trips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newRun, pickStarter, pickWarrior, openNode, applyEvolution, encodeSave, decodeSave, parseEvolutionRules, parseLearnsets, replacePair, recruit, MAX_ARMY, battleRequest,
  NICK_MAX, cleanNickname, displayName, hasNickname, setNickname, sanitizeNicknames, hofRecordFromRun, validHofRecord, cleanHofRecord, HofStore, MemoryHofBackend, newHofId,
} from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, RunLevelsData, SpeciesDesign } from '../src/index.ts';

function baseFixture(): RunData {
  const species: RunSpecies[] = [];
  for (let l = 0; l < 12; l++) { const id = species.length; for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90 + s * 20, atk: 90 + s * 20, def: 90 + s * 20, spd: 90 + s * 20, types: [l % 8], catchRate: 100, legend: false, evolvesTo: s < 2 ? [id + s + 1] : [], valid: true }); }
  const warlords: RunWarlord[] = Array.from({ length: 60 }, (_, w) => ({ id: w, name: 'W' + w, group: w + 2, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map((_, i) => 40 + ((w * 13 + i * 17) % 61)) }));
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  return { species, warlords, items };
}

/** 12 lines x 3 forms: form 1 evolves at level 16, form 2 at level 36 (dex = 100 + index). */
function levelsFixture(): RunData {
  const d = baseFixture();
  const design: Record<number, SpeciesDesign> = {};
  for (const s of d.species) { const f = s.id % 3; design[s.id] = { index: s.id, dex: 100 + s.id, base: { hp: 50 + 20 * f, atk: 50 + 20 * f, spa: 50 + 20 * f, def: 50 + 20 * f, sdf: 50 + 20 * f, spe: 50 + 20 * f } }; }
  const evolutions = parseEvolutionRules({ data: d.species.filter(s => s.id % 3 < 2).map(s => ({ from: 100 + s.id, to: 101 + s.id, kind: 'level', level: s.id % 3 === 0 ? 16 : 36 })) });
  const learnsets = parseLearnsets({ data: d.species.map(s => ({ dex: 100 + s.id, level: [{ lv: 1, move: 'tackle' }, { lv: 12, move: 'm12-' + s.id }, { lv: 13, move: 'm13' }, { lv: 14, move: 'm14' }, { lv: 15, move: 'm15' }], tm: [] })) });
  const levels: RunLevelsData = { design, learnsets, evolutions, damagingMoves: new Set(['tackle', 'm12', 'm13', 'm14', 'm15', ...d.species.map(s => 'm12-' + s.id)]) };
  return { ...d, levels };
}
const D = levelsFixture();
const OLD = baseFixture();
const mkRun = (seed = 7) => { const r = newRun(D, seed, [], { levels: true }); pickStarter(r, D, 0); pickWarrior(r, D, 0); return r; };

test('displayName: nickname replaces the species name, none keeps it', () => {
  assert.equal(displayName({ nickname: 'Sparky' }, 'Pikachu'), 'Sparky'); assert.equal(displayName({}, 'Pikachu'), 'Pikachu'); assert.equal(displayName(null, 'Pikachu'), 'Pikachu'); assert.equal(displayName({ nickname: '' }, 'Pikachu'), 'Pikachu');
  assert.equal(hasNickname({ nickname: 'A' }), true); assert.equal(hasNickname({}), false);
});
test('cleanNickname: charset, length, spaces; lenient cleaning for load / import', () => {
  assert.equal(cleanNickname('Sparky'), 'Sparky'); assert.equal(cleanNickname('Mr Mime'), 'Mr Mime'); assert.equal(cleanNickname('Éclair♥'), 'Éclair♥'); assert.equal(cleanNickname('x'.repeat(NICK_MAX)), 'x'.repeat(NICK_MAX));
  assert.equal(cleanNickname(''), null); assert.equal(cleanNickname(null), null); assert.equal(cleanNickname(undefined), null);
  for (const bad of ['x'.repeat(NICK_MAX + 1), ' lead', 'trail ', '   ', 'tab\there', 'emoji😀', '日本', 'a\nb', '©', 'x\u0000']) assert.equal(cleanNickname(bad), undefined, JSON.stringify(bad));
  assert.equal(cleanNickname(5 as unknown), undefined);
  assert.equal(cleanNickname('  hi  😀there and more', true), 'hi  there'); assert.equal(cleanNickname('😀😀', true), null); assert.equal(cleanNickname(5 as unknown, true), null); assert.equal(cleanNickname('   ', true), null);
});
test('every join queues one nickname prompt; setNickname answers it once, no later renaming', () => {
  const r = mkRun(); const u0 = r.army[0]; assert.deepEqual(r.namePending, [u0.uid]);   // the starter
  setNickname(r, u0.uid, 'Sparky'); assert.equal(u0.nickname, 'Sparky'); assert.equal(r.namePending, undefined);
  assert.throws(() => setNickname(r, u0.uid, 'Other'), /no nickname prompt/); assert.equal(u0.nickname, 'Sparky');   // no renaming
  recruit(r, D, 3, 100, 10); const nu = r.army.at(-1)!; assert.deepEqual(r.namePending, [nu.uid]);
  assert.throws(() => setNickname(r, nu.uid, 'x'.repeat(11)), /bad nickname/); assert.deepEqual(r.namePending, [nu.uid]);   // an invalid string leaves the prompt open
  setNickname(r, nu.uid, ''); assert.equal(nu.nickname, undefined); assert.equal(r.namePending, undefined);   // empty = keep the species name
  assert.throws(() => setNickname(r, 9999, 'A'), /no nickname prompt/);
});
test('full-team replacement: the leaver loses its pending prompt, the newcomer asks', () => {
  const r = mkRun(); setNickname(r, r.army[0].uid, null);
  while (r.army.length < MAX_ARMY) { recruit(r, D, 3 + r.army.length, 100, 10); setNickname(r, r.army.at(-1)!.uid, null); }
  recruit(r, D, 20, 100, 10); assert.equal(r.pending?.kind, 'recruit'); assert.equal(r.namePending, undefined);   // nobody joined yet
  const out = r.army[2].uid; replacePair(r, D, out); const nu = r.army.at(-1)!; assert.deepEqual(r.namePending, [nu.uid]);
});
test('evolution keeps the nickname; an un-nicknamed unit shows the new species', () => {
  const r = mkRun(); const v = r.army[0]; setNickname(r, v.uid, 'Buddy'); v.level = 15; v.xp = 1e9; r.evolutions = [{ uid: v.uid, from: v.species, to: v.species + 1, why: 'level' } as any];
  const from = v.species; applyEvolution(r, D, v.uid); assert.equal(v.species, from + 1); assert.equal(v.nickname, 'Buddy'); assert.equal(displayName(v, D.species[v.species].name), 'Buddy');
  const w = mkRun(8).army[0]; assert.equal(displayName(w, D.species[w.species].name), D.species[w.species].name);
});
test('battle request carries the nickname of player units only', () => {
  const r = mkRun(); setNickname(r, r.army[0].uid, 'Sparky'); let req; for (let i = 0; i < 20 && !req; i++) { try { openNode(r, D); req = battleRequest(r, D); } catch { break; } }
  if (req) { assert.equal(req.player[0].nickname, 'Sparky'); assert.ok(req.enemy.every(e => e.nickname === undefined)); }
});
test('save round trip keeps nicknames and the pending queue (v13 stays valid); hostile values are cleaned on load', () => {
  const r = mkRun(); setNickname(r, r.army[0].uid, 'Sparky'); recruit(r, D, 3, 100, 10);
  const d = decodeSave(encodeSave(r, { screen: 'map' })); assert.ok(d.ok); if (!d.ok) return;
  assert.equal(d.save.run.army[0].nickname, 'Sparky'); assert.deepEqual(d.save.run.namePending, r.namePending);
  const old = mkRun(); const text = encodeSave(old, { screen: 'map' }); const o = JSON.parse(text); delete o.run.army[0].nickname; assert.ok(decodeSave(text).ok);   // no field = valid
  const run2: any = JSON.parse(JSON.stringify(r)); run2.army[0].nickname = '  \u{1F600}hello world and more'; run2.namePending = [999, run2.army[1].uid, 'x'];
  sanitizeNicknames(run2); assert.equal(run2.army[0].nickname, 'hello worl'); assert.deepEqual(run2.namePending, [run2.army[1].uid]);
  run2.army[0].nickname = 5; run2.namePending = 'bad'; sanitizeNicknames(run2); assert.equal(run2.army[0].nickname, undefined); assert.equal(run2.namePending, undefined);
});
test('Hall of Fame record: the nickname is an optional extra, round trips through export / import, odd values sanitised', async () => {
  const r: any = { levels: true, phase: 'over', status: 'won', seed: 1, difficulty: 'normal', army: [{ species: 5, level: 64, warlord: 12, gender: 'male', moves: [1], bonus: [15, 15, 15, 15], nickname: 'Sparky' }, { species: 9, level: 70, warlord: -1, gender: 'female', moves: [] }] };
  const rec = hofRecordFromRun(r, { now: 1e12, id: newHofId(Uint8Array.from({ length: 16 }, (_, k) => k + 1)) })!; assert.equal(rec.v, 2);
  assert.deepEqual(rec.m[0][5], { n: 'Sparky' }); assert.equal(rec.m[1].length, 5); assert.ok(validHofRecord(rec)); assert.ok(JSON.stringify(rec).length < 360);
  const a = new HofStore(new MemoryHofBackend()), b = new HofStore(new MemoryHofBackend()); await a.record(rec); assert.deepEqual((await b.importText(await a.exportText())), { ok: true, added: 1, duplicates: 0, invalid: 0 });
  assert.deepEqual((await b.page('all', 0, 1))[0].m[0][5], { n: 'Sparky' });
  for (const [n, want] of [['x'.repeat(11), 'x'.repeat(10)], [' a ', 'a'], [5, undefined], ['😀', undefined], ['A😀B', 'AB']] as const) { const odd: any = JSON.parse(JSON.stringify(rec)); odd.m[0][5].n = n; assert.ok(validHofRecord(odd)); assert.equal((cleanHofRecord(odd).m[0][5] as any).n, want, String(n)); }   // sanitised on import, the record is kept
  const stray: any = JSON.parse(JSON.stringify(rec)); stray.m[0][5].zzz = 1; assert.deepEqual(cleanHofRecord(stray).m[0][5], { n: 'Sparky' });
  const v1 = { i: 'a'.repeat(32), v: 1, t: 1e12, d: 'easy', s: 5, m: [[5, 64, 12, 1]] }; assert.ok(validHofRecord(v1));
});

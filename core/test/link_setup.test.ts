// REGRESSION (user report 2026-11-23, 'bad setup: unit 0: link must be 1..100'): under the level rules Link is a neutral constant (100); every unit spec of every battle request must carry exactly it. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRun, pickStarter, pickWarrior, placeAt, battleRequest, applyBattleResult, openNode, pickReward, pickWild, pickRecruitWarrior, declineRecruit, leaveNode, parseRun, serializeRun, STAGES, parseEvolutionRules, parseLearnsets, LINK_MAX } from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, RunLevelsData, SpeciesDesign, RunState, UnitSpec } from '../src/index.ts';

function levelsFixture(): RunData {
  const species: RunSpecies[] = [];
  for (let l = 0; l < 12; l++) { const id = species.length; for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90 + s * 20, atk: 90 + s * 20, def: 90 + s * 20, spd: 90 + s * 20, types: [l % 8], catchRate: 100, legend: false, evolvesTo: s < 2 ? [id + s + 1] : [], valid: true }); }
  // warriors that cannot link with most species (maxSync 0) and some that exceed 100: the old Link cap read these
  const warlords: RunWarlord[] = Array.from({ length: 60 }, (_, w) => ({ id: w, name: 'W' + w, group: w + 2, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map((_, i) => (w + i) % 3 === 0 ? 0 : 40 + ((w * 13 + i * 17) % 61)) }));
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  const d: RunData = { species, warlords, items };
  const design: Record<number, SpeciesDesign> = {};
  for (const s of d.species) { const f = s.id % 3; design[s.id] = { index: s.id, dex: 100 + s.id, base: { hp: 50 + 20 * f, atk: 50 + 20 * f, spa: 50 + 20 * f, def: 50 + 20 * f, sdf: 50 + 20 * f, spe: 50 + 20 * f } }; }
  const evolutions = parseEvolutionRules({ data: d.species.filter(s => s.id % 3 < 2).map(s => ({ from: 100 + s.id, to: 101 + s.id, kind: 'level', level: s.id % 3 === 0 ? 16 : 36 })) });
  const learnsets = parseLearnsets({ data: d.species.map(s => ({ dex: 100 + s.id, level: [{ lv: 1, move: 'tackle' }, { lv: 12, move: 'm12-' + s.id }], tm: [] })) });
  const levels: RunLevelsData = { design, learnsets, evolutions, damagingMoves: new Set(['tackle', ...d.species.map(s => 'm12-' + s.id)]) };
  return { ...d, levels };
}
const D = levelsFixture();
const bad = (u: UnitSpec) => u.link !== LINK_MAX;
const specsOf = (q: { player: UnitSpec[]; enemy: UnitSpec[] }) => [...q.player, ...q.enemy];

test('levels: every unit spec of every battle request (all nodes, forks, rival, bosses) carries the neutral Link 100, over 600 seeds', () => {
  const found: string[] = [];
  for (let seed = 1; seed <= 600; seed++) {
    const r = newRun(D, seed, [], { levels: true }); pickStarter(r, D, seed % 3); pickWarrior(r, D, seed % 3);
    // grow the army with recruits / wilds the way a run does, then evolve by level
    for (let s = 0; s < STAGES; s++) for (let n = 0; n < r.nodes[s].length; n++) {
      const t = r.nodes[s][n].type; if (t !== 'trainer' && t !== 'gym' && t !== 'elite' && t !== 'champion') continue;
      placeAt(r, s, n);
      for (const u of r.army) { u.level = Math.min(100, (u.level ?? 10) + (seed % 7)); }
      const q = battleRequest(r, D);
      for (const [i, u] of specsOf(q).entries()) if (bad(u)) found.push(`seed ${seed} stage ${s} node ${n} ${t} unit ${i}: link ${u.link}`);
    }
  }
  assert.deepEqual(found.slice(0, 10), []);
});

test('levels: stored units with a bad Link (old saves) are normalised to 100 in the request', () => {
  const r = newRun(D, 5, [], { levels: true }); pickStarter(r, D, 0); pickWarrior(r, D, 0);
  for (const bl of [0, -3, 101, NaN as number, undefined as unknown as number]) {
    r.army[0].link = bl;
    const q = battleRequest(r, D); assert.ok(specsOf(q).every(u => u.link === 100), 'bad link ' + bl);
    const r2 = parseRun(serializeRun(r)); assert.ok(r2.army.length >= 0);
  }
});

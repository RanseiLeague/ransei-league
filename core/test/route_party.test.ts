// ROUTE PARTY PREVIEW (design choice, not ROM): the party the route map previews for the current node and every open choice equals the party the battle (or the wild pick) later uses, at every fork of whole runs,
// classic and levels rules, several seeds. Invented fixture data (the same shape as levels_run.test.ts); labs/singleplayer/routeparty.js is the code under test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickGift, takeLegend,
  newRun, runJumpTo, pickStarter, pickWarrior, openNode, battleRequest, applyBattleResult, enemyArmy, checksum, encodeSave, decodeSave, checkRun, applyEvolution, clearLevelUps,
  nodeLevel, levelEnemyCount, partyLevel, minLevels, speciesMinLevel, LEADER_LEVELS, START_LEVEL, recruitLevel, wildOptions, rewardOptions, pickReward, pickWild, pickRecruitWarrior,
  declineRecruit, resolveMovePrompt, xpForLevel, GROWTH, STAGES, currentNode, resolveLevelsConfig, generateNodes, GYMS, bossKind, starterCandidates, drawStarterTriple, streamFrom, koPot, playerTeam, randInt, DYNAMIC, ENEMY_LEVELS, enemyLevelTargets, quantileLevels, armyLevelList, powerOf, enemyBudget, levelForPower, enemyFitsLevel, enemyFormAt, speciesMaxLevel, parseEvolutionRules, parseLearnsets, leaveNode, parseLevelsRun, serializeRun, rollGender, itemEvolutionOptions, useEvolutionItem, unitGender, shopStock, buyItem, sellItem, sellPrice,
  DEFAULT_ROUTE_RULES, chooseNext, runGraph, stageProgress, pickWarriorCamp, warriorRoom, replacePair, MAX_ARMY, validateRouteGraph,
} from '../src/index.ts';
import type { RunState, RunData, RunSpecies, RunWarlord, RunLevelsData, SpeciesDesign } from '../src/index.ts';
import * as core from '../src/index.ts';
import { routeParty } from '../../labs/singleplayer/routeparty.js';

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
const D = levelsFixture(), OLD = baseFixture();

const speciesOfEnemy = (r: RunState, d: RunData): number[] => battleRequest(r, d).enemy.map(u => u.species);
/** Walk a whole run (always winning, first pick of every choice, a random road at every fork); at each fork compare the preview of every open choice with what happens when it is really taken. */
function walk(d: RunData, seed: number, levels: boolean): { forks: number; checked: Record<string, number> } {
  const run = newRun(d, seed, [], { levels }); pickStarter(run, d, 0); pickWarrior(run, d, 0);
  const checked: Record<string, number> = { trainer: 0, rival: 0, wild: 0 }; let forks = 0, guard = 0, pick = seed * 7919 + 1;
  const settle = (): void => {   // resolve whatever is pending, declining recruits and otherwise taking the first option or leaving
    for (let k = 0; k < 8 && run.pending; k++) {
      const p = run.pending, before = JSON.stringify(run.pending);
      for (const f of [() => (p.kind === 'wild' ? pickWild(run, d, 0) : p.kind === 'reward' ? pickReward(run, d, 0) : p.kind === 'recruit' ? declineRecruit(run) : leaveNode(run)), () => leaveNode(run)]) { try { f(); break; } catch { /* try the next way out */ } }
      if (run.pending && JSON.stringify(run.pending) === before) break;
    }
  };
  while (run.phase === 'map' && guard++ < 400) {
    if (run.options?.length) {
      forks++;
      for (const id of run.options) {
        const n = run.nodes[run.stage][id], kind = n.rival !== undefined ? 'rival' : n.type, shown = routeParty(core, d, run, id), fresh = structuredClone(run);
        chooseNext(fresh, id);
        if (kind === 'wild') { openNode(fresh, d); const real = fresh.pending?.kind === 'wild' ? fresh.pending.options.map(o => o.species) : null; assert.deepEqual(shown?.species, real, `wild preview, seed ${seed}, node ${id}`); checked.wild++; }
        else if (kind === 'trainer' || kind === 'rival') { assert.deepEqual(shown?.species, speciesOfEnemy(fresh, d).slice(0, 6), `${kind} preview, seed ${seed}, stage ${run.stage}, node ${id}, levels ${levels}`); assert.equal(shown?.kind, kind); checked[kind]++; }
        else assert.equal(shown, null, `${kind} has no party`);
      }
      pick = (pick * 1103515245 + 12345) >>> 0; chooseNext(run, run.options[pick % run.options.length]);
      continue;
    }
    const cur = run.nodes[run.stage][run.node], t = cur.type;
    if (t === 'trainer' || t === 'gym' || t === 'elite' || t === 'champion') {
      if (t === 'trainer') { assert.deepEqual(routeParty(core, d, run, run.node)?.species, speciesOfEnemy(run, d).slice(0, 6)); checked[cur.rival !== undefined ? 'rival' : 'trainer']++; }   // the node you stand on
      else assert.equal(routeParty(core, d, run, run.node), null);   // bosses keep their own preview
      applyBattleResult(run, d, { won: true, fought: run.army.map(u => u.uid) } as never); settle(); continue;
    }
    openNode(run, d); settle(); if (run.phase === 'map' && !run.options?.length && !run.pending && run.nodes[run.stage][run.node] === cur) leaveNode(run);   // a shop / event with nothing pending: walk on
  }
  return { forks, checked };
}
for (const levels of [false, true]) {
  test(`route party preview equals the battle's party at every fork (${levels ? 'levels' : 'classic'} rules)`, () => {
    const sum: Record<string, number> = { trainer: 0, rival: 0, wild: 0 }; let forks = 0;
    for (const seed of [1, 2, 3, 5, 8, 13]) { const r = walk(levels ? D : OLD, seed, levels); forks += r.forks; for (const k of Object.keys(sum)) sum[k] += r.checked[k]; }
    assert.ok(sum.trainer > 5 && sum.rival > 0 && (levels ? forks >= 20 && sum.wild > 0 : forks === 0), 'forks seen: ' + forks + ' ' + JSON.stringify(sum));   // classic rules have chains only (no fork): there the current node is the only preview
  });
}
test('the preview refuses nodes it cannot know exactly: a node ahead of the open choices, a visited node, a boss, a shop', () => {
  const run = newRun(D, 3, [], { levels: true }); pickStarter(run, D, 0); pickWarrior(run, D, 0);
  const seg = run.nodes[run.stage]; let n = 0;
  seg.forEach((node, id) => { if (id !== run.node && !(run.options ?? []).includes(id)) { assert.equal(routeParty(core, D, run, id), null); n++; } });
  assert.ok(n > 3); assert.equal(routeParty(core, D, run, 999), null);
  assert.equal(routeParty(core, D, { ...run, pending: { kind: 'wild', options: [] } } as never, run.node), null);
});

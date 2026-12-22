// TYPE LEADERS (design choice, not ROM): the per-seed draw (pure, own stream), the roster file, team composition and the boss integration on the REAL built data (skipped when _out is not built).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import * as core from '../src/index.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), have = existsSync(resolve(root, '_out/design/moves.json')) && existsSync(resolve(root, '_out/data/decoded/Pokemon.json'));
const J = (f: string) => JSON.parse(readFileSync(resolve(root, f), 'utf8'));
function load(withLeaders = true): any {
  const evo = readFileSync(resolve(root, '_out/fs/data/Pokemon.dat'));
  const D: any = core.runDataFrom({ Pokemon: J('_out/data/decoded/Pokemon.json'), Warlord: J('_out/data/decoded/Warlord.json'), Item: J('_out/data/decoded/Item.json'), Waza: J('_out/data/decoded/Waza.json') }, Array.from(evo.subarray(0x25c4, 0x25c4 + evo.readUInt32LE(0x25c0))));
  D.levels = { design: core.parseDesignSpecies(J('_out/design/species.json')), learnsets: core.parseLearnsets(J('_out/design/learnsets.json')), evolutions: core.parseEvolutionRules(J('_out/design/evolutions.json')),
    damagingMoves: core.parseDamagingMoves(J('_out/design/moves.json')), tms: core.parseTmShelf(J('_out/design/learnsets.json')) };
  if (withLeaders) D.leaders = core.parseLeaders(J('data/design/leaders.json'));
  return D;
}

test('draw: 8 distinct Gym types + 4 distinct Elite types, none shared, deterministic, every type reaches every slot over many seeds', () => {
  const slot = Array.from({ length: 17 }, () => new Array(12).fill(0));   // Dragon (14) is reserved for the League / Champion: never drawn
  for (let seed = 0; seed < 6000; seed++) {
    const d = core.drawLeaderTypes(seed), all = [...d.gym, ...d.elite];
    assert.equal(d.gym.length, 8); assert.equal(d.elite.length, 4); assert.equal(new Set(all).size, 12, 'distinct, no Gym / Elite overlap');
    assert.ok(all.every(t => Number.isInteger(t) && t >= 0 && t < 17 && t !== 14), 'never Dragon');
    all.forEach((t, i) => slot[t][i]++);
    if (seed < 50) assert.deepEqual(core.drawLeaderTypes(seed), d);
    for (let s = 0; s < 13; s++) assert.equal(core.stageLeaderType(seed, s), s < 8 ? d.gym[s] : s < 12 ? d.elite[s - 8] : null);
  }
  for (let t = 0; t < 17; t++) for (let i = 0; i < 12; i++) if (t === 14) assert.equal(slot[t][i], 0); else assert.ok(slot[t][i] > 6000 / 16 * 0.7 && slot[t][i] < 6000 / 16 * 1.3, `type ${t} in slot ${i}: ${slot[t][i]}`);   // roughly uniform over the 16 non-Dragon types
});

test('draw: Dragon filter keeps every seed whose first 12 draws had no Dragon byte for byte; the others only shift (2000 seeds against the old draw)', () => {
  const old = (seed: number) => { const all = core.shuffle(core.streamFrom(core.mixSeed(seed, 0x1ead3e5)).rng, Array.from({ length: 17 }, (_, i) => i)); return { gym: all.slice(0, 8), elite: all.slice(8, 12), all }; };
  let same = 0, shifted = 0;
  for (let seed = 0; seed < 2000; seed++) {
    const o = old(seed), n = core.drawLeaderTypes(seed);
    if (!o.all.slice(0, 12).includes(14)) { same++; assert.deepEqual(n, { gym: o.gym, elite: o.elite }, 'seed ' + seed + ' unchanged'); }
    else { shifted++; const rest = o.all.filter(t => t !== 14); assert.deepEqual(n, { gym: rest.slice(0, 8), elite: rest.slice(8, 12) }); }
  }
  assert.ok(same > 300 && shifted > 1000, `same ${same}, shifted ${shifted}`);
});

test('draw: own stream - map generation and trainer fights of a seed are identical with and without the roster; golden of the draw', { skip: !have }, () => {
  const A = load(false), B = load(true);
  for (const seed of [3, 41, 1234, 99999]) {
    assert.deepEqual(core.generateNodes(seed), core.generateNodes(seed));
    const ra = core.newRun(A, seed), rb = core.newRun(B, seed);
    assert.equal(JSON.stringify(ra.nodes), JSON.stringify(rb.nodes)); assert.equal(JSON.stringify(ra.start), JSON.stringify(rb.start));
    // a trainer node's enemy army does not depend on the roster
    const node = ra.nodes[1].find(n => n.type === 'trainer')!;
    assert.equal(JSON.stringify(core.enemyArmy(A, ra, 1, node, 2, 2)), JSON.stringify(core.enemyArmy(B, rb, 1, node, 2, 2)));
  }
  assert.equal(core.checksum(JSON.stringify([1, 2, 3, 4, 5, 6, 7].map(s => core.drawLeaderTypes(s)))), 'd93f3fa9dfd6850e');   // golden: a change of the draw reshuffles every run's bosses (bump the save version); moved 2026-11-29 by the Dragon filter (seeds 1..7: those with Dragon in the first 12 shifted; was e6d3abc7664d4551)
});

test('roster file: 17 types, a warlord per type (rank I, one type each); parse rejects broken files', { skip: !have }, () => {
  const D = load(), L = D.leaders as core.LeadersData;
  assert.equal(L.leaders.length, 17); assert.equal(new Set(L.leaders.map(l => l.warlord)).size, 17); assert.ok(!L.leaders.some(l => l.warlord === L.champion));
  for (const l of L.leaders) {
    const w = D.warlords[l.warlord]; assert.ok(w && w.rank === 1 && w.types.includes(l.type), `${core.LEADER_TYPE_NAMES[l.type]}: ${w?.name} leads with ${w?.types}`);
    assert.ok(w.nextRank >= 0, 'Elite use the rank II record');
  }
  const raw = J('data/design/leaders.json');
  const bad = (f: (r: any) => void) => { const c = JSON.parse(JSON.stringify(raw)); f(c.rules); return () => core.parseLeaders(c); };
  assert.throws(bad(r => r.leaders.pop()), /17/); assert.throws(bad(r => { r.leaders[1].warlord = r.leaders[0].warlord; }), /one type only/); assert.throws(bad(r => { r.leaders[2].type = 'Normal'; }), /twice/);
  assert.throws(bad(r => { r.core_share = 0.2; }), /core_share/); assert.throws(bad(r => { r.leaders[0].coverage_types = ['Normal', 'Fire']; }), /itself/);
});

test('leader teams: every type, size 1..6, many levels and seeds: a valid team, >= 60 % of the leader type, a leader-type lead, no duplicates, stage rule by level', { skip: !have }, () => {
  const D = load(), L = D.leaders as core.LeadersData, rl = D.levels, cs = L.coreShare;
  let n = 0;
  for (const def of L.leaders) for (let size = 1; size <= 6; size++) for (const lv of [5, 9, 14, 21, 30, 40, 50, 60, 70]) for (let seed = 1; seed <= 12; seed++) {
    const rng = core.streamFrom(core.mixSeed(seed * 977 + size, lv * 31 + def.type)).rng, team = core.leaderTeam(D, def, cs, size, rng, lv); n++;
    assert.equal(team.length, size); assert.equal(new Set(team.map(s => s.id)).size, size, 'distinct species');
    assert.ok(core.isLeaderCore(def, team[0]), 'the warlord\'s Pokemon is of the leader type');
    const core6 = team.filter(s => core.isLeaderCore(def, s)).length;
    assert.ok(core6 >= Math.ceil(size * cs - 1e-9) || lv < 9, `${core.LEADER_TYPE_NAMES[def.type]} size ${size} lv ${lv}: ${core6} of the type`);
    if (lv >= 9) for (const s of team) assert.ok(!s.legend);
  }
  assert.ok(n > 5000);
  // the stage rule: an evolved form only at or above its level (checked where the pool is not exhausted)
  for (const def of L.leaders) for (const lv of [14, 24, 36]) { const team = core.leaderTeam(D, def, cs, 4, core.streamFrom(lv * 3 + def.type).rng, lv); const fit = team.filter(s => core.enemyFitsLevel(rl, s, lv)).length; assert.ok(fit >= 3, `${core.LEADER_TYPE_NAMES[def.type]} lv ${lv}: ${fit}/4 fit`); }
});

test('boss battles of a levels run: the drawn type, its warlord (Elite: rank II), a type-forward team, moves from the species own learnset; the Champion fights a mixed team', { skip: !have }, () => {
  const D = load(), L = D.leaders as core.LeadersData, seen = new Set<number>();
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const types = core.drawLeaderTypes(seed);
    for (let stage = 0; stage < 13; stage++) {
      const run = core.runJumpTo(D, seed, { gym: stage, node: 99 }); assert.equal(run.levels, true);
      for (const u of run.army) { u.level = 10 + stage * 4; }
      const rq = core.battleRequest(run, D), t = core.stageLeaderType(seed, stage);
      assert.equal(rq.kind, core.bossKind(stage));
      if (t === null) {
        assert.equal(rq.leader, L.champion); assert.equal(rq.leaderType, null);
        assert.ok(new Set(rq.enemy.flatMap(u => D.species[u.species].types.slice(0, 1))).size >= Math.min(4, rq.enemy.length), 'mixed team');
        continue;
      }
      seen.add(t); const def = L.leaders[t], w = D.warlords[rq.leader];
      assert.equal(rq.leaderType, t); assert.equal(rq.enemy[0].warlord, rq.leader);
      assert.equal(rq.leader, stage < 8 ? def.warlord : D.warlords[def.warlord].nextRank, 'Gym: rank I, Elite: rank II');
      assert.equal(w.group, D.warlords[def.warlord].group);
      assert.ok(stage < 8 ? types.gym[stage] === t : types.elite[stage - 8] === t);
      const mine = rq.enemy.filter(u => core.isLeaderCore(def, D.species[u.species])).length;
      assert.ok(mine >= Math.ceil(rq.enemy.length * Math.min(0.8, def.coreShare ?? L.coreShare) - 1e-9),   // (share 1.0 types may run short of species that fit the level: the fallback fills with others)
       `stage ${stage} ${core.LEADER_TYPE_NAMES[t]}: ${mine}/${rq.enemy.length} of the type`);
      assert.ok(rq.enemy.every(u => u.moves && u.moves.length === 4 && u.moves.some(m => m !== null)));   // (move id 0 is a real move: not a truthiness test)
      // no signature moves (removed 2026-12-21): every move of every unit (leader-type or coverage) is a level-up move of its species' own Gen V list at the unit's level
      for (const u of rq.enemy) {
        const dex = D.levels!.design[u.species]?.dex, ls = dex === undefined ? undefined : D.levels!.learnsets[dex], lv = u.level!;
        for (const m of u.moves!.filter(x => x !== null)) assert.ok(ls?.level.some(r => r.move === m && r.lv <= lv), `stage ${stage} ${core.LEADER_TYPE_NAMES[t]}: species ${u.species} Lv ${lv} holds ${String(m)}, which its learnset does not give by then`);
        assert.deepEqual(u.moves, core.initialMoves(null, ls, lv), 'leader units get exactly the ordinary starting moves of their level');
      }
    }
  }
  assert.ok(seen.size >= 15, 'over 12 seeds nearly every type leads at least once');
});

test('without a roster the old fixed lineup is untouched (golden): requests of data without leaders stay byte-identical', { skip: !have }, () => {
  const A = load(false);
  for (const stage of [0, 4, 8, 12]) {
    const run = core.runJumpTo(A, 5, { gym: stage, node: 99 }), rq = core.battleRequest(run, A);
    assert.equal(rq.leader, core.stageLeader(A, 5, stage).warlord); assert.equal(rq.leaderType, undefined);
    assert.equal(core.stageLeader(A, 5, stage).warlord === core.LEADER_IDS[stage] || A.warlords[core.LEADER_IDS[stage]].nextRank === core.stageLeader(A, 5, stage).warlord, true);
  }
});

test('elite_rank: an Elite battle fights the rank II record by default, the rank I record when the leader says 1 (data/design/leaders.json elite_rank); Gym stages always the rank I record', () => {
  const mk = (eliteRank?: 1 | 2) => ({ warlords: { 5: { nextRank: 6 } }, leaders: { coreShare: 0.6, champion: 99, leaders: Array.from({ length: 17 }, (_, type) => ({ type, warlord: 5, coverageTypes: [], include: [], exclude: [], ...(eliteRank ? { eliteRank } : {}) })) } }) as any;
  const e = core.GYM_COUNT; // first Elite stage
  assert.equal(core.stageLeader(mk(), 7, e).warlord, 6); assert.equal(core.stageLeader(mk(2), 7, e).warlord, 6); assert.equal(core.stageLeader(mk(1), 7, e).warlord, 5);
  assert.equal(core.stageLeader(mk(2), 7, 0).warlord, 5, 'a Gym fights rank I');
  const bad = (v: unknown) => { const raw = J('data/design/leaders.json') as any; const c = JSON.parse(JSON.stringify(raw)); c.rules.leaders[0].elite_rank = v; return () => core.parseLeaders(c); };
  if (have) { assert.equal(bad(1)().leaders[0].eliteRank, 1); assert.throws(bad(3), /elite_rank/); }
});

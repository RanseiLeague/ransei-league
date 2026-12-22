// WARRIORS AS RUN-OWNED SKILL ITEMS (levels runs): holder model, assignment API, bench (max 2) / cap 8, wandering warrior, Warrior camp events, Quick Study / Wealth / skill 22, wardrobe forms, save v3, enemies unchanged. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newRun, runJumpTo, pickStarter, pickWarrior, openNode, pickWild, pickReward, pickRecruitWarrior, replacePair, declineRecruit, leaveNode, battleRequest, applyBattleResult, clearWardrobe, pickWarriorCamp, warriorCampOptions,
  markWarriorCamps, WARRIOR_CAMP, assignWarrior, benchWarrior, BENCH_MAX, WARRIOR_MAX, wanderingWarriorRoll, acceptWanderingWarrior, declineWanderingWarrior, wanderingNeedsReplace, addWarrior, replaceWarrior, warriorsFree, warriorOfUnit, warriorById, warriorCap, warriorRoom, validateWarriors, validatePairs, usedWarriors,
  passiveOfUnit, upgradeWarriorRanks, syncHolders, battleGold, encodeSave, decodeSave, checkRun, serializeRun, parseRun, STAGES, MAX_ARMY, currentNode, generateNodes, GREED_GOLD_PCT, xpForLevel, START_LEVEL, simulateAveragePlayer, checksum,
  parseEvolutionRules, parseLearnsets, freeWarriorOffer, streamFrom,
  DEFAULT_ROUTE_RULES, resolveLevelsConfig, scaleGold, rewardOptions, applyRivalResult, sellItem, sellPrice,
} from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, RunLevelsData, SpeciesDesign, RunState } from '../src/index.ts';

function levelsFixture(): RunData {
  const species: RunSpecies[] = [];
  for (let l = 0; l < 12; l++) { const id = species.length; for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90 + s * 20, atk: 90 + s * 20, def: 90 + s * 20, spd: 90 + s * 20, types: [l % 8], catchRate: 100, legend: false, evolvesTo: s < 2 ? [id + s + 1] : [], valid: true }); }
  // 40 rank-1 warriors (ids 0..39, each its own group, distinct skills), rank-II records 100..: warrior 3 -> 100 -> 101 (a 3-form chain), warrior 4 -> 102 (two forms)
  const warlords: RunWarlord[] = Array.from({ length: 110 }, (_, w) => ({ id: w, name: 'W' + w, group: w < 40 ? w + 2 : w + 100, rank: w < 40 ? 1 : 2, types: [w % 8], capacity: 5, skill: w % 30, nextRank: w === 3 ? 100 : w === 100 ? 101 : w === 4 ? 102 : -1, maxSync: species.map((_, i) => 40 + ((w * 13 + i * 17) % 61)) }));
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  const design: Record<number, SpeciesDesign> = {};
  for (const s of species) { const f = s.id % 3; design[s.id] = { index: s.id, dex: 100 + s.id, base: { hp: 50 + 20 * f, atk: 50 + 20 * f, spa: 50 + 20 * f, def: 50 + 20 * f, sdf: 50 + 20 * f, spe: 50 + 20 * f } }; }
  const evolutions = parseEvolutionRules({ data: species.filter(s => s.id % 3 < 2).map(s => ({ from: 100 + s.id, to: 101 + s.id, kind: 'level', level: s.id % 3 === 0 ? 16 : 36 })) });
  const learnsets = parseLearnsets({ data: species.map(s => ({ dex: 100 + s.id, level: [{ lv: 1, move: 'tackle' }], tm: [] })) });
  const levels: RunLevelsData = { design, learnsets, evolutions, damagingMoves: new Set(['tackle']) };
  // passives: warrior 0..10 = the eleven passives in order (see passives.ts PASSIVE_IDS), the rest none
  const ids = ['vigor', 'edge', 'hide', 'sharp_eye', 'swift_start', 'scavenger', 'steady', 'climber', 'anchor'];
  return { species, warlords, items, levels, passives: Object.fromEntries(ids.map((p, i) => [i, p])) };
}
const D = levelsFixture(), OLD = { ...D, levels: undefined, passives: undefined } as RunData;
const mk = (seed = 7, n = 1): RunState => {
  const r = newRun(D, seed); pickStarter(r, D, 0); pickWarrior(r, D, 0);
  r.warriors![0].id = r.rival!.warlord === 29 ? 28 : 29; syncHolders(r);   // a passive-free starter warrior (the passives live on records 0..10), so each test controls the passives
  for (let i = 1; i < n; i++) r.army.push({ ...r.army[0], uid: r.nextUid++, warlord: -1, species: 3 * i });
  return r;
};

test('levels run start: pick 1 of 3 from the WHOLE rank-1 pool (no type match / Link), three different skills, the pick is owned and held by the starter', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const r = newRun(D, seed); assert.deepEqual(r.warriors, []); pickStarter(r, D, 0);
    const o = r.start.warriors; assert.equal(o.length, 3); assert.equal(new Set(o.map(w => D.warlords[w].skill)).size, 3); assert.ok(o.every(w => D.warlords[w].rank === 1));
    pickWarrior(r, D, 1);
    assert.deepEqual(r.warriors, [{ id: o[1], rank: 1, holder: r.army[0].uid }]); assert.equal(r.army[0].warlord, o[1]); assert.equal(validateWarriors(r), null); validatePairs(r);
  }
  const a = newRun(D, 5); pickStarter(a, D, 0); const b = newRun(D, 5); pickStarter(b, D, 0); assert.deepEqual(a.start.warriors, b.start.warriors);
});

test('holder invariants: one holder per warrior, one warrior per Pokemon, holders are army units, owned <= team size; validateWarriors catches each breach', () => {
  const r = mk(3, 3); assert.equal(validateWarriors(r), null); const [a, b, c] = r.army.map(u => u.uid), w0 = r.warriors![0].id;
  const bad = (f: (x: RunState) => void): string | null => { const x = parseRun(serializeRun(r)); f(x); return validateWarriors(x); };
  assert.match(bad(x => x.warriors!.push({ id: w0, rank: 1, holder: null }))!, /owned twice/);
  assert.match(bad(x => x.warriors!.push({ id: 30, rank: 1, holder: a }))!, /holds two/);
  assert.match(bad(x => x.warriors!.push({ id: 30, rank: 1, holder: 999 }))!, /not in the army/);
  assert.match(bad(x => { x.army[1].warlord = w0; })!, /does not match/);
  assert.match(bad(x => { x.warriors!.push({ id: 30, rank: 1, holder: null }, { id: 31, rank: 1, holder: null }, { id: 32, rank: 1, holder: null }); })!, /bench holds more than 2/);
  assert.match(bad(x => { x.warriors![0].rank = 4; })!, /bad warrior/);
  assert.equal(warriorCap(r), 5); assert.ok(warriorRoom(r)); assert.equal(warriorCap(mk(3, 6)), 8); void b; void c;
});

test('assignment API between battles: assign (a swap when the target holds one: the displaced warrior goes where the moved one came from), bench (max 2), passive lookup; refused outside the map phase', () => {
  const r = mk(4, 3); const [a, b, c] = r.army.map(u => u.uid), w0 = r.warriors![0].id;
  addWarrior(r, 20); addWarrior(r, 21);                       // two warriors go to the Pokemon without one (b, c)
  assert.deepEqual([r.army[1].warlord, r.army[2].warlord], [20, 21]); assert.equal(warriorsFree(r).length, 0);
  benchWarrior(r, 20); assert.equal(warriorById(r, 20)!.holder, null); assert.equal(r.army[1].warlord, -1); assert.deepEqual(warriorsFree(r).map(w => w.id), [20]);
  assignWarrior(r, 20, c); assert.equal(r.army[2].warlord, 20); assert.equal(warriorById(r, 21)!.holder, null);              // bench -> holder: the displaced one goes to the bench
  assignWarrior(r, w0, c); assert.deepEqual([r.army[0].warlord, r.army[2].warlord], [20, w0]);                              // holder <-> holder swap
  assignWarrior(r, 21, b); assert.equal(r.army[1].warlord, 21); assert.equal(warriorsFree(r).length, 0);                    // bench -> free Pokemon
  benchWarrior(r, w0); benchWarrior(r, 21); assert.equal(warriorsFree(r).length, BENCH_MAX); assert.throws(() => benchWarrior(r, 20), /bench is full/); assert.throws(() => benchWarrior(r, w0), /already on the bench/);
  assignWarrior(r, w0, a); assert.equal(warriorOfUnit(r, a)!.id, w0); assert.equal(validateWarriors(r), null);              // the displaced 20 went to the bench
  assignWarrior(r, w0, a); assert.equal(validateWarriors(r), null);                                                          // assigning to the current holder is a no-op
  assert.throws(() => assignWarrior(r, 99, a), /not owned/); assert.throws(() => assignWarrior(r, 20, 999), /no unit/);
  r.phase = 'over'; assert.throws(() => assignWarrior(r, 20, a), /between battles/);
  const rom = runJumpTo(OLD, 1, { gym: 1 }); assert.throws(() => assignWarrior(rom, 1, rom.army[0].uid), /only levels runs/);
});

test('bench + cap: 6 Pokemon holding warriors and 2 benched is the maximum of 8; addWarrior with no room refuses; the bench never exceeds 2', () => {
  const r = mk(5, 6); for (let i = 0; i < 5; i++) addWarrior(r, 10 + i); assert.equal(r.warriors!.length, 6); assert.ok(!r.army.some(u => u.warlord < 0));
  assert.ok(warriorRoom(r)); addWarrior(r, 30); addWarrior(r, 31); assert.equal(warriorsFree(r).length, 2); assert.equal(r.warriors!.length, WARRIOR_MAX); assert.ok(!warriorRoom(r)); assert.equal(warriorCap(r), 8);
  assert.throws(() => addWarrior(r, 32), /bench full/); assert.throws(() => addWarrior(r, 32, r.army[0].uid), /bench full/); assert.equal(validateWarriors(r), null);
  replaceWarrior(r, 30, 32); assert.ok(!warriorById(r, 30)); assert.equal(warriorById(r, 32)!.holder, null); replaceWarrior(r, 10, 33); assert.equal(warriorById(r, 33)!.holder, r.army[1].uid); assert.equal(validateWarriors(r), null);
});

test('recruits join without a warrior (no warrior pick); a full army waits for replacePair (the newcomer inherits the leaving Pokemon\'s warrior) or declineRecruit', () => {
  const r = runJumpTo(D, 8, { gym: 2 }); r.node = r.nodes[2].findIndex(n => n.type === 'wild'); openNode(r, D);
  const n0 = r.army.length, ws0 = r.warriors!.length; pickWild(r, D, 0);
  assert.equal(r.army.length, n0 + 1); assert.equal(r.army.at(-1)!.warlord, -1); assert.equal(r.warriors!.length, ws0); assert.equal(r.pending, null); assert.equal(validateWarriors(r), null);
  const full = () => { const x = runJumpTo(D, 5, { gym: 4, army: Array.from({ length: 6 }, (_, i) => ({ species: i * 3 })) }); x.node = x.nodes[4].findIndex(n => n.type === 'wild'); openNode(x, D); return x; };
  const f = full(); assert.equal(f.army.length, MAX_ARMY); pickWild(f, D, 0); const p = f.pending as { kind: string; warriors: number[] }; assert.equal(p.kind, 'recruit'); assert.deepEqual(p.warriors, []);
  assert.throws(() => pickRecruitWarrior(f, D, 0), /no warrior pick/);
  const leaving = f.army[2], held = leaving.warlord; assert.ok(held >= 0); leaving.item = 7; const before = f.items[7] ?? 0;
  replacePair(f, D, leaving.uid); assert.equal(f.army.length, MAX_ARMY); assert.ok(!f.army.includes(leaving)); assert.equal(f.items[7], before + 1);
  assert.equal(f.army.at(-1)!.warlord, held); assert.equal(warriorById(f, held)!.holder, f.army.at(-1)!.uid); assert.equal(f.warriors!.length, MAX_ARMY); assert.equal(validateWarriors(f), null); assert.equal(f.pending, null);
  const g = full(); pickWild(g, D, 1); declineRecruit(g); assert.equal(g.army.length, MAX_ARMY); assert.equal(g.pending, null);
  const h = full(); pickWild(h, D, 0); assert.throws(() => replacePair(runJumpTo(D, 5, { gym: 1 }), D, 1), /no full-army/);
});

test('Warrior camp frequency: a run has 3 to 5 camps (never more than its event Routes), all on event nodes, seeded, deterministic; flag-off runs have none', () => {
  const counts = new Map<number, number>(); let totalEvents = 0;
  const Dl = { ...D, routeRules: { ...DEFAULT_ROUTE_RULES, branching: { ...DEFAULT_ROUTE_RULES.branching, enabled: false } } };   // chain stages: the forked graph (camps per path) is tested in route_graph.test.ts
  for (let seed = 1; seed <= 300; seed++) {
    const r = newRun(Dl, seed), ev = r.nodes.flat().filter(n => n.type === 'event'), camps = r.nodes.flat().filter(n => n.camp);
    assert.ok(camps.every(n => n.type === 'event')); assert.equal(camps.length, Math.min(ev.length, Math.max(WARRIOR_CAMP.min, Math.min(WARRIOR_CAMP.max, Math.round(ev.length * WARRIOR_CAMP.share)))));
    assert.ok(camps.length >= Math.min(3, ev.length) && camps.length <= 5); counts.set(camps.length, (counts.get(camps.length) ?? 0) + 1); totalEvents += ev.length;
    assert.deepEqual(newRun(Dl, seed).nodes, r.nodes);
  }
  const avg = [...counts].reduce((a, [k, n]) => a + k * n, 0) / 300; assert.ok(avg >= 3 && avg <= 4.5, 'average camps per run ' + avg);
  assert.ok([...counts.keys()].every(k => k >= 2 && k <= 5)); assert.ok(totalEvents / 300 > 3);
  assert.ok(!newRun(OLD, 3).nodes.flat().some(n => n.camp)); assert.ok(newRun(D, 3).nodes.flat().some(n => n.camp));
  const n = generateNodes(5, { extra: true }); assert.ok(!n.flat().some(x => x.camp)); markWarriorCamps(n, 5); assert.ok(n.flat().some(x => x.camp));
});

test('Warrior camp event: offers 3 unowned warriors (seeded), pick assigns to a Pokemon without one (or the given one); a full team must replace; skipping costs nothing', () => {
  const campRun = (seed = 11, army = 3): RunState => { const r = mk(seed, army); const at = r.nodes.findIndex((seg, i) => i >= 0 && seg.some(n => n.camp)); r.stage = at; r.node = r.nodes[at].findIndex(n => n.camp); return r; };
  const r = campRun(); openNode(r, D); const p = r.pending as { kind: string; options: number[] };
  assert.equal(p.kind, 'warriorCamp'); assert.equal(p.options.length, 3); assert.ok(p.options.every(w => !usedWarriors(r).has(w))); assert.equal(new Set(p.options).size, 3);
  assert.deepEqual(warriorCampOptions(r, D, currentNode(r)), p.options);
  const ser = serializeRun(r); const skip = parseRun(ser); leaveNode(skip); assert.equal(skip.warriors!.length, 1); assert.equal(skip.pending, null);
  const a = parseRun(ser); pickWarriorCamp(a, D, 1); assert.equal(a.warriors!.length, 2); assert.equal(a.army[1].warlord, p.options[1]); assert.equal(warriorById(a, p.options[1])!.holder, a.army[1].uid); assert.equal(a.pending, null); assert.equal(validateWarriors(a), null);
  const b = parseRun(ser); pickWarriorCamp(b, D, 0, { uid: b.army[2].uid }); assert.equal(b.army[2].warlord, p.options[0]);
  assert.throws(() => pickWarriorCamp(parseRun(ser), D, 5), /bad warrior index/);
  // team size 2, both holding, bench full: no room -> replace (or decline with leaveNode)
  const f = campRun(13, 2); addWarrior(f, 25, f.army[1].uid); addWarrior(f, 26); addWarrior(f, 27); assert.ok(!warriorRoom(f)); openNode(f, D); const o = (f.pending as { options: number[] }).options;
  assert.throws(() => pickWarriorCamp(parseRun(serializeRun(f)), D, 0), /team full/);
  const g = parseRun(serializeRun(f)); pickWarriorCamp(g, D, 0, { replace: 25 }); assert.equal(g.warriors!.length, 4); assert.ok(!warriorById(g, 25)); assert.equal(g.army[1].warlord, o[0]); assert.equal(validateWarriors(g), null);
  assert.throws(() => pickWarriorCamp(parseRun(serializeRun(f)), D, 0, { replace: 77 }), /not owned/);
  assert.throws(() => pickWarriorCamp(mk(2), D, 0), /no warrior camp/);
  // a camp node is not a reward pick: a non-camp event still gives a reward pick
  const ev = mk(15); const k = ev.nodes.findIndex(seg => seg.some(n => n.type === 'event' && !n.camp && !n.ev && !n.gc)); if (k >= 0) { ev.stage = k; ev.node = ev.nodes[k].findIndex(n => n.type === 'event' && !n.camp && !n.ev && !n.gc); openNode(ev, D); assert.equal(ev.pending!.kind, 'reward'); }
});

test('the offer pool never holds a warrior the run owns or the rival uses; freeWarriorOffer is seeded and skill-diverse', () => {
  const r = mk(21, 2); addWarrior(r, 25);
  const rng = () => streamFrom(99).rng, ex = usedWarriors(r);
  assert.ok(ex.has(25) && ex.has(r.rival!.warlord)); const o = freeWarriorOffer(D, rng(), 3, ex); assert.ok(o.every(w => !ex.has(w.id))); assert.equal(new Set(o.map(w => w.skill)).size, 3);
  assert.deepEqual(freeWarriorOffer(D, rng(), 3, ex).map(w => w.id), o.map(w => w.id));
});

test('wardrobe forms: the rank follows the WARRIOR (one-way, art only): holder level 40 -> rank 2, 60 -> rank 3, only along the record chain; kept when handed on; alert list', () => {
  const r = mk(6, 3); r.warriors![0].id = 3; syncHolders(r); addWarrior(r, 4); addWarrior(r, 9); assignWarrior(r, 4, r.army[1].uid);
  r.army[0].level = 39; r.army[1].level = 39; assert.deepEqual(upgradeWarriorRanks(r, D), []);
  r.army[0].level = 40; assert.deepEqual(upgradeWarriorRanks(r, D), [{ warrior: 3, rank: 2, holder: r.army[0].uid }]); assert.equal(warriorById(r, 3)!.rank, 2); assert.deepEqual(upgradeWarriorRanks(r, D), []);
  r.army[0].level = 60; assert.equal(upgradeWarriorRanks(r, D)[0].rank, 3);                                   // 3 -> 100 -> 101: a three-form chain
  r.army[1].level = 70; assert.equal(upgradeWarriorRanks(r, D)[0].rank, 2); assert.equal(warriorById(r, 4)!.rank, 2);   // 4 -> 102 only: capped at 2
  assignWarrior(r, 9, r.army[1].uid); r.army[1].level = 5; assert.equal(warriorById(r, 9)!.rank, 1);           // 9 has no next rank
  assignWarrior(r, 3, r.army[1].uid); r.army[1].level = 5; assert.equal(warriorById(r, 3)!.rank, 3); assert.deepEqual(upgradeWarriorRanks(r, D), []);   // never goes back, whoever holds it
  assert.equal(r.army[1].warlord, 3);   // the skill stays the record's (rank is art only)
  // applyBattleResult stores the alert and clearWardrobe dismisses it
  const q = mk(6, 1); q.warriors![0].id = 3; syncHolders(q); q.stage = 0; q.node = 0; while (currentNode(q).type !== 'trainer') q.node++;
  q.army[0].xp = xpForLevel(40) - 1; q.army[0].level = 39;
  const req = battleRequest(q, D); applyBattleResult(q, D, { won: true, fielded: [q.army[0].uid], kills: req.enemy.map((_, i) => ({ victimIndex: i, killerUid: q.army[0].uid })) });
  assert.ok(q.army[0].level! >= 40); assert.equal(q.warriors![0].rank, 2); assert.deepEqual(q.wardrobe, [{ warrior: 3, rank: 2, holder: q.army[0].uid }]); clearWardrobe(q); assert.equal(q.wardrobe, undefined);
});

test('enemies are unchanged: every enemy Pokemon still carries one warrior of its own, never one the player owns or the rival uses', () => {
  for (const seed of [1, 2, 3]) for (const stage of [0, 4, 8, 12]) {
    const r = runJumpTo(D, seed, { gym: stage, army: Array.from({ length: 1 + (seed + stage) % 6 }, (_, i) => ({ species: i * 3 })) }); const taken = usedWarriors(r);
    r.nodes[stage].forEach((n, k) => {
      if (!['trainer', 'gym', 'elite', 'champion'].includes(n.type) || n.rival !== undefined) return;
      r.node = k; const q = battleRequest(r, D), ws = q.enemy.map(u => u.warlord);
      assert.ok(q.enemy.length >= 1 && ws.every(w => w >= 0)); assert.equal(new Set(ws).size, ws.length); assert.ok(ws.every((w, i) => !taken.has(w) || (i === 0 && q.leader === w)));
    });
  }
});

test('battle specs carry the holder link and the Pokemon gender; a Pokemon without a warrior has warlord -1', () => {
  const r = mk(12, 2);
  r.stage = 0; r.node = 0; while (currentNode(r).type !== 'trainer') r.node++;
  const req = battleRequest(r, D); assert.equal(req.player[0].warlord, r.army[0].warlord); assert.equal(req.player[1].warlord, -1); assert.ok(req.player.every(p => p.gender)); assert.ok(req.enemy.every(e => e.gender)); assert.deepEqual(battleRequest(r, D).enemy.map(e => e.gender), req.enemy.map(e => e.gender));   // enemies too, deterministic
});

test('save v3: a levels run with warriors round trips; v2 (old pair-rule levels saves) is refused with the existing version message; the holder check rejects broken saves', () => {
  const r = mk(14, 3); addWarrior(r, 20); assignWarrior(r, 20, r.army[1].uid);
  const txt = encodeSave(r, { screen: 'map', savedAt: 1 }); assert.equal(JSON.parse(txt).v, 13);
  const d = decodeSave(txt); assert.ok(d.ok); if (!d.ok) return; assert.equal(JSON.stringify(d.save.run), JSON.stringify(r));
  const v2 = JSON.parse(txt); v2.v = 2; const d2 = decodeSave(JSON.stringify(v2)); assert.ok(!d2.ok && d2.reason === 'version' && d2.message === 'save version 2');
  const v3 = JSON.parse(txt); v3.v = 3; assert.equal((decodeSave(JSON.stringify(v3)) as { reason: string }).message, 'save version 3'); { const v5 = JSON.parse(txt); v5.v = 5; assert.equal((decodeSave(JSON.stringify(v5)) as { reason: string }).message, 'save version 5'); } { const v4 = JSON.parse(txt); v4.v = 4; assert.equal((decodeSave(JSON.stringify(v4)) as { reason: string }).message, 'save version 4'); }   // v4 saves (no route graph) are refused since v5   // v3 saves (no tutor / relearner nodes) are refused since v4
  const v7 = JSON.parse(txt); v7.v = 7; assert.equal((decodeSave(JSON.stringify(v7)) as { reason: string }).reason, 'version'); v7.v = 14; assert.equal((decodeSave(JSON.stringify(v7)) as { reason: string }).reason, 'version'); { const v6 = JSON.parse(txt); v6.v = 6; assert.equal((decodeSave(JSON.stringify(v6)) as { reason: string }).message, 'save version 6'); }   // v6 (bench, no type leaders) is refused
  const x = JSON.parse(JSON.stringify(r)); x.warriors.push({ id: 20, rank: 1, holder: null }); assert.match(checkRun(x)!, /owned twice/);
  const y = JSON.parse(JSON.stringify(r)); delete y.warriors; assert.match(checkRun(y)!, /warriors missing/);
  const z = JSON.parse(JSON.stringify(r)); z.army[0].warlord = -1; assert.match(checkRun(z)!, /does not match/);
  const old = runJumpTo(OLD, 2, { gym: 1 }); assert.equal(JSON.parse(encodeSave(old, { screen: 'map' })).v, 1); assert.ok(decodeSave(encodeSave(old, { screen: 'map' })).ok);   // the ROM-rules reference run keeps v1 + the pair rule
});

test('a whole levels run through the engine keeps the holder invariant after every step (random camps / recruits / battles)', () => {
  for (const seed of [1, 2, 3]) {
    const r = newRun(D, seed); pickStarter(r, D, 0); pickWarrior(r, D, 0); let guard = 0;
    while (r.phase === 'map' && guard++ < 400) {
      const t = currentNode(r).type;
      if (['trainer', 'gym', 'elite', 'champion'].includes(t)) { applyBattleResult(r, D, { won: true }); }
      else if (t === 'shop' || t === 'tutor' || t === 'relearner') { openNode(r, D); if (r.phase === 'map' && currentNode(r).type === t) leaveNode(r); }
      else openNode(r, D);
      if (r.pending?.kind === 'warriorCamp') { if (warriorRoom(r)) pickWarriorCamp(r, D, 0); else pickWarriorCamp(r, D, 1, { replace: r.warriors![0].id }); }
      else if (r.pending?.kind === 'recruit') { if (r.army.length >= MAX_ARMY) replacePair(r, D, r.army[0].uid); }
      else if (r.pending?.kind === 'gameCorner' || r.pending?.kind === 'gift' || r.pending?.kind === 'legend') leaveNode(r);   // Game Corner / run events: walk on
      else if (r.pending?.kind === 'wild') pickWild(r, D, 0);
      else if (r.pending?.kind === 'reward') pickReward(r, D, 0);
      if (r.pending?.kind === 'recruit' && r.army.length >= MAX_ARMY) replacePair(r, D, r.army[0].uid);
      assert.equal(validateWarriors(r), null, `seed ${seed} step ${guard}`);
    }
    assert.ok(r.status === 'won' || guard < 400);
  }
  void simulateAveragePlayer; void STAGES;
});

test('no warrior changes XP or gold (user 2026-11-21: Quick Study / Wealth dropped); skill 22 is a skill: +50% of the base gold only when BattleResult.greed is set', () => {
  assert.equal(battleGold(1000, false), 1000); assert.equal(battleGold(1000, true), 1500);
  const gold = (greed: boolean) => { const q = mk(9, 2); q.stage = 1; q.node = q.nodes[1].findIndex(n => n.type === 'trainer' && n.rival === undefined); const m0 = q.money; applyBattleResult(q, D, { won: true, greed }); return q.money - m0; };
  const base = gold(false); assert.ok(base > 0); assert.equal(gold(true), base + Math.floor(base / 2));
  const passiveIds = Object.values(D.passives!); assert.ok(!passiveIds.includes('quick_study') && !passiveIds.includes('wealth'));
});

// ---- WANDERING WARRIOR (design choice, user 2026-11-23): 1 in 3 per recruit, own stream, never owned, accept / decline, replace when full
const recruitedRun = (seed: number, species = 0): { r: RunState; uid: number } => { const r = mk(seed, 2); r.pending = { kind: 'recruit', species: 3 * 5, link: 100, warriors: [] }; return { r, uid: -1 }; };
test('wandering warrior: the roll is seeded (1/3 over many recruits), pure, never an owned / rival warrior, and moves no other random stream (golden map / battle hashes)', () => {
  let hits = 0; const N = 600;
  for (let i = 0; i < N; i++) { const r = mk(100 + (i % 50), 2); r.nextUid += i; const uid = 1000 + i; const o = wanderingWarriorRoll(r, D, uid); const o2 = wanderingWarriorRoll(r, D, uid); assert.deepEqual(o, o2);
    if (o) { hits++; assert.equal(o.uid, uid); assert.ok(!usedWarriors(r).has(o.warrior) && D.warlords[o.warrior].rank === 1); } else assert.equal(r.wandering, undefined); }
  assert.ok(hits > N / 3 * 0.8 && hits < N / 3 * 1.2, 'hit rate ' + hits / N);
  // GOLDEN: the map, the starter triple and a battle request of fixed seeds were hashed BEFORE the wandering warrior existed; the roll draws from its own stream, so they are unchanged; re-hashed 2026-11-29 for the sibling rule (only lane node KINDS moved: seeds / ids / edges / start / enemy hash identical)
  const golden: Record<number, string> = { 1: 'c82a38846b239413', 2: 'e8015274e87004cc', 3: '991c5f9e642b631b' };
  for (const seed of [1, 2, 3]) { const r = mk(seed, 1); wanderingWarriorRoll(r, D, 77); r.stage = 0; r.node = 0; while (currentNode(r).type !== 'trainer') r.node++; const req = battleRequest(r, D);
    const h = checksum(JSON.stringify([r.nodes.map(seg => seg.map(({ ev, ...n }) => n)), r.start, req.enemy])); assert.equal(h, golden[seed], 'seed ' + seed); }
});
test('wandering warrior flow: a recruit that hits sets run.wandering; accept assigns it to the recruit (a held one goes to the bench), decline changes nothing, full requires a replace', () => {
  // find a seed / recruit that hits, through the real recruit path (wild pick)
  let r!: RunState, hit = false;
  for (let seed = 1; seed < 80 && !hit; seed++) { r = runJumpTo(D, seed, { gym: 2 }); r.node = r.nodes[2].findIndex(n => n.type === 'wild'); openNode(r, D); pickWild(r, D, 0); hit = !!r.wandering; }
  assert.ok(hit); const o = r.wandering!, nu = r.army.at(-1)!; assert.equal(o.uid, nu.uid); assert.equal(r.pending, null);
  const decl = parseRun(serializeRun(r)); declineWanderingWarrior(decl); assert.equal(decl.wandering, undefined); assert.equal(decl.warriors!.length, r.warriors!.length); assert.throws(() => declineWanderingWarrior(decl), /no wandering/);
  assert.equal(parseRun(encodeSave(r, { screen: 'map' }) && serializeRun(r)).wandering?.warrior, o.warrior);   // survives the run text form
  assert.ok(decodeSave(encodeSave(r, { screen: 'map', savedAt: 1 })).ok);
  const a = parseRun(serializeRun(r)); assert.ok(!wanderingNeedsReplace(a)); const n0 = a.warriors!.length; assert.throws(() => acceptWanderingWarrior(a, 999), /offers to help/);
  acceptWanderingWarrior(a, nu.uid); assert.equal(a.wandering, undefined); assert.equal(a.warriors!.length, n0 + 1); assert.equal(warriorOfUnit(a, nu.uid)!.id, o.warrior); assert.equal(validateWarriors(a), null);
  // the recruit holds a warrior already (it took over a leaver's) and the bench has room: that one goes to the bench
  const h = parseRun(serializeRun(r)); const held = warriorOfUnit(h, h.army[0].uid)!; assignWarrior(h, held.id, nu.uid); assert.ok(!wanderingNeedsReplace(h)); acceptWanderingWarrior(h, nu.uid);
  assert.equal(warriorById(h, held.id)!.holder, null); assert.equal(warriorOfUnit(h, nu.uid)!.id, o.warrior); assert.equal(validateWarriors(h), null);
  // bench full + the recruit holds one: must replace
  const f = parseRun(serializeRun(r)); const x = warriorOfUnit(f, f.army[0].uid)!; assignWarrior(f, x.id, nu.uid);
  for (const id of [30, 31]) { const t = f.army.find(u => !warriorOfUnit(f, u.uid)); if (t) addWarrior(f, id, t.uid); else addWarrior(f, id); }
  while (warriorsFree(f).length < BENCH_MAX) { const w = f.warriors!.find(q => q.holder !== null && q.holder !== nu.uid)!; benchWarrior(f, w.id); }
  assert.ok(wanderingNeedsReplace(f)); assert.throws(() => acceptWanderingWarrior(f, nu.uid), /replace, or decline/);
  const gone = warriorsFree(f)[0].id; acceptWanderingWarrior(f, nu.uid, gone); assert.ok(!warriorById(f, gone)); assert.equal(warriorOfUnit(f, nu.uid)!.id, o.warrior); assert.equal(validateWarriors(f), null);
});

test('Warrior camp with the bench option: `bench: true` puts the pick on the bench (needs room); a full team still has to replace', () => {
  const r = mk(31, 2); const at = r.nodes.findIndex(seg => seg.some(n => n.camp)); r.stage = at; r.node = r.nodes[at].findIndex(n => n.camp); openNode(r, D);
  const a = parseRun(serializeRun(r)); pickWarriorCamp(a, D, 0, { bench: true }); assert.equal(warriorsFree(a).length, 1); assert.equal(a.army[1].warlord, -1); assert.equal(validateWarriors(a), null);
  const b = parseRun(serializeRun(r)); pickWarriorCamp(b, D, 0, { uid: b.army[0].uid }); assert.equal(warriorsFree(b).length, 1); assert.equal(b.army[0].warlord, b.pending === null ? b.warriors!.find(w => w.holder === b.army[0].uid)!.id : -1);   // the displaced starter warrior is benched
});

// ---- GOLD MULTIPLIER (design choice, user 2026-11-29): one scalar on every gold GAIN of a levels run (cfg.goldMult, default 2)
test('goldMult: scaleGold floors, at least 1 for a positive gain; battle / boss / skill 22 / rival / money option are scaled; selling and Game Corner are not', () => {
  assert.equal(resolveLevelsConfig().goldMult, 2);
  assert.deepEqual([scaleGold({ goldMult: 2 }, 350), scaleGold({ goldMult: 1.5 }, 350), scaleGold({ goldMult: 1.5 }, 1), scaleGold({ goldMult: 0.1 }, 3), scaleGold({ goldMult: 2 }, 0)], [700, 525, 1, 1, 0]);
  const withM = (m: number): RunData => ({ ...D, levels: { ...D.levels!, cfg: { goldMult: m } } });
  const trainer = (m: number, greed: boolean, extra = 0) => { const d = withM(m), q = mk(9, 2); q.stage = 1; q.node = q.nodes[1].findIndex(n => n.type === 'trainer' && n.rival === undefined); const m0 = q.money; applyBattleResult(q, d, { won: true, greed, gold: extra }); return q.money - m0; };
  const b1 = trainer(1, false); assert.ok(b1 > 0);
  assert.equal(trainer(2, false), 2 * b1); assert.equal(trainer(3, false), 3 * b1); assert.equal(trainer(1.5, false), Math.floor(b1 * 1.5));
  assert.equal(trainer(2, true), Math.floor((b1 + Math.floor(b1 / 2)) * 2));          // skill 22 first, then the one multiplier
  assert.equal(trainer(2, false, 100), 2 * (b1 + 100));                                // treasure gold of the battle is scaled too
  for (const kind of ['gym', 'elite', 'champion'] as const) {                          // boss gold: GROWTH.money.<kind>
    const boss = (m: number) => { const d = withM(m), q = mk(9, 2); q.stage = kind === 'gym' ? 1 : 8; q.node = q.nodes[q.stage].findIndex(n => n.type === kind); if (q.node < 0) return -1; const m0 = q.money; applyBattleResult(q, d, { won: true }); return q.money - m0; };
    const x1 = boss(1); if (x1 >= 0) assert.equal(boss(2), 2 * x1, kind);
  }
  const money = (m: number) => { const d = withM(m), q = mk(9, 2); q.stage = 1; q.node = 0; const o = rewardOptions(q, d, q.nodes[1][0]).filter(x => x.kind === 'money') as { gold: number }[]; return o.map(x => x.gold); };
  const r1 = money(1), r2 = money(2); assert.deepEqual(r2, r1.map(g => g * 2));
  const rival = (m: number) => { const d = withM(m), q = mk(5, 2); const n = q.nodes.flat().findIndex(x => x.rival !== undefined); void n; const m0 = q.money; applyRivalResult(q, d, q.nodes.flat().find(x => x.rival !== undefined)!, true, 400); return q.money - m0; };
  const v1 = rival(1); if (v1 > 0) assert.equal(rival(2), 2 * v1);
  const q = mk(9, 2); q.items[3] = 1; const s0 = q.money; sellItem(q, withM(3), 3); assert.equal(q.money - s0, sellPrice(D, 3));
});

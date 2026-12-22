// ROUTE GRAPH (fork and merge, core/src/route_graph.ts): structure, the EQUAL-BATTLES-PER-PATH invariant over thousands of seeds, fixed rules on every path,
// linear equivalence (chain stages / branching off = the old map), determinism, save round trip, chooseNext validation, debug skip / jump. Pure maps: no game data needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ROUTE_RULES, generateRouteMap, generateNodes, markRivalNodes, markWarriorCamps, parseRouteRules, validateRouteGraph, pathStats, runGraph, chooseNext, skipNode, placeAt, stageProgress, trainersFought, defaultPath, isBattleType, encodeSave, decodeSave, GYMS, STAGES } from '../src/index.ts';
import type { RunState, RouteRules } from '../src/index.ts';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const rulesWith = (f: (r: any) => void): RouteRules => { const r = clone(DEFAULT_ROUTE_RULES) as any; f(r); return parseRouteRules(r); };
const OFF = rulesWith(r => { r.branching.enabled = false; });
/** the pre-graph map of a levels run: generator + rival meetings + camps (what newRun built before), without the graph fields */
const linear = (seed: number, rules = DEFAULT_ROUTE_RULES) => { const n = markRivalNodes(generateNodes(seed, { extra: true, rules }), seed, rules.rivals); markWarriorCamps(n, seed, rules.camp); return n; };
const strip = (n: any) => { const { id, rank, lane, next, gc, ev, ...rest } = n; return rest; };
const fakeRun = (seed: number, rules = DEFAULT_ROUTE_RULES): RunState => { const nodes = generateRouteMap(seed, rules, true); return { version: 1, seed, phase: 'map', status: 'active', stage: 0, node: 0, nodes, trail: nodes.map(() => []), army: [], nextUid: 1, items: {}, money: 0, pending: null, start: { triple: [], starter: 0, warriors: [] }, battles: 0, log: [] } as unknown as RunState; };
const battles = (seg: readonly any[]) => pathStats(seg, n => isBattleType(n.type));

test('invariant over 5000 seeds: valid graphs, EQUAL battle nodes on every path of every stage (= the linear count, 29 per run), tutor / relearner / camp / rival counts constant per path', () => {
  let forked = 0, laneStages = 0;
  for (let seed = 1; seed <= 5000; seed++) {
    const g = generateRouteMap(seed, DEFAULT_ROUTE_RULES, true), lin = linear(seed);
    assert.deepEqual(validateRouteGraph(g), [], 'seed ' + seed);
    let total = 0;
    g.forEach((seg, s) => {
      const b = battles(seg), bl = battles(lin[s].map(strip));
      assert.equal(b.min, b.max, `seed ${seed} stage ${s}: battles differ per path`);
      assert.equal(b.min, bl.min, `seed ${seed} stage ${s}: battle count changed vs linear`);   // linear seg gets default chain (stripped nodes have no next: nextOf chains)
      total += b.min;
      if (seg.some(n => n.next!.length > 1)) { forked++; assert.ok(s >= 1 && s <= 7); }
      if (s === 0 || s >= GYMS) assert.equal(seg.length, lin[s].length);
      laneStages += seg.some(n => n.next!.length > 1) ? 1 : 0;
    });
    assert.equal(total, 29);
    const sum = (pred: (n: any) => boolean) => g.reduce((a, seg) => a + pathStats(seg, pred).min, 0);
    const tutors = sum(n => n.type === 'tutor'), relearners = sum(n => n.type === 'relearner'), camps = sum(n => !!n.camp);
    assert.ok(tutors >= 1 && tutors <= 2, 'tutors ' + tutors); assert.equal(relearners, 1); assert.equal(camps, linear(seed).flat().filter(n => n.camp).length); assert.ok(camps <= 5, 'camps ' + camps);   // = the linear camp count (3..5, fewer only when a map has fewer events)
    assert.equal(sum(n => n.rival !== undefined), 6);
  }
  assert.ok(forked > 5000 * 5, 'most Gym stages 2..8 fork: ' + forked); void laneStages;
});

test('structure: edges only to the next rank, boss last and single, lanes 2..3, no orphan; Gym 1 and Elite / Champion stay chains; tutorial rival first', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const g = generateRouteMap(seed, DEFAULT_ROUTE_RULES, true);
    g.forEach((seg, s) => {
      if (s === 0 || s >= GYMS) seg.forEach((n, i) => { assert.equal(n.rank, i); assert.deepEqual(n.next, i + 1 < seg.length ? [i + 1] : []); });
      const lanes = new Set(seg.filter(n => n.next!.length > 0).map(n => n.lane)); if (s >= 1 && s < GYMS) assert.ok(Math.max(...lanes) <= 2);
      assert.equal(seg.filter(n => n.rank === seg.at(-1)!.rank).length, 1);
      assert.equal(new Set(seg.map(n => n.seed)).size, seg.length, 'node seeds are unique');
    });
    assert.equal(g[0][0].rival, 0); assert.equal(g[0][0].type, 'trainer');
    for (let s = 1; s < GYMS; s++) { const seg = g[s]; assert.ok(seg[0].next!.length >= 2, 'entry forks (seed ' + seed + ' stage ' + s + ')'); assert.ok(pathStats(seg, () => true).paths >= 2); }
  }
});

test('linear equivalence: every node of the old map keeps its seed and type in the graph; branching off (and Gym 1 / Elite stages) = the old chain with id = rank = index, next = [index + 1]', () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const lin = linear(seed), off = generateRouteMap(seed, OFF, true), on = generateRouteMap(seed, DEFAULT_ROUTE_RULES, true);
    lin.forEach((seg, s) => {
      assert.deepEqual(off[s].map(strip), seg); off[s].forEach((n, i) => { assert.equal(n.id, i); assert.equal(n.rank, i); assert.equal(n.lane, 0); assert.deepEqual(n.next, i + 1 < seg.length ? [i + 1] : []); });
      if (s === 0 || s >= GYMS) assert.deepEqual(on[s].map(strip), off[s].map(strip));
      for (const n of seg) { const m = on[s].find(x => x.seed === n.seed)!; assert.ok(m, `seed ${seed} stage ${s}: node lost`); assert.equal(m.type, n.type); assert.equal(m.rival, n.rival); assert.equal(m.camp, n.camp); }   // a camp may NOT move to another type
    });
    assert.deepEqual(validateRouteGraph(off), []);
  }
  // Classic (ROM-rules) runs never fork
  const c = generateRouteMap(5, DEFAULT_ROUTE_RULES, false); c.forEach(seg => seg.forEach((n, i) => assert.deepEqual(n.next, i + 1 < seg.length ? [i + 1] : [])));
});

test('determinism + save round trip; checkRun accepts the graph and rejects a broken one', () => {
  for (const seed of [1, 7, 99]) assert.deepEqual(generateRouteMap(seed, DEFAULT_ROUTE_RULES, true), generateRouteMap(seed, DEFAULT_ROUTE_RULES, true));
  const run = fakeRun(7); placeAt(run, 3, 4); run.options = [4, 5].filter(i => run.nodes[3][i]);
  const txt = encodeSave({ ...run, levels: true, warriors: [] } as unknown as RunState, { screen: 'map', savedAt: 1 });
  const d = decodeSave(txt); assert.ok(d.ok, d.ok ? '' : d.message); if (!d.ok) return;
  assert.deepEqual(d.save.run.nodes, run.nodes); assert.deepEqual(d.save.run.trail, run.trail); assert.equal(d.save.run.node, 4);
  const bad = JSON.parse(txt); bad.run.nodes[3][1].next = [0]; delete bad.sum; assert.equal(decodeSave(JSON.stringify(bad)).ok, false);
  const bt = JSON.parse(txt); bt.run.trail[3] = [999]; assert.equal(decodeSave(JSON.stringify(bt)).ok, false);
  const old = JSON.parse(txt); old.v = 4; assert.deepEqual([decodeSave(JSON.stringify(old)).ok], [false]);
});

test('chooseNext: only the successors of the node just left, once; the default route follows the first edge; trail = the path; stageProgress = the old linear index', () => {
  const run = fakeRun(11, DEFAULT_ROUTE_RULES); skipNode(run);   // Gym 1 chain: entry -> next
  assert.equal(run.node, 1); assert.equal(run.options, undefined); assert.equal(stageProgress(run), 1);
  assert.throws(() => chooseNext(run, 2), /not a choice/);
  placeAt(run, 2, 0); skipNode(run);   // stage 2 entry -> fork
  const g = runGraph(run); assert.equal(g.stage, 2); assert.ok(g.options.length >= 2); assert.equal(run.node, g.options[0]); assert.deepEqual(g.visited, [0]); assert.equal(stageProgress(run), 1);
  const pick = g.options.at(-1)!; assert.throws(() => chooseNext(run, 0), /not a choice/); assert.throws(() => chooseNext(run, g.nodes.length - 1), /not a choice/);
  run.pending = { kind: 'relearner' }; assert.throws(() => chooseNext(run, pick), /finish/); run.pending = null;
  chooseNext(run, pick); assert.equal(run.node, pick); assert.equal(run.options, undefined); assert.throws(() => chooseNext(run, pick), /not a choice/);
  // walk to the boss on random edges: the trail is a real path, the battle count equals the invariant, then the next stage starts at its entry
  let guard = 0; const seg = run.nodes[2];
  while (run.stage === 2 && guard++ < 50) { skipNode(run); if (run.options) chooseNext(run, run.options[run.options.length - 1]); }
  assert.equal(run.stage, 3); assert.equal(run.node, 0);
  const tr = run.trail[2]; assert.equal(tr[0], 0); assert.equal(seg[tr.at(-1)!].type, 'gym');
  tr.forEach((id, i) => { if (i) assert.ok(seg[tr[i - 1]].next!.includes(id)); });
  assert.equal(tr.filter(id => isBattleType(seg[id].type)).length, battles(seg).min);
});

test('debug: skipNode follows the default route to the end (won), placeAt / jumps give a consistent trail and the right trainer ordinal', () => {
  const run = fakeRun(21); let guard = 0; while (run.phase === 'map' && run.status === 'active' && guard++ < 200) skipNode(run);
  assert.equal(run.status, 'won'); assert.equal(guard, run.nodes.reduce((a, seg) => a + defaultPath(seg).length, 0));
  assert.equal(trainersFought(run), 0 + run.nodes.flat().length * 0 + run.trail.reduce((a, t, s) => a + t.filter(id => run.nodes[s][id].type === 'trainer').length, 0));
  const j = fakeRun(21); placeAt(j, 5, j.nodes[5].length - 1);
  assert.equal(j.stage, 5); assert.equal(j.trail.length, STAGES); assert.equal(stageProgress(j), runGraph(j).visited.length);
  assert.equal(trainersFought(j), 5 * 2 + (j.nodes[5].length > 0 ? 2 : 0) - 0);   // 2 trainers per Gym stage; Gym 6 boss reached => both of its trainers behind
  placeAt(j, 99, 99); assert.equal(j.stage, 12);
});

test('parameters: lanes / laneRanks / hole / diag / pool change the shape but never the invariant; branching off or stage window limit forking', () => {
  for (const f of [(r: any) => { r.branching.lanes = { min: 4, max: 4 }; r.branching.laneRanks = 4; }, (r: any) => { r.branching.lanes = { min: 2, max: 2 }; r.branching.laneRanks = 1; }, (r: any) => { r.branching.hole = 0.9; r.branching.diag = 1; r.branching.maxCrossings = 3; r.branching.laneRanks = 3; }, (r: any) => { r.branching.pool = { wild: 0, shop: 0, event: 1 }; }, (r: any) => { r.branching.firstStage = 3; r.branching.lastStage = 5; }]) {
    const rules = rulesWith(f);
    for (let seed = 1; seed <= 400; seed++) { const g = generateRouteMap(seed, rules, true); assert.deepEqual(validateRouteGraph(g), [], 'seed ' + seed); assert.equal(g.reduce((a, seg) => a + battles(seg).min, 0), 29); }
  }
  const w = generateRouteMap(3, rulesWith(r => { r.branching.firstStage = 3; r.branching.lastStage = 5; }), true);
  w.forEach((seg, s) => assert.equal(seg.some(n => n.next!.length > 1), s >= 3 && s <= 5, 'stage ' + s));
  assert.throws(() => rulesWith(r => { r.branching.lanes = { min: 3, max: 2 }; }), /lanes/);
  assert.throws(() => rulesWith(r => { r.branching.pool = { wild: 0, shop: 0, event: 0 }; }), /weight/);
  assert.throws(() => rulesWith(r => { r.branching.firstStage = 0; }), /firstStage/);
});

test('the validator catches a broken graph (unequal battles per path, dead end, skipped rank)', () => {
  let g = generateRouteMap(8, DEFAULT_ROUTE_RULES, true), s = 0, seed = 8;
  for (; seed < 200; seed++) { g = generateRouteMap(seed, DEFAULT_ROUTE_RULES, true); s = g.findIndex((seg, i) => i >= 1 && i < GYMS && seg.some(n => n.rank === 1 && !isBattleType(n.type))); if (s >= 0) break; }
  const m = clone(g); m[s].find(n => n.rank === 1 && !isBattleType(n.type))!.type = 'trainer';   // one lane node of a non-battle rank turns into a fight: that path now holds one more battle
  assert.ok(validateRouteGraph(m).some(e => /battle nodes differ/.test(e)), 'seed ' + seed + ' stage ' + s);
  const d = clone(g); d[s][1].next = []; assert.ok(validateRouteGraph(d).some(e => /dead end/.test(e)));
  const k = clone(g); k[s][0].next = [k[s].length - 1]; assert.ok(validateRouteGraph(k).some(e => /next rank/.test(e)));
});

test('sibling rule over 3000 seeds: the options of a NON-battle, non-camp lane rank always differ in kind (no fork of two wild / two shops); battle and camp ranks are forced by the invariants; deterministic', () => {
  const kind = (n: any): string => n.camp ? 'camp' : n.type;
  let ranks = 0, forcedSame = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const g = generateRouteMap(seed, DEFAULT_ROUTE_RULES, true);
    assert.deepEqual(g, generateRouteMap(seed, DEFAULT_ROUTE_RULES, true), 'deterministic ' + seed);
    g.forEach((seg, s) => {
      if (s === 0) assert.deepEqual(validateRouteGraph(g), []);
      const byRank = new Map<number, any[]>(); seg.forEach(n => (byRank.get(n.rank!) ?? byRank.set(n.rank!, []).get(n.rank!)!).push(n));
      for (const rk of byRank.values()) {
        if (rk.length < 2) continue; ranks++;
        const ks = rk.map(kind);
        if (new Set(ks).size === ks.length) continue;
        forcedSame++;
        assert.ok(ks.every(k => k === 'trainer') || ks.every(k => k === 'camp'), `seed ${seed} stage ${s}: identical kinds ${ks} on a free rank`);
      }
      // successors of one node are in one rank, so the same holds for the options at a fork
      for (const n of seg) { const ks = n.next!.map(j => kind(seg[j])); if (new Set(ks).size < ks.length) assert.ok(ks.every(k => k === 'trainer' || k === 'camp') && new Set(ks).size === 1, `seed ${seed} stage ${s} node ${n.id}: ${ks}`); }
    });
  }
  assert.ok(ranks > 10000 && forcedSame < ranks);
});

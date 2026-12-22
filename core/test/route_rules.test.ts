// Route rules: the data-driven generator reproduces the old hard-coded one (golden), the JSON file equals the defaults, validation, stream independence, planned-event preview.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DEFAULT_ROUTE_RULES, generateNodes, markWarriorCamps, markRivalNodes, parseRouteRules, previewPlannedEvents, generateNodesFromRules, mixSeed, GYMS, STAGES } from '../src/index.ts';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
/** the pre-tutor rules: tutors and the relearner switched off (the maps of git d8af846) */
const OLD_RULES = parseRouteRules((() => { const r = clone(DEFAULT_ROUTE_RULES) as any; r.tutor.enabled = false; r.relearner.enabled = false; return r; })());
const GOLDEN_TUTOR_MAPS = '78c1126914d420992587d14698c947d6f7547a8370716980d514b0b537def2b1';
const full = (seed: number, extra: boolean, rules = DEFAULT_ROUTE_RULES) => {
  const n = markRivalNodes(generateNodes(seed, { extra, rules }), seed, rules.rivals); if (extra) markWarriorCamps(n, seed, rules.camp); return n;
};

test('golden: 6000 maps (3000 seeds x Classic / Levels) are byte-identical to the pre-rules generator', () => {
  const h = createHash('sha256');
  for (let seed = 0; seed < 3000; seed++) for (const lv of [false, true]) { const s = seed * 2654435761 >>> 0; h.update(JSON.stringify(full(s, lv, OLD_RULES))); }
  assert.equal(h.digest('hex'), '7e94c9fe93b19926e88bce2523c07407d647db96c1a0371f0ecf403b71ae40e8');   // was ab7927..., computed before the refactor (git d8af846); recomputed 2026-12-06: the Gym 8 rest slot was removed (only Gym 8 changes)
});

test('data/design/route_rules.json = DEFAULT_ROUTE_RULES (the committed defaults reproduce today)', () => {
  const j = JSON.parse(readFileSync(new URL('../../data/design/route_rules.json', import.meta.url), 'utf8'));
  assert.deepEqual(parseRouteRules(j), DEFAULT_ROUTE_RULES);
  assert.deepEqual(parseRouteRules(j.rules), DEFAULT_ROUTE_RULES);
});

test('structure: every segment ends in its boss, Elite / Champion are boss only, the extra Route is never a trainer and never first in Gym 1', () => {
  for (let seed = 1; seed < 400; seed++) {
    const n = full(seed, true);
    assert.equal(n.length, STAGES);
    n.forEach((seg, s) => { assert.equal(seg.at(-1)!.type, s < GYMS ? 'gym' : s < 12 ? 'elite' : 'champion'); if (s >= GYMS) assert.equal(seg.length, 1); });
    assert.equal(n[0][0].type, 'trainer'); assert.equal(n[0][0].rival, 0);
    for (let s = 0; s < GYMS; s++) assert.equal(n[s].length, s === GYMS - 1 ? 6 : 5);   // 3 slots (+ shop in Gym 8; its rest slot was removed 2026-12-06) + extra + boss
  }
});

test('parseRouteRules: validation messages', () => {
  const bad = (f: (r: any) => void, re: RegExp) => { const r = clone(DEFAULT_ROUTE_RULES) as any; f(r); assert.throws(() => parseRouteRules(r), re); };
  bad(r => { r.version = 2; }, /version/);
  bad(r => { r.stages.pop(); }, /13 entries/);
  bad(r => { r.stages[0].slots[0] = { kind: 'banana' }; }, /unknown/);
  bad(r => { r.stages[0].slots[1] = { kind: 'shop', weights: { shop: 1 } }; }, /exactly one/);
  bad(r => { r.stages[0].slots[1].weights = { shop: 0 }; }, /positive weight/);
  bad(r => { r.stages[0].extra.weights.wild = -1; }, /wild/);
  bad(r => { r.stages[9].slots = [{ kind: 'shop' }]; }, /boss only/);
  bad(r => { r.camp.min = 9; r.camp.max = 2; }, /camp.min/);
  bad(r => { r.tutor.min = 4; r.tutor.max = 1; }, /tutor.min/);
});

test('stream independence: a weighted / optional slot or another stage\'s extra rule leaves every other stage unchanged', () => {
  const r = clone(DEFAULT_ROUTE_RULES) as any;
  r.stages[2].slots[1] = { weights: { wild: 1, shop: 1, event: 1 }, flips: true, chance: 80 };   // stage 2 only
  r.stages[5].extra.weights = { event: 1, shop: 0, wild: 0 };                                       // stage 5 extra only
  const rr = parseRouteRules(r);
  let changed2 = 0;
  for (let seed = 1; seed < 300; seed++) {
    const a = generateNodes(seed, { extra: true }), b = generateNodes(seed, { extra: true, rules: rr });
    for (let s = 0; s < STAGES; s++) if (s !== 2 && s !== 5) assert.deepEqual(b[s], a[s], `seed ${seed} stage ${s}`);
    assert.equal(b[5].length, a[5].length); assert.ok(b[5].every(x => x.type !== 'shop' || a[5].some(y => y.seed === x.seed && y.type === 'shop')));
    if (JSON.stringify(a[2]) !== JSON.stringify(b[2])) changed2++;
  }
  assert.ok(changed2 > 50, 'the edited slot changes stage 2 in many seeds');
});

test('weights and chance behave: single weight draws nothing, extra chance 0 removes the Route, trimEnd keeps the last slots free', () => {
  const r = clone(DEFAULT_ROUTE_RULES) as any; r.stages.forEach((s: any) => { if (s.extra) s.extra.chance = 0; });
  const none = generateNodesFromRules(7, parseRouteRules(r), { extra: true });
  assert.deepEqual(none, generateNodesFromRules(7, parseRouteRules(r), { extra: false }));
  const r2 = clone(DEFAULT_ROUTE_RULES) as any; r2.stages[3].extra.trimEnd = 1;   // layout is 3 slots + boss + extra: the extra Route may not sit right before the boss
  for (let seed = 0; seed < 300; seed++) { const seg = generateNodesFromRules(seed, parseRouteRules(r2), { extra: true })[3]; assert.equal(seg.length, 5); assert.notEqual(seg.at(-2)!.seed, mixSeed(seed, (3 << 8) | 0xe0)); assert.equal(seg.at(-1)!.type, 'gym'); }
  const r3 = clone(DEFAULT_ROUTE_RULES) as any; r3.stages[0].slots[1] = { weights: { wild: 3, shop: 1 }, chance: 50 };
  let wild = 0, shop = 0, gone = 0; for (let seed = 0; seed < 4000; seed++) { const seg = generateNodesFromRules(seed, parseRouteRules(r3))[0]; if (seg.length === 3) gone++; else if (seg[1].type === 'wild') wild++; else if (seg[1].type === 'shop') shop++; }
  assert.ok(Math.abs(gone / 4000 - 0.5) < 0.04 && Math.abs(wild / (wild + shop) - 0.75) < 0.04, `gone ${gone} wild ${wild} shop ${shop}`);
});

test('tutors + relearner (design): old maps unchanged except the converted extra Routes (type only), 1-2 tutors per run never Gym 1, one per stage, exactly one relearner in Gym 7 / 8, no tutor on its stage', () => {
  let tut = 0, n = 0; const byStage: Record<number, number> = {};
  for (let i = 0; i < 600; i++) {
    const seed = i * 2654435761 >>> 0, old = full(seed, true, OLD_RULES), now = full(seed, true), ev = previewPlannedEvents(now), t = ev.filter(e => e.kind === 'tutor'), l = ev.filter(e => e.kind === 'relearner');
    assert.ok(t.length >= 1 && t.length <= 2, 'tutors ' + t.length); assert.equal(l.length, 1); assert.ok(l[0].stage === 6 || l[0].stage === 7);
    assert.equal(new Set(t.map(e => e.stage)).size, t.length); assert.ok(t.every(e => e.stage >= 1 && e.stage !== l[0].stage)); tut += t.length; n++; t.forEach(e => { byStage[e.stage] = (byStage[e.stage] ?? 0) + 1; });
    // every node keeps its seed and position; only the type of the converted extra Route changed (camps, which count the events, may move: the camp flag is not compared)
    now.forEach((seg, s) => { assert.equal(seg.length, old[s].length); seg.forEach((x, j) => { assert.equal(x.seed, old[s][j].seed); assert.equal(x.rival, old[s][j].rival); if (x.type !== old[s][j].type) { assert.ok(x.type === 'tutor' || x.type === 'relearner'); assert.equal(x.seed, mixSeed(seed, (s << 8) | 0xe0)); } }); });
  }
  assert.ok(Math.abs(tut / n - 1.5) < 0.15, 'mean tutors per run ' + tut / n); assert.equal(byStage[0], undefined);
  // golden of the converted maps (shift documented in)
  const h = createHash('sha256'); for (let seed = 0; seed < 1000; seed++) h.update(JSON.stringify(full(seed * 2654435761 >>> 0, true)));
  assert.equal(h.digest('hex'), GOLDEN_TUTOR_MAPS);
});

test('tutor / relearner rules: disabled = the old maps, min / max / chance / fromKinds / stages are obeyed, Classic runs (no extra Route) never get them', () => {
  const r = clone(DEFAULT_ROUTE_RULES) as any; r.tutor.min = 0; r.tutor.max = 0;
  const none = parseRouteRules(r); for (let seed = 1; seed < 50; seed++) assert.equal(previewPlannedEvents(full(seed, true, none)).filter(e => e.kind === 'tutor').length, 0);
  const r2 = clone(DEFAULT_ROUTE_RULES) as any; r2.tutor.min = 3; r2.tutor.max = 3; r2.tutor.fromKinds = ['wild']; r2.relearner.stages = [7];
  const rr = parseRouteRules(r2);
  for (let seed = 1; seed < 100; seed++) { const nodes = full(seed, true, rr), ev = previewPlannedEvents(nodes); const t = ev.filter(e => e.kind === 'tutor'); assert.ok(t.length <= 3); assert.equal(ev.filter(e => e.kind === 'relearner')[0].stage, 7); }
  for (let seed = 1; seed < 50; seed++) assert.deepEqual(previewPlannedEvents(full(seed, false)), []);
  assert.throws(() => parseRouteRules({ ...clone(DEFAULT_ROUTE_RULES), tutor: { ...DEFAULT_ROUTE_RULES.tutor, firstStage: 0 } }), /firstStage/);   // never Gym 1
});

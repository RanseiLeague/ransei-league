// Run variety (arenapick.js): quota plan (every base theme at least once and at most twice over the 8 stages, swaps from the place's own set, secondaries from a per-run bag), deficit layouts (never twice in a row, even, boss pool), soft preferences.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore plain JS lab modules
import { pickArena, remember, planRun, regionOfPlace, regionSet, baseOf, REGION_SETS, GENERATABLE, GENERAL_LAYOUTS, BOSS_LAYOUTS, layoutWeights, LAYOUT_SOFT } from '../../labs/mapbuilder/arenapick.js';
const mix = (a: number, b: number) => { let h = (a ^ Math.imul(b + 0x9e3779b9, 0x85ebca6b)) >>> 0; h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; return (h ^ (h >>> 13)) >>> 0; };
const deps = { mixSeed: mix, streamFrom: (s: number) => { let a = s >>> 0; return { rng: () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } }; }, randInt: (rng: () => number, n: number) => Math.floor(rng() * n) };
const PLACES = Object.keys(REGION_SETS).filter(p => p !== '14').map(Number);
const orderOf = (seed: number) => PLACES.map(p => [mix(seed, p), p]).sort((a: any, b: any) => a[0] - b[0]).map((x: any) => x[1]).slice(0, 8);
test('quota plan: every base at least once and at most twice, deterministic, swaps stay in the place set, secondaries valid', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const order = orderOf(seed), a = planRun(deps, seed, order), b = planRun(deps, seed, order); assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
    const cnt: any = {}; for (const pl of order) { const e = a[pl]; cnt[e.primary] = (cnt[e.primary] || 0) + 1; assert.ok(regionSet(pl).some((t: string) => baseOf(t) === e.primary), `place ${pl}: ${e.primary} not in its set`); assert.ok(regionSet(pl).includes(e.secondary) && e.secondary !== e.primaryId, 'secondary from the set'); }
    for (const t of GENERATABLE) assert.ok(cnt[t] >= 1 && cnt[t] <= 2, `seed ${seed}: ${t} x${cnt[t] || 0}`);
  }
});
test('quota plan: a lab override is left alone; regionOfPlace carries the plan', () => {
  const order = orderOf(5), pl = order[0], plan = planRun(deps, 5, order, { [pl]: '38' }); assert.equal(plan[pl].primary, '38');
  const reg = regionOfPlace(deps, 5, pl, null, plan); assert.equal(reg.primary, plan[pl].primary); assert.equal(reg.secondary, plan[pl].secondary);
});
test('layouts: deficit weighting, never twice in a row, boss pool, even spread, preferred layouts weigh x2', () => {
  const lw = layoutWeights(GENERAL_LAYOUTS, 'hill', {}, '33'); assert.ok(!lw.some((x: any) => x.layout === 'hill')); assert.equal(lw.find((x: any) => x.layout === 'ridges').weight, 2); assert.equal(lw.find((x: any) => x.layout === 'lanes').weight, 1);
  assert.ok(layoutWeights(GENERAL_LAYOUTS, null, { crossing: 5 }, '35').find((x: any) => x.layout === 'crossing').weight < 1, 'overused layout is down-weighted');
  const share: any = {}; let imm = 0, n = 0;
  for (let seed = 1; seed <= 100; seed++) { let hist: any = { recent: [], usedOriginals: [], themes: [], e4: [] }, prev = null;
    for (let i = 0; i < 30; i++) { const boss = i % 4 === 3, p = pickArena({ runSeed: seed, nodeSeed: mix(seed, i + 1), nodeType: boss ? 'gym' : 'trainer', units: 5, region: { place: 1, primary: '33', secondary: null }, originals: [], history: hist }, deps, { originalShare: { general: 0, boss: 0 } });
      const l = p.recipe.layout; if (boss) assert.ok(BOSS_LAYOUTS.includes(l), l); else { share[l] = (share[l] || 0) + 1; n++; } if (l === prev) imm++; prev = l; hist = remember(hist, p); } }
  assert.equal(imm, 0, 'never the same layout twice in a row');
  for (const l of GENERAL_LAYOUTS) { const f = (share[l] || 0) / n; assert.ok(f > 0.07 && f < 0.17, `${l} ${f}`); }
  assert.ok((share.ridges + share.hill + share.bowl) / n > 3 / 9, 'Ember Cave preferences show');
  assert.deepEqual(Object.keys(LAYOUT_SOFT).sort(), [...GENERATABLE].sort());
});
test('the why line shows the quota swap and the layout weights', () => {
  const order = orderOf(3), plan = planRun(deps, 3, order), sw = order.find((pl: number) => plan[pl].swapped); if (sw === undefined) return; const reg = regionOfPlace(deps, 3, sw, null, plan);
  const p = pickArena({ runSeed: 3, nodeSeed: 9, nodeType: 'trainer', units: 3, region: reg, originals: [], history: { recent: [], usedOriginals: [] } }, deps, { originalShare: { general: 0, boss: 0 } });
  assert.ok(p.why.some((w: string) => w.startsWith('quota swap')) && p.why.some((w: string) => w.includes('deficit weighting')));
});

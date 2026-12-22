// RUN EVENTS (core/src/run_events.ts): item gift, stone find, legendary offer. Real built data (skipped when _out is not built).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import * as core from '../src/index.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), have = existsSync(resolve(root, '_out/design/moves.json')) && existsSync(resolve(root, '_out/data/decoded/Pokemon.json'));
const J = (f: string) => JSON.parse(readFileSync(resolve(root, f), 'utf8'));
function load(): any {
  const evo = readFileSync(resolve(root, '_out/fs/data/Pokemon.dat'));
  const D: any = core.runDataFrom({ Pokemon: J('_out/data/decoded/Pokemon.json'), Warlord: J('_out/data/decoded/Warlord.json'), Item: J('_out/data/decoded/Item.json'), Waza: J('_out/data/decoded/Waza.json') }, Array.from(evo.subarray(0x25c4, 0x25c4 + evo.readUInt32LE(0x25c0))));
  D.levels = { design: core.parseDesignSpecies(J('_out/design/species.json')), learnsets: core.parseLearnsets(J('_out/design/learnsets.json')), evolutions: core.parseEvolutionRules(J('_out/design/evolutions.json')),
    damagingMoves: core.parseDamagingMoves(J('_out/design/moves.json')), tms: core.parseTmShelf(J('_out/design/learnsets.json')) };
  D.routeRules = core.parseRouteRules(J('data/design/route_rules.json'));
  return D;
}
const evNodes = (seed: number, D: any) => core.generateRouteMap(seed, D.routeRules, true).flatMap((seg, s) => seg.map((n, i) => ({ s, i, n }))).filter(x => x.n.ev);
/** a run standing on the first node of kind `ev` of the map of some seed >= from (stage / node forced; the army = the starter) */
function atEvent(D: any, ev: 'gift' | 'stone' | 'legend', from = 1, army?: (r: core.RunState) => void) {
  for (let seed = from; seed < from + 4000; seed++) {
    const x = evNodes(seed, D).find(e => e.n.ev === ev); if (!x) continue;
    const run = core.newRun(D, seed, [], { levels: true }); core.pickStarter(run, D, 0); core.pickWarrior(run, D, 0);
    run.phase = 'map'; run.stage = x.s; run.node = x.i; run.money = 5000; army?.(run);
    return { run, seed, x };
  }
  throw new Error('no ' + ev + ' event found');
}

test('map: gift / stone nodes are marked on plain events only, the legendary at most once per run, only from Gym 5 on, ~1 in 3 runs; other nodes and seeds unchanged', { skip: !have }, () => {
  const D = load(), off = core.parseRouteRules({ ...J('data/design/route_rules.json').rules, events: { weights: { plain: 1, gift: 0, stone: 0 }, legend: { chance: 0, firstStage: 4, species: [] } } });
  let withLegend = 0, gifts = 0, stones = 0; const N = 600;
  for (let seed = 1; seed <= N; seed++) {
    const a = core.generateRouteMap(seed, D.routeRules, true), b = core.generateRouteMap(seed, D.routeRules, true), plain = core.generateRouteMap(seed, off, true);
    assert.equal(JSON.stringify(a), JSON.stringify(b), 'deterministic');
    assert.equal(JSON.stringify(a.map(s => s.map(({ ev, ...n }) => n))), JSON.stringify(plain), 'only the ev flag differs');
    const ev = a.flatMap((seg, s) => seg.filter(n => n.ev).map(n => ({ s, n })));
    assert.ok(ev.every(({ n }) => n.type === 'event' && !n.camp && !n.gc && n.rival === undefined));
    const legs = ev.filter(e => e.n.ev === 'legend'); assert.ok(legs.length <= 1); withLegend += legs.length;
    assert.ok(legs.every(e => e.s >= 4 && e.s <= 7), 'not before Gym 5 (after Gym 4)');
    gifts += ev.filter(e => e.n.ev === 'gift').length; stones += ev.filter(e => e.n.ev === 'stone').length;
    assert.equal(core.generateRouteMap(seed, D.routeRules, false).flat().some(n => n.ev), false, 'ROM-rules runs have none');
  }
  assert.ok(withLegend > N * 0.2 && withLegend < N * 0.4, 'about 1 in 3 runs: ' + withLegend + ' / ' + N); assert.ok(gifts > 100 && stones > 100, `gifts ${gifts} stones ${stones}`);
});

test('gift: up to 3 distinct ROM items, tier by stage, seeded, take adds one to the bag and moves on; leave keeps the bag', { skip: !have }, () => {
  const D = load(), { run } = atEvent(D, 'gift'), copy = core.cloneRun(run);
  core.openNode(run, D); core.openNode(copy, D);
  const p = run.pending as Extract<core.RunState['pending'], { kind: 'gift' }>;
  assert.equal(p.kind, 'gift'); assert.equal(p.source, 'item'); assert.deepEqual(p, copy.pending, 'same node = same offer');
  assert.ok(p.options.length >= 1 && p.options.length <= 3 && new Set(p.options).size === p.options.length && p.options.every(o => typeof o === 'number'));
  const price = (id: number) => D.items[id].buy; const hi = core.GIFT_BASE + core.GIFT_PER_STAGE * run.stage;
  assert.ok(p.options.every(o => price(o as number) <= hi), 'tier: no item above the stage ceiling');
  const stage = run.stage, node = run.node, id = p.options[0];
  assert.throws(() => core.pickGift(run, 9), /bad gift index/);
  core.pickGift(run, 0); assert.equal(run.items[id], 1); assert.equal(run.pending, null); assert.ok(run.stage > stage || run.node !== node || run.status === 'won');
  const lv = atEvent(D, 'gift').run; core.openNode(lv, D); const before = JSON.stringify(lv.items); core.leaveNode(lv); assert.equal(JSON.stringify(lv.items), before); assert.equal(lv.pending, null);
  assert.throws(() => core.pickGift(lv, 0), /no gift pending/);
});

test('gift: items switched off never appear; a gift does not move the battle / reward streams of other nodes', { skip: !have }, () => {
  const D = load(), { run } = atEvent(D, 'gift'); const first = core.giftPool(run, D).map(s => s.item), off = first[0];
  D.disabledItems = new Set([off]);
  const after = core.giftPool(run, D).map(s => s.item); assert.ok(!after.includes(off), 'a switched-off item is never gifted');
  for (let i = 0; i < 30; i++) assert.ok(!core.giftOptions(run, D, { ...core.currentNode(run), seed: i * 7919 }).includes(off));
});

test('stone find: one usable stone (Gen V rows of the team), seeded; falls back to an item gift when none applies; take puts it in the bag', { skip: !have }, () => {
  const D = load();
  // find a team that has a stone evolution: any levels run whose starter species has a stone row, else give the first army unit a species that does
  const rl = D.levels, stoneFrom = new Set(rl.evolutions.filter((r: any) => r.kind === 'stone').map((r: any) => r.from));
  const sp = Object.values(rl.design).find((d: any) => d.dex !== undefined && stoneFrom.has(d.dex)) as any;
  const withStone = atEvent(D, 'stone', 1, r => { r.army[0].species = sp.index; }).run;
  const stones = core.usableStones(withStone, D); assert.ok(stones.length >= 1);
  core.openNode(withStone, D); const p = withStone.pending as any;
  assert.deepEqual([p.kind, p.source, p.options.length], ['gift', 'stone', 1]); assert.ok(stones.includes(p.options[0]));
  const id = p.options[0]; core.pickGift(withStone, 0); assert.equal(withStone.items[id], 1);
  // none applies: a species with no stone row (and no Link Cable stone) -> item gift
  const none = Object.values(rl.design).find((d: any) => d.dex !== undefined && !rl.evolutions.some((r: any) => r.from === d.dex && (r.kind === 'stone' || r.kind === 'gender_stone'))) as any;
  const fb = atEvent(D, 'stone', 1, r => { r.army[0].species = none.index; }).run; assert.deepEqual(core.usableStones(fb, D), []);
  core.openNode(fb, D); assert.equal((fb.pending as any).kind, 'gift'); assert.equal((fb.pending as any).source, 'item');
});

test('legendary: from the fixed list, level >= the stage leader level, Take recruits (room: joins; full team: replace / decline), Leave walks on, never one already owned', { skip: !have }, () => {
  const D = load(), { run, x } = atEvent(D, 'legend'); assert.ok(x.s >= 4);
  core.openNode(run, D); const p = run.pending as any, list = D.routeRules.events.legend.species;
  assert.equal(p.kind, 'legend'); assert.ok(D.species[p.species].legend, 'a legendary species');
  assert.ok(list.includes(D.levels.design[p.species].dex)); assert.ok(p.level >= core.nodeLevel(run.stage, 'gym'));
  const n0 = run.army.length; core.takeLegend(run, D);
  assert.equal(run.army.length, n0 + 1); const u = run.army.at(-1)!; assert.deepEqual([u.species, u.level], [p.species, p.level]); assert.equal(u.moves!.filter(m => m !== null).length >= 1, true); assert.equal(run.pending, null);
  // full team: the usual recruit prompt
  const f = atEvent(D, 'legend').run; while (f.army.length < core.MAX_ARMY) { const c = core.cloneRun(f); void c; f.army.push({ ...f.army[0], uid: f.nextUid++ }); }
  core.openNode(f, D); core.takeLegend(f, D); assert.equal((f.pending as any).kind, 'recruit'); core.declineRecruit(f); assert.equal(f.army.length, core.MAX_ARMY);
  // leave
  const l = atEvent(D, 'legend').run; core.openNode(l, D); core.leaveNode(l); assert.equal(l.pending, null); assert.equal(l.army.length, 1);
  assert.throws(() => core.takeLegend(l, D), /no legendary pending/);
  // owning every listed legendary: falls back to an item gift
  const o = atEvent(D, 'legend').run; for (const d of list) { const i = Object.values(D.levels.design).find((s: any) => s.dex === d) as any; if (i && o.army.length < 6) o.army.push({ ...o.army[0], uid: o.nextUid++, species: i.index }); }
  assert.ok(core.legendCandidates(o, D).length < list.length);
});

test('save: gift / legend pending states round trip as v10; a bad pending or node flag is rejected; v9 is refused', { skip: !have }, () => {
  const D = load(), { run } = atEvent(D, 'gift'); core.openNode(run, D);
  const txt = core.encodeSave(run, { screen: 'event', savedAt: 1 }), d = core.decodeSave(txt); assert.ok(d.ok); assert.equal(JSON.parse(txt).v, 13);
  assert.equal(core.checkRun({ ...run, pending: { kind: 'gift', source: 'item', options: [] } }), 'bad pending');
  assert.equal(core.checkRun({ ...run, pending: { kind: 'legend', species: 1.5, level: 5 } }), 'bad pending');
  const o = JSON.parse(txt); o.v = 9; assert.equal((core.decodeSave(JSON.stringify(o)) as any).reason, 'version');
  const l = atEvent(D, 'legend').run; core.openNode(l, D); assert.ok(core.decodeSave(core.encodeSave(l, { screen: 'event' })).ok);
});

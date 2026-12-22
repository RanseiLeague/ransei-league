// DEBUG JUMPS (core/src/run_debug.ts): a leveled-up team at any stage / node. Real built data (skipped when _out is not built).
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
  D.leaders = core.parseLeaders(J('data/design/leaders.json'));
  return D;
}
const fresh = (D: any, seed: number) => core.newRun(D, seed, [], { levels: true });
/** the whole legality check of a jumped run */
function legal(D: any, run: core.RunState) {
  const rl = D.levels, cfg = core.cfgOf(D);
  assert.equal(core.checkRun(JSON.parse(JSON.stringify(run))), null);
  assert.ok(run.army.length >= 1 && run.army.length <= 6); assert.equal(run.phase, 'map'); assert.equal(run.status, 'active'); assert.equal(run.pending, null);
  assert.equal(new Set(run.army.map(u => rl.design[u.species].dex)).size, run.army.length, 'one Pokemon per line');
  for (const u of run.army) {
    assert.ok(u.level! >= 1 && u.level! <= cfg.maxLevel); assert.equal(u.xp, u.level! ** 3);
    assert.ok(core.speciesMinLevel(rl, u.species) <= u.level!, 'evolved form is legal at its level');
    assert.ok(D.species[u.species].valid && !D.species[u.species].legend);
    const ls = rl.learnsets[rl.design[u.species].dex], ok = new Set([...(ls?.level ?? []).filter((r: any) => r.lv <= u.level!).map((r: any) => r.move), ...(ls?.tm ?? [])]);
    assert.equal(u.moves!.length, 4); assert.ok(u.moves!.some(m => m !== null && rl.damagingMoves.has(m)), 'a damaging move');
    for (const m of u.moves!) if (m !== null) assert.ok(ok.has(m), 'move legal for the species');
  }
  assert.equal(core.validateWarriors(run), null); assert.ok(run.money >= 0);
  assert.ok(Object.values(run.items).every(n => Number.isInteger(n) && n > 0 && n <= 20));
}

test('every stage: boss / entry targets give a legal team at the table level, a valid run, the same seed / map / leaders', { skip: !have }, () => {
  const D = load(), base = fresh(D, 77), lead = core.drawLeaderTypes(77);
  for (let stage = 0; stage < core.STAGES; stage++) for (const where of ['entry', 'boss'] as const) {
    const run = core.debugJump(base, D, { stage, where }), seg = run.nodes[stage];
    legal(D, run);
    assert.equal(run.stage, stage); assert.equal(run.node, where === 'boss' ? seg.length - 1 : 0);
    assert.equal(run.army.length, core.debugTeamSize(stage, where));
    const mean = run.army.reduce((a, u) => a + u.level!, 0) / run.army.length, want = core.debugMeanLevel(stage, where, run.node, seg.length);
    assert.ok(Math.abs(mean - want) <= 1, `stage ${stage} ${where}: mean ${mean} vs ${want}`);
    assert.equal(JSON.stringify(run.nodes), JSON.stringify(base.nodes), 'same map'); assert.deepEqual(run.world, base.world); assert.deepEqual(run.start.triple, base.start.triple);
    assert.deepEqual(core.drawLeaderTypes(run.seed), lead); assert.equal(run.seed, 77);
    assert.ok(run.debug && run.debug.jumps === 1); assert.ok(run.stage === stage);
    if (['trainer', 'gym', 'elite', 'champion'].includes(core.currentNode(run).type)) assert.ok(core.battleRequest(run, D).enemy.length >= 1);   // a battle node builds its request
  }
});
test('deterministic per seed and spec; the input is not changed; a second jump counts', { skip: !have }, () => {
  const D = load(), base = fresh(D, 5), before = JSON.stringify(base);
  const a = core.debugJump(base, D, { stage: 6, where: 'boss' }), b = core.debugJump(base, D, { stage: 6, where: 'boss' });
  assert.equal(JSON.stringify(a), JSON.stringify(b)); assert.equal(JSON.stringify(base), before);
  assert.notEqual(JSON.stringify(a.army.map(u => u.species)), JSON.stringify(core.debugJump(fresh(D, 6), D, { stage: 6, where: 'boss' }).army.map(u => u.species)), 'seeds differ');
  const c = core.debugJump(a, D, { stage: 2 }); assert.equal(c.debug!.jumps, 2); assert.equal(c.debug!.log.length, 2);
});
test('every team size 1..6 and a level override; bad sizes / levels throw', { skip: !have }, () => {
  const D = load(), base = fresh(D, 9);
  for (let n = 1; n <= 6; n++) for (const level of [5, 33, 100]) { const r = core.debugJump(base, D, { stage: 12, team: { mode: 'auto', size: n, level } }); legal(D, r); assert.equal(r.army.length, n); }
  assert.throws(() => core.debugJump(base, D, { stage: 3, team: { mode: 'auto', size: 7 } }), /team size/);
  assert.throws(() => core.debugJump(base, D, { stage: 3, team: { mode: 'auto', level: 101 } }), /level/);
  assert.throws(() => core.debugJump(base, D, { stage: 13 }), /stage/);
  assert.throws(() => core.debugJump(base, D, { stage: 9, where: { kind: 'shop' } }), /League/);
});
test('evolution lines follow the level: low levels never show an evolved form, high levels never a base form of an evolving line at its level', { skip: !have }, () => {
  const D = load(), rl = D.levels;
  for (let seed = 1; seed <= 20; seed++) {
    const lo = core.debugJump(fresh(D, seed), D, { stage: 0, team: { mode: 'auto', size: 6, level: 6 } });
    for (const u of lo.army) assert.ok(core.speciesMinLevel(rl, u.species) <= u.level!);
    const hi = core.debugJump(fresh(D, seed), D, { stage: 12, where: 'boss' });
    for (const u of hi.army) assert.ok(u.level! < core.speciesMaxLevel(rl, u.species), 'a line is evolved by its level: ' + D.species[u.species].name + ' ' + u.level);
  }
});
test('warriors: one per unit + a bench one, forms follow levels (40 / 60); counts are respected', { skip: !have }, () => {
  const D = load(), base = fresh(D, 3);
  const r = core.debugJump(base, D, { stage: 12, where: 'boss' }); assert.equal(r.warriors!.length, r.army.length + 1); assert.equal(core.warriorsFree(r).length, 1);
  assert.ok(r.warriors!.some(w => w.rank >= 2), 'a level 50+ team has wardrobe forms');
  const z = core.debugJump(base, D, { stage: 3, team: { mode: 'auto', warriors: 2, bench: 2 } }); assert.equal(z.warriors!.length, 4); assert.equal(z.army.filter(u => u.warlord >= 0).length, 2); core.validateWarriors(z);
  const none = core.debugJump(base, D, { stage: 3, team: { mode: 'auto', warriors: 0, bench: 0 } }); assert.equal(none.warriors!.length, 0);
});
test('money and bag: scaled by goldMult, the bag holds heals + usable stones; bag none / money given', { skip: !have }, () => {
  const D = load(), base = fresh(D, 4), cfg = core.cfgOf(D);
  const r = core.debugJump(base, D, { stage: 5 }); assert.equal(r.money, core.scaleGold(cfg, core.DEBUG_GOLD_START + core.DEBUG_GOLD_PER_STAGE * 5)); assert.ok(Object.keys(r.items).length >= 3);
  for (const [k, n] of Object.entries(r.items)) assert.ok(n <= core.DEBUG_BAG_EACH + 1);
  const e = core.debugJump(base, D, { stage: 5, bag: 'none', money: 12 }); assert.deepEqual(e.items, {}); assert.equal(e.money, 12);
});
test('node kinds: gift / stone / legend / camp / gamecorner / tutor / relearner / wild / shop / battle stand on a node of that kind and open it', { skip: !have }, () => {
  const D = load(), base = fresh(D, 21);
  for (const stage of [2, 5]) for (const kind of ['battle', 'wild', 'shop', 'event', 'gift', 'stone', 'legend', 'camp', 'gamecorner', 'tutor', 'relearner'] as const) {
    let run: core.RunState; try { run = core.debugJump(base, D, { stage, where: { kind } }); } catch (e) { assert.match(String(e), /no (battle|plain)/); continue; }
    legal(D, run); const n = core.currentNode(run);
    if (kind === 'battle') assert.equal(n.type, 'trainer'); else if (['gift', 'stone', 'legend'].includes(kind)) assert.equal(n.ev, kind); else if (kind === 'camp') assert.ok(n.camp); else if (kind === 'gamecorner') assert.ok(n.gc); else if (kind === 'event') assert.ok(n.type === 'event' && !n.camp && !n.gc && !n.ev); else assert.equal(n.type, kind);
    if (kind !== 'battle' && kind !== 'shop') { core.openNode(run, D); assert.ok(run.pending, kind + ' opens a pending choice'); if (kind === 'legend') assert.equal(run.pending!.kind, 'legend'); if (kind === 'gift' || kind === 'stone') assert.equal(run.pending!.kind, 'gift'); if (kind === 'stone') assert.equal((run.pending as any).source, 'stone', 'a debug Stone find is a stone find, not an item gift (QA F13)'); if (kind === 'gift') assert.equal((run.pending as any).source, 'item'); }
    assert.ok(run.debug!.log.length === 1);
  }
});
test('custom team: species, level, moves, item; illegal specs throw', { skip: !have }, () => {
  const D = load(), rl = D.levels, base = fresh(D, 8), sp = D.species.find((s: any) => s.valid && !s.legend && core.speciesMinLevel(rl, s.id) <= 1 && rl.design[s.id]);
  const dex = rl.design[sp.id].dex, ls = rl.learnsets[dex], mv = ls.level.filter((r: any) => r.lv <= 30).map((r: any) => r.move).slice(0, 2);
  const r = core.debugJump(base, D, { stage: 4, team: { mode: 'custom', units: [{ species: sp.id, level: 30, moves: mv, item: 0 }] } });
  assert.equal(r.army.length, 1); assert.equal(r.army[0].level, 30); assert.deepEqual(r.army[0].moves!.slice(0, 2), mv); assert.deepEqual(r.army[0].moves!.slice(2), [null, null]); assert.equal(r.army[0].item, 0);
  assert.equal(core.checkRun(JSON.parse(JSON.stringify(r))), null);
  assert.throws(() => core.debugJump(base, D, { stage: 4, team: { mode: 'custom', units: [{ species: sp.id, level: 30, moves: ['no-such-move'] }] } }), /illegal move/);
  assert.throws(() => core.debugJump(base, D, { stage: 4, team: { mode: 'custom', units: [] } }), /1\.\.6/);
  assert.throws(() => core.debugJump(base, D, { stage: 4, team: { mode: 'custom', units: [{ species: sp.id, level: 0 }] } }), /level/);
  const evo = D.species.find((s: any) => s.valid && core.speciesMinLevel(rl, s.id) > 20 && rl.design[s.id]);
  if (evo) assert.throws(() => core.debugJump(base, D, { stage: 4, team: { mode: 'custom', units: [{ species: evo.id, level: 5 }] } }), /cannot be this form/);
});
test('the jumped run saves / resumes, and the next stages play: win the node, XP and the next node follow', { skip: !have }, () => {
  const D = load();
  for (const seed of [1, 2, 3]) {
    const run = core.debugJump(fresh(D, seed), D, { stage: 11, where: 'entry' });
    const dec = core.decodeSave(core.encodeSave(run, { screen: 'map' })); assert.ok(dec.ok); assert.equal(JSON.stringify((dec as any).save.run), JSON.stringify(run));
    let guard = 0; while (run.phase === 'map' && run.status === 'active' && guard++ < 40) {
      const t = core.currentNode(run).type;
      if (t === 'elite' || t === 'champion' || t === 'gym' || t === 'trainer') { core.battleRequest(run, D); core.applyBattleResult(run, D, { won: true }); if (run.pending?.kind === 'reward') core.pickReward(run, D, 0); if (run.pending?.kind === 'recruit') core.declineRecruit(run); }
      else { core.openNode(run, D); if (run.pending) core.leaveNode(run); }
    }
    assert.equal(run.status, 'won', 'Elite 4 -> Champion played to the end'); assert.equal(core.checkRun(JSON.parse(JSON.stringify(run))), null);
  }
});
test('a legacy run without the debug field is valid; a bad debug field is refused', { skip: !have }, () => {
  const D = load(), r = fresh(D, 1) as any; assert.equal(core.checkRun(r), null); r.debug = { jumps: 'x', log: [] }; assert.equal(core.checkRun(r), 'bad debug');
});

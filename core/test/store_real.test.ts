// LEVEL RULES store on the REAL built design data (_out, skipped when not built): sections, rotation, TM teaching, all 101 machines.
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
  return D;
}

test('real data: all 101 machines are on the shelf (95 TM + 6 HM, proper slot names), expensive, learnable exactly as Gen V says', { skip: !have }, () => {
  const D = load(), tms = D.levels.tms;
  assert.equal(tms.length, 101); assert.equal(tms.filter((t: any) => t.hm).length, 6);
  assert.deepEqual(tms.filter((t: any) => t.hm).map((t: any) => t.slot), ['HM01', 'HM02', 'HM03', 'HM04', 'HM05', 'HM06']);
  assert.ok(tms.every((t: any) => t.price >= 6000));
  const ms = J('data/design/learnsets_machines_gen5.json'), mv0 = J('_out/design/moves.json'), mv = Array.isArray(mv0) ? mv0 : mv0.data;
  const key = (id: string) => { const r = mv.find((m: any) => m.id === id); return r.index ?? r.id; };
  for (const row of ms.data) assert.deepEqual([...D.levels.learnsets[row.dex].tm].map(String).sort(), row.machine.map((m: string) => String(key(m))).sort(), 'dex ' + row.dex);   // no own-type extras
});

test('real data: levels shop = always heal / cure items + party evolution items + rotating items + 12 rotating TMs; same node = same stock, buying does not reshuffle; a TM stays on the shelf (single-use)', { skip: !have }, () => {
  const D = load(); const run = core.newRun(D, 7, [], { levels: true });
  run.phase = 'map'; run.army = [{ ...run.army[0] }]; run.stage = 2; run.node = 1; run.money = 1_000_000;
  const a = core.shopStock(run, D), b = core.shopStock(run, D);
  assert.deepEqual(a, b);
  const sec = (s: string) => a.filter((e: any) => e.section === s);
  assert.equal(sec('tm').length, core.TM_ROTATION); assert.ok(sec('always').length >= 5); assert.ok(sec('item').length <= core.ITEM_ROTATION);
  assert.ok(sec('always').every((e: any) => D.items[e.item].effect === 10 || D.items[e.item].effect === 11 || e.item === 4));
  const other = core.shopStock({ ...run, node: 2 }, D); assert.notDeepEqual(other.filter((e: any) => e.section === 'tm'), sec('tm'));
  // buy the first TM: the shelf is unchanged (reusable: it stays owned and cannot be bought twice)
  const first = sec('tm')[0]; core.buyItem(run, D, first.item);
  assert.equal(run.items[first.item], 1);
  assert.deepEqual(core.shopStock(run, D).filter((e: any) => e.section === 'tm').map((e: any) => e.item), sec('tm').map((e: any) => e.item));
  assert.throws(() => core.buyItem(run, D, first.item), /already owned/); assert.equal(run.items[first.item], 1);
  assert.equal(core.sellPrice(D, first.item), Math.floor(first.price / 2));
});

test('real data: evolution items the party can use are always in stock (ROM stone and design Link Cable / Ice Stone)', { skip: !have }, () => {
  const D = load(); const run = core.newRun(D, 3, [], { levels: true }); run.phase = 'map';
  const by = (name: string) => D.levels.design && Object.keys(D.levels.design).map(Number).find((i: number) => D.species[i]?.name === name)!;
  run.army = [{ ...run.army[0], species: by('Eevee') }, { ...run.army[0], uid: 99, species: by('Kadabra') }];
  const s = core.shopStock(run, D).filter((e: any) => e.section === 'evo').map((e: any) => e.item);
  assert.ok(s.includes('ice-stone') && s.includes('link-cable'));
  assert.ok(s.some((i: any) => typeof i === 'number' && /Stone/.test(D.items[i].name)));
});

test('real data: teachTm needs the TM in the bag, a Gen V learner, a free slot or a chosen slot; REUSABLE (kept after teaching, 9.35); statuses can / knows / cannot', { skip: !have }, () => {
  const D = load(); const run = core.newRun(D, 11, [], { levels: true }); run.phase = 'map'; run.money = 1_000_000;
  const sp = Number(Object.keys(D.levels.design).find((i) => D.levels.learnsets[D.levels.design[i].dex]?.tm?.length > 20));
  run.army = [{ uid: 1, species: sp, warlord: -1, link: 50, grade: 0, bonus: [15, 15, 15, 15], level: 20, xp: 8000, moves: [] }];
  const u = run.army[0]; const dex = D.levels.design[u.species].dex, ls = D.levels.learnsets[dex];
  const t = D.levels.tms.find((x: any) => ls.tm.includes(x.move) && !(u.moves ?? []).includes(x.move))!, id = core.tmItemId(t.slot);
  assert.throws(() => core.teachTm(run, D, u.uid, id), /own/);
  run.items[id] = 1;
  u.moves = ['a', 'b', 'c', 'd'];
  assert.equal(core.tmStatus(D, u, id), 'can'); assert.deepEqual(core.tmCompat(D, run.army, id), { can: [1], knows: [], cannot: [] });
  assert.throws(() => core.teachTm(run, D, u.uid, id), /replace/); assert.equal(run.items[id], 1);   // a failed teach keeps the item
  core.teachTm(run, D, u.uid, id, 2); assert.equal(u.moves[2], t.move); assert.equal(run.items[id], 1);   // reusable: still in the bag
  assert.equal(core.tmStatus(D, u, id), 'knows'); assert.deepEqual(core.tmCompat(D, run.army, id), { can: [], knows: [1], cannot: [] });
  assert.throws(() => core.teachTm(run, D, u.uid, id, 0), /learn/); assert.equal(run.items[id], 1);   // already known: kept
  u.moves = ['a', 'b', 'c', 'd']; core.teachTm(run, D, u.uid, id, 0); assert.equal(run.items[id], 1);   // taught a second time (after forgetting it): the single copy is still there
  const no = D.levels.tms.find((x: any) => !ls.tm.includes(x.move))!; run.items[core.tmItemId(no.slot)] = 1;
  assert.equal(core.tmStatus(D, u, core.tmItemId(no.slot)), 'cannot');
  assert.throws(() => core.teachTm(run, D, u.uid, core.tmItemId(no.slot), 0), /learn/); assert.equal(run.items[core.tmItemId(no.slot)], 1);
  u.moves = ['a', null, 'c']; const t2 = D.levels.tms.find((x: any) => ls.tm.includes(x.move) && !u.moves!.includes(x.move) && x.move !== t.move)!; run.items[core.tmItemId(t2.slot)] = 1;
  core.teachTm(run, D, u.uid, core.tmItemId(t2.slot)); assert.equal(u.moves[1], t2.move); assert.equal(run.items[core.tmItemId(t2.slot)], 1);   // free slot, kept
});

test('real data: nothing is for sale at price 0 (item 125 was offered free); buyItem takes a quantity, all or nothing, a TM / HM only once (reusable)', { skip: !have }, () => {
  const D = load(); const run = core.newRun(D, 7, [], { levels: true });
  run.phase = 'map'; run.army = [{ ...run.army[0] }]; run.node = 1; run.money = 1_000_000;
  for (let s = 0; s < 12; s++) { run.stage = s; for (const n of [0, 1, 2, 3, 4, 5]) assert.ok(core.shopStock({ ...run, node: n }, D).every((e: any) => e.price > 0), 'stage ' + s + ' node ' + n); }
  run.stage = 0; const st = core.shopStock(run, D), pot = st.find((e: any) => e.section === 'always')!, tm = st.find((e: any) => e.section === 'tm')!;
  const m0 = run.money; core.buyItem(run, D, pot.item, 5); assert.equal(run.items[pot.item], 5); assert.equal(run.money, m0 - 5 * pot.price);
  assert.throws(() => core.buyItem(run, D, pot.item, 0), /quantity/); const m1 = run.money; core.buyItem(run, D, tm.item); assert.equal(run.items[tm.item], 1); assert.equal(run.money, m1 - tm.price);
  assert.throws(() => core.buyItem(run, D, tm.item), /already owned/); assert.equal(run.items[tm.item], 1); assert.equal(run.money, m1 - tm.price);   // an owned machine cannot be bought again
  const tm2 = st.filter((e: any) => e.section === 'tm')[1]; assert.throws(() => core.buyItem(run, D, tm2.item, 2), /once/); assert.equal(run.items[tm2.item], undefined);
  run.money = pot.price * 2 - 1; assert.throws(() => core.buyItem(run, D, pot.item, 2), /not enough/); assert.equal(run.items[pot.item], 5);
});

test('real data: the ALWAYS section is gated by stage (Gym 1 Potion + basic cures, Super Potion Gym 3, Full Heal Gym 4, Hyper Gym 6, Max Potion / Full Restore Gym 8); the rotating pool is not gated', { skip: !have }, () => {
  const D = load(); const run = core.newRun(D, 7, [], { levels: true }); run.phase = 'map'; run.node = 1; run.army = [{ ...run.army[0] }];
  const names = (stage: number, sec: string) => { run.stage = stage; return core.shopStock(run, D).filter((e: any) => e.section === sec).map((e: any) => D.items[e.item].name); };
  assert.deepEqual(names(0, 'always').sort(), ['Antidote', 'Awakening', 'Burn Heal', 'Ice Heal', 'Parlyz Heal', 'Potion']);
  assert.ok(names(2, 'always').includes('Super Potion') && !names(1, 'always').includes('Super Potion'));
  assert.ok(names(3, 'always').includes('Full Heal') && !names(2, 'always').includes('Full Heal'));
  assert.ok(names(5, 'always').includes('Hyper Potion') && !names(4, 'always').includes('Hyper Potion'));
  assert.ok(['Max Potion', 'Full Restore'].every((n) => names(7, 'always').includes(n) && !names(6, 'always').includes(n)));
  assert.equal(names(11, 'always').length, 11);
  const pot = core.shopStock({ ...run, stage: 0 }, D).find((e: any) => e.item === 0)!; assert.equal(pot.price, 300);
  run.stage = 0; run.money = 1000; core.buyItem(run, D, 0, 2); core.sellItem(run, D, 0); assert.equal(run.items[0], 1);   // sold at half
  for (let s = 0; s < 12; s++) assert.equal(names(s, 'item').length, core.ITEM_ROTATION);
});

test('real data: item rules: a disabled item is in no shop section and no reward / event pool; a copy already in the bag is kept and sellable', { skip: !have }, () => {
  const D = load(); const run = core.newRun(D, 7, [], { levels: true }); run.phase = 'map'; run.army = [{ ...run.army[0] }]; run.node = 1; run.money = 1_000_000;
  assert.deepEqual([...core.parseItemRules({ rules: [{ key: 'rom:27', enabled: false }, { key: 'design:link-cable', enabled: false }, { key: 'tm:tm70', enabled: false }, { key: 'rom:5', shop: 'off' }, { key: 'rom:6', enabled: true }] })].sort(), [27, 'link-cable', 'tm70'].sort());
  const sec = (d: any) => { const o: any = { ...D, disabledItems: d }; const out = new Set<any>(); for (let st = 0; st < 12; st++) for (let n = 0; n < 6; n++) for (const e of core.shopStock({ ...run, stage: st, node: n, seed: 3 + n }, o)) out.add(e.item); return out; };
  const base = sec(undefined); const kinds = [...base].filter((x) => typeof x === 'string' && x.startsWith('tm')), tm = kinds[0];
  const popular = [...base].filter((x) => typeof x === 'number');
  const off = new Set<number | string>([popular[0], popular[1], tm]); const reduced = sec(off);
  for (const x of off) assert.ok(!reduced.has(x), 'disabled ' + String(x) + ' is still sold');
  assert.ok(reduced.size >= base.size - off.size - 12 && reduced.size < base.size);   // the rest of the pool is untouched (rotation may shift a few TMs)
  // every ROM item off: reward options never carry an item, the shop still opens
  const all = new Set<number | string>(D.items.map((i: any) => i.id)); const o2: any = { ...D, disabledItems: all };
  for (let n = 0; n < 8; n++) { const r = { ...run, stage: 3, seed: n }; for (const op of core.rewardOptions(r, o2, { type: 'trainer', seed: 100 + n } as any)) assert.notEqual(op.kind, 'item'); }
  // an owned disabled item stays harmlessly in the bag and sells
  run.items[popular[0]] = 1; const D3: any = { ...D, disabledItems: off }; core.sellItem(run, D3, popular[0]); assert.equal(run.items[popular[0]], undefined);
});

test('real data: itemSources agrees with the shop: every stocked item has the source section, always items from their stage, rewards only numeric stock items', { skip: !have }, () => {
  const D = load(), src = core.itemSources(D); const run = core.newRun(D, 9, [], { levels: true }); run.phase = 'map'; run.army = [{ ...run.army[0] }]; run.money = 1e6;
  const sect: Record<string, string> = { always: 'always', item: 'rotating', evo: 'evo', tm: 'tm' }; let seen = 0;
  for (let st = 0; st < 12; st++) for (let n = 0; n < 8; n++) for (const e of core.shopStock({ ...run, stage: st, node: n, seed: n + 1 }, D)) {
    const key = typeof e.item === 'number' ? 'rom:' + e.item : core.isTmItem(e.item) ? 'tm:' + e.item : 'design:' + e.item, so = src[key]; seen++;
    assert.ok(so, key); assert.equal(so.section, sect[e.section!], key + ' ' + e.section);
    if (so.section === 'always') assert.ok(st >= so.fromStage!);
    assert.equal(so.reward, typeof e.item === 'number', key);
  }
  assert.ok(seen > 500);
  const alwaysIds = new Set(Object.entries(src).filter(([, v]) => v.section === 'always').map(([k]) => +k.slice(4)));
  for (const [id, from] of Object.entries(core.ALWAYS_FROM)) assert.ok(alwaysIds.has(+id) && src['rom:' + id].fromStage === from);
  assert.equal(Object.keys(src).filter((k) => k.startsWith('tm:')).length, 101);
});

test('real data: item 44 (44) and item 54 (54) are switched off in Levels (DQ-C4, U20): in no shop section, reward or event pool', { skip: !have }, () => {
  const off = core.parseItemRules(J('data/design/items.json'));
  assert.ok(off.has(44) && off.has(54));
  const D = load(), run = core.newRun(D, 7, [], { levels: true }); run.phase = 'map'; run.army = [{ ...run.army[0] }]; run.node = 1;
  const seen = new Set<any>();
  for (let st = 0; st < 12; st++) for (let n = 0; n < 6; n++) for (const e of core.shopStock({ ...run, stage: st, node: n + 1 }, { ...D, disabledItems: off })) seen.add(e.item);
  assert.ok(!seen.has(44) && !seen.has(54) && seen.size > 10);
});

test('U03: every ROM move with ROM effect 9 (high crit) authored in rom_move_fx.json carries a crit stage equal to its Gen V crit_rate; the 11 listed moves are all there', () => {
  const fx = J('data/design/rom_move_fx.json').data, g5 = new Map<string, any>(J('data/design/gen5_moves.json').data.map((r: any) => [r.id, r]));
  const crit = new Map<string, number>(fx.filter((r: any) => r.side_effects.some((s: any) => s.kind === 'crit')).map((r: any) => [r.id, r.side_effects.find((s: any) => s.kind === 'crit').stage]));
  for (const id of ['slash', 'karate-chop', 'cross-chop', 'leaf-blade', 'razor-leaf', 'stone-edge', 'night-slash', 'psycho-cut', 'drill-run', 'poison-tail', 'cross-poison']) assert.equal(crit.get(id), g5.get(id).crit_rate, id);
});

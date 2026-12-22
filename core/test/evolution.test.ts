import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { evolutionOf, evoCandidates, evoStat, kingdomOf, checkEvolutions, applyEvolution, giveItem, takeItem, evolveCheck, runJumpTo, applyBattleResult, openNode, serializeRun, parseRun,
  runDataFrom, simulateAveragePlayer, GROWTH } from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, EvoCond } from '../src/index.ts';

// Invented fixture: 0 Mon (-> 1 by Atk), 1 Mid, 2 Alpha, 3 Stone, 4 Lk (Link), 5 Gnd (Gender), 6 Off (JoinOffer + Link),
// 7 Eev -> 8 Aqua (item 50), 9 Espy (Link 70 + kingdom 10), 10 Leaf (Def + kingdom 4), 11 Boy (Dawn 51 + male) ... plus fillers.
function fx(): RunData {
  const species: RunSpecies[] = [];
  const add = (name: string, base: number, evo: { to: number; conds: EvoCond[] }[] = []) =>
    species.push({ id: species.length, name, hp: base, atk: base, def: base, spd: base, types: [0], catchRate: 100, legend: false, evolvesTo: evo.map(e => e.to), evo, valid: true });
  add('Mon', 60, [{ to: 1, conds: [{ t: 'atk', q: 45 }] }]);                       // 0
  add('Mid', 80, [{ to: 2, conds: [{ t: 'hp', q: 70 }] }]);                        // 1
  add('Alpha', 120);                                                               // 2
  add('Stone', 60, [{ to: 2, conds: [{ t: 'item', q: 50 }] }]);                    // 3
  add('Lk', 60, [{ to: 2, conds: [{ t: 'link', q: 50 }] }]);                       // 4
  add('Gnd', 60, [{ to: 2, conds: [{ t: 'gender', q: 1 }] }]);                     // 5
  add('Off', 60, [{ to: 2, conds: [{ t: 'offer' }, { t: 'link', q: 60 }] }]);      // 6
  // Eevee-like (0-based order: water stone, espy, leaf)
  add('Eev', 60, [{ to: 8, conds: [{ t: 'item', q: 50 }] }, { to: 9, conds: [{ t: 'link', q: 70 }, { t: 'kingdom', q: [10] }] }, { to: 10, conds: [{ t: 'def', q: 30 }, { t: 'kingdom', q: [4] }] }]); // 7
  add('Aqua', 90); add('Espy', 90); add('Leaf', 90);                               // 8 9 10
  add('Kir', 60, [{ to: 12, conds: [{ t: 'atk', q: 40 }] }, { to: 13, conds: [{ t: 'item', q: 51 }, { t: 'gender', q: 0 }] }]); // 11
  add('Gard', 90); add('Gall', 90);                                                // 12 13
  for (const ty of [1, 2]) { const id = species.length; add('L' + ty, 60, [{ to: id + 1, conds: [{ t: 'link', q: 99 }] }]); add('M' + ty, 80, [{ to: id + 2, conds: [{ t: 'link', q: 99 }] }]); add('N' + ty, 100); for (let k = 0; k < 3; k++) species[id + k].types = [ty]; }
  const warlords: RunWarlord[] = Array.from({ length: 24 }, (_, w) => w).map(w => ({ id: w, name: "W" + w, female: !!(w % 2), group: 2, rank: 1, types: [0], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map(() => 100) }));
  const items = Array.from({ length: 60 }, (_, i) => ({ id: i, name: 'I' + i, buy: 500, purchase: i >= 50, valid: true, effect: 16 }));
  return { species, warlords, items };
}
const D = fx();
const unit = (species: number, o: object = {}) => ({ species, warlord: 0, link: 50, grade: 2, bonus: [0, 0, 0, 0], ...o });
const ctx = (stage = 0, allow = true) => ({ data: D, stage, allowItemOffer: allow });

test('stat conditions use the current form, Link, bonus and grade', () => {
  const lo = unit(0, { link: 50 }), hi = unit(0, { link: 100 });
  assert.equal(evoStat(D, lo, 'atk'), Math.floor(Math.floor(50 * 60 / 100) * 20 / 20));
  assert.equal(evolutionOf(lo, ctx()), null);               // 30 < 45
  assert.equal(evolutionOf(hi, ctx())!.to, 1);              // 60 >= 45
  assert.equal(evolutionOf(unit(0, { link: 50, bonus: [0, 31, 0, 0] }), ctx())!.to, 1, 'bonus lowers the Link needed');
  assert.equal(evolutionOf(unit(0, { link: 70, grade: 4 }), ctx())!.to, 1, 'grade raises the stat');
  assert.equal(evolutionOf(unit(1, { link: 100 }), ctx())!.to, 2);   // HP condition
  assert.equal(evolveCheck(hi, ctx()), 1);
});
test('Link, gender and the stage-4 neutrality', () => {
  assert.equal(evolutionOf(unit(4, { link: 49 }), ctx()), null); assert.equal(evolutionOf(unit(4, { link: 50 }), ctx())!.to, 2);
  assert.equal(evolutionOf(unit(5, { warlord: 0 }), ctx()), null); assert.equal(evolutionOf(unit(5, { warlord: 1 }), ctx())!.to, 2);
  assert.equal(evolutionOf(unit(5, { warlord: -1 }), ctx()), null, 'no warlord: gender fails');
});
test('Item needs the held item and items allowed (not right after a battle); JoinOffer likewise', () => {
  const s = unit(3);
  assert.equal(evolutionOf(s, ctx()), null); assert.equal(evolutionOf({ ...s, item: 50 }, ctx(0, false)), null); assert.equal(evolutionOf({ ...s, item: 49 }, ctx()), null);
  assert.deepEqual(evolutionOf({ ...s, item: 50 }, ctx()), { to: 2, why: ['holds I50'], item: 50 });
  const o = unit(6, { link: 70 });
  assert.equal(evolutionOf(o, ctx()), null); assert.equal(evolutionOf({ ...o, offer: true }, ctx(0, false)), null);
  assert.equal(evolutionOf({ ...o, offer: true, link: 59 }, ctx()), null); assert.equal(evolutionOf({ ...o, offer: true }, ctx())!.to, 2);
});
test('Eevee: item first, kingdom by region, plain order otherwise; Kirlia male / female with stone first', () => {
  assert.deepEqual(evoCandidates(D, 7).map(t => t.to), [8, 9, 10]);                     // item (+2000) then kingdom (+1000)
  const e = unit(7, { link: 100, bonus: [0, 31, 31, 31] });
  assert.equal(kingdomOf(0), 10); assert.equal(kingdomOf(2), 4); assert.equal(kingdomOf(4), 10);
  assert.equal(evolutionOf(e, ctx(0))!.to, 9, 'kingdom 10 region');
  assert.equal(evolutionOf(e, ctx(2))!.to, 10, 'kingdom 4 region');
  assert.equal(evolutionOf(e, ctx(1)), null, 'kingdom 15 region: nothing in this fixture');
  assert.equal(evolutionOf({ ...e, item: 50 }, ctx(0))!.to, 8, 'stone beats kingdom');
  const k = unit(11, { link: 100, item: 51, warlord: 0 });
  assert.equal(evolutionOf(k, ctx())!.to, 13, 'Dawn Stone + male beats the Atk route');
  assert.equal(evolutionOf({ ...k, warlord: 1 }, ctx())!.to, 12, 'female: plain route');
});
test('apply: species, Link clamp, item consumed, offer reset, pending list, give / take item', () => {
  D.warlords[0].maxSync[2] = 55;
  const r = runJumpTo(D, 3, { gym: 1, army: [{ species: 3, warlord: 0, link: 90 }, { species: 4, warlord: 1, link: 80 }], items: { 50: 1 } });
  r.army[0].offer = true;
  assert.deepEqual(checkEvolutions(r, D, true).map(e => e.uid), [r.army[1].uid]);
  giveItem(r, D, r.army[0].uid, 50);
  assert.equal(r.items[50], undefined); assert.equal(r.evolutions!.length, 2);
  takeItem(r, D, r.army[0].uid); assert.equal(r.items[50], 1); assert.equal(r.evolutions!.length, 1);
  giveItem(r, D, r.army[0].uid, 50);
  const pe = applyEvolution(r, D, r.army[0].uid); assert.deepEqual([pe.from, pe.to], [3, 2]);
  assert.equal(r.army[0].species, 2); assert.equal(r.army[0].item, undefined); assert.equal(r.army[0].link, 55); assert.equal(r.army[0].offer, false);
  assert.deepEqual(r.army[0].bonus, [15, 15, 15, 15]);
  assert.throws(() => applyEvolution(r, D, r.army[0].uid));
  applyEvolution(r, D, r.army[1].uid); assert.equal(r.evolutions!.length, 0);
  assert.deepEqual(parseRun(serializeRun(r)), r);
  D.warlords[0].maxSync[2] = 100;
});
test('after a battle: stat / Link only; at shop nodes items and JoinOffer count; boss win sets the offer; determinism', () => {
  const mk = () => runJumpTo(D, 5, { gym: 0, army: [{ species: 3, warlord: 0, link: 90 }, { species: 6, warlord: 1, link: 90 }, { species: 4, warlord: 2, link: 90 }] });
  const r = mk(); r.army[0].item = 50;
  r.node = r.nodes[0].length - 1; applyBattleResult(r, D, { won: true });   // Gym 1 boss
  assert.ok(r.army.every(u => u.offer));
  assert.deepEqual(r.evolutions!.map(e => e.uid).sort(), [r.army[2].uid], 'only the Link unit right after the battle');
  r.pending = null; r.phase = 'map'; r.status = 'active'; r.stage = 0; r.node = r.nodes[0].findIndex(n => n.type === 'shop'); if (r.node < 0) r.node = 0;
  r.nodes[0][r.node].type = 'shop'; openNode(r, D);
  assert.deepEqual(r.evolutions!.map(e => e.uid).sort(), r.army.map(u => u.uid).sort(), 'shop: Item and JoinOffer allowed');
  const a = mk(), b = mk(); for (const x of [a, b]) { x.node = x.nodes[0].length - 1; applyBattleResult(x, D, { won: true }); }
  assert.equal(serializeRun(a), serializeRun(b));
});

// Real pack (only with the player's local _out): table spot checks and a full simulated run with evolutions at plausible Gyms.
test('real data pack evolution table + full run (optional)', { skip: !existsSync(new URL('../../_out/data/decoded/Pokemon.json', import.meta.url)) }, () => {
  const R = new URL('../../_out/data/decoded/', import.meta.url);
  const j = (f: string) => JSON.parse(readFileSync(new URL(f, R), 'utf8'));
  const b = readFileSync(new URL('../../_out/fs/data/Pokemon.dat', import.meta.url)), n = b.readUInt32LE(0x25c0);
  const d = runDataFrom({ Pokemon: j('Pokemon.json'), Warlord: j('Warlord.json'), Item: j('Item.json') }, Array.from(b.subarray(0x25c4, 0x25c4 + n)));
  const id = (nm: string) => d.species.find(s => s.name === nm)!.id;
  assert.equal(d.species.reduce((a, s) => a + (s.evo?.length ?? 0), 0), 113);
  assert.deepEqual(d.species[id('Eevee')].evo!.map(t => t.to), ['Vaporeon', 'Jolteon', 'Flareon', 'Espeon', 'Umbreon', 'Leafeon', 'Glaceon'].map(id));
  assert.deepEqual(d.species[id('Eevee')].evo![3].conds, [{ t: 'link', q: 70 }, { t: 'kingdom', q: [10] }]);
  assert.deepEqual(d.species[id('Pichu')].evo![0].conds, [{ t: 'link', q: 50 }]);
  assert.deepEqual(d.species[id('Kirlia')].evo![1].conds, [{ t: 'item', q: 105 }, { t: 'gender', q: 0 }]);
  assert.deepEqual(d.species[id('Machamp') - 1].evo![0].conds, [{ t: 'offer' }, { t: 'link', q: 60 }]);
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { curve, run } = simulateAveragePlayer(d, seed);
    assert.equal(run.status, 'won'); assert.ok(curve.at(-1)!.evolved >= 4, 'evolutions happen over the run');
    const first = curve.findIndex(p => p.evolved > 0); assert.ok(first <= 3, 'first evolution by Gym 4');
    for (const p of curve) assert.ok(p.ratio >= GROWTH.band.lo && p.ratio <= GROWTH.band.hi, `seed ${seed} stage ${p.stage} ratio ${p.ratio.toFixed(2)}`);
    for (const p of curve.slice(-3)) assert.ok(p.ratio >= 0.88, `late curve holds: seed ${seed} stage ${p.stage}`);
    assert.equal(serializeRun(simulateAveragePlayer(d, seed).run), serializeRun(run));
  }
});

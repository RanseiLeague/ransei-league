// Golden: the TypeScript design step equals the local reference output (_out/design/*.json). Skips without a ROM or the Python output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/index.ts';
import { createMemoryStore } from '../src/storage.ts';
import { resolveOut, missingForRun } from '../src/serve.ts';
import { designStats, designMoves, designLearnsets, designEvolutions, designTutorPools } from '../src/design.ts';
import { ROOT, findRom } from './helpers.ts';

describe('design stats', () => {
  test('pure derivation: Eevee (ROM 220 / 115 / 119 / 115) recovers Gen V-style base 55 / 55 / 50-ish / 55', () => {
    const { rom, species } = designStats([{ index: 0, dex: 133, name: 'Eevee', hp: 220, atk: 115, def: 119, spd: 115, mov: 4, types: ['Normal'], flag_legend: 0, abilities: [] }], [{ dex: 133, offense_main: 'atk', offense_tier: -1, defense_tier: 1 }], undefined, []);
    assert.deepEqual(rom[0].base, { hp: 55, off: 55, def: 57, spe: 55 });
    assert.deepEqual(species[0].base, { hp: 55, atk: 55, spa: 39, def: 46, spd: 68, spe: 55 });
    assert.deepEqual(rom[0].non_integral, []);
  });
  test('odd ROM values are flagged', () => {
    const { rom } = designStats([{ index: 1, dex: 384, name: 'X', hp: 325, atk: 310, def: 190, spd: 200, mov: 3, types: [], flag_legend: 1, abilities: [] }], [], undefined, []);
    assert.deepEqual(rom[0].non_integral, ['hp', 'atk', 'spd']);
  });
});

describe('M1 mapping (synthetic)', () => {
  const gen5 = [
    { id: 'tackle', type: 'Normal', category: 'physical', power: 40, accuracy: 100 }, { id: 'ember', type: 'Fire', category: 'special', power: 40, accuracy: 100 },
    { id: 'flamethrower', type: 'Fire', category: 'special', power: 95, accuracy: 100 }, { id: 'growl', type: 'Normal', category: 'status', power: null, accuracy: 100 },
  ];
  const early = [
    { id: 'scratch', name: 'Scratch', type: 'Normal', category: 'physical', power: 40, accuracy: 100, shape_from_rom_move: 'Tackle' },
    { id: 'leer', name: 'Leer', type: 'Normal', category: 'status', power: 0, accuracy: 100, shape_from_rom_move: 'Ember', effect: { kind: 'stat_stage', stat: 'def', stages: -1, target: 'enemy', chance: 100 } },
  ];
  const gen5x = [...gen5, { id: 'scratch', type: 'Normal', category: 'physical', power: 40, accuracy: 100 }, { id: 'leer', type: 'Normal', category: 'status', power: null, accuracy: 100 }];
  const moves = designMoves([
    { index: 0, name: 'Tackle', type_name: 'Normal', power: 20, accuracy: 100, range_id: 1 }, { index: 1, name: 'Ember', type_name: 'Fire', power: 26, accuracy: 100, range_id: 2 },
    { index: 2, name: 'Growl', type_name: 'Normal', power: 0, accuracy: 100, range_id: 3 }, { index: 3, name: 'Mystery', type_name: 'Normal', power: 0, accuracy: 0, range_id: 3 }], gen5x, early);
  test('categories come from the Gen V move; unmatched power 0 = status', () => {
    assert.deepEqual(moves.slice(0, 4).map((m) => m.category), ['physical', 'special', 'status', 'status']);
  });
  test('early moves: no ROM index, shape = range id of shape_from_rom_move, effect kept, Gen V facts attached', () => {
    const [sc, le] = moves.slice(4);
    assert.deepEqual([sc.index, sc.rom_move, sc.shape, sc.shape_from_rom_move, sc.m1, sc.effect], [null, null, { kind: 'rom', id: 1 }, 'Tackle', 'early', undefined]);
    assert.deepEqual([le.shape, le.effect, le.gen5.category], [{ kind: 'rom', id: 2 }, { kind: 'stat_stage', stat: 'def', stages: -1, target: 'enemy', chance: 100 }, 'status']);
  });
  test('DQ-G10: rom_move_fx rows are appended to the ROM move row side_effects (after the stat entries), by Gen V id', () => {
    const mv = designMoves([{ index: 0, name: 'Tackle', type_name: 'Normal', power: 20, accuracy: 100, range_id: 1 }, { index: 1, name: 'Ember', type_name: 'Fire', power: 26, accuracy: 100, range_id: 2 }], gen5x, [],
      [{ id: 'tackle', side_effects: [{ kind: 'recoil', fraction: [1, 3] }] }]);
    assert.deepEqual(mv[0].side_effects, [{ kind: 'recoil', fraction: [1, 3] }]); assert.equal(mv[1].side_effects, undefined);
  });
  test('9.34: aoe_mode split / random reaches the built row; all, unknown and absent do not', () => {
    const rows = ['split', 'random', 'all', 'weird', undefined].map((a, i) => ({ id: 'scratch', name: 'S' + i, type: 'Normal', category: 'physical', power: 40, accuracy: 100, shape_from_rom_move: 'Tackle', ...(a ? { aoe_mode: a } : {}) }));
    const mv = designMoves([{ index: 0, name: 'Tackle', type_name: 'Normal', power: 20, accuracy: 100, range_id: 1 }], gen5x, rows);
    assert.deepEqual(mv.slice(1).map((m) => m.aoe_mode), ['split', 'random', undefined, undefined, undefined]);
  });
  test('learnsets: Gen V level-up list restricted to the pool; ROM moves by index, early moves by slug, the rest dropped, TMs in the pool', () => {
    const gen5ls = { data: [{ dex: 4, level: [{ lv: 9, move: 'growl' }, { lv: 1, move: 'scratch' }, { lv: 1, move: 'leer' }, { lv: 5, move: 'flamethrower' }, { lv: 12, move: 'ember' }, { lv: 15, move: 'ember' }] }] };
    const ls = designLearnsets({ machines: [{ slot: 'TM01', hm: false, move: 'ember' }, { slot: 'HM01', hm: true, move: 'flamethrower' }], data: [{ dex: 4, machine: ['leer', 'ember', 'scratch', 'flamethrower'] }] }, moves, gen5ls);
    assert.deepEqual(ls.data[0].level, [{ lv: 1, move: 'scratch' }, { lv: 1, move: 'leer' }, { lv: 9, move: 2 }, { lv: 12, move: 1 }]);
    assert.deepEqual(ls.data[0].tm, [1, 'leer', 'scratch']);
    assert.deepEqual(ls.tms.map((t: any) => [t.slot, t.hm, t.move]), [['TM01', false, 1]]); assert.ok(ls.tms[0].price >= 6000);
  });
  test('placeholders (9.11): m1 placeholder rows are built like early moves, keep their block, and stay in the learnset (not dropped)', () => {
    const ph = { id: 'pursuit', name: 'Pursuit', type: 'Dark', category: 'physical', power: 40, accuracy: 100, shape_from_rom_move: 'Tackle', m1: 'placeholder', placeholder: { gen5_category: 'physical', gen5_power: 40, reason: 'damaging' } };
    const mv = designMoves([{ index: 0, name: 'Tackle', type_name: 'Normal', power: 20, accuracy: 100, range_id: 1 }], [...gen5x, { id: 'pursuit', type: 'Dark', category: 'physical', power: 40, accuracy: 100 }], [ph]);
    assert.deepEqual([mv[1].m1, mv[1].placeholder, mv[1].shape, mv[1].index, mv[1].effect], ['placeholder', ph.placeholder, { kind: 'rom', id: 1 }, null, undefined]);
    const ls = designLearnsets({ machines: [], data: [{ dex: 4, machine: [] }] }, mv, { data: [{ dex: 4, level: [{ lv: 3, move: 'pursuit' }, { lv: 1, move: 'tackle' }, { lv: 9, move: 'nope' }] }] });
    assert.deepEqual(ls.data[0].level, [{ lv: 1, move: 0 }, { lv: 3, move: 'pursuit' }]);
  });
  test('9.23: Gen V base stats replace the ROM-derived ones (ROM kept in species_rom)', () => {
    const { rom, species } = designStats([{ index: 0, dex: 25, name: 'Pikachu', hp: 150, atk: 115, def: 100, spd: 125, mov: 4, types: [], abilities: [] }], [], [], [{ dex: 25, base: { hp: 35, atk: 55, def: 30, spa: 50, spd: 40, spe: 90 } }]);
    assert.deepEqual(species[0].base, { hp: 35, atk: 55, def: 30, spa: 50, spd: 40, spe: 90 });
    assert.equal(species[0].stats_source, 'gen5');
    assert.equal(rom[0].base.hp, 20);
  });
  test('design merges the gender ratio (species) and the enemy level of non-level evolutions (evolutions)', () => {
    const st = designStats([{ index: 0, dex: 133, name: 'Eevee', hp: 150, atk: 55, def: 50, spd: 60, mov: 4, types: [], abilities: [] }], [], [{ dex: 133, gender_rate: 1 }]);
    assert.equal(st.species[0].gender_rate, 1);
    const ev = designEvolutions({ data: [{ from: 1, to: 2, kind: 'cable' }, { from: 3, to: 4, kind: 'level', level: 20 }] }, [], [{ from: 1, to: 2, level: 36 }, { from: 3, to: 4, level: 99 }]);
    assert.deepEqual([ev.data[0].enemy_level, ev.data[1].enemy_level], [36, undefined]);
  });
  test('evolutions keep their Gen V kinds (no level fallback): happiness, cable, stone the ROM lacks as a string id, gender stone, item + cable', () => {
    const ev = designEvolutions({ data: [{ from: 1, to: 2, kind: 'level', level: 16 }, { from: 2, to: 3, kind: 'cable' }, { from: 5, to: 6, kind: 'stone', rom_item: 'Ice Stone' }, { from: 7, to: 8, kind: 'stone', rom_item: 'Fire Stone' },
      { from: 9, to: 10, kind: 'happiness', group: 'g', chance: 0.5 }, { from: 11, to: 12, kind: 'gender_stone', rom_item: 'Fire Stone', gender: 'male' }, { from: 13, to: 14, kind: 'item', rom_item: 'Fire Stone' }] }, [{ index: 97, name: 'Fire Stone' }]);
    assert.deepEqual(ev.data.map((r: any) => [r.kind, r.level ?? r.item, r.m1]), [['level', 16, 'supported'], ['cable', undefined, 'supported'], ['stone', 'ice-stone', 'supported'], ['stone', 97, 'supported'], ['happiness', undefined, 'supported'], ['gender_stone', 97, 'supported'], ['item', 97, 'supported']]);
    assert.deepEqual([ev.data[4].group, ev.data[4].chance, ev.data[5].gender], ['g', 0.5, 'male']);
  });
});

describe('tutor pools', () => {
  test('ready moves only (resolved, no placeholder, no engine gap), key = ROM index or slug, pools under min_ready dropped, learners from the facts', () => {
    const pools = { tutor: { min_ready: 2 }, price: { a: 1 }, relearner: { price_flat: 2000 }, pools: [
      { id: 'p', name: 'P', theme: 't', moves: [{ move: 'a', tier: 'standard' }, { move: 'b', tier: 'utility', price: 900 }, { move: 'c', tier: 'utility', placeholder: true }, { move: 'd', tier: 'utility', fx_gap: ['x'] }, { move: 'zz', tier: 'standard' }] },
      { id: 'q', name: 'Q', theme: 't', moves: [{ move: 'a', tier: 'standard' }, { move: 'c', tier: 'standard' }] }] };
    const facts = { fit: { a: { tutor_learners: [9, 3] }, b: { tutor_learners: [5] } } };
    const moves = [{ id: 'a', index: 7 }, { id: 'b', index: null }, { id: 'c', index: null, placeholder: { reason: 'damaging' } }, { id: 'd', index: null }];
    const o = designTutorPools(pools, facts, moves);
    assert.deepEqual(o.pools, [{ id: 'p', name: 'P', theme: 't', moves: [{ slug: 'a', key: 7, tier: 'standard' }, { slug: 'b', key: 'b', tier: 'utility', price: 900 }] }]);
    assert.deepEqual(o.learners, { a: [3, 9], b: [5] }); assert.deepEqual(o.dropped, [{ id: 'q', ready: 1 }]);
  });
});

const romPath = findRom();
const OUT = path.join(ROOT, '_out', 'design');
if (!romPath || !fs.existsSync(path.join(OUT, 'learnsets.json'))) {
  test('design golden', { skip: 'no ROM or no _out/design' }, () => {});
} else {
  describe('design golden vs Python', async () => {
    const rom = new Uint8Array(fs.readFileSync(romPath));
    const { files } = await buildPackAll(rom, undefined, { only: ['tables', 'design'] });
    const ts = new Map(files.map((f) => [f.path, JSON.parse(new TextDecoder().decode(f.bytes))]));
    test('moves_rom.json (Dex shapes) = the geometry part of the local reference output', { skip: !fs.existsSync(path.join(OUT, 'moves_rom.json')) && 'no _out/design/moves_rom.json' }, () => {
      const py = JSON.parse(fs.readFileSync(path.join(OUT, 'moves_rom.json'), 'utf8')), me = ts.get('design/moves_rom.json');
      assert.deepEqual(me.offsets, py.offsets); assert.deepEqual(me.masks, py.masks);
      assert.deepEqual(me.moves, py.moves.map((m: any) => ({ index: m.index, range_id: m.range_id, cells: m.cells })));
    });
    test('items_rom.json = the works / warrior / evo rows of items_review.json, incl. the shop availability of core itemSources', { skip: !fs.existsSync(path.join(OUT, 'items_review.json')) && 'no _out/design/items_review.json' }, () => {
      const py = JSON.parse(fs.readFileSync(path.join(OUT, 'items_review.json'), 'utf8')).rom_items.filter((r: any) => ['works', 'warrior', 'evo'].includes(r.status) && !r.invalid);
      const me = ts.get('design/items_rom.json').rom_items;
      assert.ok(me.length > 20);
      assert.deepEqual(me, py.map((r: any) => ({ key: r.key, index: r.index, name: r.name, desc: r.desc, price: r.price, cat: r.cat, status: r.status, effect: r.effect, avail: r.avail })));
    });
    test('warriors_rom.json = warriors_review.json rows', { skip: !fs.existsSync(path.join(OUT, 'warriors_review.json')) && 'no _out/design/warriors_review.json' }, () => {
      const py = JSON.parse(fs.readFileSync(path.join(OUT, 'warriors_review.json'), 'utf8')), me = ts.get('design/warriors_rom.json');
      assert.deepEqual(me.passives, py.passives);
      assert.deepEqual(me.warriors, py.warriors.map((w: any) => ({ group: w.group, name: w.name, female: w.female, portrait: w.portrait, player: w.player, ranks: w.ranks, records: w.records, skill: w.skill, skill_name: w.skill_name, skill_rom_text: w.skill_rom_text,
        rework: w.rework, rank_skills: w.rank_skills, rank_skill_names: w.rank_skill_names, effects: w.effects, turns: w.turns, area: w.area, passive: w.passive })));
    });
    for (const n of ['species_rom', 'species', 'moves', 'learnsets', 'evolutions', 'levels']) {
      test(`_out/design/${n}.json is served from the pack`, async () => {
        const store = createMemoryStore(); for (const f of files) await store.write(f.path, f.bytes);
        const r = await resolveOut(store, `design/${n}.json`);
        assert.ok(r); assert.deepEqual(JSON.parse(new TextDecoder().decode(r!.bytes)), ts.get(`design/${n}.json`));
      });
      test(`${n}.json equals Python`, () => assert.deepEqual(ts.get(`design/${n}.json`), JSON.parse(fs.readFileSync(path.join(OUT, n + '.json'), 'utf8'))));
    }
  });
}

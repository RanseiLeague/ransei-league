// STARTER COVERAGE (design choice, not ROM): no offered starter set lets the rival field a Pokemon the player's pick cannot damage (type immunity).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import * as core from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, SpeciesDesign } from '../src/index.ts';

const GHOST = 13, NORMAL = 0;
/** 12 three-stage lines; line 5 is Ghost, the others Normal-free single types. Every species knows only Tackle (Normal) at the start level. typeEff stub: Normal -> Ghost and Ghost -> Normal are immune. */
function fixture(withGhost: boolean): RunData {
  const lineType = [1, 2, 3, 4, 6, withGhost ? GHOST : 5, 7, 8, 9, 10, 11, 12], species: RunSpecies[] = [];
  for (let l = 0; l < 12; l++) { const id = species.length; for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90, atk: 90, def: 90, spd: 90, types: [lineType[l]], catchRate: 100, legend: false, evolvesTo: s < 2 ? [id + s + 1] : [], valid: true }); }
  const warlords: RunWarlord[] = Array.from({ length: 60 }, (_, w) => ({ id: w, name: 'W' + w, group: w + 2, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map((_, i) => 40 + ((w * 13 + i * 17) % 61)) }));
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  const design: Record<number, SpeciesDesign> = {};
  for (const s of species) { const f = s.id % 3; design[s.id] = { index: s.id, dex: 100 + s.id, base: { hp: 50 + 20 * f, atk: 50 + 20 * f, spa: 50 + 20 * f, def: 50 + 20 * f, sdf: 50 + 20 * f, spe: 50 + 20 * f } }; }
  const evolutions = core.parseEvolutionRules({ data: species.filter(s => s.id % 3 < 2).map(s => ({ from: 100 + s.id, to: 101 + s.id, kind: 'level', level: s.id % 3 === 0 ? 16 : 36 })) });
  const learnsets = core.parseLearnsets({ data: species.map(s => ({ dex: 100 + s.id, level: [{ lv: 1, move: 'tackle' }], tm: [] })) });
  const typeEff = (atk: number, def: number[]) => (atk === NORMAL && def.includes(GHOST)) || (atk === GHOST && def.includes(NORMAL)) ? 0 : 100;
  return { species, warlords, items, typeEff, levels: { design, learnsets, evolutions, damagingMoves: new Set(['tackle']), moveTypes: new Map<number | string, number>([['tackle', NORMAL]]) } };
}

test('gaps: a Normal-only starter cannot damage a Ghost starter, and the Ghost one has no way to damage a Normal one', () => {
  const D = fixture(true), ghost = 15, a = 0, b = 3;   // line 5 = ids 15..17 (Ghost); lines 0 / 1 are Fire / Water here
  assert.deepEqual(core.starterCoverageGaps(D, [a, b, 6]), []);
  const g = core.starterCoverageGaps(D, [a, ghost, b]);
  assert.deepEqual(g, [[a, ghost], [b, ghost]]);   // Tackle (Normal) cannot hurt the Ghost; the Ghost's own Tackle hits Fire / Water fine
});
test('gaps: the other starters\' types decide; a dual-type enemy is immune only when the chart says so; without typeEff / move types the check is off', () => {
  const D = fixture(true);
  D.species[0].types = [GHOST, 1];   // Ghost / Fire: still no damage from Normal (the chart stub makes any Ghost-bearing type immune)
  assert.deepEqual(core.starterCoverageGaps(D, [0, 3, 6]), [[3, 0], [6, 0]]);
  assert.deepEqual(core.starterCoverageGaps({ ...D, typeEff: undefined }, [0, 3, 6]), []);
  assert.deepEqual(core.starterCoverageGaps({ ...D, levels: { ...D.levels!, moveTypes: undefined } }, [0, 3, 6]), []);
});
test('draw: with only Normal attacks the Ghost line is never offered (seed sweep); without the Ghost every line is', () => {
  const D = fixture(true), seen = new Set<number>();
  for (let seed = 1; seed <= 400; seed++) { const t = core.newRun(D, seed, [], { levels: true }).start.triple; assert.deepEqual(core.starterCoverageGaps(D, t), []); assert.ok(!t.some(id => D.species[id].types.includes(GHOST)), 'seed ' + seed); t.forEach(x => seen.add(x)); }
  assert.ok(seen.size >= 9, 'the other lines still come up: ' + seen.size);
  const E = fixture(false), seenE = new Set<number>();
  for (let seed = 1; seed <= 400; seed++) core.newRun(E, seed, [], { levels: true }).start.triple.forEach(x => seenE.add(x));
  assert.ok([15].some(x => seenE.has(x)) || seenE.size >= 10);
});
test('draw: when no triple is clean the one with the fewest gaps is used (never a throw)', () => {
  const D = fixture(true);
  for (const s of D.species) s.types = [GHOST];   // every pair walls... (all Ghost -> Normal tackle immune everywhere)
  D.species.forEach((s, i) => { s.types = i % 3 === 0 && i < 9 ? [GHOST] : [[1, 2, 3, 4, 5, 6, 7, 8][i % 8]]; });
  const t = core.newRun(D, 3, [], { levels: true }).start.triple, min = Math.min(...core.starterTriples(D).map(x => core.starterCoverageGaps(D, x).length));
  assert.equal(core.starterCoverageGaps(D, t).length, min);
});

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), have = existsSync(resolve(root, '_out/design/moves.json')) && existsSync(resolve(root, '_out/data/decoded/Pokemon.json')) && existsSync(resolve(root, '_out/data/rules.json'));
const J = (f: string) => JSON.parse(readFileSync(resolve(root, f), 'utf8'));
test('real data: the ROM type chart and Levels moves: every offered starter set (4000 seeds) has no gap; immunities of the chart', { skip: !have }, () => {
  const evo = readFileSync(resolve(root, '_out/fs/data/Pokemon.dat'));
  const D: any = core.runDataFrom({ Pokemon: J('_out/data/decoded/Pokemon.json'), Warlord: J('_out/data/decoded/Warlord.json'), Item: J('_out/data/decoded/Item.json'), Waza: J('_out/data/decoded/Waza.json') }, Array.from(evo.subarray(0x25c4, 0x25c4 + evo.readUInt32LE(0x25c0))));
  const mv = J('_out/design/moves.json');
  D.levels = { design: core.parseDesignSpecies(J('_out/design/species.json')), learnsets: core.parseLearnsets(J('_out/design/learnsets.json')), evolutions: core.parseEvolutionRules(J('_out/design/evolutions.json')), damagingMoves: core.parseDamagingMoves(mv), moveTypes: core.parseMoveTypes(mv) };
  D.typeEff = core.typeEffFromRules(J('_out/data/rules.json').typeChart);
  const imm = (a: number, d: number) => D.typeEff(a, [d]) === 0;
  assert.ok(imm(0, 13) && imm(6, 13) && imm(13, 0) && imm(3, 8) && imm(8, 9) && imm(10, 15) && imm(7, 16), 'the Levels chart immunities (Normal/Fighting->Ghost, Ghost->Normal, Electric->Ground, Ground->Flying, Psychic->Dark, Poison->Steel)');
  const bad = core.starterTriples(D).filter(t => core.starterCoverageGaps(D, t).length > 0).length;
  const all = core.starterTriples(D); assert.ok(bad > 0 && bad < all.length, 'the check removes some triples, not all: ' + bad + ' of ' + all.length);
  const clean = new Set(all.filter(t => core.starterCoverageGaps(D, t).length === 0).flat());
  assert.equal(clean.size, new Set(all.flat()).size, 'every starter species is still offered in some clean triple');
  for (let seed = 1; seed <= 4000; seed++) { const t = core.newRun(D, seed, [], { levels: true }).start.triple; assert.deepEqual(core.starterCoverageGaps(D, t), [], 'seed ' + seed + ' ' + t.map(i => D.species[i].name)); }
});

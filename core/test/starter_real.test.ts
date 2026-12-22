// Starter pool on the REAL built design data (_out, from the player's ROM; skipped when not built): every possible starter knows a damaging move at the start level (Ralts never).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import * as core from '../src/index.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), have = existsSync(resolve(root, '_out/design/moves.json')) && existsSync(resolve(root, '_out/data/decoded/Pokemon.json'));
const J = (f: string) => JSON.parse(readFileSync(resolve(root, f), 'utf8'));

test('real data: every starter-pool species has a damaging move at level 5 (many seeds); Ralts is out; missing move table throws', { skip: !have }, () => {
  const evo = readFileSync(resolve(root, '_out/fs/data/Pokemon.dat'));
  const D: any = core.runDataFrom({ Pokemon: J('_out/data/decoded/Pokemon.json'), Warlord: J('_out/data/decoded/Warlord.json'), Item: J('_out/data/decoded/Item.json'), Waza: J('_out/data/decoded/Waza.json') }, Array.from(evo.subarray(0x25c4, 0x25c4 + evo.readUInt32LE(0x25c0))));
  const levels = { design: core.parseDesignSpecies(J('_out/design/species.json')), learnsets: core.parseLearnsets(J('_out/design/learnsets.json')), evolutions: core.parseEvolutionRules(J('_out/design/evolutions.json')), damagingMoves: core.parseDamagingMoves(J('_out/design/moves.json')) };
  D.levels = levels;
  assert.throws(() => core.starterCandidates({ ...D, levels: { ...levels, damagingMoves: undefined } }), /damagingMoves/);
  const pool = core.starterCandidates(D); assert.ok(pool.length > 10);
  const lv = core.resolveLevelsConfig(levels.cfg as any).startLevel;
  const attacks = (id: number) => core.initialMoves(null, levels.learnsets[levels.design[id].dex!], lv).some((m: any) => m !== null && levels.damagingMoves.has(m));
  for (const id of pool) assert.ok(attacks(id), D.species[id].name + ' has no damaging move at level ' + lv);
  assert.ok(!pool.some(id => D.species[id].name === 'Ralts'));
  const offered = new Set<number>();
  for (let seed = 1; seed <= 300; seed++) for (const id of core.newRun(D, seed, [], { levels: true }).start.triple) { offered.add(id); assert.ok(attacks(id), 'seed ' + seed + ': ' + D.species[id].name); }
  assert.ok(offered.size > 5);
});

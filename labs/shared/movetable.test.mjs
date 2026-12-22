// The page and the battle number moves alike (run reports carry both). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as core from '../../core/src/index.ts';
import { fixtureData } from '../../core/test/fixture.ts';
import { levelsMoveData } from './movetable.js';

const mv = (id, shape) => ({ id, name: id, type: 'Normal', category: 'physical', power: 40, accuracy: 100, shape, rom_move: null });
const moves = { data: [mv('m-custom', { kind: 'new', id: 'hook' }), mv('m-plain', { kind: 'rom', id: 1 })] };
const shapes = { data: [{ id: 'hook', kind: 'custom', name: 'Hook', cells: [[0, -1], [1, -2]] }] };

test('a move with an authored shape is numbered, and the moves after it keep their place', () => {
  const full = levelsMoveData(core, fixtureData, moves, shapes), n = fixtureData.moves.length;
  assert.equal(full.moveKeys['m-custom'], n);
  assert.equal(full.moveKeys['m-plain'], n + 1);
  const without = levelsMoveData(core, fixtureData, moves);   // what the page did up to 0.1.4
  assert.equal(without.moveKeys['m-custom'], undefined);
  assert.equal(without.moveKeys['m-plain'], n);
});

test('the page and the battle both build the table with levelsMoveData and the shapes file', () => {
  for (const f of ['../singleplayer/levels.js', '../skirmish/levelsbattle.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!src.includes('withDesignMoves('), f + ' builds the move table itself');
    assert.match(src, /levelsMoveData\(core, [^;]*, mv, sh\)/, f);
    assert.ok(src.includes('data/design/shapes.json'), f);
  }
});

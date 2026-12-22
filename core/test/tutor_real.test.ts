// MOVE TUTORS on the REAL built pack data (_out/design, skipped when not built): pools resolved, keys exist in moves.json, learners present, prices sane.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { parseTutorData, tutorPrice } from '../src/index.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), have = existsSync(resolve(root, '_out/design/tutor_pools.json')) && existsSync(resolve(root, '_out/design/moves.json'));
test('real pack: ready pools only, every move key is a pack move, each move has learners, prices 1050..6000 by stage', { skip: !have }, () => {
  const td = parseTutorData(JSON.parse(readFileSync(resolve(root, '_out/design/tutor_pools.json'), 'utf8')));
  const raw = JSON.parse(readFileSync(resolve(root, '_out/design/moves.json'), 'utf8')), mv = new Map<string, any>((Array.isArray(raw) ? raw : raw.data).map((m: any) => [m.id, m]));
  assert.ok(td.pools.length >= 3); assert.ok(td.pools.every(p => p.moves.length >= td.minReady && p.moves.length <= 8));
  for (const p of td.pools) for (const m of p.moves) { const r = mv.get(m.slug); assert.ok(r, m.slug); assert.equal(m.key, r.index ?? r.id); assert.ok(!r.placeholder); assert.ok(td.learners[m.slug].length > 5, m.slug + ' has learners'); assert.ok(tutorPrice(td, 1, m.tier) >= 1050 && tutorPrice(td, 12, m.tier) <= 6000); }
  assert.equal(td.relearnPrice, 2000);
});

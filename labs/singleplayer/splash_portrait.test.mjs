// Pre-battle splash portraits: every warlord id the run can present as an enemy leader resolves a portrait file (needs the player's decoded data; skipped without it).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { WarlordBook } from '../shared/warlords.js';
import { sideOf } from './splashplan.js';
const rowsP = '_out/data/decoded/Warlord.json', mapP = '_out/viewer/stills/stills.json', have = fs.existsSync(rowsP) && fs.existsSync(mapP);
test('every warlord record has a portrait file (leader, rival, enemy warrior)', { skip: !have }, () => {
  const rows = JSON.parse(fs.readFileSync(rowsP, 'utf8')), mapping = JSON.parse(fs.readFileSync(mapP, 'utf8')).mapping, book = new WarlordBook(rows, { root: '_out/viewer/', mapping });
  const bad = [];
  for (const w of rows) { const id = w.index ?? rows.indexOf(w), u = book.portraitUrl(id); if (!u || !fs.existsSync(u)) bad.push(id); }
  assert.deepEqual(bad.slice(0, 40), [], 'warlord ids without a stl_busho_wu portrait (' + bad.length + ')');
});
test('splash side: leader kinds name their warlord, a plain trainer shows its first unit warrior', () => {
  for (const kind of ['gym', 'elite', 'champion']) assert.equal(sideOf({ kind, leader: 115 }, {}).leader, 115, kind);
  assert.equal(sideOf({ kind: 'trainer', rival: 0 }, { rival: { warlord: 115 } }).leader, 115);
  assert.equal(sideOf({ kind: 'trainer', leader: -1, enemy: [{ species: 1, warlord: 115 }] }, {}).leader, 115);
  assert.equal(sideOf({ kind: 'trainer', leader: -1, enemy: [{ species: 1 }] }, {}).leader, null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRun, pickStarter, pickWarrior, openNode, battleRequest, applyBattleResult, pickReward, serializeRun, runJumpTo, runDataFrom, encodeSave, decodeSave, checkRun, isSavable, checksum, SAVE_VERSION, pickWorld } from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord } from '../src/index.ts';

function fixture(): RunData {
  const species: RunSpecies[] = [];
  for (let l = 0; l < 12; l++) { const id = species.length; for (let s = 0; s < 3; s++) species.push({ id: species.length, name: `S${s}_${l}`, hp: 90 + s * 20, atk: 90 + s * 20, def: 90 + s * 20, spd: 90 + s * 20, types: [l % 8], catchRate: 100, legend: false, evolvesTo: s < 2 ? [id + s + 1] : [], valid: true }); }
  const warlords: RunWarlord[] = Array.from({ length: 60 }, (_, w) => ({ id: w, name: 'W' + w, group: w + 2, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map((_, i) => 40 + ((w * 13 + i * 17) % 61)) }));
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  return { species, warlords, items };
}
const D = fixture();

test('save codec: round trip at each screen kind keeps the exact run and the draws', () => {
  const r0 = newRun(D, 77);                                              // starter screen
  const r1 = newRun(D, 77); pickStarter(r1, D, 1);                       // warrior screen
  const r2 = newRun(D, 77); pickStarter(r2, D, 1); pickWarrior(r2, D, 0); // map
  const r3 = runJumpTo(D, 5, { gym: 2, node: 0, money: 900 }); for (let i = 0; i < 8 && !r3.pending; i++) { try { openNode(r3, D); } catch { break; } break; }
  for (const [screen, run] of [['starter', r0], ['warrior', r1], ['map', r2], ['map', r3]] as const) {
    const txt = encodeSave(run, { screen, savedAt: 1234 }), d = decodeSave(txt);
    assert.ok(d.ok, JSON.stringify(d)); if (!d.ok) return;
    assert.equal(JSON.stringify(d.save.run), JSON.stringify(run)); assert.equal(d.save.screen, screen); assert.equal(d.save.savedAt, 1234);
  }
  const d1 = decodeSave(encodeSave(r1, { screen: 'warrior' }));
  if (d1.ok) assert.deepEqual(d1.save.run.start.warriors, r1.start.warriors);   // the warrior offers are the saved ones, not redrawn
  const d2 = decodeSave(encodeSave(r2, { screen: 'map', inBattle: true }));
  if (d2.ok) { assert.equal(d2.save.inBattle, true); assert.equal(JSON.stringify(battleRequest(d2.save.run, D)), JSON.stringify(battleRequest(r2, D)) ); }
});

test('save codec: errors never throw', () => {
  const run = newRun(D, 1), txt = encodeSave(run, { screen: 'starter' });
  assert.equal((decodeSave('') as { reason: string }).reason, 'empty');
  assert.equal((decodeSave(null) as { reason: string }).reason, 'empty');
  assert.equal((decodeSave('{not json') as { reason: string }).reason, 'corrupt');
  assert.equal((decodeSave('{"a":1}') as { reason: string }).reason, 'invalid');
  assert.equal((decodeSave(JSON.stringify({ ...JSON.parse(txt), v: SAVE_VERSION + 1 })) as { reason: string }).reason, 'version');
  const o = JSON.parse(txt); o.run.money = 12345;                                        // tamper: checksum catches it
  assert.equal((decodeSave(JSON.stringify(o)) as { reason: string }).reason, 'corrupt');
  const p = JSON.parse(txt); p.run.nodes = []; assert.equal((decodeSave(JSON.stringify(p)) as { reason: string }).reason, 'corrupt');
  const q = JSON.parse(txt); q.run.version = 2; q.sum = checksum(JSON.stringify(q.run)); assert.equal((decodeSave(JSON.stringify(q)) as { reason: string }).reason, 'version');
  assert.equal(checkRun(null), 'run is not an object');
  assert.equal(checkRun(run), null);
});

test('world route (design): newRun draws it from the seed, it round trips, checkRun rejects a bad one, save v8 is refused with the existing message', () => {
  for (const seed of [1, 2, 3, 77, 5000]) { const r = newRun(D, seed); assert.deepEqual(r.world, pickWorld(seed)); }
  const run = newRun(D, 9), txt = encodeSave(run, { screen: 'map' }), d = decodeSave(txt);
  assert.ok(d.ok && d.ok === true && (d as { save: { run: { world?: unknown } } }).save.run.world !== undefined && JSON.stringify((d as { save: { run: { world?: unknown } } }).save.run.world) === JSON.stringify(run.world));
  for (const bad of [{ home: 0, route: -1 }, { home: 0, route: 160 }, { home: 0, route: 1.5 }, { home: 0, route: 'a' }, { route: 3 }, { home: 14, route: 3 }, { home: 7, route: 3 }, 3, null, []]) assert.equal(checkRun({ ...run, world: bad }), 'bad world');
  assert.equal(checkRun({ ...run, world: undefined }), null);   // a run without the field (a ROM-rules run built by hand) is still valid; the UI falls back to the seed's draw
  assert.equal(SAVE_VERSION, 13); const o = JSON.parse(txt); o.v = 10; const r7 = decodeSave(JSON.stringify(o)) as { ok: boolean; reason: string; message: string };
  assert.ok(!r7.ok && r7.reason === 'version' && r7.message === 'save version 10');
});

test('isSavable: over / lost runs are not saved', () => {
  const run = newRun(D, 3); assert.equal(isSavable(run), true);
  run.phase = 'over'; run.status = 'lost'; assert.equal(isSavable(run), false);
});

test('RETRY save (labs/singleplayer/save.js saveNow): a lost run is not savable, but the battle-start snapshot clone is, and decodes with inBattle (same format and version, no bump)', () => {
  const run = newRun(D, 77); pickStarter(run, D, 1); pickWarrior(run, D, 0);
  const snapshot = JSON.parse(JSON.stringify(run)) as typeof run;   // retry.js makeSnapshot: a deep copy taken as the battle starts
  run.status = 'lost'; run.phase = 'over';
  assert.equal(isSavable(run), false); assert.equal(isSavable(snapshot), true);
  const d = decodeSave(encodeSave(snapshot, { screen: 'map', inBattle: true }));
  assert.ok(d.ok); if (!d.ok) return;
  assert.equal(d.save.inBattle, true); assert.equal(d.save.run.status, 'active'); assert.equal(JSON.stringify(battleRequest(d.save.run, D)), JSON.stringify(battleRequest(snapshot, D)));
});

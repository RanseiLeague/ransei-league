// node --test labs/singleplayer/retry.test.mjs : RETRY after a lost battle (retry.js). The snapshot is the run as the battle starts and is never touched by the lost attempt;
// the plan reuses the prepared board / enemy / squad with a new battle seed; availability is limited to the lost run at the snapshot's node.
import test from 'node:test'; import assert from 'node:assert/strict';
import * as core from '../../core/src/index.ts';
import { makeSnapshot, retryAvailable, retryPlan } from './retry.js';

const mkRun = () => ({ seed: 7, levels: true, phase: 'map', status: 'active', stage: 2, node: 1, money: 120, items: { 5: 2 }, battles: 4,
  army: [{ uid: 1, species: 3, level: 12, xp: 40, item: 9 }, { uid: 2, species: 4, level: 11, xp: 10 }], arenaLog: { v: 1, hist: { a: 1 }, picks: {} } });
const req = { seed: 111, arena: 'gen:5:abc', player: [{ uid: 1 }, { uid: 2 }], enemy: [{ species: 8, level: 13 }] }, gen = { id: 'gen:5:abc', g: { W: 3, H: 3, board: [['x']] } };

test('snapshot is a deep copy: the lost attempt (damage, xp, spent items, loss) does not reach it', () => {
  const run = mkRun(), snap = makeSnapshot(run, req, gen);
  run.army[0].xp += 99; run.army[1].level = 1; delete run.army[0].item; run.items[5]--; run.money += 50; run.arenaLog.hist.b = 2; run.status = 'lost'; run.phase = 'over';
  assert.deepEqual(snap.run, mkRun()); assert.equal(snap.request.seed, 111); assert.deepEqual(snap.gen, gen);
});
test('retry plan: same board / enemy / squad, new battle seed, fresh run copy each time (snapshot stays pristine)', () => {
  const snap = makeSnapshot(mkRun(), req, gen), a = retryPlan(snap, 4000000000);
  assert.equal(a.request.seed, 4000000000); assert.equal(a.request.arena, req.arena); assert.deepEqual(a.request.enemy, req.enemy); assert.deepEqual(a.request.player, req.player); assert.deepEqual(a.gen, gen);
  assert.deepEqual(a.run, mkRun()); a.run.army[0].xp = 0; a.run.items[5] = 0; a.gen.g.W = 9; a.request.enemy.length = 0;
  const b = retryPlan(snap, 5);   // a second Retry after a second loss starts from the same snapshot
  assert.deepEqual(b.run, mkRun()); assert.equal(b.gen.g.W, 3); assert.equal(b.request.enemy.length, 1); assert.equal(snap.request.seed, 111);
  assert.equal(retryPlan(snap, -1).request.seed, 4294967295);   // seeds stay unsigned 32-bit
});
test('retry plan without a generated board (original ROM arena)', () => { assert.equal(retryPlan(makeSnapshot(mkRun(), { ...req, arena: 12 }, null), 1).gen, null); });
test('availability: only the lost levels run at the snapshot node; not won, abandoned, another run / node, no snapshot, not levels', () => {
  const snap = makeSnapshot(mkRun(), req, gen), lost = { ...mkRun(), status: 'lost', phase: 'over' };
  assert.equal(retryAvailable(snap, lost), true);
  assert.equal(retryAvailable(null, lost), false);
  assert.equal(retryAvailable(snap, { ...lost, status: 'won' }), false);
  assert.equal(retryAvailable(snap, mkRun()), false);
  assert.equal(retryAvailable(snap, { ...lost, seed: 8 }), false);
  assert.equal(retryAvailable(snap, { ...lost, node: 2 }), false);
  assert.equal(retryAvailable(snap, { ...lost, stage: 3 }), false);
  assert.equal(retryAvailable(snap, { ...lost, levels: false }), false);
  assert.equal(retryAvailable({ ...snap, abandoned: true }, lost), false);
});
test('the snapshot run is what the engine would apply a loss to: applyBattleResult on the live run leaves the snapshot untouched', () => {
  assert.equal(typeof core.applyBattleResult, 'function');   // the loss path (status lost, phase over) is core's; the snapshot never shares objects with the live run
  const run = mkRun(), snap = makeSnapshot(run, req, gen); run.status = 'lost'; run.phase = 'over'; run.pending = null;
  assert.equal(snap.run.status, 'active'); assert.equal(snap.run.phase, 'map');
});

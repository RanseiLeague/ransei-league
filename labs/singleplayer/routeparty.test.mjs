import test from 'node:test';
import assert from 'node:assert/strict';
import { routeParty, PARTY_KINDS } from './routeparty.js';
// A stub engine: the helper only forwards the view run to battleRequest / wildOptions and keeps species (the real equality with the battle is in core/test/route_party.test.ts).
const core = { battleRequest: run => ({ enemy: Array.from({ length: run.n ?? 3 }, (_, i) => ({ species: 10 * run.node + i })) }), wildOptions: run => [{ species: 1 }, { species: 2 }, { species: 3 }] };
const mk = (o = {}) => ({ stage: 0, node: 1, options: [2, 3], trail: [[0]], pending: null, nodes: [[{ type: 'event' }, { type: 'trainer' }, { type: 'trainer' }, { type: 'wild' }, { type: 'shop' }, { type: 'gym' }, { type: 'trainer', rival: 0 }]], ...o });
test('kinds with a party: trainer, rival, wild', () => assert.deepEqual(PARTY_KINDS, ['trainer', 'rival', 'wild']));
test('current node and open choices get their party, species only, in the node\'s own battle', () => {
  assert.deepEqual(routeParty(core, {}, mk(), 1), { kind: 'trainer', species: [10, 11, 12] });
  assert.deepEqual(routeParty(core, {}, mk(), 2), { kind: 'trainer', species: [20, 21, 22] });
  assert.deepEqual(routeParty(core, {}, mk(), 3), { kind: 'wild', species: [1, 2, 3] });
});
test('a rival fight is a rival, whatever its node type', () => assert.equal(routeParty(core, {}, mk({ options: [6] }), 6)?.kind, 'rival'));
test('never a boss, shop, event; never a node ahead, left or while something is pending', () => {
  for (const id of [0, 4, 5]) assert.equal(routeParty(core, {}, mk({ options: [0, 4, 5] }), id), null);
  assert.equal(routeParty(core, {}, mk(), 6), null);                       // ahead of the open choices
  assert.equal(routeParty(core, {}, mk({ trail: [[0, 1]] }), 1), null);     // already left
  assert.equal(routeParty(core, {}, mk({ pending: { kind: 'wild' } }), 1), null);
  assert.equal(routeParty(core, {}, mk(), 99), null);
});
test('at most 6 species; an engine error or an empty party is no preview', () => {
  assert.equal(routeParty(core, {}, mk({ n: 8 }), 1).species.length, 6);
  assert.equal(routeParty({ battleRequest: () => { throw new Error('x'); } }, {}, mk(), 1), null);
  assert.equal(routeParty({ battleRequest: () => ({ enemy: [] }) }, {}, mk(), 1), null);
});

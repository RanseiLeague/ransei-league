// node --test labs/singleplayer/facts.test.mjs : the every-fact-once audit core (pure) and the tag helpers.
import test from 'node:test'; import assert from 'node:assert/strict';
import { FACTS, auditRecords, collectRecords, auditFacts, tag, part, isBattle, isLeader } from './facts.js';

const need = node => FACTS.filter(f => f[3](node)).map(f => f[0]);
const full = node => need(node).map(fact => ({ fact }));
const KINDS = ['trainer', 'rival', 'boss', 'wild', 'shop', 'event', 'tutor', 'relearner', 'elite', 'champion', 'gc'];

test('a screen showing every needed fact once passes, for every kind of Route', () => {
  for (const kind of KINDS) { const r = auditRecords(full({ kind }), { kind }); assert.deepEqual(r.missing, [], kind); assert.deepEqual(r.duplicates, [], kind); }
});
test('a fact shown twice is reported, a needed fact missing is reported, an unneeded one is n/a', () => {
  const node = { kind: 'boss' }, recs = full(node).filter(r => r.fact !== 'leader-type'); recs.push({ fact: 'gold' });
  const r = auditRecords(recs, node); assert.deepEqual(r.duplicates, ['gold']); assert.deepEqual(r.missing, ['leader-type']);
  assert.equal(auditRecords(full({ kind: 'shop' }), { kind: 'shop' }).rows.find(x => x.id === 'arena').state, 'n/a');
});
test('a picture (part) never counts as the fact, and a part alone does not satisfy it', () => {
  const node = { kind: 'trainer' }, recs = [...full(node).filter(r => r.fact !== 'kind'), { part: 'kind' }];
  assert.deepEqual(auditRecords(recs, node).missing, ['kind']);
  assert.deepEqual(auditRecords([...full(node), { part: 'kind' }], node).duplicates, []);
});
test('kinds: battle and leader predicates', () => {
  assert.ok(['trainer', 'rival', 'boss', 'elite', 'champion'].every(k => isBattle({ kind: k }))); assert.ok(!isBattle({ kind: 'shop' }));
  assert.ok(isLeader({ kind: 'boss' }) && !isLeader({ kind: 'rival' }));
});
test('collectRecords / auditFacts over a minimal fake DOM (nested same-fact tags are one fact)', () => {
  const mk = (ds, parent = null, kids = []) => { const e = { dataset: ds, parentElement: parent, kids }; return e; };
  const root = mk({}); const a = mk({ fact: 'gold' }, root), b = mk({ fact: 'gold' }, a), c = mk({ factPart: 'kind' }, root), d = mk({ fact: 'kind' }, root);
  root.querySelectorAll = () => [a, b, c, d];
  assert.deepEqual(collectRecords(root), [{ fact: 'gold' }, { part: 'kind' }, { fact: 'kind' }]);
  assert.deepEqual(auditFacts(root, { kind: 'shop' }).duplicates, []);
  const el = { dataset: {} }; assert.equal(tag(el, 'x'), el); assert.equal(el.dataset.fact, 'x'); part(el, 'y'); assert.equal(el.dataset.factPart, 'y');
});

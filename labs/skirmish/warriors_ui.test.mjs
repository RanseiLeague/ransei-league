// S4 warriors UI helpers: wardrobe form art ids, levels skill effect lines, Tip text overrides. No DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WarlordBook } from '../shared/warlords.js';
import { over, setTipTexts, abilityStageNotes } from '../shared/tipover.js';

Object.assign(globalThis, { addEventListener() {}, document: { addEventListener() {} } });   // skillcard.js pulls tip.js, which installs DOM listeners at load
const { fx, skillInfo } = await import('./skillcard.js');
const rows = [{ index: 0, group: 5, rank: 1, name: 'A', portrait: 1 }, { index: 1, group: 5, rank: 2, name: 'A', portrait: 1 }, { index: 2, group: 5, rank: 3, name: 'A', portrait: 1 }, { index: 3, group: 6, rank: 1, name: 'B', portrait: 2 }];
test('artId follows the wardrobe rank, art only', () => {
  const b = new WarlordBook(rows);
  assert.equal(b.artId(0), 0);                       // no forms set: the record itself
  b.setForms({ 0: 2, 3: 3 });
  assert.equal(b.artId(0), 1);                       // rank 2 record of the group
  assert.equal(b.artId(3), 3);                       // a character without a rank 3 record keeps its art
  b.setForms(new Map([[0, 3]])); assert.equal(b.artId(0), 2);
  b.setForms(null); assert.equal(b.artId(0), 0);
  assert.equal(b.artId(-1), -1);
});
test('skill effect lines read the levels rework', () => {
  assert.equal(fx({ name: 'heal_hp', arg: 50 }, true), 'Restores 25% of max HP');
  assert.equal(fx({ name: 'heal_hp', arg: 100 }), 'Restores 100 HP');
  assert.equal(fx({ name: 'heal_hp', arg: 0 }, true), 'Restores all HP');
  assert.match(fx({ name: 'viper_bite', arg: 30 }, true), /male/);
  assert.equal(skillInfo({ name: 'X', effects: [{ name: 'heal_hp', arg: 80 }], turns: 1, area: 2, ok: true, levels: true }).effects[0], 'Restores 40% of max HP');
});
test('tip overrides clear', () => {
  setTipTexts('skill', new Map([[5, 'x']])); assert.equal(over.skill.get(5), 'x'); setTipTexts('skill', null); assert.equal(over.skill.size, 0);
});
test('levels ability note: Attack / Defense stage kinds become a both-stats line, other kinds get none (invented rows)', () => {
  const n = abilityStageNotes([{ id: 1, param: 1, kinds: [1, 20] }, { id: 2, param: 2, kinds: [2, 7] }, { id: 3, param: 1, kinds: [4, 20] }, { id: 4, param: 1, kinds: [1, 7] }]);
  assert.match(n.get(1), /Attack and Sp\. Atk \+1/); assert.match(n.get(2), /Attack and Sp\. Atk -2, Defense and Sp\. Def \+2/);
  assert.equal(n.has(3), false); assert.equal(n.has(4), false);   // Speed only; Attack +1 and -1 cancel
  assert.equal(abilityStageNotes(undefined).size, 0);
});

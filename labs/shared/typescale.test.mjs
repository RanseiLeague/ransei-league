// node --test labs/shared/typescale.test.mjs: the roles table (labs/shared/typescale.js), the layout classes, fit() / ladder(), the text API (labs/shared/text.js) and the metrics twin:
// from the ROM font widths (player's own build in _out; that part is skipped when it is absent) every static label of the registries fits its plate at the floor of its role.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { GameFont } from '../../fx/gamefont.js';
import { ROLES, ROLE_NAMES, CELL, roleSpec, ladder, fit, violations, layoutClass, MIN_GLYPH_CSS, MAX_GLYPH_CSS } from './typescale.js';
import { txt, plateDs, measure, fitsAtFloor, linesOf } from './text.js';
import { SETTINGS, TABS } from './settingsdef.js';

const WINDOWS = [[800, 560], [999, 700], [1000, 599], [1000, 600], [1280, 720], [1600, 900], [1920, 1080], [2560, 1440]];
test('the roles are the decided set; caption is deleted', () => {
  assert.deepEqual(ROLE_NAMES.sort(), ['body', 'button', 'chip', 'choice', 'heading', 'heroButton', 'label', 'mapLabel', 'tip', 'title', 'wordmark'].sort());
});
test('decided sizes (user, 2026-12-21): button 28, heroButton 42, body 22, choice 22, mapLabel 22 full / 11 compact', () => {
  assert.equal(roleSpec('button', 1600, 900).h, 28); assert.equal(roleSpec('button', 800, 560).h, 28);
  assert.equal(roleSpec('heroButton', 1600, 900).h, 42); assert.equal(roleSpec('heroButton', 800, 560).h, 42); assert.equal(roleSpec('heroButton').font, 'regular');   // user decision 2026-12-22: new role, hero / main button only
  assert.equal(roleSpec('body', 1600, 900).h, 22); assert.equal(roleSpec('body', 800, 560).h, 22);
  assert.equal(roleSpec('choice', 1600, 900).h, 22);
  assert.equal(roleSpec('mapLabel', 1600, 900).h, 22); assert.equal(roleSpec('mapLabel', 800, 560).h, 11);
  assert.equal(roleSpec('title', 1600, 900).h, 28); assert.equal(roleSpec('chip', 1600, 900).h, 11);
});
test('layout classes: full from 1000 x 600, compact below', () => {
  assert.equal(layoutClass(1000, 600), 'full'); assert.equal(layoutClass(999, 900), 'compact'); assert.equal(layoutClass(1920, 599), 'compact'); assert.equal(layoutClass(800, 560), 'compact');
});
for (const [w, h] of WINDOWS) test(`every role on ${w}x${h}: whole k, inside the clamp, no violation`, () => {
  for (const r of ROLE_NAMES) {
    const s = roleSpec(r, w, h); assert.ok(Number.isInteger(s.k) && s.k >= 1, `${r} integer`); assert.ok(s.h >= MIN_GLYPH_CSS && s.h <= (ROLES[r].clamp ?? MAX_GLYPH_CSS), `${r} row ${s.h} in clamp`);
    assert.deepEqual(violations({ role: r, k: s.k, small: s.small }, w, h), [], r);
    const L = ladder(r, w, h), [ff, fk] = ROLES[r].floor; assert.deepEqual(L[0], s, r + ' ladder starts at the role');
    assert.ok(L.at(-1).h >= CELL[ff] * fk || L.length === 1, r + ' ladder ends at or above the floor');
    for (let i = 1; i < L.length; i++) assert.ok(L[i].h < L[i - 1].h, r + ' ladder strictly descends');
  }
});
test('one size per role: the size never depends on the window except through the layout class', () => {
  for (const r of ROLE_NAMES) { const full = [[1000, 600], [1280, 720], [1920, 1080], [2560, 1440]].map(([w, h]) => roleSpec(r, w, h).h); assert.equal(new Set(full).size, 1, r + ' full'); const c = [[800, 560], [999, 900], [1500, 599]].map(([w, h]) => roleSpec(r, w, h).h); assert.equal(new Set(c).size, 1, r + ' compact'); }
});
test('title > body > chip; button is not smaller than body', () => {
  const h = r => roleSpec(r, 1920, 1080).h; assert.ok(h('title') > h('body') && h('body') > h('chip')); assert.ok(h('button') >= h('body'));
});
test('ladders: button 28 -> 22, heroButton 42 -> 28, mapLabel full 22 -> 11, nothing steps below its floor', () => {
  assert.deepEqual(ladder('button', 1600, 900).map(s => s.h), [28, 22]); assert.deepEqual(ladder('heroButton', 1600, 900).map(s => s.h), [42, 28]); assert.deepEqual(ladder('mapLabel', 1600, 900).map(s => s.h), [22, 11]); assert.deepEqual(ladder('mapLabel', 800, 560).map(s => s.h), [11]);
  for (const r of ['title', 'body', 'choice', 'chip']) assert.equal(ladder(r, 1600, 900).length, 1, r);
});
test('fit(): first rung that fits; the floor (fits: false) when none does; never fractional', () => {
  const wd = (small, s) => s.length * (small ? 6 : 8);   // fake measure: the regular font is wider
  assert.equal(fit('button', 'abc', 1000, wd, 1280, 720).k, 2); assert.equal(fit('button', 'abc', 1000, wd, 1280, 720).small, false);
  const f = fit('button', 'a'.repeat(20), (20 * 6 + 2) * 2 + 1, wd, 1280, 720); assert.deepEqual([f.small, f.k, f.fits], [true, 2, true], 'steps from regular x2 to small x2');
  const g = fit('button', 'a'.repeat(300), 10, wd, 1280, 720); assert.deepEqual([g.small, g.k, g.fits], [true, 2, false], 'never below the floor');
  assert.equal(fit('mapLabel', 'a'.repeat(10), 100, wd, 1280, 720).k, 1);
  assert.ok(violations({ role: 'body', k: 5, small: true }, 1920, 1080).length >= 2); assert.ok(violations({ k: 2.5, small: true }, 1280, 720).length);
  assert.ok(violations({ role: 'body', k: 1, small: true }, 1280, 720).length, 'body at 11 is below its floor');
});
test('txt(): the role is required; k / small / scale / size / overflow are refused', () => {
  assert.throws(() => txt('x'), /role is required/); assert.throws(() => txt('x', 'nope'), /role is required/);
  for (const o of ['k', 'small', 'scale', 'size', 'font', 'fontSize', 'overflow']) assert.throws(() => txt('x', 'body', { [o]: 1 }), new RegExp(`'${o}' is not allowed`));
});

// metrics twin: needs the player's own ROM-font metrics
const FONT_DIR = new URL('../../_out/viewer/font/', import.meta.url), have = existsSync(new URL('small.json', FONT_DIR)) && existsSync(new URL('font.json', FONT_DIR));
const load = n => new GameFont(JSON.parse(readFileSync(new URL(n + '.json', FONT_DIR), 'utf8')), null, 0);
test('metrics: every static choice / tab label of the Settings registry fits a plate of its own measured width and the row fits the smallest window', { skip: have ? false : 'ROM font metrics (_out/viewer/font) not built: metrics twin skipped' }, () => {
  const fonts = { regular: load('font'), small: load('small') };
  const SMALLEST_W = 800;
  for (const s of SETTINGS.filter(x => x.kind === 'choice')) {
    let row = 0;
    for (const o of s.options) {
      const label = String(o[1]), plate = plateDs(fonts, 'choice', label), k = roleSpec('choice', 800, 560).k;
      assert.ok(fitsAtFloor(fonts, 'choice', label, plate * k, 800, 560), `${s.id}: '${label}' does not fit its plate at the role's floor`);
      row += plate * k;
    }
    assert.ok(row <= SMALLEST_W, `${s.id}: the choice row is ${row} px, wider than the smallest supported window (${SMALLEST_W})`);
  }
  for (const t of TABS) { const m = measure(fonts, 'choice', t.label, 800, 560); assert.ok(m.w > 0 && m.w < SMALLEST_W / 2, `tab '${t.label}' ${m.w}px`); }
});
test('metrics: linesOf wraps by the ROM font', { skip: have ? false : 'ROM font metrics not built' }, () => {
  const fonts = { regular: load('font'), small: load('small') };
  assert.equal(linesOf(fonts, 'body', 'Up to 12 characters.', 4000, 1600, 900), 1); assert.ok(linesOf(fonts, 'body', 'Up to 12 characters. Leave it empty to keep the species name.', 300, 1600, 900) >= 2);
});

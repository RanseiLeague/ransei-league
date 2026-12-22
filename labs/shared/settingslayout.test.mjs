// node --test labs/shared/settingslayout.test.mjs: the Settings 'Advanced' fold takes its own row and pushes the rows after it down, closed and open, on every tab that has one,
// in the battle Settings screen (row geometry) and the in-page panel (the flex rule that stops a row collapsing under the next).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { GameFont } from '../../fx/gamefont.js';
import { SETTINGS, TABS, isAdvanced } from './settingsdef.js';
import { SettingsScreen } from '../skirmish/settings.js';

const advTabs = [...new Set(SETTINGS.filter(isAdvanced).map(s => s.tab))];
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('the Advanced fold exists on the tabs listed in the registry', () => {
  assert.ok(advTabs.length >= 3, advTabs.join());
  for (const t of advTabs) assert.ok(TABS.some(x => x.id === t), t);
});

for (const open of [false, true]) for (const tab of advTabs) test(`battle Settings, ${tab} tab, fold ${open ? 'open' : 'closed'}: no two row rectangles overlap`, () => {
  const sc = Object.create(SettingsScreen.prototype); sc.advOpen = open; sc.tab = tab;
  const rows = sc.rowsOf(tab), foldAt = rows.findIndex(r => r.kind === 'fold');
  assert.ok(foldAt >= 0, 'fold row present');
  const adv = SETTINGS.filter(s => s.tab === tab && !s.spOnly && isAdvanced(s)).length;
  assert.equal(rows.length - foldAt - 1, open ? adv : 0, 'rows after the fold = the advanced rows when open, none when closed');
  for (let p = 0; p * 5 < rows.length; p++) {
    sc.page = p; const page = sc.pageRows(), rects = [];
    page.forEach((s, i) => { rects.push({ id: (s.id ?? s.kind) + '#' + i, x: 8, y: sc.rowY(i), w: 240, h: 20 }); for (const w of s.kind === 'info' ? [] : sc.widgets(s, i)) rects.push({ id: (s.id ?? s.kind) + '#' + i + ':w', ...w }); });
    const rowRects = rects.filter(r => !r.id.endsWith(':w'));
    for (let i = 0; i < rowRects.length; i++) for (let j = i + 1; j < rowRects.length; j++) assert.ok(!overlap(rowRects[i], rowRects[j]), `${rowRects[i].id} / ${rowRects[j].id} overlap on page ${p}`);
    for (const r of rects.filter(r => r.id.endsWith(':w'))) for (const o of rowRects) if (o.id !== r.id.slice(0, -2)) assert.ok(!overlap(r, o), `${r.id} draws over row ${o.id}`);
    assert.ok(rowRects.every(r => r.y + r.h <= 132), 'rows end above the description line (y 132)');
  }
});

test('in-page panel: rows keep their own height (a .line with min-height must not shrink in the scrolling .setbody)', () => {
  const css = readFileSync(new URL('../singleplayer/index.html', import.meta.url), 'utf8');
  assert.match(css, /\.setbody>\*\{flex:none\}/);
  const src = readFileSync(new URL('./settingspanel.js', import.meta.url), 'utf8');
  assert.ok(/rows\.push\(full\(el\('div', 'line', \.\.\.txtChoice\(\[\['adv', 'Advanced'\]\]/.test(src), 'the fold header is its own full-width row pushed after the plain rows');
  assert.ok(!/dsButton\(/.test(src.replace(/\/\/.*$/gm, '').replace(/\{ ink, dsButton, buttonWidth/, '')), 'every in-page Settings button goes through txtChoice / txtButton (role choice 22 px / role button 28 px)');
  assert.ok(/\.\.\.\(advOpen \? advRows\.map\(rowOf\) : \[\]\)/.test(src), 'the advanced rows follow the header');
});

// Choice labels fit their buttons (font metrics from the player's own build in _out; skipped when it is absent).
const FONT_DIR = new URL('../../_out/viewer/font/', import.meta.url);
const font = n => new GameFont(JSON.parse(readFileSync(new URL(n + '.json', FONT_DIR), 'utf8')), null, 0);
test('every choice label fits its button: battle Settings plates (small font) and in-page panel buttons (font)', { skip: !existsSync(new URL('small.json', FONT_DIR)) }, () => {
  const small = font('small'), big = font('font'), sc = Object.create(SettingsScreen.prototype); sc.A = { small };
  for (const s of SETTINGS.filter(x => x.kind === 'choice')) {
    const rects = sc.widgets(s, 0);
    rects.forEach((r, j) => assert.ok(small.width(String(s.options[j][1])) <= r.w - 4, `${s.id}: '${s.options[j][1]}' (${small.width(String(s.options[j][1]))}px) is wider than its plate (${r.w - 4}px)`));
    rects.forEach((r, j) => { if (j) assert.ok(r.x >= rects[j - 1].x + rects[j - 1].w, s.id + ' plates overlap'); });
    assert.ok(rects.at(-1).x + rects.at(-1).w <= 112 + 138 + 1, s.id + ' plates run past the row');
    const pw = Math.max(55, ...s.options.map(o => big.width(String(o[1])) + 16));   // settingspanel.js: buttonWidth of the longest label for every button of the row
    for (const o of s.options) assert.ok(big.width(String(o[1])) <= pw - 4, `${s.id} panel button for '${o[1]}'`);
  }
});

// node --test labs/shared/bugreport.test.mjs: the bug report builder (labs/shared/bugreport.js) and the issue forms in .github/ISSUE_TEMPLATE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { scrub, browserOf, buildReport, issueUrl, mailtoUrl, note, recentActions, _resetActions, ISSUE_URL, ISSUE_ORG, ISSUE_REPO, FIELD_IDS, MAX_URL, CONTACT_EMAIL } from './bugreport.js';

const facts = (o = {}) => ({ time: '2026-12-22T10:00:00Z', release: '0.1.0', stamp: '20261222-abc', pack: 7, saveVersion: 13, browser: 'Chrome 131 on macOS, window 1280x720', seed: 4242,
  run: { difficulty: 'normal', stage: 2, node: 'trainer' }, actions: ['1s screen title', '5s screen starter'], errors: ['3.00 FAIL error: boom @ http://localhost:8765/labs/x.js?v=1:3'], ...o });

test('constants: one place for org / repo, contact address', () => {
  assert.equal(ISSUE_ORG, 'RanseiLeague'); assert.equal(CONTACT_EMAIL, 'contact@ranseileague.com');
  assert.equal(ISSUE_URL, `https://github.com/${ISSUE_ORG}/${ISSUE_REPO}/issues/new`);
});

test('scrub: URLs lose origin and query, ROM file names and local ROM paths are removed, control chars dropped', () => {
  assert.equal(scrub('failed https://example.com/a/b.js?secret=1#x'), 'failed /a/b.js');
  assert.ok(!/\.nds/i.test(scrub('opened Pokemon Conquest (USA).nds ok')));
  assert.ok(!/_rom/.test(scrub('read _rom/game.bin')));
  assert.equal(scrub('a\u0000b'), 'a b');
  assert.ok(scrub('x'.repeat(1000), 50).length <= 50);
});

test('browserOf: name, major version and OS only', () => {
  assert.equal(browserOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36', '1x1'), 'Chrome 131 on macOS, window 1x1');
  assert.match(browserOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Version/17.0 Mobile/15E148 Safari/604.1'), /^Safari 17 on iOS/);
  assert.match(browserOf('Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0'), /^Firefox 120 on Linux/);
});

test('buildReport: every form field is present with the facts, a run-less report says so', () => {
  const r = buildReport(facts());
  for (const k of FIELD_IDS) assert.ok(r.fields[k], k);
  assert.match(r.fields.version, /0\.1\.0.*pack 7.*save format 13/); assert.match(r.fields.seed, /^4242 /);
  assert.match(r.long, /RANSEI LEAGUE BUG REPORT/); assert.ok(!/localhost|\?v=1/.test(r.long), 'URL origin and query scrubbed');
  const none = buildReport(facts({ seed: undefined, run: null, actions: [], errors: [] }));
  assert.equal(none.fields.seed, 'no run in progress'); assert.equal(none.fields.actions, 'none recorded');
});

test('issueUrl: bug.yml template, label, field ids, under the limit even with huge input, shorter log wins over dropping fields', () => {
  const small = issueUrl(facts());
  assert.ok(small.url.startsWith(ISSUE_URL + '?template=bug.yml&labels=bug&')); assert.equal(small.trimmed, false);
  const q = new URL(small.url).searchParams; for (const k of FIELD_IDS) assert.ok(q.has(k), k); assert.equal(q.get('seed').slice(0, 4), '4242');
  const big = issueUrl(facts({ actions: Array.from({ length: 200 }, (_, i) => `${i}s screen ${'x: '.repeat(30)}`), errors: Array.from({ length: 50 }, () => 'e: '.repeat(100)) }));
  assert.ok(big.url.length <= MAX_URL, String(big.url.length)); assert.equal(big.trimmed, true);
  assert.ok(new URL(big.url).searchParams.get('actions').length > 0);
});

test('nothing ROM-derived or personal leaks through any output', () => {
  const f = facts({ errors: ['FAIL fetch https://x.test/_out/viewer/a.png?k=1 Pokemon Conquest.nds', 'read _rom/Pokemon Conquest (USA) (Rev 1).nds'], actions: ['screen title (C:\\Users\\me\\game.nds)'] });
  for (const out of [buildReport(f).long, issueUrl(f).url, decodeURIComponent(mailtoUrl(f))]) { assert.ok(!/\.nds|_rom\/|x\.test|k=1/i.test(decodeURIComponent(out)), out.slice(0, 200)); }
});

test('mailto: addressed to the contact, short, no cut percent escape', () => {
  const m = mailtoUrl(facts({ errors: Array.from({ length: 30 }, () => 'e'.repeat(240)) }));
  assert.ok(m.startsWith('mailto:contact@ranseileague.com?subject=')); assert.doesNotThrow(() => decodeURIComponent(m.slice(m.indexOf('body=') + 5)));
  assert.ok(m.length < 4000);
});

test('action ring keeps the newest entries, scrubbed', () => {
  _resetActions(); for (let i = 0; i < 80; i++) note('screen s' + i); note('file Game.nds');
  assert.equal(recentActions(5).length, 5); assert.ok(recentActions(100).length <= 60); assert.ok(!/\.nds/.test(recentActions().join()));
});

test('issue forms: bug / feedback / balance exist, carry the no-ROM note and their label; bug.yml has every prefill id; blank issues off; labels listed', () => {
  const dir = new URL('../../.github/ISSUE_TEMPLATE/', import.meta.url), names = readdirSync(dir);
  for (const [f, label] of [['bug.yml', 'bug'], ['feedback.yml', 'feedback'], ['balance.yml', 'balance']]) {
    const t = readFileSync(new URL(f, dir), 'utf8'); assert.ok(names.includes(f), f);
    assert.match(t, /do NOT attach ROM files/i, f + ' note'); assert.match(t, new RegExp(`labels: \\["${label}"\\]`), f + ' label');
  }
  const bug = readFileSync(new URL('bug.yml', dir), 'utf8'); for (const k of FIELD_IDS) assert.match(bug, new RegExp(`id: ${k}\\b`), 'bug.yml id ' + k);
  assert.match(readFileSync(new URL('config.yml', dir), 'utf8'), /blank_issues_enabled: false/);
  const labels = readFileSync(new URL('labels.yml', new URL('../', dir)), 'utf8'); for (const l of ['bug', 'feedback', 'balance', 'needs-info', 'confirmed', 'fixed-in-next', 'wontfix', 'duplicate']) assert.match(labels, new RegExp(`name: ${l},`), l);
});

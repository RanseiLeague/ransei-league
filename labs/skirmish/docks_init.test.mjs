// node --test labs/skirmish/docks_init.test.mjs: regression for the 2026-11-23 run-mode crash ("Cannot read properties of undefined (reading 'get')" in UpperDocks.img):
// a comment edit swallowed `this.imgs = new Map()` into a // comment. Checks (1) the constructor really assigns imgs / dirty / bg outside comments,
// (2) no labs source line hides an assignment / declaration statement after a // comment's own sentence (the class of bug).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const code = s => s.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');

test('UpperDocks constructor initialises imgs outside of comments', () => {
  const src = code(readFileSync(join(root, 'skirmish/docks.js'), 'utf8'));
  const ctor = src.slice(src.indexOf('constructor('), src.indexOf('this.host ='));
  for (const f of ['this.imgs = new Map()', 'this.dirty = true', 'this.infoCues = true']) assert.ok(ctor.includes(f), f);
});

test('no labs line hides a statement inside a // comment', () => {
  const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return n === 'node_modules' ? [] : statSync(p).isDirectory() ? walk(p) : /\.m?js$/.test(n) ? [p] : []; });
  const bad = [];
  for (const f of walk(root)) readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    const m = l.match(/\S.*?\/\/(.*)$/); if (!m || /^\s*\/\//.test(l) || /['"`]/.test(l.slice(0, l.indexOf('//')).split('').filter(c => "'\"`".includes(c)).length % 2 ? 'x' : '')) return;
    if (/\) this\.[A-Za-z_.]+ = |\d{4}\) (this|const|let) /.test(m[1])) bad.push(`${f}:${i + 1}`);
  });
  assert.deepEqual(bad, []);
});

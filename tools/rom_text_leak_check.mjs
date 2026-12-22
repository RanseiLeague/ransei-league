#!/usr/bin/env node
// ROM text leak check (CLAUDE.md rule 1, docs/LEGAL.md): ROM-only NAMES (warrior skills, warlords, kingdoms / areas, buildings, gimmicks,
// Conquest-specific abilities and items) must not appear in tracked or shipped files. Names are read from the player's built tables in _out
// (never committed). Public Gen V facts (species names, move names found in the PokeAPI move list, item names found in the PokeAPI item names) are
// exempt; so are the generic words in tools/rom_text_leak_allow.txt (one per line, reviewed). Case-sensitive, whole-token, >= 4 chars.
// Usage: node tools/rom_text_leak_check.mjs [--tracked] [--dir <path> ...]   (default: tracked files of this repo). Exit 1 on any hit.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), D = path.join(root, '_out', 'data', 'decoded'), REF = path.join(root, '_out', 'ref_gen5');
const rd = f => JSON.parse(fs.readFileSync(f, 'utf8')); const recs = f => { const j = rd(path.join(D, f)); return Array.isArray(j) ? j : j.records || []; };
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const csv = f => fs.readFileSync(path.join(REF, f), 'utf8').split('\n').slice(1).map(l => l.split(','));
const publicMoves = new Set(csv('moves.csv').map(r => r[1])), publicItems = new Set(csv('item_names.csv').filter(r => r[1] === '9').map(r => r.slice(2).join(',').trim()));
const allow = new Set(fs.existsSync(path.join(root, 'tools/rom_text_leak_allow.txt')) ? fs.readFileSync(path.join(root, 'tools/rom_text_leak_allow.txt'), 'utf8').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#')) : []);
const names = new Map();   // name -> table
const add = (t, n) => { if (typeof n !== 'string') return; n = n.trim(); if (n.length >= 4 && !allow.has(n) && !names.has(n)) names.set(n, t); };
for (const [f, t] of [['Saihai.json', 'skill'], ['Tokusei.json', 'ability'], ['Kuni.json', 'kingdom'], ['Building.json', 'building'], ['Gimmick.json', 'gimmick'], ['Warlord.json', 'warlord'], ['Bushou.json', 'warlord']]) for (const r of recs(f)) { add(t, r.name); if (f === 'Warlord.json') for (const n of r.perfect_link_names || []) add('warlord', n); }
for (const n of rd(path.join(D, 'WarlordNames.json'))) add('warlord', n);
for (const r of recs('Item.json')) if (!publicItems.has(r.name)) add('item', r.name);
for (const r of recs('Waza.json')) if (!publicMoves.has(slug(r.name))) add('move', r.name);
// species names are public Gen V facts (PokeAPI): exempt (the Warlord table also lists species-named records).
for (const r of recs('Pokemon.json')) names.delete(String(r.name).trim());
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), list = [...names.keys()];
const re = new RegExp('(?<![\\p{L}\\p{N}])(' + list.sort((a, b) => b.length - a.length).map(esc).join('|') + ')(?![\\p{L}\\p{N}])', 'gu');
const args = process.argv.slice(2), dirs = []; for (let i = 0; i < args.length; i++) if (args[i] === '--dir') dirs.push(path.resolve(args[++i]));
let files = [];
if (!dirs.length) files = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 1 << 28 }).toString().split('\0').filter(Boolean).map(f => path.join(root, f));
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : files.push(p); } };
for (const d of dirs) walk(d);
const maskRe = new RegExp([...allow].filter(a => a.includes(' ')).map(esc).join('|') || '(?!)', 'g');
let hits = 0, scanned = 0; const out = [];
for (const f of files) {
  let st; try { st = fs.statSync(f); } catch { continue; } if (!st.isFile() || st.size > 8 << 20) continue;
  if (/\.(png|jpg|gif|ico|woff2?|ttf|mp3|ogg|wav|webp|glb|bin|zip|gz|nds|pyc)$/i.test(f)) continue;
  let s = fs.readFileSync(f, 'utf8'); if (s.includes('\0')) continue; scanned++; s = s.replace(maskRe, ' ');   // allowlisted phrases (e.g. 'Aurora Veil') hide the ROM name inside them
  const c = new Map(); for (const m of s.matchAll(re)) c.set(m[1], (c.get(m[1]) || 0) + 1);
  for (const [n, k] of c) { hits++; out.push(`${path.relative(dirs.length ? process.cwd() : root, f)}\t${names.get(n)}\t${JSON.stringify(n)}\t${k}`); }
}
console.log(`rom_text_leak_check: ${list.length} ROM-only names, ${scanned} files scanned, ${hits} hit(s)`);
if (out.length) console.log('file\ttable\tname\tcount\n' + out.join('\n'));
process.exit(hits ? 1 : 0);

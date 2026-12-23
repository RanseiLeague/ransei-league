// node --test worker/telemetry/test_worker.mjs   (no network; D1 is faked with node:sqlite so the real SQL runs)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handle, store, _resetState, DEFAULT_MAX_ROWS, DEFAULT_DAY_CAP } from './index.js';
import { validate, SCHEMA, SCHEMA2 } from './schema.js';

const here = new URL('.', import.meta.url);
const SQL = readFileSync(new URL('schema.sql', here), 'utf8');

function fakeD1() {
  const db = new DatabaseSync(':memory:'); db.exec(SQL);
  const mk = (sql, args = []) => ({ bind: (...a) => mk(sql, a), _run: () => { const s = db.prepare(sql); return /^\s*SELECT/i.test(sql) ? { results: s.all(...args) } : (s.run(...args), { results: [] }); } });
  return { raw: db, prepare: (sql) => mk(sql), batch: async (list) => { db.exec('BEGIN'); try { const out = list.map((x) => x._run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
let n = 0;
const rid = () => (++n).toString(16).padStart(32, '0');
const ev = (o = {}) => ({ v: 1, run: rid(), build: '0.1.0', pack: 93, diff: 'normal', rules: 'levels', end: 'lost', warriors: 3,
  battles: [{ k: 'gym', s: 3, r: 'loss', t: 12, n: 2, lv: [10, 12], ty: Array.from({ length: 18 }, (_, i) => (i < 4 ? 1 : 0)) }], ...o });
const post = (body, env, { ct = 'application/json', method = 'POST', path = '/t/v1', headers = {}, now } = {}) =>
  handle(new Request('https://x.test' + path, { method, headers: { 'content-type': ct, ...headers }, body: method === 'GET' ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }), env, {}, now);
const rows = (env) => env.DB.raw.prepare('SELECT COUNT(*) c FROM runs').get().c;
const meta = (env) => env.DB.raw.prepare('SELECT * FROM meta').get();
let env;
beforeEach(() => { _resetState(); env = { DB: fakeD1() }; });
const is204 = (r) => { assert.equal(r.status, 204); assert.equal(r.headers.get('set-cookie'), null); };

test('valid event is stored with a server UTC day', async () => {
  const e = ev(); const r = await post(e, env, { now: Date.UTC(2026, 11, 21, 23, 59) });
  is204(r); assert.equal(rows(env), 1);
  const row = env.DB.raw.prepare('SELECT * FROM runs').get();
  assert.equal(row.day, '2026-12-21'); assert.equal(row.run, e.run); assert.deepEqual(JSON.parse(row.battles), e.battles); assert.equal(row.km, null);   // a v1 row has no known moves
  assert.deepEqual(Object.keys(row).sort(), ['battles', 'build', 'day', 'diff', 'end', 'km', 'pack', 'rules', 'run', 'v', 'warriors']);   // nothing else is stored
  assert.equal(meta(env).total, 1);
});
test('client cannot choose the day', async () => { await post({ ...ev(), day: '2000-01-01' }, env); assert.equal(rows(env), 0); });
test('bad method, content type, JSON, path', async () => {
  is204(await post('', env, { method: 'GET' }));
  is204(await post(ev(), env, { ct: 'text/html' }));
  is204(await post('{nope', env));
  is204(await post('', env));
  is204(await post(ev(), env, { path: '/t/v2' }));
  assert.equal(rows(env), 0);
});
test('non-telemetry paths go to the assets binding', async () => {
  const r = await handle(new Request('https://x.test/index.html'), { ASSETS: { fetch: async () => new Response('asset') } }, {});
  assert.equal(await r.text(), 'asset');
});
test('oversize: header and streamed body, nothing stored', async () => {
  const big = ev({ battles: [] }); big.pad = 'x'.repeat(17000);
  is204(await post(big, env));
  is204(await post(JSON.stringify(ev()) + ' '.repeat(16384), env));
  const lie = new Request('https://x.test/t/v1', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '99999' }, body: JSON.stringify(ev()) });
  is204(await handle(lie, env, {})); assert.equal(rows(env), 0);
});
test('invalid UTF-8 body is dropped', async () => {
  const r = await handle(new Request('https://x.test/t/v1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]) }), env, {});
  is204(r); assert.equal(rows(env), 0);
});
test('every field is checked', () => {
  const bad = (f) => assert.equal(validate(f(ev())).ok, false);
  assert.equal(validate(ev()).ok, true);
  bad((e) => ({ ...e, extra: 1 })); bad((e) => { delete e.diff; return e; }); bad((e) => null); bad((e) => [e]);
  bad((e) => ({ ...e, v: 3 })); bad((e) => ({ ...e, v: 2 }));   // v2 needs km and mv bad((e) => ({ ...e, run: 'ABC' })); bad((e) => ({ ...e, run: 'g'.repeat(32) }));
  bad((e) => ({ ...e, build: 'x.1' })); bad((e) => ({ ...e, build: '0.1.0-beta' })); bad((e) => ({ ...e, pack: 0 })); bad((e) => ({ ...e, pack: 1.5 })); bad((e) => ({ ...e, pack: '93' }));
  bad((e) => ({ ...e, diff: 'insane' })); bad((e) => ({ ...e, rules: 'Pikachu' })); bad((e) => ({ ...e, end: 'draw' }));
  bad((e) => ({ ...e, warriors: -1 })); bad((e) => ({ ...e, battles: 'x' }));
  bad((e) => ({ ...e, battles: Array.from({ length: 121 }, () => e.battles[0]) }));
  const b = (k, v) => (e) => ({ ...e, battles: [{ ...e.battles[0], [k]: v }] });
  bad(b('k', 'boss')); bad(b('s', -1)); bad(b('s', 'three')); bad(b('r', 'draw')); bad(b('t', 0)); bad(b('t', 301)); bad(b('n', 0)); bad(b('n', 7));
  bad(b('lv', [10])); bad(b('lv', [0, 5])); bad(b('lv', [10, 101])); bad(b('lv', [10, '12'])); bad(b('ty', [1, 2])); bad(b('ty', Array(18).fill(-1))); bad(b('ty', Array(18).fill('a')));
  bad(b('extra', 1)); bad((e) => ({ ...e, battles: [{ k: 'gym' }] }));
  bad((e) => ({ ...e, end: 'won' }));                            // won but last battle lost
  assert.equal(validate(ev({ end: 'abandoned', battles: [] })).ok, true);
  assert.equal(validate(ev({ battles: Array.from({ length: 120 }, () => ev().battles[0]) })).ok, true);
  for (const k of SCHEMA.kinds) assert.equal(validate(ev({ battles: [{ ...ev().battles[0], k }] })).ok, true);
});
test('prototype pollution style keys are rejected', async () => { is204(await post('{"__proto__":{"x":1},"v":1}', env)); assert.equal(rows(env), 0); });
test('duplicate run id is ignored and not counted', async () => {
  const e = ev(); await post(e, env); await post(e, env);
  assert.equal(rows(env), 1); assert.equal(meta(env).total, 1); assert.equal(meta(env).day_count, 1);
});
test('row cap: stops writing, still 204, skips the database after the first hit', async () => {
  env.MAX_ROWS = '3';
  for (let i = 0; i < 3; i++) is204(await post(ev(), env));
  assert.equal(rows(env), 3);
  let prepared = 0; const real = env.DB.prepare; env.DB.prepare = (s) => { prepared++; return real(s); };
  is204(await post(ev(), env)); assert.equal(rows(env), 3);   // cap is already known from the third write: database skipped
  assert.equal(prepared, 0);
});
test('row cap recheck after a purge lets writing resume', async () => {
  env.MAX_ROWS = '1'; const t0 = Date.UTC(2026, 11, 21, 10);
  await post(ev(), env, { now: t0 }); await post(ev(), env, { now: t0 + 1000 }); assert.equal(rows(env), 1);
  env.DB.raw.exec('DELETE FROM runs; UPDATE meta SET total = 0');
  await post(ev(), env, { now: t0 + 10 * 60 * 1000 }); assert.equal(rows(env), 1);
});
test('day cap, then a new UTC day resets it', async () => {
  env.DAY_CAP = '2'; const d1 = Date.UTC(2026, 11, 21, 12), d2 = Date.UTC(2026, 11, 22, 0, 0, 1);
  for (let i = 0; i < 4; i++) is204(await post(ev(), env, { now: d1 }));
  assert.equal(rows(env), 2);
  is204(await post(ev(), env, { now: d2 })); assert.equal(rows(env), 3);
  assert.equal(meta(env).day, '2026-12-22'); assert.equal(meta(env).day_count, 1); assert.equal(meta(env).total, 3);
});
test('defaults are the proposal values', () => { assert.equal(DEFAULT_MAX_ROWS, 200000); assert.equal(DEFAULT_DAY_CAP, 50000); });
test('rate limit binding: refused calls store nothing, still 204', async () => {
  let calls = 0; env.RL = { limit: async () => { calls++; return { success: false }; } };
  is204(await post(ev(), env)); assert.equal(calls, 1); assert.equal(rows(env), 0);
  env.RL = { limit: async (o) => { assert.deepEqual(o, { key: 't-v1' }); return { success: true }; } };
  await post(ev(), env); assert.equal(rows(env), 1);
});
test('database failure is swallowed', async () => {
  env.DB = { prepare: () => { throw new Error('boom'); }, batch: async () => { throw new Error('boom'); } };
  is204(await post(ev(), env));
  env.DB = undefined; is204(await post(ev(), env));
});
test('headers that identify the sender are never read; no cookie, no logging', async () => {
  const seen = []; const orig = Headers.prototype.get;
  Headers.prototype.get = function (k) { seen.push(String(k).toLowerCase()); return orig.call(this, k); };
  try { is204(await post(ev(), env, { headers: { 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8', cookie: 'a=b' } })); } finally { Headers.prototype.get = orig; }
  assert.deepEqual(seen.filter((k) => !['content-type', 'content-length', 'set-cookie'].includes(k)), []);
  const src = readFileSync(new URL('index.js', here), 'utf8') + readFileSync(new URL('schema.js', here), 'utf8');
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /console\.|connecting-ip|forwarded|set-cookie|cookie|getAll|\.cf\b|headers\.entries/i);
  assert.equal(rows(env), 1);
});

// ---------- schema v2: move numbers ----------
const mv2 = () => [[3, 4, 3, 120], [17, 2, 2, 90], [250, 1, 0, 0]];
const ev2 = (o = {}) => ({ v: 2, run: rid(), build: '0.1.0', pack: 93, diff: 'normal', rules: 'levels', end: 'lost', warriors: 3, km: [[3, 17, 250], [5]],
  battles: [{ k: 'gym', s: 3, r: 'loss', t: 12, n: 2, lv: [10, 12], ty: Array.from({ length: 18 }, (_, i) => (i < 4 ? 1 : 0)), mv: mv2() }], ...o });
test('v2: valid event stored with km column and mv inside battles; v1 still stored next to it', async () => {
  const e = ev2(), e1 = ev();
  is204(await post(e, env)); is204(await post(e1, env)); assert.equal(rows(env), 2);
  const row = env.DB.raw.prepare('SELECT * FROM runs WHERE run = ?').get(e.run);
  assert.equal(row.v, 2); assert.deepEqual(JSON.parse(row.km), e.km); assert.deepEqual(JSON.parse(row.battles), e.battles);
  assert.equal(env.DB.raw.prepare('SELECT v FROM runs WHERE run = ?').get(e1.run).v, 1);
  assert.equal(meta(env).total, 2);
});
test('v1 is still stored on a database that has not been migrated yet (no km column)', async () => {
  const old = fakeD1(); old.raw.exec('ALTER TABLE runs DROP COLUMN km'); env.DB = old;
  const e = ev(); is204(await post(e, env)); assert.equal(rows(env), 1);
});
test('migrate_v2.sql adds km once, keeps old rows, and fails cleanly the second time', () => {
  const db = new DatabaseSync(':memory:'); db.exec(SQL); db.exec('ALTER TABLE runs DROP COLUMN km');
  db.prepare('INSERT INTO runs (run, day, v, build, pack, diff, rules, end, warriors, battles) VALUES (?,?,?,?,?,?,?,?,?,?)').run('a'.repeat(32), '2026-12-21', 1, '0.1.0', 93, 'normal', 'levels', 'lost', 1, '[]');
  const M = readFileSync(new URL('migrate_v2.sql', here), 'utf8');
  db.exec(M);
  const r = db.prepare('SELECT * FROM runs').get(); assert.equal(r.km, null); assert.equal(r.battles, '[]');
  assert.throws(() => db.exec(M), /duplicate column/);
});
test('v2: every new field is checked strictly', () => {
  const bad = (f) => assert.equal(validate(f(ev2())).ok, false);
  assert.equal(validate(ev2()).ok, true);
  bad((e) => { delete e.km; return e; }); bad((e) => ({ ...e, extra: 1 })); bad((e) => { delete e.battles[0].mv; return e; });
  bad((e) => ({ ...e, km: 'x' })); bad((e) => ({ ...e, km: [[]] })); bad((e) => ({ ...e, km: [[1, 2, 3, 4, 5]] })); bad((e) => ({ ...e, km: [[2, 1]] })); bad((e) => ({ ...e, km: [[1, 1]] }));
  bad((e) => ({ ...e, km: [['tackle']] })); bad((e) => ({ ...e, km: [[-1]] })); bad((e) => ({ ...e, km: [[1024]] })); bad((e) => ({ ...e, km: [[1.5]] }));
  bad((e) => ({ ...e, km: Array.from({ length: 25 }, () => [1]) }));
  const m = (v) => (e) => { e.battles[0].mv = v; return e; };
  bad(m('x')); bad(m([[1, 2, 3]])); bad(m([[1, 2, 3, 4, 5]])); bad(m([['tackle', 1, 1, 1]])); bad(m([[1024, 1, 1, 1]])); bad(m([[-1, 1, 1, 1]]));
  bad(m([[1, 0, 0, 0]])); bad(m([[1, 2001, 1, 1]])); bad(m([[1, 2, 3, 1]])); bad(m([[1, 2, -1, 1]])); bad(m([[1, 2, 1, 100000]])); bad(m([[1, 2, 1, -5]])); bad(m([[1, 1, 1, 1.5]]));
  bad(m([[5, 1, 1, 1], [5, 1, 1, 1]])); bad(m([[6, 1, 1, 1], [5, 1, 1, 1]]));       // duplicates and unsorted
  bad(m(Array.from({ length: 25 }, (_, i) => [i, 1, 1, 1])));
  bad((e) => { e.battles[0].mv = [{ id: 1 }]; return e; }); bad((e) => { e.battles[0].mv = [[1, 1, 1, 'ouch']]; return e; });
  assert.equal(validate(ev2({ km: [] })).ok, true);
  assert.equal(validate(ev2({ km: Array.from({ length: 24 }, () => [0, 1, 2, 1023]) })).ok, true);
  const e = ev2(); e.battles[0].mv = []; assert.equal(validate(e).ok, true);
  const f = ev2(); f.battles[0].mv = Array.from({ length: 24 }, (_, i) => [i * 40, 2000, 2000, 99999]); assert.equal(validate(f).ok, true);
  assert.deepEqual(SCHEMA2.limits.moveIdMax, 1023);
});
test('v2: size caps. 32 KB for v2, 16 KB for v1; the largest valid report is refused only when over its cap', async () => {
  const b = ev2().battles[0], full = { ...b, mv: Array.from({ length: 24 }, (_, i) => [i * 40, 2000, 2000, 99999]) };
  const ok = ev2({ battles: Array.from({ length: 40 }, () => full) });                  // about 40 x 700 bytes
  assert.ok(JSON.stringify(ok).length > 16384 && JSON.stringify(ok).length < 32768);
  is204(await post(ok, env)); assert.equal(rows(env), 1);                              // over the v1 cap, under the v2 cap: stored
  const huge = ev2({ battles: Array.from({ length: 120 }, () => full) });
  assert.ok(JSON.stringify(huge).length > 32768); is204(await post(huge, env)); assert.equal(rows(env), 1);
  const big1 = ev({ battles: [] }); big1.pad = 'x'.repeat(17000); is204(await post(big1, env)); assert.equal(rows(env), 1);
  // a v1 body between 16 KB and 32 KB is dropped even if its fields were fine (only padding can make it that large, and padding is rejected anyway)
  is204(await post(JSON.stringify(ev()) + ' '.repeat(17000), env)); assert.equal(rows(env), 1);
});
test('v2: no names anywhere: every string in a valid event is a closed word, a hex id or a version', () => {
  const e = validate(ev2()).event, strings = [];
  (function walk(x) { if (typeof x === 'string') strings.push(x); else if (x && typeof x === 'object') Object.values(x).forEach(walk); })(e);
  const closed = new Set([...SCHEMA2.diff, ...SCHEMA2.rules, ...SCHEMA2.end, ...SCHEMA2.kinds, 'win', 'loss']);
  for (const s of strings) assert.ok(closed.has(s) || /^[0-9a-f]{32}$/.test(s) || /^\d+\.\d+\.\d+$/.test(s), s);
});

// ---------- schema v3: species numbers ----------
const ev3 = () => { const e = ev2(); e.v = 3; e.battles[0].sp = [25, 0]; return e; };
test('v3: stored with sp inside battles and km in its column; v2 is still stored next to it; no migration beyond km', async () => {
  const e = ev3();
  is204(await post(e, env)); is204(await post(ev2(), env));
  assert.equal(rows(env), 2);
  const stored = env.DB.raw.prepare('SELECT battles, km FROM runs WHERE run = ?').get(e.run);
  assert.deepEqual(JSON.parse(stored.battles)[0].sp, [25, 0]); assert.deepEqual(JSON.parse(stored.km), e.km);
});
test('v3: sp is checked strictly and belongs to v3 only', () => {
  const bad = (f) => { const e = ev3(); f(e); assert.equal(validate(e).ok, false); };
  assert.equal(validate(ev3()).ok, true);
  bad((e) => { delete e.battles[0].sp; }); bad((e) => { e.battles[0].sp = [25]; }); bad((e) => { e.battles[0].sp = [25, 'Pikachu']; });
  bad((e) => { e.battles[0].sp = [25, 1024]; }); bad((e) => { e.battles[0].sp = [25, -1]; }); bad((e) => { e.v = 2; });
});

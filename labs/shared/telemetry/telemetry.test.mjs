// node --test labs/shared/telemetry/telemetry.test.mjs : opt-in run reports. Event builder, strict validator, leak test (no string outside the closed lists),
// pending record, sender (injected fetch: nothing is called while Off), controller flow, first-launch question and the settings row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { SCHEMA, validateEvent, buildEvent, battleEntry, moveList, knownMoves, serialize, typeCounts, newRunId, sampleEvent, viewLines, kindOf } from './event.js';
import { createTelemetry } from './control.js';
import { readPending, savePending, clearPending } from './pending.js';
import { sendEvent } from './send.js';
import { askOptIn, PROMPT_OPTIONS, PROMPT_TEXT, AGAIN_TEXT, plainLines } from './viewer.js';
import { OPTIN_KEY, PENDING_KEY, ENDPOINT, MAX_BYTES } from './config.js';
import { byId, readSetting } from '../settingsdef.js';

const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };
const army = n => Array.from({ length: n }, (_, i) => ({ level: 10 + i, types: [i % 18, (i + 5) % 18] }));
const bat = (kind, slot, won, turns = 8, n = 3) => ({ kind, slot, won, turns, army: army(n) });
const INFO = { diff: 'normal', rules: 'levels' };
const fakeFetch = (status = 204) => { const calls = []; const f = async (u, o) => { calls.push({ u, o }); return { status }; }; f.calls = calls; return f; };
let seq = 0; const rng = { getRandomValues: a => { seq++; for (let i = 0; i < a.length; i++) a[i] = (i * 37 + 11 + seq * 7) & 255; return a; } };
const mk = (opts = {}) => { const st = mem(), f = opts.fetch ?? fakeFetch(); const t = createTelemetry({ storage: st, fetchImpl: f, rng }); t.setMeta({ build: '0.1.0', pack: 93 }); return { st, f, t }; };
const tick = () => new Promise(r => setTimeout(r, 0));

test('schema copy equals the Worker copy (when present)', () => {
  const w = new URL('../../../worker/telemetry/schema.v1.json', import.meta.url);
  if (!existsSync(w)) return;
  const a = JSON.parse(readFileSync(w, 'utf8')), b = JSON.parse(readFileSync(new URL('./schema.v1.json', import.meta.url), 'utf8'));
  delete a.note; delete b.note; assert.deepEqual(b, a);
  const w2 = new URL('../../../worker/telemetry/schema.v2.json', import.meta.url), a2 = JSON.parse(readFileSync(w2, 'utf8')), b2 = JSON.parse(readFileSync(new URL('./schema.v2.json', import.meta.url), 'utf8'));
  delete a2.note; delete b2.note; assert.deepEqual(b2, a2);
});

test('the sample event and a built event validate; the Worker validator agrees (when present)', async () => {
  assert.ok(validateEvent(sampleEvent()).ok);
  const ev = buildEvent({ run: newRunId(rng), build: '0.1.0', pack: 93, diff: 'hard', rules: 'levels', end: 'lost', warriors: 2, battles: [battleEntry(bat('gym', 3, false))] });
  assert.ok(ev); assert.equal(ev.battles[0].s, 3);
  try { const { validate } = await import('../../../worker/telemetry/schema.js'); assert.ok(validate(ev).ok); assert.ok(validate(sampleEvent()).ok); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }
});

test('validator rejects every kind of bad field', () => {
  const ok = sampleEvent(), bad = f => { const e = structuredClone(ok); f(e); return validateEvent(e).ok; };
  assert.equal(bad(() => {}), true);
  for (const f of [e => { e.v = 4; }, e => { e.v = 2; }, e => { delete e.battles[0].sp; }, e => { e.battles[0].sp = [1, 2]; }, e => { e.battles[0].sp = [1, 2, "x"]; }, e => { e.battles[0].sp = [1, 2, 1024]; }, e => { delete e.km; }, e => { delete e.battles[0].mv; }, e => { e.km = [[1, 1]]; }, e => { e.km = [['tackle']]; }, e => { e.km = [[1024]]; }, e => { e.battles[0].mv = [[1, 2, 3, 4]]; }, e => { e.battles[0].mv = [[5, 1, 1, 1], [5, 1, 1, 1]]; }, e => { e.battles[0].mv = [['x', 1, 1, 1]]; }, e => { e.battles[0].mv = [[1, 1, 1, 100000]]; }, e => { e.battles[0].mv = Array.from({ length: 25 }, (_, i) => [i, 1, 1, 1]); }, e => { e.extra = 1; }, e => { e.run = 'xyz'; }, e => { e.run = 'A'.repeat(32); }, e => { e.build = 'v1'; }, e => { e.pack = 0; }, e => { e.diff = 'insane'; }, e => { e.rules = 'x'; },
    e => { e.end = 'quit'; }, e => { e.warriors = -1; }, e => { e.battles[0].k = 'wild'; }, e => { e.battles[0].name = 'x'; }, e => { e.battles[0].r = 'draw'; }, e => { e.battles[0].t = 0; }, e => { e.battles[0].t = 301; },
    e => { e.battles[0].n = 7; }, e => { e.battles[0].lv = [0, 5, 5]; }, e => { e.battles[0].lv = [101, 5, 5]; }, e => { e.battles[0].lv = [5, 5]; }, e => { e.battles[0].ty = [1, 2]; }, e => { e.battles[0].ty[0] = 'fire'; },
    e => { e.battles = new Array(121).fill(e.battles[0]); }, e => { e.battles[3].r = 'loss'; }]) assert.equal(bad(f), false, String(f));
});

test('LEAK TEST: every string in an event is in a closed list or hex / version shaped', () => {
  const closed = new Set([...SCHEMA.diff, ...SCHEMA.rules, ...SCHEMA.end, ...SCHEMA.kinds, 'win', 'loss']);
  const strings = [];
  const walk = (x, key) => { if (typeof x === 'string') strings.push([key, x]); else if (Array.isArray(x)) x.forEach(v => walk(v, key)); else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { strings.push(['key', k]); walk(v, k); } };
  const t = createTelemetry({ storage: mem(), fetchImpl: fakeFetch(), rng }); t.setMeta({ build: '0.1.0', pack: 93 }); t.setEnabled(true);
  for (let i = 0; i < 12; i++) t.battle({ ...bat(['trainer', 'gym', 'elite', 'champion'][i % 4], i, true, 5 + i, 1 + (i % 6)), moves: { [i + 3]: { uses: 2, hits: 1, damage: 40 }, 'Tackle': { uses: 5, hits: 5, damage: 99 }, [-4]: { uses: 1, hits: 1, damage: 1 }, 5000: { uses: 1, hits: 1, damage: 1 } } }, INFO);
  t.pageHide(4, [[3, 5, 'Surf'], [7], ['x'], []]); const ev = t.preview().event; walk(ev);
  const keys = new Set(['v', 'run', 'build', 'pack', 'diff', 'rules', 'end', 'warriors', 'battles', 'km', 'k', 's', 'r', 't', 'n', 'lv', 'ty', 'mv']);
  for (const [key, s] of strings) {
    if (key === 'key') assert.ok(keys.has(s), 'key ' + s); else if (key === 'run') assert.match(s, /^[0-9a-f]{32}$/); else if (key === 'build') assert.match(s, /^\d+\.\d+\.\d+$/); else assert.ok(closed.has(s), `${key}=${s}`);
  }
  // a builder fed names or free text never carries them: unknown fields are dropped by construction, bad kinds are refused
  assert.equal(battleEntry({ ...bat('Brock', 1, true) }), null);
  assert.equal(kindOf('shop'), null); assert.equal(kindOf('gym'), 'gym');
  assert.deepEqual(Object.keys(battleEntry({ ...bat('gym', 1, true), name: 'Secret', note: 'x' })), ['k', 's', 'r', 't', 'n', 'lv', 'ty', 'mv']);
  assert.equal(buildEvent({ run: newRunId(rng), build: 'secret build', pack: 93, diff: 'normal', rules: 'levels', end: 'won', warriors: 0, battles: [] }), null);
});

test('battle entry: levels clamped, type counts per type, army capped at 6', () => {
  const e = battleEntry({ kind: 'gym', slot: 2, won: true, turns: 9999, army: [{ level: 500, types: [10, 10, 99] }, { level: 0, types: [10, 3] }] });
  assert.deepEqual(e.lv, [100, 1]); assert.equal(e.t, 300); assert.equal(e.ty[10], 2); assert.equal(e.ty[3], 1); assert.equal(e.ty.length, 18); assert.equal(e.ty.reduce((a, b) => a + b), 3);
  assert.equal(battleEntry({ kind: 'gym', slot: 1, won: true, turns: 3, army: army(9) }).n, 6);
  assert.equal(battleEntry({ kind: 'gym', slot: 1, won: true, turns: 3, army: [] }), null);
  assert.deepEqual(typeCounts([[0], [0, 1]]).slice(0, 2), [2, 1]);
});

test('serialize: at most 16 KB, the oldest battles go first, ASCII bytes; viewLines join to the same bytes', () => {
  const big = { ...sampleEvent(), end: 'lost', battles: Array.from({ length: 120 }, (_, i) => ({ ...battleEntry(bat('trainer', i % 12, i % 7 !== 0, 20 + (i % 50), 6)), sp: [1, 2, 3, 4, 5, 6] })) };
  big.battles[119].r = 'loss';
  const text = serialize(big); assert.ok(text.length <= MAX_BYTES, String(text.length)); assert.equal(Buffer.byteLength(text), text.length);
  assert.ok(validateEvent(JSON.parse(text)).ok);
  assert.equal(viewLines(sampleEvent()).join(''), serialize(sampleEvent())); assert.ok(viewLines(sampleEvent()).length >= 5);
  assert.equal(serialize({ v: 1 }), null);
  assert.ok(MAX_BYTES === SCHEMA.limits.maxBytes);
});

test('run id: 32 hex, random each time with a real source, null without one', () => {
  assert.match(newRunId(), /^[0-9a-f]{32}$/); assert.notEqual(newRunId(), newRunId()); assert.equal(newRunId({}), null);
});

test('OFF (the default): nothing is stored, built or sent, whatever the game reports', async () => {
  const { st, f, t } = mk();
  assert.equal(t.enabled(), false);
  t.battle(bat('gym', 1, true), INFO); t.finish('won', 3); t.abandon(1); t.pageHide(1); assert.equal(await t.launch(), 'none');
  assert.equal(f.calls.length, 0); assert.equal(st.m.size, 0); assert.equal(t.active(), false);
  assert.equal(await sendEvent(sampleEvent(), { enabled: () => false, fetchImpl: f }), false); assert.equal(f.calls.length, 0);
});

test('ON: one POST at run end with the exact bytes, no cookies, to the one endpoint constant', async () => {
  const { f, t } = mk(); t.setEnabled(true);
  t.battle(bat('trainer', 0, true), INFO); t.battle(bat('gym', 0, true, 11), INFO); t.finish('won', 2); await tick();
  assert.equal(f.calls.length, 1); const { u, o } = f.calls[0];
  assert.equal(u, ENDPOINT); assert.equal(o.method, 'POST'); assert.equal(o.credentials, 'omit'); assert.equal(o.keepalive, true);
  const ev = JSON.parse(o.body); assert.equal(ev.end, 'won'); assert.equal(ev.battles.length, 2); assert.equal(ev.warriors, 2); assert.equal(ev.pack, 93); assert.equal(o.body, serialize(t.preview().event));
  t.finish('won', 2); await tick(); assert.equal(f.calls.length, 1, 'a finished run is not sent twice');
});

test('a lost run sends once; a second run gets a new id; battles beyond 120 are dropped', async () => {
  const { f, t } = mk(); t.setEnabled(true);
  t.battle(bat('gym', 0, false), INFO); t.finish('lost', 1); await tick();
  t.battle(bat('gym', 0, true), INFO); t.finish('won', 1); await tick();
  const [a, b] = f.calls.map(c => JSON.parse(c.o.body)); assert.notEqual(a.run, b.run); assert.equal(a.end, 'lost');
  const g = mk(); g.t.setEnabled(true); for (let i = 0; i < 130; i++) g.t.battle(bat('trainer', i % 12, true), INFO); g.t.finish('lost', 0); await tick();
  assert.equal(JSON.parse(g.f.calls[0].o.body).battles.length, 120);
});

test('failures are silent: a rejecting fetch, a 500, no fetch at all', async () => {
  for (const f of [async () => { throw new Error('offline'); }, fakeFetch(500), null]) {
    const t = createTelemetry({ storage: mem(), fetchImpl: f ?? undefined, rng }); t.setMeta({ build: '0.1.0', pack: 93 }); t.setEnabled(true);
    t.battle(bat('gym', 1, false), INFO); assert.doesNotThrow(() => t.finish('lost', 0)); await tick();
  }
  assert.equal(await sendEvent(sampleEvent(), { enabled: () => true, fetchImpl: async () => { throw new Error('x'); } }), false);
});

test('abandoned run: kept as ONE pending record, sent once at the next launch, deleted whether or not the send worked', async () => {
  const { st, f, t } = mk(); t.setEnabled(true);
  t.battle(bat('trainer', 0, true), INFO); t.abandon(1);
  assert.equal(f.calls.length, 0, 'nothing is sent when the run is abandoned'); assert.ok(st.getItem(PENDING_KEY)); assert.equal(readPending(st).end, 'abandoned');
  t.battle(bat('trainer', 0, true), INFO); t.battle(bat('trainer', 1, true), INFO); t.pageHide(1);   // a newer abandoned run replaces it
  assert.equal(readPending(st).battles.length, 2); assert.equal([...st.m.keys()].filter(k => k === PENDING_KEY).length, 1);
  assert.equal(t.preview().kind, 'pending');
  // next launch (a new controller on the same storage)
  const f2 = fakeFetch(); const t2 = createTelemetry({ storage: st, fetchImpl: f2, rng }); assert.equal(await t2.launch(), 'sent');
  assert.equal(f2.calls.length, 1); assert.equal(st.getItem(PENDING_KEY), null); assert.equal(await t2.launch(), 'none'); assert.equal(f2.calls.length, 1);
  // a failing send still deletes it
  const s3 = mem(); const a = createTelemetry({ storage: s3, fetchImpl: fakeFetch(), rng }); a.setMeta({ build: '0.1.0', pack: 93 }); a.setEnabled(true); a.battle(bat('gym', 1, true), INFO); a.abandon(0);
  const b = createTelemetry({ storage: s3, fetchImpl: async () => { throw new Error('down'); }, rng }); assert.equal(await b.launch(), 'failed'); assert.equal(s3.getItem(PENDING_KEY), null);
});

test('turning Off deletes the pending record and the run in memory; a pending record found while Off is dropped, not sent', async () => {
  const { st, t } = mk(); t.setEnabled(true); t.battle(bat('gym', 0, true), INFO); t.abandon(0); t.battle(bat('gym', 1, true), INFO);
  assert.ok(st.getItem(PENDING_KEY)); assert.equal(t.active(), true);
  t.setEnabled(false); assert.equal(st.getItem(PENDING_KEY), null); assert.equal(t.active(), false); assert.equal(st.getItem(OPTIN_KEY), '0');
  const s2 = mem(), f2 = fakeFetch(), a = createTelemetry({ storage: s2, fetchImpl: f2, rng }); a.setMeta({ build: '0.1.0', pack: 93 }); a.setEnabled(true); a.battle(bat('gym', 0, true), INFO); a.abandon(0);
  s2.setItem(OPTIN_KEY, '0'); assert.equal(await a.launch(), 'dropped'); assert.equal(f2.calls.length, 0); assert.equal(s2.getItem(PENDING_KEY), null);
});

test('damaged or invalid pending records are deleted and never sent', async () => {
  const st = mem(); st.setItem(PENDING_KEY, '{"v":1,"battles":"x"}'); assert.equal(readPending(st), null); assert.equal(st.getItem(PENDING_KEY), null);
  st.setItem(PENDING_KEY, 'not json'); assert.equal(readPending(st), null); assert.equal(st.getItem(PENDING_KEY), null);
  assert.equal(savePending({ v: 1 }, st), false); assert.equal(savePending(sampleEvent(), st), true); clearPending(st); assert.equal(st.getItem(PENDING_KEY), null);
});

test('without build / pack nothing is reported; viewer preview falls back to a marked sample', async () => {
  const f = fakeFetch(), t = createTelemetry({ storage: mem(), fetchImpl: f, rng }); t.setEnabled(true); t.battle(bat('gym', 0, true), INFO); t.finish('won', 0); await tick();
  assert.equal(f.calls.length, 0); assert.equal(t.preview().kind, 'sample');
  const g = mk(); g.t.setEnabled(true); g.t.battle(bat('gym', 0, true), INFO); g.t.finish('won', 0); assert.equal(g.t.preview().kind, 'last');
});

test('first-launch question: No is preselected, Back counts as No, the Example button shows the viewer then asks again with the same selection, Yes turns it on', async () => {
  const run = async picks => { const { st, t } = mk(), seen = []; let shown = 0; const dsChoice = async (q, opts, initial, side) => { seen.push(initial); assert.equal(side.label, 'Example'); return picks.shift(); };
    const r = await askOptIn({ tele: t, dsChoice, showExample: async () => { shown++; } }); return { r, t, st, seen, shown }; };
  let x = await run(['no']); assert.equal(x.r, 'no'); assert.equal(x.t.enabled(), false); assert.equal(x.t.asked(), true); assert.deepEqual(x.seen, ['no']);
  x = await run([null]); assert.equal(x.r, 'no'); assert.equal(x.t.enabled(), false);
  x = await run([{ side: true, cur: 'no' }, { side: true, cur: 'yes' }, 'yes']); assert.equal(x.r, 'yes'); assert.equal(x.t.enabled(), true); assert.equal(x.shown, 2); assert.deepEqual(x.seen, ['no', 'no', 'yes']); assert.equal(x.st.getItem(OPTIN_KEY), '1');   // each return keeps the highlighted choice
  x = await run([{ side: true, cur: 'no' }, 'no']); assert.equal(x.r, 'no'); assert.equal(x.t.enabled(), false);
  x = await run([{ side: true, cur: 'yes' }, null]); assert.equal(x.r, 'no', 'Back after the example is No');
  assert.deepEqual(PROMPT_OPTIONS.map(o => o.id), ['no', 'yes'], 'Example is not a choice'); assert.ok(PROMPT_OPTIONS.every(o => /^[\x20-\x7e]+$/.test(o.text)));
});

test('settings row: Off by default, one remembered key, single-player only', () => {
  const s = byId('opt-telemetry'); assert.ok(s); assert.equal(s.def, false); assert.equal(s.tab, 'gameplay'); assert.equal(s.store.raw, OPTIN_KEY); assert.equal(s.spOnly, true);
  assert.equal(readSetting(s, mem()), false);
  const st = mem(); st.setItem(OPTIN_KEY, '1'); assert.equal(readSetting(s, st), true); st.setItem(OPTIN_KEY, 'maybe'); assert.equal(readSetting(s, st), false);
});

test('the game files never call the network by themselves: only send.js fetches the endpoint', () => {
  for (const f of ['event.js', 'pending.js', 'control.js', 'viewer.js', 'config.js']) assert.ok(!/\bfetch\s*\(/.test(readFileSync(new URL('./' + f, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '')), f + ' must not call fetch');
});

test('v2: moveList / knownMoves keep numbers only, clamp, sort, cap; names and bad ids never get in', () => {
  assert.deepEqual(moveList({ 9: { uses: 3, hits: 9, damage: 5e9 }, 2: { uses: 1, hits: 0, damage: -4 }, Tackle: { uses: 4, hits: 4, damage: 4 }, 1024: { uses: 1, hits: 1, damage: 1 }, 7: { uses: 0, hits: 0, damage: 0 } }), [[2, 1, 0, 0], [9, 3, 3, 99999]]);
  assert.deepEqual(moveList(undefined), []); assert.deepEqual(moveList('x'), []);
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { uses: 1 + (i === 29 ? 5 : 0), hits: 0, damage: 0 }]));
  const ml = moveList(many); assert.equal(ml.length, 24); assert.ok(ml.some(m => m[0] === 30), 'the most used are kept'); assert.ok(ml.every((m, i) => i === 0 || m[0] > ml[i - 1][0]));
  assert.deepEqual(knownMoves([[40, 3, 3, 'Surf', 2000, 1, 9], [], 'x', [7]]), [[1, 3, 9, 40], [7]]);
  assert.equal(knownMoves(Array.from({ length: 30 }, () => [1])).length, 24); assert.deepEqual(knownMoves(null), []);
});

test('v2 event: built, validated by the Worker validator, km and mv present, exact bytes sent, nothing but numbers', async () => {
  const { f, t } = mk(); t.setEnabled(true);
  t.battle({ ...bat('gym', 2, true), moves: { 5: { uses: 4, hits: 3, damage: 120 }, 33: { uses: 2, hits: 2, damage: 80 } } }, INFO); t.battle(bat('gym', 3, true), INFO);
  t.finish('won', 2, [[33, 5], [9]]); await tick();
  const ev = JSON.parse(f.calls[0].o.body); assert.equal(ev.v, 2); assert.deepEqual(ev.km, [[5, 33], [9]]); assert.deepEqual(ev.battles[0].mv, [[5, 4, 3, 120], [33, 2, 2, 80]]); assert.deepEqual(ev.battles[1].mv, []);
  try { const { validate } = await import('../../../worker/telemetry/schema.js'); assert.ok(validate(ev).ok); assert.equal(validate(ev).event.v, 2); assert.ok(validate(sampleEvent()).ok); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }
});

test('v1 records saved by an older page still validate, serialize at their 16 KB cap and are sent as v1', async () => {
  const v1 = { v: 1, run: '1'.repeat(32), build: '0.1.0', pack: 93, diff: 'normal', rules: 'levels', end: 'abandoned', warriors: 1, battles: [{ k: 'gym', s: 1, r: 'win', t: 5, n: 1, lv: [5], ty: new Array(18).fill(0) }] };
  assert.ok(validateEvent(v1).ok); assert.equal(serialize(v1), JSON.stringify(v1));
  const st = mem(); assert.equal(savePending(v1, st), true); assert.equal(readPending(st).v, 1);
  assert.equal(validateEvent({ ...v1, km: [] }).ok, false, 'v1 with a v2 field is refused'); assert.equal(validateEvent({ ...v1, v: 2 }).ok, false);
});

test('size: typical v2 run is small, the largest valid run is trimmed (oldest battles first) to fit 32 KB', () => {
  const mv = n => Array.from({ length: n }, (_, i) => [i * 40, 1500, 1500, 90000]);
  const mkb = (i, n) => ({ ...battleEntry(bat('trainer', i % 12, true, 20, 6)), mv: mv(n), sp: [1, 2, 3, 4, 5, 6] });
  const typical = { ...sampleEvent(), battles: Array.from({ length: 40 }, (_, i) => ({ ...battleEntry(bat('trainer', i % 12, true, 12, 4)), mv: [[3, 4, 3, 120], [17, 5, 5, 210], [40, 2, 2, 60], [99, 3, 2, 80], [101, 1, 1, 30], [160, 2, 1, 44]], sp: [1, 40, 133, 202] })) };
  const tl = serialize(typical).length; assert.ok(tl > 6000 && tl < 16384, 'typical 40-battle run ' + tl);
  const worst = { ...sampleEvent(), battles: Array.from({ length: 120 }, (_, i) => mkb(i, 24)) };
  assert.ok(validateEvent(worst).ok);
  const text = serialize(worst); assert.ok(text.length <= 32768 && JSON.parse(text).battles.length < 120 && JSON.parse(text).battles.length > 30, String(text.length));
});

test('viewer: plain words list every move number with use / hit / damage, and the exact text is unchanged', () => {
  const ev = sampleEvent(), lines = plainLines(ev);
  assert.match(lines[0], /Moves known at the end: unit 1: 5, 22, 40, 87; unit 2: 9, 33, 61;/);
  assert.match(lines[1], /^Battle 1: trainer 0, won in 6 turns, 3 units: Pokémon 1 level 5, Pokémon 4 level 5, Pokémon 7 level 4\. move 5: used 4, hit 4, damage 52; move 22: used 3, hit 2, damage 31\.$/);
  assert.equal(lines.length, 1 + ev.battles.length);
  assert.ok(plainLines({ v: 1, battles: [{ k: 'gym', s: 1, r: 'loss', t: 3, n: 2 }] })[0].endsWith('2 units.'));
  assert.equal(viewLines(ev).join(''), serialize(ev));
  assert.match(PROMPT_TEXT, /which moves were used/); assert.ok(!/[A-Za-z]{4,}/.test(lines[1].replace(/Pokémon|level|Battle|trainer|used|damage|move|won|turns|units|hit|lost|champion|gym|elite|event|No/g, '')), 'only numbers and the closed words');
});

const mons = n => Array.from({ length: n }, (_, i) => ({ level: 10 + i, types: [0], species: 40 - i }));
const monBattle = { kind: 'gym', slot: 0, won: true, turns: 5, army: mons(3) };

test('v3: species numbers go with the levels, only after a Yes to the wording that names them', async () => {
  const { f, t, st } = mk(); t.setEnabled(true);
  t.battle(monBattle, INFO); t.finish('won', 1); await tick();
  const ev = JSON.parse(f.calls[0].o.body); assert.equal(ev.v, 3); assert.deepEqual(ev.battles[0].sp, [40, 39, 38]); assert.deepEqual(ev.battles[0].lv, [10, 11, 12]);
  const { validate } = await import('../../../worker/telemetry/schema.js').catch(() => ({})); if (validate) assert.deepEqual(validate(ev).event, ev);
  // On since before species: no consent key, so the report stays v2 and the question is asked again
  st.m.delete('conquest.telemetry.consent'); st.setItem('conquest.telemetry.asked', '1');
  assert.equal(t.needsAsk(), true);
  t.battle(monBattle, INFO); t.finish('won', 1); await tick();
  const old = JSON.parse(f.calls[1].o.body); assert.equal(old.v, 2); assert.equal('sp' in old.battles[0], false);
});

test('v3: who is asked, and what the second question does', async () => {
  const ask = async (setup, answer) => { const { t, st } = mk(); setup(st); const seen = [];
    if (!t.needsAsk()) return { t, seen };
    await askOptIn({ tele: t, dsChoice: async text => { seen.push(text); return answer; }, showExample: async () => {} }); return { t, seen, st }; };
  const oldYes = st => { st.setItem(OPTIN_KEY, '1'); st.setItem('conquest.telemetry.asked', '1'); };
  let x = await ask(oldYes, 'yes'); assert.deepEqual(x.seen, [AGAIN_TEXT]); assert.equal(x.t.enabled(), true); assert.equal(x.t.needsAsk(), false);
  x = await ask(oldYes, 'no'); assert.equal(x.t.enabled(), false); assert.equal(x.t.needsAsk(), false);
  x = await ask(st => { st.setItem(OPTIN_KEY, '0'); st.setItem('conquest.telemetry.asked', '1'); }, 'yes'); assert.deepEqual(x.seen, [], 'who said No is not asked again');
  x = await ask(() => {}, 'yes'); assert.deepEqual(x.seen, [PROMPT_TEXT]); assert.equal(x.t.needsAsk(), false);
  assert.match(PROMPT_TEXT, /Pokémon you used \(as numbers\)/);
  assert.match(plainLines(sampleEvent()).join(' '), /Pokémon 1 level 5/);
});

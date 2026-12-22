import test from 'node:test'; import assert from 'node:assert/strict';
import { HofStore, MemoryHofBackend, hofRecordFromRun, newHofId, validHofRecord, fakeHofEntries, HOF_VERSION } from '../src/hof.ts';

const bytes = (n: number) => Uint8Array.from({ length: 16 }, (_, k) => (n + k * 17) & 255);
const run = (o: any = {}): any => ({ levels: true, phase: 'over', status: 'won', seed: 123, difficulty: 'hard', army: [{ species: 5, level: 64, warlord: 12, gender: 'female', moves: [33, 'move_x', null], bonus: [15, 15, 15, 15] }, { species: 9, level: 70, warlord: -1, bonus: [10, 15, 15, 20], item: 7 }], ...o });

test('record: only a won levels run counts, tiny and valid', () => {
  const id = newHofId(bytes(1)); assert.match(id, /^[0-9a-f]{32}$/);
  const r = hofRecordFromRun(run(), { now: 1_700_000_000_000, id })!;
  assert.deepEqual(r.m, [[5, 64, 12, 1, [33, 'move_x', null, null]], [9, 70, -1, 2, [null, null, null, null], { b: [10, 15, 15, 20], it: 7 }]]); assert.equal(r.d, 'hard'); assert.equal(r.v, HOF_VERSION); assert.ok(validHofRecord(r)); assert.equal(r.x, undefined);
  assert.ok(JSON.stringify(r).length < 330);
  assert.equal(hofRecordFromRun(run({ status: 'lost' }), { now: 1, id }), null); assert.equal(hofRecordFromRun(run({ phase: 'map' }), { now: 1, id }), null); assert.equal(hofRecordFromRun(run({ levels: false }), { now: 1, id }), null);
  assert.equal(hofRecordFromRun(run(), { now: 1, id, debug: true })!.x, 1);
  assert.equal(hofRecordFromRun(run({ difficulty: undefined }), { now: 1, id })!.d, 'normal');
  assert.equal(hofRecordFromRun(run({ army: Array.from({ length: 9 }, () => ({ species: 1, level: 5, warlord: 0 })) }), { now: 1, id })!.m.length, 6);
});
test('validation refuses bad ids, versions, teams', () => {
  const good = fakeHofEntries(1, 1e12)[0]; assert.ok(validHofRecord(good));
  for (const bad of [{ ...good, i: 'zz' }, { ...good, v: 3 }, { ...good, d: 'x' }, { ...good, m: [] }, { ...good, m: [[1, 0, 0, 0]] }, { ...good, m: [[1, 5, 0, 0, [1, 2, 3, 4, 5]]] }, { ...good, m: [[1, 5, 0, 0, ['a b']]] }, { ...good, m: [[1, 5, 0, 0, [], { b: [1] }]] }, { ...good, v: 0 }, { ...good, x: 2 }, null, 5]) assert.equal(validHofRecord(bad), false);
});
test('v1 records (no moves) still validate and survive import', async () => {
  const v1 = { i: 'a'.repeat(32), v: 1, t: 1e12, d: 'easy', s: 5, m: [[5, 64, 12, 1]] }; assert.ok(validHofRecord(v1));
  const st = new HofStore(new MemoryHofBackend()); assert.equal((await st.importText(JSON.stringify({ format: 'conquest.hof', v: 1, entries: [v1] }))).ok, true); assert.deepEqual((await st.page('all', 0, 5))[0].m, [[5, 64, 12, 1]]);
});
test('store: newest first, scopes, paging, dedupe, debug hidden', async () => {
  const st = new HofStore(new MemoryHofBackend()), es = fakeHofEntries(25, 1e12); es[3].x = 1;
  for (const e of [...es].reverse()) assert.equal(await st.record(e), true);
  assert.equal(await st.record(es[0]), false);
  assert.equal(await st.count('all'), 25); assert.equal(await st.count('normal'), 24);
  const p0 = await st.page('normal', 0, 5), p4 = await st.page('normal', 4, 5), p5 = await st.page('normal', 5, 5);
  assert.equal(p0.length, 5); assert.equal(p4.length, 4); assert.equal(p5.length, 0);
  assert.ok(p0.every((r, k) => k === 0 || p0[k - 1].t >= r.t)); assert.ok(p0.every(r => !r.x));
  assert.equal((await st.page('all', 0, 25)).length, 25); assert.equal((await st.page('all', 0, 5))[3].x, 1);
});
test('export / import: roundtrip, dedupe by id, invalid skipped, bad files refused', async () => {
  const a = new HofStore(new MemoryHofBackend()), b = new HofStore(new MemoryHofBackend());
  const es = fakeHofEntries(30, 1e12); for (const e of es) await a.record(e);
  const text = await a.exportText('all', 7);
  const r1 = await b.importText(text); assert.deepEqual(r1, { ok: true, added: 30, duplicates: 0, invalid: 0 });
  const r2 = await b.importText(text); assert.deepEqual(r2, { ok: true, added: 0, duplicates: 30, invalid: 0 });
  assert.deepEqual(await b.page('all', 0, 30), await a.page('all', 0, 30));
  const d = JSON.parse(text); d.entries.push({ i: 'bad' }); d.entries[0].extra = 'junk';
  const c = new HofStore(new MemoryHofBackend()); assert.deepEqual(await c.importText(JSON.stringify(d)), { ok: true, added: 30, duplicates: 0, invalid: 1 });
  assert.equal((await c.page('all', 0, 1))[0].hasOwnProperty('extra'), false);
  assert.equal((await c.importText('nope')).ok, false); assert.equal((await c.importText('{"format":"x","entries":[]}')).ok, false); assert.equal((await c.importText('{"format":"conquest.hof","v":9,"entries":[]}')).ok, false);
});
test('scale: 20k entries insert, page and export with bounded cost and exact order', async () => {
  const N = 20000, st = new HofStore(new MemoryHofBackend()), es = fakeHofEntries(N, 1.8e12).map((e, k) => ({ ...e, t: e.t + (k % 50 === 0 ? 0 : 0), ...(k % 10 === 0 ? { x: 1 as const } : {}) }));
  const t0 = performance.now(); for (let k = 0; k < N; k += 500) assert.equal(await st.backend.add(es.slice(k, k + 500)), 500);
  const tIns = performance.now() - t0; assert.equal(await st.count('all'), N); assert.equal(await st.count('normal'), N - 2000);
  const t1 = performance.now(), pages: any[] = []; for (const pn of [0, 1, 100, 1000, 3599]) pages.push(await st.page('normal', pn, 5)); const tPage = (performance.now() - t1) / 5;
  assert.ok(pages.every(p => p.length === 5)); assert.equal((await st.page('normal', 3600, 5)).length, 0);
  assert.ok(tPage < 25, 'page ' + tPage + ' ms');
  // order: walk the whole store page by page, strictly non-increasing
  let prev = Infinity, seen = 0; for (let off = 0; ; off += 1000) { const p = await st.page('all', off / 1000, 1000); if (!p.length) break; for (const r of p) { assert.ok(r.t <= prev); prev = r.t; seen++; } }
  assert.equal(seen, N);
  // export / import of 20k, dedupe on the second import
  const t2 = performance.now(), text = await st.exportText('all'); const tExp = performance.now() - t2; const other = new HofStore(new MemoryHofBackend());
  const t3 = performance.now(); const i1 = await other.importText(text); const tImp = performance.now() - t3; assert.equal((i1 as any).added, N); assert.equal((await other.importText(text) as any).duplicates, N);
  assert.ok(text.length / N < 420, 'bytes per entry ' + text.length / N);
  assert.ok(tIns < 3000 && tExp < 3000 && tImp < 5000, `ins ${tIns | 0} exp ${tExp | 0} imp ${tImp | 0} ms`);
  // memory: a page read allocates a few KB, not the store
  globalThis.gc?.(); const h0 = process.memoryUsage().heapUsed; for (let k = 0; k < 200; k++) await st.page('all', k * 3, 5); assert.ok(process.memoryUsage().heapUsed - h0 < 20e6);
  console.log(`# hof 20k: insert ${tIns | 0} ms, page ${tPage.toFixed(2)} ms, export ${tExp | 0} ms, import ${tImp | 0} ms, ${(text.length / N) | 0} B/entry`);
});

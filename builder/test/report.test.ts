// Build failure report text (builder/src/report.ts): one paste-ready block, nothing personal.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyText, describeError, formatBuildReport, collectEnv } from '../src/index.ts';

const env = { userAgent: 'Mozilla/5.0 (iPhone) FxiOS/160.1', platform: 'iPhone', deviceMemory: 4, hardwareConcurrency: 6, maxTouchPoints: 5, quota: 39322 * 1048576, usage: 458 * 1048576, persisted: false,
  swSupported: true, swControlled: true, swScript: 'https://x.test/conquest/sw.js', swState: 'activated', displayMode: 'browser tab', secure: true };

describe('formatBuildReport', () => {
  test('full report has every requested field in one block', () => {
    const t = formatBuildReport({ time: '2026-11-29T04:20:00.000Z', stamp: '20261129.0420+b343462', packExpected: 60, packStored: 59, step: 'Reading sound effects', done: 12, total: 921, filesStored: 5000, bytesStored: 40_000_000,
      storeStart: 'idb', storeNow: 'idb', storeNote: '(opfs failed: x)', attempts: 4, failedKey: 'sound/raw/seqarc/0005.ssar', groupFiles: 32, groupBytes: 9832, error: { name: 'AbortError', message: 'aborted', extra: ['tx.error: UnknownError: transient'] }, env });
    for (const need of ['RANSEI LEAGUE BUILD REPORT', 'build stamp: 20261129.0420+b343462', 'page expects 60, stored 59', 'step: Reading sound effects (12 of 921)', 'stored so far: 5000 file(s), 40000000 bytes', 'store: idb (opfs failed: x)',
      'attempts: 4', '32 file(s) from sound/raw/seqarc/0005.ssar, 9832 bytes', 'error: AbortError: aborted', '  tx.error: UnknownError: transient', 'user agent: Mozilla/5.0 (iPhone) FxiOS/160.1', 'memory 4 GB', '6 cores',
      'free 38864 MB of 39322 MB (usage 458 MB), not persistent', 'controls this page, script https://x.test/conquest/sw.js, activated', 'display mode: browser tab']) assert.ok(t.includes(need), need + '\n' + t);
    assert.ok(!t.includes('\n\n'), 'one block, no blank lines');
  });
  test('missing data degrades to unknown, never throws', () => {
    const t = formatBuildReport({ time: 'T', packExpected: 60, error: describeError(undefined), env: {} });
    assert.match(t, /build stamp: unknown/); assert.match(t, /stored none/); assert.match(t, /estimate unavailable/); assert.match(t, /step: before the first step/);
  });
  test('store label shows a switch', () => assert.match(formatBuildReport({ time: 'T', packExpected: 1, storeStart: 'opfs', storeNow: 'idb', error: describeError('x'), env: {} }), /store: idb \(started in opfs\)/));
});

describe('describeError', () => {
  test('DOMException-like, cause and cqInfo', () => {
    const e = Object.assign(new Error('Storing 3 file(s) failed'), { name: 'Error', cause: { name: 'UnknownError', message: 'transient' }, txError: { name: 'AbortError', message: 'x' } });
    const d = describeError(e);
    assert.equal(d.name, 'Error'); assert.deepEqual(d.extra, ['cause: UnknownError: transient', 'tx.error: AbortError: x']);
  });
  test('strings and nulls', () => { assert.deepEqual(describeError('boom'), { name: 'Error', message: 'boom', extra: [] }); assert.equal(describeError(null).name, 'Unknown'); });
});

describe('collectEnv', () => {
  test('reads only feature-detected facts', async () => {
    const g = { isSecureContext: true, matchMedia: (q: string) => ({ matches: q.includes('standalone') }), navigator: { userAgent: 'UA', platform: 'iPhone', deviceMemory: 2, storage: { estimate: async () => ({ quota: 10, usage: 3 }), persisted: async () => true },
      serviceWorker: { controller: { scriptURL: 'https://x.test/sw.js?v=1', state: 'activated' } } } };
    const e = await collectEnv(g);
    assert.equal(e.quota, 10); assert.equal(e.persisted, true); assert.equal(e.swControlled, true); assert.equal(e.swScript, 'https://x.test/sw.js'); assert.match(e.displayMode!, /standalone/);
    const bare = await collectEnv({ navigator: {} }); assert.equal(bare.swSupported, false); assert.equal(bare.displayMode, 'browser tab');
  });
});

describe('copyText', () => {
  test('clipboard API first', async () => { let got = ''; assert.equal(await copyText('hi', { navigator: { clipboard: { writeText: async (t: string) => { got = t; } } } }), 'copied'); assert.equal(got, 'hi'); });
  test('textarea + execCommand fallback when the clipboard API rejects', async () => {
    const calls: string[] = []; const ta: any = { style: {}, setAttribute() {}, focus() { calls.push('focus'); }, select() { calls.push('select'); }, setSelectionRange() {}, remove() { calls.push('remove'); } };
    const g = { navigator: { clipboard: { writeText: async () => { throw new Error('denied'); } } }, document: { body: { appendChild() { calls.push('append'); } }, createElement: () => ta, execCommand: (c: string) => { calls.push(c); return true; }, getSelection: () => ({ toString: () => '' }) } };
    assert.equal(await copyText('hello', g), 'copied'); assert.equal(ta.value, 'hello'); assert.ok(calls.includes('copy') && calls.includes('select'));
  });
  test('failed when no document', async () => assert.equal(await copyText('x', { navigator: {} }), 'failed'));
});

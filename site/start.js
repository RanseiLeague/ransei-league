// ROM-drop page logic. Uses the project's own builder (builder/dist/builder.js): validation + in-browser build into OPFS / IndexedDB.
// The ROM is read lazily from the File (File.slice: header, streamed SHA-1, then only the files the build needs, about 90 MB of 268) and never sent anywhere (this page makes no network request except same-origin script / json loads).
import { identifyRomSource, compactRom, sourceFromFile, RomError, buildPack, writePack, openStore, getManifest, clearPack, requestPersistence, estimateStorage, missingForLaunch, missingForRun, missingPackFiles, PACK_VERSION, formatBuildReport, describeError, collectEnv, copyText, openAllStores, isIosWebKit, classifyPack, reloadGuard, clearReloadGuard, refreshWorker, ROM_FILE_NAMES } from './builder/dist/builder.js';

const $ = id => document.getElementById(id);
const fmt = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : (n / 1e3).toFixed(0) + ' kB';
const dl = (el, rows) => { el.replaceChildren(); for (const [k, v] of rows) { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; el.append(dt, dd); } };
let busy = false, rom = null;   // rom = { file, info } once accepted (the bytes are not held)

// Insecure context (plain http on a LAN IP, ...): crypto.subtle and service workers do not exist, so say so instead of failing deep in the build.
const INSECURE = !window.isSecureContext;
if (INSECURE) { $('error').hidden = false; $('error').textContent = 'This page must be opened over https:// (or http://localhost). Open the site over https and try again.'; }

// Legal gate: the ROM picker stays locked until the box is ticked; the answer is remembered in localStorage (shell.js, try / catch).
const own = $('ownIt');
function gate() { const ok = own.checked && !INSECURE; $('pick').classList.toggle('locked', !ok); $('chooseBtn').disabled = !ok; }
own.checked = window.cqShell.acknowledged(); gate();
own.addEventListener('change', () => { if (own.checked) { window.cqShell.setAcknowledged(); } else { try { localStorage.removeItem('conquest.legalAck.v1'); } catch {} } gate(); });

// A ROM file name in a message gets a selectable line of its own that never wraps (.romname in shell.css).
function setMessage(el, msg) {
  if (!ROM_FILE_NAMES.some(n => msg.includes(n))) { el.textContent = msg; return; }
  el.replaceChildren(...msg.split('\n').map(line => {
    const name = ROM_FILE_NAMES.includes(line), x = document.createElement(name ? 'code' : 'span');
    x.textContent = line; x.className = name ? 'romname' : ''; if (!name) x.style.display = 'block';
    return x;
  }));
}
function fail(msg) { showReport(''); $('error').hidden = false; setMessage($('error'), msg); $('rom').hidden = true; rom = null; }

// Archives and other containers are recognised by their first bytes, not by the file name (a phone may rename downloads).
function containerKind(h) {
  if (h[0] === 0x50 && h[1] === 0x4b && (h[2] === 3 || h[2] === 5)) return 'a .zip archive';
  if (h[0] === 0x37 && h[1] === 0x7a && h[2] === 0xbc && h[3] === 0xaf) return 'a .7z archive';
  if (h[0] === 0x52 && h[1] === 0x61 && h[2] === 0x72 && h[3] === 0x21) return 'a .rar archive';
  if (h[0] === 0x1f && h[1] === 0x8b) return 'a .gz archive';
  return '';
}

async function accept(file) {
  if (busy || !own.checked || INSECURE) return;
  $('error').hidden = true; $('rom').hidden = true; $('done').hidden = true; rom = null;
  if (!file) return;
  const src = sourceFromFile(file);
  let head;
  try { head = await src.read(0, Math.min(file.size, 16)); } catch (e) { return fail('The browser could not open the file (' + (e && e.message || e) + '). If it is in a cloud folder, download it to the device first, then choose it again.'); }
  const kind = containerKind(head);
  if (kind) return fail('That file is ' + kind + '. Zipped ROMs are not supported: unpack it first (the Files app can unzip on iPhone and Android), then choose the unpacked .nds file.');
  if (file.size < 1 << 20) return fail('That file is only ' + file.size + ' bytes, far too small for a Nintendo DS game. Choose the .nds file of your own cartridge dump.');
  $('error').hidden = true; $('hashNote').hidden = false; $('hashNote').textContent = 'Checking the file…';
  busy = true;
  try {
    const info = await identifyRomSource(src, (d, t) => { $('hashNote').textContent = 'Checking the file… ' + Math.round(d / t * 100) + '%'; });
    rom = { file, info };
    dl($('romInfo'), [['File', file.name], ['Game', info.title + ' (' + info.gameCode + '), revision ' + info.revision], ['Dump', info.dumpKind + ', ' + fmt(info.size)], ['SHA-1', info.matchedSha1]]);
    $('rom').hidden = false;
  } catch (e) { fail(e instanceof RomError ? e.message : 'Could not check the file: ' + (e && e.message || e)); }
  finally { busy = false; $('hashNote').hidden = true; }
}

let preferIdb = false;   // set after a failed build that used OPFS: the retry stores in IndexedDB instead
let wakeLock = null;
async function keepAwake(on) {   // a phone that dims or locks the screen suspends the page, which looks like a build stuck on one step
  try { if (on) wakeLock = await navigator.wakeLock.request('screen'); else if (wakeLock) { await wakeLock.release(); wakeLock = null; } } catch {}
}
let lastReport = '';   // the plain-text report for the Copy / Share buttons
function showReport(text) { lastReport = text; const t = $('errorTools'); t.hidden = !text; $('copyNote').textContent = ''; $('shareBtn').hidden = !(navigator.share); }
async function failureReport(e, ctx) {
  const info = describeError(e), ci = (e && e.cqInfo) || {};
  let stamp = '', stored = null;
  try { stamp = (await (await fetch('version.json', { cache: 'no-store' })).json()).version; } catch {}
  try { const m = await getManifest(await openStore()); stored = m ? m.packVersion : null; } catch {}
  const text = formatBuildReport({ time: new Date().toISOString(), stamp, packExpected: PACK_VERSION, packStored: stored, step: ctx.where, done: ctx.done, total: ctx.total, filesStored: ctx.files, bytesStored: ctx.bytes,
    storeStart: ctx.storeStart, storeNow: ctx.storeKind, storeNote: ctx.switchNote && ctx.switchNote.trim(), attempts: ci.attempts, failedKey: ci.key, groupFiles: ci.files, groupBytes: ci.bytes, error: info, env: await collectEnv() });
  return 'The build failed' + (ctx.where ? ' during "' + ctx.where + '"' : '') + ': ' + ((e && e.message) || String(e)) + '\n\nTap Copy report and send it. Press Build again to retry' + (ctx.storeKind === 'opfs' ? ' (it will use IndexedDB this time).' : '.') + '\n\n' + text;
}
$('copyBtn').addEventListener('click', async () => { const r = await copyText(lastReport); $('copyNote').textContent = r === 'copied' ? 'Copied' : r === 'selected' ? 'Selected: use the Copy that appears' : 'Could not copy: select the text above by hand'; });
$('shareBtn').addEventListener('click', async () => { try { await navigator.share({ title: 'Ransei League build report', text: lastReport }); } catch (e) { if (e && e.name !== 'AbortError') $('copyNote').textContent = 'Could not share'; } });

async function build() {
  if (busy || !rom) return;
  busy = true; $('pick').hidden = true; $('rom').hidden = true; $('error').hidden = true; showReport(''); $('progress').hidden = false; $('steps').replaceChildren();
  let where = '', storeKind = '', storeStart = '', timer = 0, doneN = 0, totalN = 0, bytes = 0, files = 0, switchNote = '';
  try {
    keepAwake(true);
    const persisted = await requestPersistence(), els = new Map();
    let store = await openStore(preferIdb || isIosWebKit() ? 'idb' : undefined);   // iOS WebKit: IndexedDB first, whatever an earlier build left in OPFS
    storeKind = storeStart = store.kind;
    let last = null, manifest, lastTick = Date.now(), lastFile = '', detail = '';
    const onProgress = p => {
      lastTick = Date.now(); where = p.label;
      if (p.step !== last) { if (last) els.get(last).className = 'done'; last = p.step; const li = document.createElement('li'); li.textContent = p.label; li.className = 'cur'; els.set(p.step, li); $('steps').append(li); }
      $('stepName').textContent = p.label; $('fill').style.width = (p.fraction * 100).toFixed(1) + '%'; doneN = p.done || 0; totalN = p.total || 0; detail = p.total ? p.done + ' / ' + p.total : ''; $('detail').textContent = detail;
    };
    // "still working" line: shows the file count and how long the last file took, so a slow phone does not look frozen
    timer = setInterval(() => { const s = Math.round((Date.now() - lastTick) / 1000); $('detail').textContent = (detail ? detail + ', ' : '') + files + ' files stored' + (switchNote ? ' — switched storage' : '') + (s >= 5 ? ' (waiting ' + s + ' s on ' + (lastFile || 'the next file') + (document.hidden ? '; keep this page in front, the browser pauses background pages' : '') + ')' : ''); }, 1000);
    onProgress({ step: 'read', label: 'Reading the needed files from your ROM', fraction: 0, done: 0, total: 0 });
    const image = await compactRom(sourceFromFile(rom.file), undefined, (d, t) => onProgress({ step: 'read', label: 'Reading the needed files from your ROM', fraction: d / t * 0.02, done: Math.round(d / 1e6), total: Math.round(t / 1e6) }));
    const gen = buildPack(image, onProgress, { info: rom.info });
    await writePack(store, (async function* () { for (;;) { const r = await gen.next(); if (r.done) { manifest = r.value; return; } lastFile = r.value.path; lastTick = Date.now(); yield r.value; } })(), f => { files++; bytes += f.bytes.length; lastTick = Date.now(); }, undefined, undefined, { fallback: async failed => { try { return await openStore(failed.kind === 'idb' ? 'opfs' : 'idb'); } catch { return null; } }, onSwitch: (to, from, why) => { store = to; storeKind = to.kind; switchNote = ' (' + from.kind + ' failed: ' + ((why && why.message) || why) + '; continuing in ' + to.kind + ')'; console.warn('store switch', from.kind, '->', to.kind, why); } });
    try { for (const o of await openAllStores()) if (o.kind !== store.kind) await o.clear(); } catch {}   // a stale pack in the other store would make the service worker answer 'rebuild needed'
    rom = null; navigator.serviceWorker && navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage('reset');
    $('progress').hidden = true; $('done').hidden = false;
    dl($('doneInfo'), [...(switchNote ? [['Storage switch', switchNote.trim()]] : []), ['Stored in', (store.kind === 'opfs' ? 'OPFS' : 'IndexedDB') + (persisted ? ' (persistent)' : ' (the browser may evict it when space is low)')], ['Contents', manifest.counts.maps + ' maps, ' + manifest.counts.pokemon + ' sprite sheets, ' + manifest.counts.strings + ' text strings'], ['Size', fmt(manifest.counts.bytes)], ['Not built yet', Object.entries(manifest.sections).filter(([, s]) => s.status === 'pending').map(([k]) => k).join(', ')]]);
    $('manage').hidden = false; refreshLaunch();
  } catch (e) {
    console.error(e); $('progress').hidden = true;
    if (e instanceof RomError) fail(e.message);
    else { const msg = await failureReport(e, { where, done: doneN, total: totalN, files, bytes, storeStart, storeKind, switchNote }); if (storeKind === 'opfs') preferIdb = true; $('error').hidden = false; $('error').style.whiteSpace = 'pre-wrap'; $('error').style.wordBreak = 'break-word'; $('error').textContent = msg; showReport(msg); $('rom').hidden = false; }   // keep the ROM accepted: Build is the retry
  }
  finally { clearInterval(timer); keepAwake(false); busy = false; $('pick').hidden = false; }
}

const drop = $('drop'), input = $('file');
drop.addEventListener('click', () => { if (own.checked && !INSECURE) input.click(); });   // the whole box is a tap target; the Choose button inside it bubbles here (it is the keyboard / screen-reader entry)
input.addEventListener('change', () => { accept(input.files[0]); input.value = ''; });
for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); });
for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); });
drop.addEventListener('drop', e => accept(e.dataTransfer.files[0]));
$('buildBtn').addEventListener('click', build);
$('clearBtn').addEventListener('click', async () => { if (confirm('Delete the data stored in this browser? You can rebuild it from your ROM.')) { await clearPack(await openStore()); $('manage').hidden = true; $('done').hidden = true; refreshLaunch(); } });
(async () => { try { if (await getManifest(await openStore())) $('manage').hidden = false; } catch {} })();

// ---- service worker (serves the local pack as /_out/...) and Launch gating -------------------------------------------------------------
let swNote = '';
// Version skew: this page's own build (PACK_VERSION, imported from builder.js) is the one truth. The worker is registered with updateViaCache 'none' and
// asked to update on EVERY load, so a deploy reaches a phone with one normal reload. If the worker still answers for another pack version, or the stored data is newer
// than this page's code, the code is stale: reload once (guarded, at most twice per 2 minutes) instead of asking for a rebuild.
let skewNote = '';
function skewReload(why) {
  let g; try { g = reloadGuard(sessionStorage, Date.now()); } catch { g = { action: 'stop', count: 0 }; }
  console.warn('code / data version skew (' + why + '): ' + (g.action === 'reload' ? 'reloading' : 'giving up'));
  if (g.action === 'reload') { location.reload(); return true; }
  skewNote = 'This page is running older code than the data stored on this device (' + why + '). Close this tab and open the site again, or reload once more; your data does not need a rebuild.';
  return false;
}
const workerPackVersion = () => new Promise(res => {   // which PACK_VERSION the controlling worker was built with (null: unknown, old worker without the 'version' message)
  const c = navigator.serviceWorker.controller; if (!c) return res(null);
  const t = setTimeout(() => { navigator.serviceWorker.removeEventListener('message', f); res(null); }, 1500);
  const f = e => { if (e.data && e.data.cqPackVersion != null) { clearTimeout(t); navigator.serviceWorker.removeEventListener('message', f); res(e.data.cqPackVersion); } };
  navigator.serviceWorker.addEventListener('message', f); c.postMessage('version');
});
async function registerSw() {
  if (!('serviceWorker' in navigator)) { swNote = 'This browser has no service workers, so the game cannot read its local data.'; return; }
  try {
    await refreshWorker(navigator.serviceWorker, 'sw.js'); await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(r => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); setTimeout(r, 1500); });
    const wv = await workerPackVersion();
    if (wv != null && wv !== PACK_VERSION) { if (skewReload('worker needs pack v' + wv + ', this page v' + PACK_VERSION)) return; }
    else { try { clearReloadGuard(sessionStorage); } catch {} }
  }
  catch (e) { swNote = 'The service worker could not start (' + (e && e.message || e) + ').'; }
}
async function refreshLaunch() {
  const btn = $('launchBtn'), note = $('launchNote'), list = $('missing');
  list.replaceChildren(); btn.disabled = true;
  let manifest = null;
  try { manifest = await getManifest(await openStore()); } catch {}
  if (!manifest) { note.textContent = 'Nothing is built in this browser yet: choose your ROM above and run the build first.'; return; }
  if (classifyPack(manifest.packVersion, PACK_VERSION) === 'code-stale') { if (!skewNote) skewReload('stored pack v' + manifest.packVersion + ', this page v' + PACK_VERSION); note.textContent = skewNote || 'Updating…'; return; }   // newer data than this code: never a rebuild
  if (manifest.packVersion !== PACK_VERSION) { note.textContent = 'Rebuild needed: the data stored in this browser was built by a different version of this site (v' + manifest.packVersion + ', this site needs v' + PACK_VERSION + '). Drop your ROM again and rebuild it.'; return; }
  try { const gone = await missingPackFiles(await openStore(), manifest); if (gone.length) { note.textContent = 'Rebuild needed: the data stored in this browser is incomplete (' + gone.length + ' files are missing, first: ' + gone[0] + '; the browser may have dropped them, or a build was interrupted). Drop your ROM again and rebuild it.'; return; } } catch {}
  const miss = missingForLaunch(manifest);
  if (miss.length) {
    const groups = new Map(); for (const m of miss) groups.set(m.need, (groups.get(m.need) || 0) + 1);
    note.textContent = 'Launch stays disabled: the single-player title screen asks for ' + miss.length + ' files that the in-browser build cannot produce yet. Missing, by build step:';
    for (const [need, n] of groups) { const li = document.createElement('li'); li.textContent = need + ' (' + n + ' file' + (n > 1 ? 's' : '') + ')'; list.append(li); }
    return;
  }
  if (swNote) { note.textContent = swNote; return; }
  const run = missingForRun(manifest);
  runMissing = run.map(m => m.path);
  if (run.length) {   // title-only preview: the title, menus and map screens work, battles do not (labs/singleplayer/battle.js gates them on 'cq.missing')
    btn.textContent = 'Preview (title screen only)';
    note.textContent = 'The full game is not ready yet: the title, menus and map screens work, battles are not available. Still missing for a full run:';
    const groups = new Map(); for (const m of run) groups.set(m.need, (groups.get(m.need) || 0) + 1);
    for (const [need, n] of groups) { const li = document.createElement('li'); li.textContent = need + ' (' + n + ' file' + (n > 1 ? 's' : '') + ')'; list.append(li); }
    btn.disabled = false; return;
  }
  btn.textContent = 'Launch single-player';
  note.textContent = 'Everything the game needs is in this browser.'; btn.disabled = false;
}
let runMissing = [];
$('launchBtn').addEventListener('click', () => {
  try { if (runMissing.length) sessionStorage.setItem('cq.missing', JSON.stringify(runMissing)); else sessionStorage.removeItem('cq.missing'); } catch {}
  location.href = 'game/singleplayer/index.html';
});
registerSw().then(refreshLaunch);

// storage estimate before the build (about 40 MB of generated data; Safari can clear site data after 7 days away)
(async () => {
  const n = document.getElementById('spaceNote'); if (!n) return;
  let t = 'The build stores about 40 MB in this browser.';
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate(), free = (e.quota || 0) - (e.usage || 0);
      if (e.quota) { t += ' Free space available: about ' + Math.round(free / 1048576) + ' MB.'; if (free < 150 * 1048576) { n.classList.add('err'); t = 'Warning: low free storage. ' + t + ' Free some space before building.'; } }
    }
  } catch {}
  n.textContent = t + ' Safari may clear site data after 7 days without a visit; if that happens, just repeat the build.';
})();

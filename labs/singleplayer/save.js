// Local save of the run (localStorage, key conquest.sp.save.v1). The codec is core/src/runsave.ts (envelope, version, checksum, structure check);
// the run state alone holds every pending choice, so a reload cannot reroll anything. Autosave runs on every screen render (main.js show()).
// A battle in progress is not resumable mid-turn: the save is written with inBattle before it starts and the run is untouched until the result is applied,
// so a reload resumes at the start of that node (same request: battleRequest is a pure function of the run) and the result is applied exactly once.
import { S, el, t, go } from './main.js';
import { dsInput } from '../shared/dsui/dsField.js';
import { dsConfirm } from '../shared/debugmode.js';
import { txt } from '../shared/text.js';
import { retryAvailable } from './retry.js';
export const KEY = 'conquest.sp.save.v1', LAST = 'conquest.sp.last.v1';
let ok = true, noteEl = null;
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } }, del: k => { try { localStorage.removeItem(k); } catch { /* */ } } };
function note(bad) {
  if (bad && !noteEl) { noteEl = el('div'); noteEl.append(txt('Progress is not being saved (browser storage unavailable). Your run is lost when this page closes.', 'body', { fill: '#ffd0c0', halo: '#402020', maxWidth: 520 })); noteEl.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:60;background:#402020;padding:4px 8px;border-radius:4px'; document.body.append(noteEl); }
  if (!bad && noteEl) { noteEl.remove(); noteEl = null; }
}
/** Write the current run. meta {inBattle}. Over / lost runs clear the save and keep the final run once (LAST). */
export function saveNow(meta = {}) {
  const { core, run } = S; if (!run || S.screen === 'title') return;
  if (!core.isSavable(run)) {
    // DEFEAT with Retry on offer (retry.js): the save becomes the battle-start snapshot with inBattle, exactly what startBattle wrote, so a reload on the Run Over screen resumes at the start of that node (Continue run) instead of losing the run. It is cleared when the player chooses Try again / New run (finish) or wins.
    if (retryAvailable(S.battleStart, run)) { store.set(KEY, core.encodeSave(S.battleStart.run, { screen: 'map', inBattle: true })); return; }
    if (run.phase === 'over' && hasRaw()) finish(run); return;
  }
  if (!store.set(KEY, core.encodeSave(run, { screen: S.screen, inBattle: !!meta.inBattle }))) { ok = false; note(true); } else if (!ok) { ok = true; note(false); }
}
/** Run ended: drop the save, keep the final state for one visit of the summary. */
export function finish(run = S.run) { store.del(KEY); store.set(LAST, S.core.encodeSave(run, { screen: 'end' })); }
export const clearSave = () => store.del(KEY);
export const readSave = () => S.core.decodeSave(store.get(KEY));
export const hasRaw = () => store.get(KEY) != null;
export function lastRun() { const d = S.core.decodeSave(store.get(LAST)); return d.ok ? d.save : null; }
export const clearLast = () => store.del(LAST);
/** Accept our envelope or a bare run JSON (Debug > Copy state JSON). */
export function parseAny(text) {
  const d = S.core.decodeSave(text); if (d.ok || d.reason !== 'invalid') return d;
  try { const r = JSON.parse(text); const bad = S.core.checkRun(r); if (!bad) return S.core.decodeSave(S.core.encodeSave(r, { screen: 'map' })); } catch { /* */ }
  return d;
}
export const writeRaw = text => store.set(KEY, text);
/** Open the saved run exactly where it stopped (screens that cannot be rebuilt from the state fall back to the state router). */
export async function resume(save) {
  if (save.run.levels) await (await import('./levels.js')).loadLevelsData();   // a saved levels run needs its design data before any screen
  S.run = save.run; S.seed = save.run.seed; S.before = null; S.evoSeen = null; S.rivalFight = null;
  const { phase } = S.run, scr = save.screen, n = S.core.currentNode(S.run);
  if (phase === 'warrior') return go('warrior');
  if (scr === 'summary' && !S.run.pending) return go('summary');
  if (scr === 'shop' && n.type === 'shop' && !S.run.pending) return go('shop');
  return (await import('./flow.js')).next();
}
/** Fixed pattern YYYY-MM-DD HH:MM (local time), independent of the browser's locale; digits only so the ROM font draws it. */
export const when = ms => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
export const stageLabel = s => s < 8 ? 'Gym ' + (s + 1) : s < 12 ? 'Elite ' + (s - 7) : 'Champion';
/** Text to export: the live run if there is one, else the saved run (valid envelope only); null when neither exists. */
export function exportText() {
  const { core } = S;
  if (S.run && core.isSavable(S.run)) return core.encodeSave(S.run, { screen: S.screen === 'title' ? 'map' : S.screen });
  const raw = store.get(KEY); if (raw != null && core.decodeSave(raw).ok) return raw;
  if (S.run) return core.encodeSave(S.run, { screen: 'map' });
  return null;
}
/** Export / Import buttons for the Debug panels. `say(msg)` shows a status line. */
export function saveTools(say, k = S.k) {
  const { core } = S, row = el('div', 'line'), ex = el('button', '', 'Export save'), im = el('button', '', 'Import save'), ta = dsInput({ font: S.small, k, value: '', w: 300, rows: 3, label: 'Paste a save here, then press Import save' });
  ex.onclick = async () => { const s = exportText(); if (!s) return say('No run to export'); try { await navigator.clipboard.writeText(s); say('Save copied (' + s.length + ' chars)'); } catch { ta.value = s; ta.select(); say('Clipboard blocked: save shown in the box'); } };
  im.onclick = async () => {
    const d = parseAny(ta.value.trim()); if (!d.ok) return say('Import failed: ' + d.message);
    if (hasRaw() && !await dsConfirm('Importing replaces the current saved run. Continue?')) return;
    writeRaw(core.encodeSave(d.save.run, { screen: d.save.screen, savedAt: d.save.savedAt })); resume(d.save);
  };
  row.append(ex, im); return [row, ta];
}

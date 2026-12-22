// Title / new run: Continue (saved run) / New run / Abandon, seed field (random default) and Start run. Seeds are 32-bit unsigned integers; the engine derives every draw from it.
import { el, t, go, show, GAME_NAME, once } from './main.js';
import { debugOn, dsConfirm, dsChoice } from '../shared/debugmode.js';
import { settingsPanel } from '../shared/settingspanel.js';
import { openPanel, ink } from './mapui.js';
import { txt } from '../shared/text.js';
import { dsButton, buttonWidth } from '../shared/dsui/domButton.js';
import { dsInput, dsSelect } from '../shared/dsui/dsField.js';
import { newLevelsRun, randomSeed, loadLevelsData, DIFFICULTIES, lastDifficulty, rememberDifficulty } from './levels.js';
import { hofAny, hofCheck } from './hallstore.js';
import { readSave, hasRaw, clearSave, resume, when, stageLabel, saveTools, lastRun, clearLast } from './save.js';
export default function (S) {
  const k = S.k, rnd = randomSeed, saved = oldSave(readSave()), line = (s, o = {}) => el('div', '', t(s, { role: 'body', ...o }));
  const seed = dsInput({ font: S.small, k, value: S.seed || rnd(), w: 90, numeric: true, label: 'Run seed' });
  const BW = ['New run', 'Start run', 'Continue run', 'Abandon run', 'Abandon', 'View last run summary', 'Random', 'Settings', 'Report a bug', 'Hall of Fame'].reduce((m, l) => Math.max(m, buttonWidth(l)), 0), btn = (label, fn) => dsButton(label, fn, { k, w: BW });
  const dice = btn('Random', null); dice.addEventListener('click', () => { seed.value = rnd(); });
  const start = btn(saved.ok ? 'New run' : 'Start run', () => doStart());
  const doStart = once(async () => {
    if (saved.ok && !await dsConfirm('Start a new run? Your saved run will be overwritten.')) return false;
    const v = Number(String(seed.value).trim()); S.seed = Number.isFinite(v) && String(seed.value).trim() !== '' ? v >>> 0 : [...String(seed.value)].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);   // text seeds hash to a number
    const pick = await dsChoice('Choose a difficulty for this run.', DIFFICULTIES, S.difficulty);   // right after New run, before the run exists; Back returns to this screen with no run started
    if (pick === null) return false;
    S.difficulty = pick; try { await loadLevelsData(); } catch (e) { S.rulesErr = e.message; go('title'); return; }
    rememberDifficulty(S.difficulty); S.run = newLevelsRun(S.seed, S.difficulty);   // the run records its own rules (run.levels, saved)
    S.before = null; S.evoSeen = null; (await import('./flow.js')).next(); });   // the run starts at HOME: the world screen, then the home area (starter pick, opening rival fight)
  seed.native.onkeydown = e => { if (e.key === 'Enter') doStart(); };
  S.difficulty = S.difficulty ?? lastDifficulty();   // preselected in the New run prompt: Normal (today's game), then the last choice of this browser
  const kids = [splash(S)];
  const rulesErr = S.rulesErr ? el('div', 'win', t(S.rulesErr, { role: 'body', fill: '#ffb0a0' })) : null;
  if (saved.ok) {
    const sm = saved.save.summary, army = sm.army.map(i => S.D.species[i]?.name ?? '?').join(', '), cont = btn('Continue run', once(() => resume(saved.save))), aband = btn('Abandon run', once(async () => { if (await dsConfirm('Abandon the saved run? It cannot be restored.')) { clearSave(); go('title'); } else return false; }));
    kids.push(el('div', 'win', t('Saved run', { role: 'title' }), line(`${stageLabel(sm.stage)}, Route ${(sm.stage + 1) * 100 + sm.node + 1}${saved.save.inBattle ? ' (battle restarts)' : ''}`), line('Team: ' + (army || 'none yet')), line(`Gold ${sm.gold}${debugOn() ? '   Seed ' + sm.seed : ''}   Battles won ${sm.battles}`), line('Saved ' + when(saved.save.savedAt), { fill: '#9ab' }), el('div', 'line', cont, aband)));
  } else if (hasRaw()) {
    const aband = btn('Abandon', () => { clearSave(); go('title'); });
    kids.push(el('div', 'win', t(saved.reason === 'version' ? 'Saved run is from an older version' : saved.reason === 'classic' ? 'Saved run uses the old Classic rules' : 'Saved run is damaged', { role: 'title', fill: '#ffb0a0' }), line(saved.reason === 'classic' ? 'Classic runs are no longer supported. Abandon it to start a new Levels run.' : 'It cannot be resumed (' + saved.message + ').'), el('div', 'line', aband)));
  }
  if (debugOn()) kids.push(el('div', 'win line', t('Seed', { role: 'body' }), seed, dice), start, el('div', 'win', line('The same seed gives the same run.')));   // seed entry: debug mode only (a random seed is used otherwise)
  else kids.push(start);
  if (rulesErr) kids.splice(kids.indexOf(start), 0, rulesErr);
  const last = lastRun();
  if (last && last.run.levels) { kids.push(btn('View last run summary', () => { clearLast(); S.run = last.run; S.seed = last.run.seed; S.hofDone = last.run; go('end'); })); }
  if (hofAny() || debugOn()) kids.push(btn('Hall of Fame', () => go('hall')));   // after the first win on this device, or in debug mode
  kids.push(btn('Settings', () => openPanel({ k }, 'Settings', c => settingsPanel({ ink, dsButton, buttonWidth, el, k: c.k, viewReport: () => import('./telemetry.js').then(m => m.openViewer(c.k)) }))));   // the same Settings as the map menu and the battle (labs/shared/settingspanel.js)
  kids.push(btn('Report a bug', () => import('./bugreport.js').then(m => m.openBugReport({ k }))));   // prefilled GitHub issue + copy report + e-mail (labs/shared/bugreport.js)
  if (debugOn()) { const msg = el('div'), d = el('details', 'win dbg'); d.append(el('summary', '', t('Debug', { role: 'body' })), ...saveTools(s => msg.replaceChildren(t(s, { role: 'body', fill: '#ffd24a' })), k), msg); kids.push(d); }   // export / import save: debug mode only
  const menu = el('div', 'menu', ...kids); show(menu);
  import('./telemetry.js').then(m => m.maybeAsk(k)).catch(() => {});   // first launch only: 'Help balance the game?' (No preselected; telemetry is Off until the player says yes)
  if (!hofAny() && !debugOn()) hofCheck().then(has => { if (has && menu.isConnected && !menu.querySelector('.hofbtn')) { const b = btn('Hall of Fame', () => go('hall')); b.classList.add('hofbtn'); const st = [...menu.querySelectorAll('button')].find(x => x.textContent === 'Settings' || x.getAttribute('aria-label') === 'Settings'); st ? menu.insertBefore(b, st) : menu.append(b); } });   // entries exist but the hint is missing (cleared site data, imported file): still show the button
  if (debugOn()) { seed.focus(); seed.select(); }
}

/** A saved Classic run (no run.levels) cannot be resumed: report it like an unusable save (message + Abandon) instead of loading it. */
function oldSave(d) { return d.ok && !d.save.run.levels ? { ok: false, reason: 'classic', message: 'Classic rules' } : d; }

/** Title splash: GAME_NAME in the ROM font (10x14, outlined), balanced over two lines, at twice the lab scale (a whole factor), gold fill + the font's own dark halo; entrance animation in index.html (off under prefers-reduced-motion). */
function splash(S) {
  const words = GAME_NAME.split(' '), w = s => S.font.width(s);
  let best = [GAME_NAME], gap = Infinity;
  for (let i = 1; i < words.length; i++) { const a = words.slice(0, i).join(' '), b = words.slice(i).join(' '), g = Math.abs(w(a) - w(b)); if (g < gap) { gap = g; best = [a, b]; } }
  const k = S.k * 2, box = el('div', 'splash'); box.setAttribute('role', 'heading'); box.setAttribute('aria-label', GAME_NAME);
  for (const l of best) box.append(txt(l, 'title', { fill: '#ffd86a', halo: '#303030', nowrap: true }));
  return box;
}

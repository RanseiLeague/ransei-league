// HALL OF FAME helpers shared by the win screen (hallentry.js), the browser (hall.js) and the title button (design choice, not ROM).
import { S, el, t, genderMark } from './main.js';
import { debugOn } from '../shared/debugmode.js';
import { openHofStore } from '../shared/hofidb.js';
import { dsButton, buttonWidth } from '../shared/dsui/domButton.js';
import { txtButton } from '../shared/text.js';
import { bigArt, preloadBigArt } from '../shared/bigart.js';
import { when } from './save.js';
import { difficultyLabel } from './levels.js';
import { warriorName } from './flow.js';

const ANY = 'conquest.hof.any.v1';   // a "this device has entries" hint for the synchronous title screen (the data itself lives in IndexedDB)
export const hofAny = () => { try { return localStorage.getItem(ANY) === '1'; } catch { return false; } };
const markAny = () => { try { localStorage.setItem(ANY, '1'); } catch { /* */ } };
/** Entries exist on this device (IndexedDB count); sets the title hint when so. */
export async function hofCheck() { try { const st = await deviceStore(); if (st && await st.count('normal') > 0) { markAny(); return true; } } catch { /* */ } return false; }
let real = undefined;
/** The device store (IndexedDB); null when the browser has none. */
export async function deviceStore() { if (real === undefined) real = await openHofStore(S.core); return real; }
/** Write the won run once (S.hofDone = the run object). Returns the record, or null (not a win / no storage). Debug-mode wins are tagged. */
export async function recordWin(run = S.run) {
  if (S.hofDone === run) return S.hofRec ?? null;
  S.hofDone = run; S.hofRec = null;
  const rec = S.core.hofRecordFromRun(run, { now: Date.now(), id: S.core.newHofId(crypto.getRandomValues(new Uint8Array(16))), debug: debugOn(), genderOf: u => S.core.rollGender?.(run, S.D, u.species, u.uid) ?? null });
  if (!rec) return null;
  try { const st = await deviceStore(); if (st && await st.record(rec)) markAny(); } catch { /* storage failed: the win screen still shows */ }
  return S.hofRec = rec;
}
export const GENDER = ['male', 'female', 'genderless'];
export const stamp = rec => when(rec.t) + '  ' + difficultyLabel(rec.d);   // local time of the UTC stamp, fixed digits so the ROM font draws it
export const preloadTeam = recs => preloadBigArt(S.DATA, recs.flatMap(r => r.m.map(u => S.index[u[0]])));
/** One team member: big art (or the head icon when asked), name + gender, level, warrior name. size = art px. */
export function memberCard(m, { size = 96, k = S.k, warrior = true, portrait = true, width = size + 24 } = {}) {
  const [sp, lv, w, g] = m, c = el('div', 'hofm'), art = el('div'); art.innerHTML = S.index[sp] ? bigArt(S.DATA, S.index[sp], size, size) : ''; art.style.cssText = `width:${size}px;height:${size}px`;
  const name = el('div', 'line', t(m[5]?.n || (S.D.species[sp]?.name ?? '?'), { role: 'body' }), genderMark(GENDER[g]));
  c.style.cssText = `display:flex;flex-direction:column;align-items:center;gap:2px;width:${width}px;min-width:0`;
  name.style.cssText = 'display:flex;justify-content:center;align-items:center;gap:4px;width:100%';
  c.append(art, name, t('Lv ' + lv, { role: 'body', fill: '#ffd86a' })); if (warrior && w >= 0) { const pw = Math.round(size * .6), pt = el('div'); if (!portrait) c.append(t(warriorName(w), { role: 'body', fill: '#9ab' })); else { pt.innerHTML = S.book ? S.book.portrait(w, pw, Math.round(pw * 168 / 176)) : ''; pt.style.cssText = `width:${pw}px;height:${Math.round(pw * 168 / 176)}px;margin-top:4px`; c.append(pt, t(warriorName(w), { role: 'body', fill: '#9ab' })); } }
  return c;
}

/** A record member as a unit for the mon-info card (stats are computed from species / level / bonus by the same code as the run screens). */
export function memberUnit(m) {
  const ex = m[5] ?? {}, u = { species: m[0], level: m[1], warlord: m[2], gender: GENDER[m[3]], moves: m[4] ?? [] };
  if (ex.n) u.nickname = ex.n;
  if (ex.b) u.bonus = ex.b; if (ex.it !== undefined) u.item = ex.it; return u;
}
/** Full unit cards of a stored team (stats, moves, ability, warrior skill, item): an overlay with Prev / Next / Close, arrow keys and Esc. Returns the close function. */
export function openUnits(rec, start = 0) {
  let i = start, token = 0; const ov = el('div', 'overlay hofunits'); ov.style.cssText = 'position:fixed;inset:0;z-index:70;background:#0a1030f0;display:flex;flex-direction:column;align-items:center;gap:8px;padding:10px;overflow-y:auto;box-sizing:border-box';
  const body = el('div'), bar = el('div', 'line'); body.style.cssText = 'display:flex;justify-content:center;max-width:100%';
  const mk = (label, fn) => txtButton(label, fn, { frameK: S.k, w: Math.max(buttonWidth('Close'), buttonWidth('Next')) });
  const prev = mk('Prev', () => step(-1)), next = mk('Next', () => step(1)), close = mk('Close', () => done());
  bar.style.cssText = 'position:sticky;top:0;z-index:2;padding:4px 0;background:#0a1030'; bar.append(prev, next, close); ov.append(bar, body);   // the bar stays reachable while the card scrolls (short phone screens)
  async function draw() {
    const my = ++token, u = memberUnit(rec.m[i]); await preloadTeam([rec]);
    const { monCard } = await import('./moninfo.js'), { itemName } = await import('./flow.js');
    const card = await monCard(u, { art: innerHeight < 500 ? 64 : 96, width: Math.min(480, innerWidth - 32), bottom: u.item !== undefined ? [t('Item: ' + itemName(u.item), { role: 'body', fill: '#ffd86a' })] : [] });
    if (my !== token) return; body.replaceChildren(card); prev.disabled = i === 0; next.disabled = i >= rec.m.length - 1;
    for (const b of [prev, next]) b.style.opacity = b.disabled ? '.4' : '1';
  }
  const step = d => { const j = i + d; if (j < 0 || j >= rec.m.length) return; i = j; draw(); };
  const onKey = e => { if (!ov.isConnected) return removeEventListener('keydown', onKey, true); if (e.key === 'Escape') done(); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); else return; e.preventDefault(); e.stopPropagation(); };
  function done() { removeEventListener('keydown', onKey, true); ov.remove(); }
  addEventListener('keydown', onKey, true); document.body.append(ov); draw(); return done;
}

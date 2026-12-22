// HALL OF FAME ENTRY: the won run's team being entered (design choice, not ROM). Shown once per win after the League cleared card, then the end screen.
// Also the detail card of a browser entry (arg { rec, from: 'hall' }): same layout, no animation, Back returns to the list.
// Members appear one by one (stamp-in, skipped under reduce motion); Enter / Space / Esc / a tap shows them all, then continues.
import { el, t, go, show, once } from './main.js';
import { dsHeroButton, buttonWidth, heroButtonWidth } from '../shared/dsui/domButton.js';
import { txtHeroButton } from '../shared/text.js';
import { reduced } from './motion.js';
import { recordWin, deviceStore, memberCard, preloadTeam, stamp, openUnits } from './hallstore.js';
import { debugOn } from '../shared/debugmode.js';

const STEP_MS = 380;
export default async function hallentry(S, arg) {
  const detail = arg?.rec, rec = detail ?? await recordWin(S.run);
  if (!rec) return go('end');
  await preloadTeam([rec]);
  const k = S.k, size = innerHeight < 500 ? 56 : innerWidth < 560 ? 64 : innerWidth < 1100 ? 88 : 104, anim = !detail && !reduced();
  let n = 0; if (!detail) { try { n = (await (await deviceStore())?.count(rec.x ? 'all' : 'normal')) ?? 0; } catch { /* */ } }
  const grid = el('div', 'hofteam'); grid.style.cssText = `display:flex;flex-wrap:wrap;justify-content:center;gap:12px ${innerWidth < 560 ? 8 : 16}px;max-width:min(980px,100%)`;
  const cards = rec.m.map(m => { const c = memberCard(m, { size, k, portrait: innerHeight >= 500, width: innerHeight < 500 ? 88 : innerWidth < 560 ? 100 : 136 }); c.style.cursor = 'pointer'; c.setAttribute('role', 'button'); c.setAttribute('aria-label', 'Show ' + (S.D.species[m[0]]?.name ?? 'unit') + ' in full'); c.onclick = e => { e.stopPropagation(); if (shown >= cards.length) openUnits(rec, rec.m.indexOf(m)); }; grid.append(c); return c; });
  const foot = el('div', 'hoffoot'); foot.style.cssText = `display:flex;flex-direction:${innerHeight < 500 ? 'row;flex-wrap:wrap;justify-content:center;gap:4px 16px' : 'column;gap:4px'};align-items:center`;
  foot.append(t('Tap a Pokémon to see its stats and moves', { role: 'body', fill: '#9ab' }));
  foot.append(t(stamp(rec), { role: 'body', fill: '#ffd86a' }));
  if (rec.x) foot.append(t('Debug win', { role: 'body', fill: '#ffb070' }));
  if (!detail && n) foot.append(t('Entry ' + n, { role: 'body', fill: '#9ab' }));
  if (debugOn()) foot.append(t('Seed ' + rec.s, { role: 'body', fill: '#9ab' }));
  const back = detail && arg.from === 'hall', label = back ? 'Back' : 'Continue', leave = once(() => { removeEventListener('keydown', onKey, true); return back ? go('hall', { page: arg.page }) : go('end'); });
  const btn = txtHeroButton(label, () => finish(), { frameK: 2, w: Math.max(70, heroButtonWidth(label, 40)) });
  const box = el('div', 'hofentry'); box.style.cssText = `display:flex;flex-direction:column;align-items:center;gap:${innerHeight < 500 ? 8 : 18}px;padding:${innerHeight < 500 ? 8 : 18}px 10px;min-height:100%;justify-content:center;box-sizing:border-box;background:radial-gradient(#1c2c66,#0a1030);cursor:pointer`;
  const dock = el('div'); dock.style.cssText = 'position:sticky;bottom:6px;z-index:2'; dock.append(btn);   // always reachable on a short phone screen
  box.append(t(detail ? 'Hall of Fame' : 'Entered into the Hall of Fame', { role: 'title', fill: '#ffd24a', maxLines: 2, overflow: 'wrap', nowrap: false, maxWidth: Math.min(900, innerWidth - 24) }), grid, foot, dock);
  let shown = anim ? 0 : cards.length, timer = 0;
  const reveal = i => { const c = cards[i]; c.style.visibility = 'visible'; c.animate?.([{ transform: 'scale(1.7)', opacity: 0 }, { transform: 'scale(.94)', opacity: 1, offset: .65 }, { transform: 'scale(1)', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }); try { window.sfx?.ui?.('good'); } catch { /* silent */ } };
  function finish() { if (shown < cards.length) { clearTimeout(timer); while (shown < cards.length) { cards[shown].style.visibility = 'visible'; shown++; } btn.style.visibility = 'visible'; foot.style.visibility = 'visible'; return; } leave(); }
  function tick() { if (shown >= cards.length) { foot.style.visibility = btn.style.visibility = 'visible'; return; } reveal(shown++); timer = setTimeout(tick, STEP_MS); }
  function onKey(e) { if (document.querySelector('.hofunits')) return;   // the unit cards are open: they own the keys
    if (!box.isConnected) { clearTimeout(timer); removeEventListener('keydown', onKey, true); return; }   // the screen was replaced (go / reload of another screen): drop the listener
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); } }
  box.onclick = e => { if (e.target.closest('button')) return; finish(); };
  if (anim) { cards.forEach(c => { c.style.visibility = 'hidden'; }); foot.style.visibility = 'hidden'; btn.style.visibility = 'hidden'; timer = setTimeout(tick, 500); }
  addEventListener('keydown', onKey, true);
  show(box);
}

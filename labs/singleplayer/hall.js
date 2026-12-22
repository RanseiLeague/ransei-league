// HALL OF FAME BROWSER: every team that has beaten the game on this device, newest first, 5 big rows per page (design choice, not ROM).
// Reached from the title (after the first win, or in debug mode). Reads one page at a time with a cursor (core HofStore.page), never the whole list.
// A row opens the entry card (hallentry.js, same layout as the win screen). Debug mode: debug wins are listed too, a switch swaps in 25 fake entries (memory, never saved).
// Export / Import: one JSON file; import skips ids already stored (core HofStore.importText).
import { el, t, go, show } from './main.js';
import { dsButton, buttonWidth } from '../shared/dsui/domButton.js';
import { debugOn } from '../shared/debugmode.js';
import { deviceStore, memberCard, preloadTeam, stamp } from './hallstore.js';

export const PER_PAGE = 5;
export default async function hall(S, arg) {
  const k = S.k, { core } = S, wide = innerWidth >= 700, art = innerHeight < 500 ? 48 : wide ? 64 : 52;
  const fake = debugOn() && !!S.hofFake, st = fake ? S.hofFake : await deviceStore(), scope = debugOn() ? 'all' : 'normal';
  const box = el('div', 'hofhall'); box.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:10px;padding:12px 10px;max-width:min(980px,100%);box-sizing:border-box';
  const msg = el('div'); const say = s => msg.replaceChildren(t(s, { role: 'body', fill: '#ffd24a' }));
  const bw = ['Back', 'Prev', 'Next', 'Export', 'Import', 'Fake entries', 'Real entries'].reduce((m, l) => Math.max(m, buttonWidth(l)), 0), btn = (l, fn, o = {}) => dsButton(l, fn, { k, w: bw, ...o });
  box.append(t('Hall of Fame', { role: 'title', fill: '#ffd24a' }));
  if (!st) { box.append(t('The Hall of Fame needs browser storage, which is not available here.', { role: 'body', fill: '#ffb0a0' }), btn('Back', () => go('title'))); return show(box); }
  const total = await st.count(scope), pages = Math.max(1, Math.ceil(total / PER_PAGE)), pageNo = Math.min(Math.max(0, arg?.page ?? 0), pages - 1);
  const recs = await st.page(scope, pageNo, PER_PAGE); await preloadTeam(recs);
  box.append(t(total ? `${total} ${total === 1 ? 'team' : 'teams'}  Page ${pageNo + 1} of ${pages}` : 'No teams yet. Beat the League to enter the Hall of Fame.', { role: 'body', fill: '#9ab' }));
  const list = el('div', 'hoflist'); list.style.cssText = 'display:flex;flex-direction:column;gap:8px;width:100%';
  recs.forEach((r, i) => {
    const row = el('button', 'hofrow'); row.type = 'button'; row.setAttribute('aria-label', 'Entry ' + (total - pageNo * PER_PAGE - i) + ', ' + stamp(r));
    row.style.cssText = `display:flex;flex-direction:${wide ? 'row' : 'column'};gap:${wide ? 18 : 6}px;align-items:${wide ? 'center' : 'flex-start'};text-align:left;width:100%;min-height:48px;padding:8px 10px;background:#1c2c66;border:3px solid #4a6ab8;border-radius:6px;color:inherit;font:inherit`;
    const head = el('div', 'stack', t('#' + (total - pageNo * PER_PAGE - i), { role: 'body', fill: '#9ab' }), t(stamp(r), { role: 'body', fill: '#ffd86a' }), ...(r.x ? [t('Debug', { role: 'body', fill: '#ffb070' })] : []));
    head.style.cssText = `display:flex;flex-direction:column;gap:4px;align-items:flex-start;${wide ? 'width:200px;flex:none' : ''}`;
    const team = el('div', 'hofmini'); team.style.cssText = `display:flex;flex-wrap:wrap;gap:6px ${wide ? 8 : 4}px`;
    r.m.forEach(m => { const c = memberCard(m, { size: art, k, warrior: false, width: wide ? 104 : 96 }); team.append(c); });
    row.append(head, team); row.onclick = () => go('hallentry', { rec: r, from: 'hall', page: pageNo }); list.append(row);
  });
  const nav = el('div', 'line'); nav.append(btn('Prev', () => go('hall', { page: pageNo - 1 }), { disabled: pageNo === 0 }), btn('Next', () => go('hall', { page: pageNo + 1 }), { disabled: pageNo >= pages - 1 }));
  const tools = el('div', 'line');
  tools.append(btn('Export', async () => {   // a file the player keeps; sync-ready JSON (core hof.ts)
    const text = await st.exportText('all'), a = el('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = 'conquest-hall-of-fame.json'; document.body.append(a); a.click(); setTimeout(() => { a.remove(); URL.revokeObjectURL(a.href); }, 1000); say('Exported ' + (JSON.parse(text).count) + ' entries');
  }), btn('Import', () => {
    const f = el('input'); f.type = 'file'; f.accept = '.json,application/json'; f.onchange = async () => {
      const file = f.files?.[0]; if (!file) return; if (file.size > 40e6) return say('File too large');
      const r = await st.importText(await file.text()); if (!r.ok) return say('Import failed: ' + r.message);
      if (r.added) try { localStorage.setItem('conquest.hof.any.v1', '1'); } catch { /* */ }
      say(`Imported ${r.added}, already there ${r.duplicates}${r.invalid ? ', skipped ' + r.invalid : ''}`); if (r.added) setTimeout(() => go('hall'), 900);
    }; f.click();
  }));
  if (debugOn()) tools.append(btn(fake ? 'Real entries' : 'Fake entries', () => { if (fake) S.hofFake = null; else { S.hofFake = new core.HofStore(new core.MemoryHofBackend()); S.hofFake.backend.add(core.fakeHofEntries(25, Date.now(), 200, Object.keys(S.designMoves ?? {}).slice(0, 60))); } go('hall'); }));
  const bar = el('div', 'line'); bar.append(btn('Back', () => go('title')), nav); nav.style.display = 'contents';   // Back / Prev / Next sit above the list so paging never needs a scroll
  box.insertBefore(bar, box.children[2]); box.append(list, tools, msg);
  show(box);
}

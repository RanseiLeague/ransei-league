// Warlord picker (lab UI, not in the original): choose which warlord leads one Pokemon. Used by the Skirmish setup and the Team Draft.
// Lists every BaseBushou rank record whose max Link with the species is > 0 (BaseBushouMaxSyncTable, labs/shared/warlords.js), grouped by max Link
// (100 = perfect Link first), with the head icon, name / rank, max Link and Warrior Skill. A character (BaseBushou `group`, any rank) leads one Pokemon per
// battle: `taken` marks the characters held elsewhere (disabled when `block`, else only flagged, e.g. a default draw that is redrawn around the choice).
import { ensureDsUi, txt, btn, field, rowButton } from './dsui/modalkit.js';

const CSS = `
.wlpick-back { position: fixed; inset: 0; z-index: 50; background: rgba(8,10,14,.82); display: flex; align-items: center; justify-content: center; }
.wlpick { background: #1c2c66; border: 3px solid #e8eef8; border-radius: 8px; width: min(720px, 94vw); max-height: 88vh; display: flex; flex-direction: column; box-sizing: border-box; }
.wlpick header { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 12px 14px 8px; border-bottom: 2px solid #4a6ab8; }
.wlpick header .ttl { flex: 1; min-width: 200px; }
.wlpick .body { overflow: auto; padding: 6px 14px 14px; }
.wlpick .hd { margin: 12px 0 6px; }
.wlpick .list { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 6px; }
.wlpick .e { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border: 2px solid #4a6ab8; border-radius: 4px; cursor: pointer; background: #10204e; text-align: left; min-width: 0; box-sizing: border-box; }
.wlpick .e:hover, .wlpick .e:focus-visible { border-color: #f0b44c; background: #232f66; outline: none; }
.wlpick .e.cur { border-color: #fff; background: #26346e; }
.wlpick .e.off { opacity: .4; cursor: not-allowed; }
.wlpick .e.held { border-style: dashed; }
.wlpick .e > .wlbadge { flex: none; }
.wlpick .e > .col { min-width: 0; flex: 1; display: flex; flex-direction: column; }
.wlpick .e > .ml { flex: none; }
.wlpick .detail { min-height: 50px; padding: 6px 14px 10px; border-top: 2px solid #4a6ab8; display: flex; flex-direction: column; justify-content: center; }
.wlpick button.dsbtn { min-height: 0; min-width: 0; padding: 0; border: 0; background: none; }
`;
const DIM = '#aab8e0', GOLD = '#f0b44c';

/**
 * Open the picker. Resolves with the chosen warlord id, null for "default" (only offered when `allowDefault`), or undefined when closed.
 * @param o { book: WarlordBook, rec: species record (Pokemon.dat), name: Pokemon name, current: warlord id or -1,
 *            taken: Map character group -> { text: who holds it, block: true = not selectable }, allowDefault = false, root = data folder (loads the ROM fonts / button atlas if the page has not) }
 */
export function pickWarlord({ book, rec, name = '', current = -1, taken = new Map(), allowDefault = false, root = null }) {
  if (!document.getElementById('wlpick-css')) document.head.insertAdjacentHTML('beforeend', `<style id="wlpick-css">${CSS}</style>`);
  const tiers = book.tiers(rec);                           // [[maxLink, ids]...], best first, every character
  let filter = '';
  return (root ? ensureDsUi(root) : Promise.resolve()).then(() => new Promise(resolve => {
    const back = document.createElement('div'); back.className = 'wlpick-back';
    const dlg = document.createElement('div'); dlg.className = 'wlpick'; dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-label', 'Choose a warlord');
    const head = document.createElement('header'), ttl = document.createElement('div'); ttl.className = 'ttl'; ttl.append(txt(`Warlord for ${name}`, { role: 'title' }));
    const q = field({ w: 100, label: 'Search', placeholder: 'Search name or skill', onInput: v => { filter = v; draw(); } });
    head.append(ttl, q);
    const body = document.createElement('div'); body.className = 'body'; const detail = document.createElement('div'); detail.className = 'detail';
    const done = v => { back.remove(); removeEventListener('keydown', key, true); resolve(v); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); done(undefined); } };
    if (allowDefault) head.append(btn('Default (random perfect Link)', () => done(null), { w: 150 }));
    head.append(btn('Close', () => done(undefined)));
    dlg.append(head, body, detail); back.append(dlg);
    const show = id => {   // the Warrior Skill text that used to be the native tooltip
      const sk = book.skill(id), tk = taken.get(book.get(id).group)?.text;
      detail.replaceChildren(txt(book.label(id) + (sk ? ' · ' + sk.name : ''), { role: 'body' }), txt(sk?.desc || (sk ? '' : 'No Warrior Skill'), { role: 'label', fill: DIM, maxLines: 2, overflow: 'ellipsis' }), ...(tk ? [txt(tk, { role: 'label', fill: GOLD })] : []));
    };
    const draw = () => {
      const f = filter.trim().toLowerCase(), out = [];
      for (const [ml, ids] of tiers) {
        const rows = ids.filter(id => !f || book.label(id).toLowerCase().includes(f) || (book.skill(id)?.name || '').toLowerCase().includes(f)).map(id => {
          const g = book.get(id).group, tk = taken.get(g), who = tk?.text, off = !!tk?.block && id !== current, sk = book.skill(id);
          const bd = document.createElement('div'); bd.innerHTML = book.badge(id, 32);
          const col = document.createElement('div'); col.className = 'col'; col.append(txt(book.label(id), { role: 'body' }), txt(who || (sk ? sk.name : ' '), { role: 'label', fill: DIM }));
          const ml$ = document.createElement('div'); ml$.className = 'ml'; ml$.append(txt(String(ml), { role: 'body', fill: GOLD, nowrap: true }));
          const e = rowButton([bd.firstElementChild, col, ml$], { cls: `e${id === current ? ' cur' : ''}${off ? ' off' : ''}${who && !off ? ' held' : ''}`, disabled: off, onClick: () => done(id), onFocus: () => show(id) });
          e.setAttribute('aria-label', `${book.label(id)}${sk ? ', ' + sk.name : ''}${who ? ', ' + who : ''}`); return e;
        });
        if (!rows.length) continue;
        const h = document.createElement('div'); h.className = 'hd'; h.append(txt(`Max Link ${ml}${ml === 100 ? ' (perfect Link)' : ''}`, { role: 'heading', fill: DIM }));
        const l = document.createElement('div'); l.className = 'list'; l.append(...rows); out.push(h, l);
      }
      if (!out.length) out.push(txt('No warlord matches.', { role: 'body', fill: DIM }));
      body.replaceChildren(...out);
    };
    back.addEventListener('click', e => { if (e.target === back) done(undefined); });
    addEventListener('keydown', key, true);
    draw(); document.body.appendChild(back); q.focus();
  }));
}

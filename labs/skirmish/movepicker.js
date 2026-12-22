// Move picker (Skirmish Lab setup, dev tool, not in the original): choose up to 4 moves for one unit from EVERY move the lab knows (a lab: any move is allowed). Modeled on shared/warlordpicker.js.
// Resolves with the chosen 4 slots (ids / null), or undefined when closed without Done. catalog rows: { id, name, type, power, range, desc, learn } (learn: 'Lv 12' | 'TM' | '' for a move the species does not learn).
// FONT RULE: every visible text is the ROM font (dsText / dsButton / dsInput / dsSelect through shared/dsui/modalkit.js); no native select / input / title tooltip. `root` = the data folder
// (loads the ROM fonts + button atlas when the page has not; without it and without fonts the modal falls back to plain marked controls).
import { ensureDsUi, txt, btn, field, select, rowButton } from '../shared/dsui/modalkit.js';
const CSS = `
.mvpick-back { position: fixed; inset: 0; z-index: 60; background: rgba(8,10,14,.82); display: flex; align-items: center; justify-content: center; }
.mvpick { background: #1c2c66; border: 3px solid #e8eef8; border-radius: 8px; width: min(760px, 96vw); max-height: 92vh; display: flex; flex-direction: column; box-sizing: border-box; }
.mvpick header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px 8px; border-bottom: 2px solid #4a6ab8; }
.mvpick header .ttl { flex: 1; min-width: 200px; }
.mvpick .slots { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; padding: 8px 14px; border-bottom: 2px solid #4a6ab8; }
.mvpick .e, .mvpick .sl { display: flex; flex-direction: column; min-width: 0; padding: 4px 8px; background: #10204e; border: 2px solid #4a6ab8; border-radius: 4px; cursor: pointer; text-align: left; box-sizing: border-box; }
.mvpick .sl.on { border-color: #f0b44c; background: #332c1a; }
.mvpick .body { overflow: auto; padding: 6px 14px 10px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; }
.mvpick .e:hover, .mvpick .e:focus-visible, .mvpick .sl:hover, .mvpick .sl:focus-visible { border-color: #f0b44c; background: #232f66; outline: none; }
.mvpick .e.has { border-color: #fff; }
.mvpick .meta { display: flex; gap: 8px; align-items: center; min-width: 0; }
.mvpick footer { display: flex; gap: 8px; padding: 8px 14px 12px; border-top: 2px solid #4a6ab8; justify-content: flex-end; }
.mvpick button.dsbtn { min-height: 0; min-width: 0; padding: 0; border: 0; background: none; }
`;
const MAX_ROWS = 100, DIM = '#aab8e0', GOLD = '#ffe070', GREEN = '#7bd88f';

export function pickMoves({ title = 'Moves', current = [], defaults = [], catalog = [], learnableFirst = true, root = null }) {
  if (!document.getElementById('mvpick-css')) document.head.insertAdjacentHTML('beforeend', `<style id="mvpick-css">${CSS}</style>`);
  const byId = new Map(catalog.map(c => [c.id, c])), slots = [0, 1, 2, 3].map(i => current[i] ?? null);
  let sel = Math.max(0, slots.indexOf(null)), only = false, filter = '';
  return (root ? ensureDsUi(root) : Promise.resolve()).then(() => new Promise(resolve => {
    const back = document.createElement('div'); back.className = 'mvpick-back';
    const dlg = document.createElement('div'); dlg.className = 'mvpick'; dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-label', 'Choose moves');
    const head = document.createElement('header'), ttl = document.createElement('div'); ttl.className = 'ttl'; ttl.append(txt(title, { role: 'title' }));
    const q = field({ w: 110, label: 'Search moves', placeholder: 'Search name, type, effect', onInput: v => { filter = v; draw(); } });
    const fsel = select([{ value: 'all', label: 'All moves' }, { value: 'learn', label: 'Learnable' }], 'all', { onChange: v => { only = v === 'learn'; draw(); } });
    head.append(ttl, q, fsel);
    const sl = document.createElement('div'); sl.className = 'slots'; const body = document.createElement('div'); body.className = 'body'; body.setAttribute('role', 'listbox');
    const foot = document.createElement('footer');
    const done = v => { back.remove(); removeEventListener('keydown', key, true); resolve(v); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); done(undefined); } };
    foot.append(btn('Default', () => { defaults.forEach((id, i) => { slots[i] = id ?? null; }); drawSlots(); draw(); }), btn('Cancel', () => done(undefined)), btn('Done', () => done(slots.slice()), { fill: GOLD }));
    dlg.append(head, sl, body, foot); back.append(dlg);
    const drawSlots = () => {
      sl.replaceChildren(...slots.map((id, i) => { const c = byId.get(id);
        return rowButton([txt(c ? c.name : '(empty)', { role: 'body', fill: c ? '#fff' : DIM }), txt(c ? c.type + (c.power > 0 ? ' ' + c.power : '') : 'slot ' + (i + 1), { role: 'label', fill: DIM })],
          { cls: 'sl' + (i === sel ? ' on' : ''), onClick: () => { if (i === sel && slots[i] !== null) slots[i] = null; sel = i; drawSlots(); draw(); } }); }));
    };
    const draw = () => {
      const f = filter.trim().toLowerCase();
      let rows = catalog.filter(c => (!only || c.learn) && (!f || c.name.toLowerCase().includes(f) || String(c.type).toLowerCase().includes(f) || String(c.desc).toLowerCase().includes(f)));
      if (learnableFirst) rows = rows.slice().sort((a, b) => (b.learn ? 1 : 0) - (a.learn ? 1 : 0) || a.name.localeCompare(b.name));
      const more = rows.length - MAX_ROWS, kids = rows.slice(0, MAX_ROWS).map(c => {
        const meta = document.createElement('div'); meta.className = 'meta';
        meta.append(txt(`${c.type} · ${c.power > 0 ? 'power ' + c.power : 'no damage'} · ${c.range} ·`, { role: 'label', fill: DIM }), txt(c.learn || 'any move (not learned)', { role: 'label', fill: c.learn ? GREEN : DIM, nowrap: true }));
        return rowButton([txt(c.name, { role: 'body' }), meta, txt(c.desc, { role: 'label', fill: DIM })], { cls: 'e' + (slots.includes(c.id) ? ' has' : ''), onClick: () => {
          const at = slots.indexOf(c.id);
          if (at >= 0) slots[at] = null;                               // picking a move the unit already has removes it (toggle)
          else { slots[sel] = c.id; const nx = slots.indexOf(null); if (nx >= 0) sel = nx; }
          drawSlots(); draw(); } });
      });
      if (more > 0) kids.push(txt(`${more} more: type to narrow the list.`, { role: 'label', fill: DIM }));
      if (!kids.length) kids.push(txt('No move matches.', { role: 'body', fill: DIM }));
      body.replaceChildren(...kids);
    };
    back.addEventListener('click', e => { if (e.target === back) done(undefined); });
    addEventListener('keydown', key, true);
    drawSlots(); draw(); document.body.appendChild(back); q.focus();
  }));
}

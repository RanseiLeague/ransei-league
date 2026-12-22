import { roleSpec } from '../shared/typescale.js';
const BODY_K = roleSpec('body').k;   // the type scale's body scale (shared/typescale.js)
// TM / HM UI shared by the SHOP and the TEAM screen (user 2026-11-21): who on YOUR team can learn it (core tmStatus / tmCompat: Gen V machine learners, the same rule the teach flow uses),
// the move's full 'i' chip, and ONE teach panel: choose a TM / HM from the bag, only compatible Pokemon are selectable (the others are greyed with the reason), a full move list asks which move to forget.
// TMs / HMs are REUSABLE (design choice): teaching keeps the machine. Our own wording (design choice, not ROM).
import { el, genderMark, genderOf, noteChip, S, unitName } from './main.js';
import { moveInfo, moveChip, tmItem } from './levels.js';
import { txt } from '../shared/text.js';
import { inkBtn } from './rowui.js';

const GREEN = '#9fe89f', GOLD = '#ffd24a', DIM = '#9ab';
const uname = u => unitName(u);
/** { can, knows, cannot }: species names of the team, by core tmStatus. */
export function tmTeam(id) {
  const c = S.core.tmCompat(S.D, S.run.army, id), name = uid => uname(S.run.army.find(u => u.uid === uid));
  return { can: c.can.map(name), knows: c.knows.map(name), cannot: c.cannot.map(name) };
}
/** The compatibility sentences [{ text, fill }]: 'Can learn: A, B', 'Already knows it: C', or the dim 'No one on your team can learn this'. */
export const compatSentences = id => compatFrom(tmTeam(id));
/** The same sentences for any { can, knows, cannot } name lists (TM teach panel and the lesson store, lessons.js). */
export function compatFrom(c, { none = 'No one on your team can learn this', noneElse = 'No one else on your team can learn this' } = {}) {
  const out = [];
  if (c.can.length) out.push({ text: 'Can learn: ' + c.can.join(', '), fill: GREEN });
  if (c.knows.length) out.push({ text: (c.can.length ? 'Already knows it: ' : 'Already knows it: ') + c.knows.join(', '), fill: GOLD });
  if (!c.can.length) out.push({ text: c.knows.length ? noneElse : none, fill: DIM });
  return out;
}
/** The compatibility lines as ROM-font rows (for a shop row, the teach panel). */
const wrapLine = (s, k) => el('div', '', txt(s.text, 'body', { fill: s.fill, align: 'left' }));   // wraps at the column width (a long team list was squeezed to unreadable size)
export const compatLinesOf = (sentences, k = BODY_K) => el('div', 'tmcompat', ...sentences.map(s => wrapLine(s, k)));
export const compatLines = (id, k = BODY_K) => el('div', 'tmcompat', ...compatSentences(id).map(s => wrapLine(s, k)));
/** TM / HM name + 'i' chip (tip = what it teaches, reusable and the compatibility with the team) + the move's own 'i' chip (type, category, power, accuracy, range, effect). */
export function tmChip(id, { fill = '#ffffff', k = BODY_K, fit = false } = {}) {
  const it = tmItem(id); if (!it) return el('span');
  const note = it.name + ': ' + it.note + ' ' + compatSentences(id).map(s => s.text + '.').join(' ');
  const nm = fit ? txt(it.name, 'body', { fill, align: 'left', nowrap: true }) : txt(it.name, 'body', { fill, nowrap: true });
  return el('span', fit ? 'line fit' : 'line', nm, noteChip(note), moveChip(it.tm.move));
}
const owned = () => Object.entries(S.run.items).filter(([id, n]) => n > 0 && tmItem(id)).map(([id, n]) => [id, n]);

/** The Teach panel. `act(fn)` runs a core call and re-renders the screen (the shop / team screen). Returns null when no TM / HM is owned. */
export function teachPanel({ act, redraw, k = BODY_K }) {
  if (!S.run.levels) return null;
  const list = owned(); if (!list.length) { S.tm = null; return null; }
  const st = S.tm = S.tm && list.some(([id]) => id === S.tm.item) ? S.tm : { item: list[0][0], uid: null };
  const p = el('div', 'win list teachpanel');
  p.append(txt('Teach', 'title', { nowrap: true }), el('div', '', txt('A TM or HM is reusable: teach it to as many Pokémon as you like.', 'body')));
  if (S.tmMsg) { p.append(el('div', '', txt(S.tmMsg, 'body', { fill: GREEN }))); S.tmMsg = null; }
  for (const [id] of list) {   // 1. choose the TM / HM
    const sel = id === st.item, b = inkBtn(sel ? 'Chosen' : 'Choose', { k, fk: 'tm' + id, disabled: sel, cls: sel ? 'sel' : '', onclick: () => { st.item = id; st.uid = null; redraw(); } });
    p.append(el('div', 'ln shrow', tmChip(id, { fill: sel ? GOLD : '#ffffff', k, fit: true }), b));
  }
  const it = tmItem(st.item), name = it.name; p.append(compatLines(st.item, k));
  for (const u of S.run.army) {   // 2. the Pokemon: only 'can' is selectable
    const s = S.core.tmStatus(S.D, u, st.item), ok = s === 'can', why = s === 'knows' ? 'Already knows it' : 'Cannot learn';
    const row = el('div', 'ln shrow', el('span', 'line fit', txt(uname(u), 'body', { fill: ok ? '#ffffff' : '#667', align: 'left', nowrap: true }), genderMark(genderOf(u))));
    if (!ok) row.append(txt(why, 'body', { fill: '#99a', nowrap: true }), inkBtn('Teach', { k, disabled: true }));
    else {
      const full = (u.moves ?? []).filter(m => m !== null).length >= 4, b = inkBtn('Teach', { k, fk: 'teach' + u.uid });
      b.onclick = () => { if (!full) return act(() => { S.core.teachTm(S.run, S.D, u.uid, st.item); S.tmMsg = `${uname(u)} learned ${moveInfo(it.tm.move).name}.`; }); st.uid = st.uid === u.uid ? null : u.uid; redraw(); };
      row.append(b);
    }
    p.append(row);
    if (ok && st.uid === u.uid) {   // 3. the 4-move replace flow
      p.append(el('div', '', txt(`${uname(u)} knows 4 moves. Forget one to learn ${moveInfo(it.tm.move).name}?`, 'body', { fill: GOLD })));
      for (let i = 0; i < 4; i++) {
        const mi = moveInfo(u.moves[i]), b = inkBtn('Forget', { k }); b.onclick = () => act(() => { S.core.teachTm(S.run, S.D, u.uid, st.item, i); st.uid = null; S.tmMsg = `${uname(u)} forgot ${mi.name} and learned ${moveInfo(it.tm.move).name}.`; });
        p.append(el('div', 'ln shrow', el('span', 'line fit', txt(mi.name, 'body', { nowrap: true }), moveChip(u.moves[i])), b));
      }
      const c = inkBtn('Cancel', { k }); c.onclick = () => { st.uid = null; redraw(); }; p.append(c);
    }
  }
  return p;
}

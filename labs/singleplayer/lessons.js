// LESSON STORE: ONE screen for the Move Tutor (a pool of themed moves, price by stage x tier) and the Move Relearner (a unit's level-up moves it no longer knows, flat price). Design choice, not ROM
//. Same layout as the shop: a list of lessons with price + move 'i' chip + who can learn it (the shared compatibility sentences of tm.js), a Teach panel to the right.
// Two ways to pick (like the TM teach panel): 'By move' (choose a lesson, then a Pokemon) or 'By Pokemon' (choose a Pokemon, then a lesson). A full move list asks which move to forget (DS confirm).
// Buy as many lessons as the gold allows; Leave is always free. The screen is rebuilt after every buy and keeps the scroll, the focus and the pick. The UI holds no rules: every price / status is the engine's offer.
import { el, t, show, once, failMsg, genderMark, genderOf, S, unitName } from './main.js'; import { BK } from './main.js';
import { next, header, tw } from './flow.js';
import { compatFrom, compatLinesOf } from './tm.js';
import { moveInfo, moveChip, moveCard, catIcon } from './levels.js';
import { dsConfirm } from '../shared/debugmode.js';

const GREEN = '#9fe89f', GOLD = '#ffd24a', DIM = '#667', RED = '#ff8070', HINT = '#9ab';
const uname = u => unitName(u);
const snapshot = () => ({ cols: [...document.querySelectorAll('.win.list')].map(c => c.scrollTop), y: window.scrollY, focus: document.activeElement?.dataset?.fk ?? null });
const restore = sn => { document.querySelectorAll('.win.list').forEach((c, i) => { c.scrollTop = sn.cols[i] ?? 0; }); window.scrollTo(0, sn.y);
  if (sn.focus) [...document.querySelectorAll('[data-fk]')].find(x => x.dataset.fk === sn.focus && !x.disabled)?.focus({ preventScroll: true }); };

/** The engine's offer as flat rows { move, price, uid, status, reason?, levelUp?, lv? } (one per lesson x unit; a relearner only has 'can' rows) + the ordered move list. */
function normalise(core, run, D) {
  if (run.pending.kind === 'tutor') {
    const o = core.tutorOffer(run, D);
    return { mode: 'tutor', title: o.name || 'Move Tutor', moves: o.lessons.map(l => ({ move: l.move, price: l.price, tier: l.tier })), rows: o.lessons.flatMap(l => l.units.map(u => ({ move: l.move, price: l.price, uid: u.uid, status: u.status, reason: u.reason, levelUp: u.levelUp }))) };
  }
  const o = core.relearnOffer(run, D), rows = o.units.flatMap(x => x.lessons.map(r => ({ move: r.move, price: r.price, uid: x.uid, status: 'can', lv: r.lv })));
  return { mode: 'relearner', title: 'Move Relearner', moves: [...new Set(rows.map(r => r.move))].map(m => ({ move: m, price: o.price })), rows };
}

export default function lessons(S0) {
  const { core, D, run } = S0, k = S0.k, key = run.seed + ':' + run.stage + ':' + run.node;
  if (S.lsn?.key !== key) S.lsn = { key, view: 'move', move: null, uid: null, forget: null, note: null };   // a new visit starts clean
  const st = S.lsn, off = normalise(core, run, D), msg = el('div'), say = s => msg.replaceChildren(t(s, { role: 'body', fill: RED }));
  const unit = uid => run.army.find(u => u.uid === uid), moveOf = m => off.moves.find(x => x.move === m);
  const rowsOf = m => off.rows.filter(r => r.move === m), unitRows = uid => off.rows.filter(r => r.uid === uid);
  if (st.move && !moveOf(st.move)) st.move = null;
  if (st.uid != null && !unit(st.uid)) st.uid = null;
  const redraw = () => { const sn = snapshot(); lessons(S0); restore(sn); };
  const price = n => t(String(n), { role: 'body', fill: run.money >= n ? GOLD : RED });   // not enough gold: the price turns red and the buttons stay off
  const learnable = r => r.status === 'can';

  const doBuy = async (uid, move, slot = null) => {
    const u = unit(uid), mine = moveInfo(move).name, old = slot === null ? null : moveInfo(u.moves[slot]).name;
    try { off.mode === 'tutor' ? core.buyTutorLesson(run, D, uid, move, slot) : core.buyRelearn(run, D, uid, move, slot); } catch (e) { return failMsg(msg, e); }
    st.forget = null; st.note = old ? `${uname(u)} forgot ${old} and learned ${mine}.` : `${uname(u)} learned ${mine}.`;
    redraw();
  };
  const learn = r => {   // Learn button: a free slot learns at once, four moves ask which one to forget
    const u = unit(r.uid), full = (u.moves ?? []).filter(m => m !== null).length >= 4;
    if (!full) return doBuy(r.uid, r.move);
    st.forget = st.forget && st.forget.uid === r.uid && st.forget.move === r.move ? null : { uid: r.uid, move: r.move }; redraw();
  };
  const learnBtn = r => {
    const b = el('button', '', 'Learn'); b.dataset.fk = 'learn' + r.uid + ':' + r.move;
    if (!learnable(r)) { b.disabled = true; b.title = r.reason ?? ''; } else if (run.money < r.price) { b.disabled = true; b.title = 'Not enough gold'; } else b.onclick = () => learn(r);
    return b;
  };
  /** The 4-move replace flow of the open pick (forget one, confirm in a DS dialog). */
  const forgetPanel = () => {
    const f = st.forget; if (!f) return null;
    const u = unit(f.uid), p = el('div', 'stack'), row = rowsOf(f.move).find(r => r.uid === f.uid);
    p.append(t(`${uname(u)} knows 4 moves. Forget one to learn ${moveInfo(f.move).name}?`, { role: 'body', fill: GOLD }));
    for (let i = 0; i < 4; i++) {
      const mi = moveInfo(u.moves[i]), b = el('button', '', 'Forget'); b.dataset.fk = 'forget' + i;
      b.onclick = async () => { if (await dsConfirm(`Forget ${mi.name} and learn ${moveInfo(f.move).name} for ${row.price} gold?`)) doBuy(f.uid, f.move, i); };
      p.append(el('div', 'ln', t(mi.name, { role: 'body' }), moveChip(u.moves[i]), el('span', 'sp'), b));
    }
    const c = el('button', '', 'Cancel'); c.onclick = () => { st.forget = null; redraw(); }; p.append(c); return p;
  };
  const unitLabel = u => el('span', 'line', t(uname(u), { role: 'body' }), genderMark(genderOf(u)), t('Lv ' + (u.level ?? 1), { role: 'body', fill: HINT }));
  const moveLabel = (m, fill = '#ffffff') => el('span', 'line', t(moveInfo(m).name, { role: 'body', fill }), moveChip(m));
  const lvText = r => r.levelUp !== undefined ? `Learns it by level at ${r.levelUp}` : r.lv !== undefined ? `Level-up move from level ${r.lv}` : '';

  // ---- left: the lessons (By move) or the team (By Pokemon) ----
  const left = el('div', 'win list');
  left.append(el('div', '', t(off.mode === 'tutor' ? 'Pay for each lesson. Leave whenever you like.' : 'Teaches a move a Pokémon learns by level but no longer knows. One price for every lesson.', { role: 'body' })));
  const tabs = el('div', 'line');
  for (const [v, label] of [['move', 'By move'], ['mon', 'By Pokémon']]) { const b = el('button', st.view === v ? 'sel' : '', label); b.dataset.fk = 'view' + v; b.disabled = st.view === v; b.onclick = () => { st.view = v; st.forget = null; redraw(); }; tabs.append(b); }
  left.append(tabs);
  if (!off.moves.length) left.append(t(off.mode === 'tutor' ? 'This tutor has nothing to teach your team.' : 'No Pokémon on your team has a move to relearn.', { role: 'body', fill: HINT }));
  if (st.view === 'move') for (const m of off.moves) {
    const rs = rowsOf(m.move), sel = st.move === m.move, c = { can: [], knows: [], cannot: [] };
    for (const r of rs) c[r.status].push(uname(unit(r.uid)));
    const none = !c.can.length, b = el('button', sel ? 'sel' : '', sel ? 'Chosen' : 'Choose'); b.disabled = sel || none; b.dataset.fk = 'pick' + m.move; b.onclick = () => { st.move = m.move; st.forget = null; redraw(); };
    left.append(el('div', 'ln', moveLabel(m.move, sel ? GOLD : none ? DIM : '#ffffff'), el('span', 'sp'), price(m.price), b),
      compatLinesOf(compatFrom(c, { none: off.mode === 'tutor' ? 'No one on your team can learn this' : 'No one can relearn this' }), k));
  } else for (const u of run.army) {
    const n = unitRows(u.uid).filter(learnable).length, sel = st.uid === u.uid, b = el('button', sel ? 'sel' : '', sel ? 'Chosen' : 'Choose'); b.disabled = sel; b.dataset.fk = 'pick' + u.uid; b.onclick = () => { st.uid = u.uid; st.forget = null; redraw(); };
    left.append(el('div', 'ln', unitLabel(u), el('span', 'sp'), t(n ? n + (n === 1 ? ' lesson' : ' lessons') : 'Nothing to learn', { role: 'body', fill: n ? GREEN : DIM }), b));
  }

  // ---- right: the Teach panel ----
  const right = el('div', 'win list teachpanel');
  right.append(t('Teach', { role: 'title' }), el('div', '', t('Gold ' + run.money, { role: 'body', fill: GOLD })));
  if (st.note) { right.append(el('div', '', t(st.note, { role: 'body', fill: GREEN }))); st.note = null; }
  const rowLine = (label, r, extra) => el('div', 'ln', label, el('span', 'sp'), ...(extra ? [extra] : []), price(r.price), learnBtn(r));
  if (st.view === 'move') {
    if (!st.move) right.append(t('Choose a lesson on the left.', { role: 'body', fill: HINT }));
    else {
      const slot = el('div'); right.append(slot); moveCard(st.move, k).then(c => slot.replaceChildren(c));   // type, category, power, accuracy, effect lines (labs/shared/movefx.js) and the range grid
      for (const r of rowsOf(st.move)) {
        const u = unit(r.uid), why = learnable(r) ? lvText(r) : r.reason ? r.reason[0].toUpperCase() + r.reason.slice(1) : '';
        right.append(rowLine(el('span', 'line', t(uname(u), { role: 'body', fill: learnable(r) ? '#ffffff' : DIM }), genderMark(genderOf(u)), t('Lv ' + (u.level ?? 1), { role: 'body', fill: HINT })), r), ...(why ? [el('div', '', t(why, { role: 'body', fill: learnable(r) ? HINT : DIM }))] : []));
        if (st.forget?.uid === r.uid && st.forget.move === r.move) right.append(forgetPanel());
      }
    }
  } else {
    const u = st.uid != null ? unit(st.uid) : null;
    if (!u) right.append(t('Choose a Pokémon on the left.', { role: 'body', fill: HINT }));
    else {
      right.append(unitLabel(u), t('Knows:', { role: 'body', fill: HINT }));
      for (const m of (u.moves ?? []).filter(x => x !== null)) right.append(el('div', 'ln', moveLabel(m)));
      const rs = unitRows(u.uid);
      right.append(t(rs.some(learnable) ? 'Lessons:' : 'Nothing this Pokémon can learn here.', { role: 'body', fill: HINT }));
      for (const r of rs) {
        right.append(rowLine(moveLabel(r.move, learnable(r) ? '#ffffff' : DIM), r), ...(lvText(r) || r.reason ? [el('div', '', t(learnable(r) ? lvText(r) : r.reason[0].toUpperCase() + r.reason.slice(1), { role: 'body', fill: learnable(r) ? HINT : DIM }))] : []));
        if (st.forget?.uid === r.uid && st.forget.move === r.move) right.append(forgetPanel());
      }
    }
  }
  if (off.moves.length && run.money < Math.min(...off.moves.map(m => m.price))) right.append(tw('Not enough gold for any lesson here.', { role: 'body', fill: RED }));
  const leave = el('button', 'go', off.mode === 'tutor' ? 'Leave tutor  >' : 'Leave relearner  >'); leave.onclick = once(() => { S.lsn = null; core.leaveNode(run); next(); });
  show(header(off.title), el('div', 'row top', left, right), msg, leave);
}

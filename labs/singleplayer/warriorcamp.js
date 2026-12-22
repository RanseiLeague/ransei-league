// WARRIOR CAMP (an event Route marked RunNode.camp): run.pending = { kind: 'warriorCamp', options: [warrior ids] }.
// Step 1: pick one of the offered warriors (name, portrait, skill text, passive). Step 2 (core pickWarriorCamp): with room (warriors < team size) choose the Pokemon WITHOUT a warrior that receives it;
// with the team full of warriors choose which owned warrior it replaces (the newcomer takes over its holder). A DS confirm dialog before it applies. Back returns to step 1; 'Walk on' leaves without a warrior.
import { el, t, show, once, failMsg, nameTag, genderOf, unitName } from './main.js';
import { header, next, preload, bigImg } from './flow.js';
import { skillText, warriorSkillLine, portraitOf } from './moninfo.js';
import { dsConfirm } from '../shared/debugmode.js';
import { levelLine } from './levels.js';
const btnCard = (c, label, fn) => { c.tabIndex = 0; c.setAttribute('role', 'button'); c.dataset.dsClick = ''; c.setAttribute('aria-label', label); c.onclick = fn; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } }; };
export default async function warriorcamp(S, arg) {
  const { core, D, run } = S, k = S.k, opts = run.pending.options, msg = el('div'), sel = arg?.sel;
  const leave = el('button', '', 'Walk on'); leave.onclick = once(() => { core.leaveNode(run); next(); });
  if (sel === undefined) {   // step 1: the offers
    const cards = await Promise.all(opts.map(async (wid, i) => {
      const c = el('div', 'win card'); c.append(el('div', '', t(S.book?.label(wid) ?? D.warlords[wid].name, { role: 'title' })), portraitOf(wid, 176, 168, 1), await skillText(wid));
      btnCard(c, 'Choose ' + D.warlords[wid].name, () => warriorcamp(S, { sel: i })); return c;
    }));
    return show(header('Warrior camp'), el('div', 'win', t('A warrior offers to join you. Choose one.', { role: 'title' })), el('div', 'row', ...cards), msg, leave);
  }
  // step 2: where does it go
  const wid = opts[sel], full = !core.warriorRoom(run), nm = S.book?.label(wid) ?? D.warlords[wid].name;
  await preload(run.army.map(u => u.species));
  const apply = (label, arg2, ask) => once(async () => { if (!await dsConfirm(ask)) return false; try { core.pickWarriorCamp(run, D, sel, arg2); next(); } catch (e) { failMsg(msg, e); } });
  let cards;
  if (!full) {   // room: a Pokemon without a warrior, any Pokemon while the bench has room (its warrior goes to the bench), or the bench itself
    cards = await Promise.all(run.army.filter(u => !core.warriorOfUnit(run, u.uid) || core.benchRoom(run)).map(async u => {
      const sp = D.species[u.species], cur = core.warriorOfUnit(run, u.uid), c = el('div', 'win card ds-static'); c.style.width = '190px';
      c.append(nameTag(unitName(u), genderOf(u), { role: 'title' }), await bigImg(u.species, 80), t(levelLine(u), { role: 'body' }), t(cur ? 'Holds ' + (S.book?.label(cur.id) ?? D.warlords[cur.id].name) : 'No warrior', { role: 'body', fill: '#9ab' }));
      btnCard(c, 'Give ' + nm + ' to ' + sp.name, apply('give', { uid: u.uid }, cur ? `Give ${nm} to ${sp.name}? ${S.book?.label(cur.id) ?? D.warlords[cur.id].name} goes to the bench.` : `Give ${nm} to ${sp.name}?`)); return c;
    }));
    if (core.benchRoom(run)) { const c = el('div', 'win card ds-static'); c.style.width = '190px'; c.append(t('Bench', { role: 'title' }), t(`(${core.warriorsFree(run).length}/${core.BENCH_MAX})`, { role: 'body', fill: '#9ab' })); btnCard(c, 'Put ' + nm + ' on the bench', apply('bench', { bench: true }, `Put ${nm} on the bench?`)); cards.push(c); }
  } else {       // full: choose the warrior that leaves (its holder keeps a warrior: the newcomer)
    cards = await Promise.all(run.warriors.map(async w => {
      const holder = run.army.find(u => u.uid === w.holder), c = el('div', 'win card ds-static'); c.style.width = '230px';
      c.append(portraitOf(w.id, 88, 84, w.rank), warriorSkillLine(w.id, w.rank), t(holder ? 'Held by ' + unitName(holder) : 'Not held', { role: 'body', fill: '#9ab' }));
      btnCard(c, 'Replace ' + D.warlords[w.id].name, apply('replace', { replace: w.id }, `${nm} replaces ${S.book?.label(w.id) ?? D.warlords[w.id].name}? The replaced warrior leaves your run.`)); return c;
    }));
  }
  const back = el('button', '', 'Back'); back.onclick = () => warriorcamp(S);
  const head = el('div', 'win line', portraitOf(wid, 88, 84, 1), el('div', 'stack', t(full ? `${nm} joins. Which warrior leaves?` : `${nm} joins. Who receives the warrior?`, { role: 'title' }), await skillText(wid)));
  show(header('Warrior camp'), head, el('div', 'row', ...cards), msg, el('div', 'line', back, leave));
}

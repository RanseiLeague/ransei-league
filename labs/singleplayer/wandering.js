// WANDERING WARRIOR (design choice, not ROM): after a recruit a warrior may offer to help raise the new Pokemon (core run.wandering = { uid, warrior }).
// Shows the warrior (portrait, name, Skill / Passive lines with 'i') and 'Help raise <Pokemon>?': Accept / Decline. When the recruit already holds a warrior and the bench is full (core wanderingNeedsReplace)
// Accept opens a picker of the owned warriors: the chosen one leaves the run (Back returns). Same card style as the Warrior camp screen.
import { el, t, show, once, failMsg, unitName } from './main.js';
import { header, next, preload } from './flow.js';
import { skillText, warriorSkillLine, portraitOf } from './moninfo.js';
import { dsConfirm } from '../shared/debugmode.js';
const btnCard = (c, label, fn) => { c.tabIndex = 0; c.setAttribute('role', 'button'); c.dataset.dsClick = ''; c.setAttribute('aria-label', label); c.onclick = fn; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } }; };
export default async function wandering(S, arg) {
  const { core, D, run } = S, k = S.k, o = run.wandering, msg = el('div'), nm = S.book?.label(o.warrior) ?? D.warlords[o.warrior].name, mon = unitName(run.army.find(u => u.uid === o.uid));
  await preload(run.army.map(u => u.species));
  const decline = el('button', '', 'Decline'); decline.onclick = once(() => { core.declineWanderingWarrior(run); next(); });
  const head = el('div', 'win line', portraitOf(o.warrior, 176, 168, 1), el('div', 'stack', t(nm, { role: 'title' }), await skillText(o.warrior), t(`Help raise ${mon}?`, { role: 'title', fill: '#ffd24a' })));
  if (arg?.pick) {   // full: which owned warrior leaves
    const cards = run.warriors.map(w => { const holder = run.army.find(u => u.uid === w.holder), c = el('div', 'win card ds-static'); c.style.width = '230px';
      c.append(portraitOf(w.id, 88, 84, w.rank), warriorSkillLine(w.id, w.rank), t(holder ? 'Held by ' + unitName(holder) : 'On the bench', { role: 'body', fill: '#9ab' }));
      btnCard(c, 'Replace ' + D.warlords[w.id].name, once(async () => { if (!await dsConfirm(`${nm} replaces ${S.book?.label(w.id) ?? D.warlords[w.id].name}? The replaced warrior leaves your run.`)) return false; try { core.acceptWanderingWarrior(run, o.uid, w.id); next(); } catch (e) { failMsg(msg, e); } })); return c; });
    const back = el('button', '', 'Back'); back.onclick = () => wandering(S);
    return show(header('Wandering warrior'), head, el('div', 'win', t('Which warrior leaves?', { role: 'title' })), el('div', 'row', ...cards), msg, el('div', 'line', back, decline));
  }
  const accept = el('button', 'go', 'Accept');
  accept.onclick = core.wanderingNeedsReplace(run) ? () => wandering(S, { pick: true }) : once(() => { try { core.acceptWanderingWarrior(run, o.uid); next(); } catch (e) { failMsg(msg, e); } });
  show(header('Wandering warrior'), head, msg, el('div', 'line', accept, decline));
}

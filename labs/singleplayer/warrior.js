// WARRIOR PICK (run start): run.start.warriors = 3 warriors from the whole rank-1 pool (core pickStarter, no type match / Link). The player keeps ONE for the starter; it can be handed to any Pokemon later.
// Each card: name, portrait, the skill's full text and the PASSIVE line (moninfo.js skillText, the one formatter). No types / Link / Specialty / stats; no Skip (user 2026-11-16).
import { el, t, go, show, once } from './main.js';
import { skillText } from './moninfo.js';
import { bigArt, preloadBigArt } from '../shared/bigart.js';
import { newLevelsRun } from './levels.js';
export default async function (S) {
  const { core, D, run, book } = S, k = S.k, sp = run.start.starter, spec = D.species[sp], ent = S.index[sp];
  await Promise.all([preloadBigArt(S.DATA, [ent])]);
  const cards = await Promise.all(run.start.warriors.map(async (wid, i) => {
    const w = D.warlords[wid];
    const c = el('div', 'win card'); c.tabIndex = 0; c.setAttribute('role', 'button'); c.dataset.dsClick = ''; c.setAttribute('aria-label', 'Pick ' + w.name);
    const pt = el('div'); pt.innerHTML = book ? book.portrait(wid, 176, 168) : ''; pt.style.cssText = 'width:176px;height:168px';
    c.append(el('div', '', t(book?.label(wid) ?? w.name, { role: 'title' })), pt, await skillText(wid));
    const pick = once(() => { core.pickWarrior(run, D, i); run.namePending?.length ? go('nickname', { after: 'summary' }) : go('summary'); });
    c.onclick = pick; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
    return c;
  }));
  const head = el('div', 'win line', t('Choose a warrior for ' + spec.name, { role: 'title' })), art = el('div'); art.innerHTML = bigArt(S.DATA, ent, 48, 48); head.prepend(art);
  const back = el('button', '', 'Back'); back.onclick = () => { S.run = newLevelsRun(S.seed); go('starter'); };   // same seed = same triple (Back from the warrior pick, not a new run)
  show(head, el('div', 'row', ...cards), el('div', 'win line', t('A warrior gives its Pokemon a skill and a passive. You can hand it to another Pokemon any time between battles.', { role: 'body' }), back));
}

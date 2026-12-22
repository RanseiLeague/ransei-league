// RECRUIT (levels rules): a wild / reward Pokemon joins at once WITHOUT a warrior (core pickWild / pickReward). This screen only appears when the team is full:
// run.pending = { kind: 'recruit', species, level, ... }. Pick which Pokemon leaves (core replacePair: the newcomer takes over the leaver's warrior, so warriors = team size still holds) or Skip (core declineRecruit).
import { el, t, show, typeBadges, once, nameTag, genderOf, unitName } from './main.js';
import { next, preload, bigImg, actionBar } from './flow.js';
import { levelLine } from './levels.js';
export default async function (S) {
  const { core, D, run } = S, k = S.k, pd = run.pending, spec = D.species[pd.species];
  await preload([pd.species, ...run.army.map(u => u.species)]);
  const heldBy = u => core.warriorOfUnit(run, u.uid), wname = w => S.book?.label(w.id) ?? D.warlords[w.id].name;
  const head = el('div', 'win line', t(`${spec.name}${pd.level ? ` (Level ${pd.level})` : ''} wants to join. Who leaves?`, { role: 'title' }), t('The warrior of the Pokemon that leaves goes to the newcomer.', { role: 'body' }));
  const cards = await Promise.all(run.army.map(async u => {
    const sp = D.species[u.species], w = heldBy(u), c = el('div', 'win card'); c.tabIndex = 0; c.setAttribute('role', 'button'); c.dataset.dsClick = ''; c.setAttribute('aria-label', 'Replace ' + unitName(u)); c.style.width = '220px';
    c.append(nameTag(unitName(u), genderOf(u), { role: 'title' }), await bigImg(u.species, 80), typeBadges(sp.types), t(levelLine(u), { role: 'body' }), t(w ? wname(w) : 'No warrior', { role: 'body', fill: w ? '#7fe0ff' : '#9ab' }));
    const pick = once(() => { core.replacePair(run, D, u.uid); next(); });
    c.onclick = pick; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
    return c;
  }));
  const skip = el('button', '', 'Skip (nobody joins)'); skip.onclick = once(() => { core.declineRecruit(run); next(); });
  show(head, el('div', 'row', ...cards), actionBar(skip));
}

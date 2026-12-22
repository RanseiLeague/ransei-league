// STARTER PICK: the 3 starters of the run's seeded draw (run.start.triple, newRun). Each is the shared mon-info card (moninfo.js) at the start level.
import { go, show, el, t, once } from './main.js';
import { debugOn } from '../shared/debugmode.js';
import { preload } from './flow.js';
import { offerCard, abilityOf, NO_ABILITY } from './moninfo.js';
export { abilityOf, NO_ABILITY };
export default async function (S) {
  const { core, D, run } = S, k = S.k;
  await preload(run.start.triple);
  const cards = await Promise.all(run.start.triple.map(async (id, i) => {
    const c = await offerCard(id, core.START_LEVEL, { art: 96 }); c.tabIndex = 0; c.setAttribute('role', 'button'); c.dataset.dsClick = ''; c.setAttribute('aria-label', 'Pick ' + D.species[id].name);
    const pick = once(() => { core.pickStarter(run, D, i); go('warrior'); });
    c.onclick = pick; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
    return c;
  }));
  const back = el('button', '', 'Back'); back.onclick = () => go('map');   // back to the home area (the run starts at home; Abandon is in its Settings)
  show(el('div', 'win', t('Choose your starter', { role: 'title' })), el('div', 'row', ...cards), el('div', 'win line', ...(debugOn() ? [t('Seed ' + run.seed, { role: 'body' })] : []), back));
}

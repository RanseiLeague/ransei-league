// WILD PICK: the engine's 3 weighted wild options (run.pending.options, weights = catch_rate). Recruit one (it joins at once without a warrior; team full: the recruit screen asks who leaves) or skip.
import { el, t, show, once, failMsg } from './main.js';
import { next, header, bigImg, preload, actionBar } from './flow.js';
import { offerCard } from './moninfo.js';
export default async function wild(S) {
  const { core, D, run } = S, k = S.k, opts = run.pending.options; await preload(opts.map(o => o.species));
  const total = opts.length, msg = el('div');
  const cards = await Promise.all(opts.map(async (o, i) => {
    const c = await offerCard(o.species, o.level, { art: 128 }); c.setAttribute('role', 'group');
    const b = el('button', 'go', 'Recruit');
    b.onclick = once(() => { try { core.pickWild(run, D, i); next(); } catch (e) { failMsg(msg, e); } });   // joins at once; full team -> recruit screen
    c.append(...(S.debug ? [t('[debug] catch rate ' + D.species[o.species].catchRate, { role: 'label', fill: '#9ab' })] : []), b);
    return c;
  }));
  const skip = el('button', '', 'Skip'); skip.onclick = once(() => { core.leaveNode(run); next(); });
  show(header('A wild Pokémon appears!'), el('div', 'row', ...cards), msg, actionBar(skip));
}

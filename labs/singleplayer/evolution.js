// EVOLUTION (levels rules, mainline style; design choice, not ROM): each pending entry (run.evolutions: uid, from, to, why[]) shows '<mon> is evolving!' (the evolved species is NOT named or shown).
// 'Evolve' applies core.applyEvolution and opens the REVEAL screen (evoreveal.js: crossfade + '<mon> evolved into <new>!'); 'Later' defers the list until it changes.
import { el, t, show, once, failMsg, genderMark, genderOf, tagged, unitName } from './main.js';
import { next, header, bigImg, preload, evoSig } from './flow.js';
import { lk, bigChips, bt } from './levels.js';
import { go } from './main.js';
export default async function evolution(S) {
  const { core, D, run } = S, K = lk(), list = (run.evolutions ?? []).map(e => ({ ...e, from: e.from ?? run.army.find(x => x.uid === e.uid)?.species, why: e.why ?? [] })).filter(e => { const u = run.army.find(x => x.uid === e.uid); return u && D.species[e.from] && D.species[e.to]; });   // robust: an entry without `from` takes the unit's species; entries of missing units / species are dropped
  if (!list.length) { S.evoSeen = evoSig(run); return next(); }   // nothing presentable: mark the list seen so next() does not come back here
  await preload(list.map(e => e.from));
  const msg = el('div'), cards = await Promise.all(list.map(async e => {
    const u = run.army.find(x => x.uid === e.uid), name = u ? unitName(u) : D.species[e.from].name, card = el('div', 'win card ds-static'); card.style.width = 'min(520px,94vw)';
    const b1 = el('button', 'go', 'Evolve');
    b1.onclick = once(() => { try { const from = u.species; core.applyEvolution(run, D, e.uid); S.evoReveal = { uid: e.uid, from, to: u.species }; go('evoreveal'); } catch (x) { failMsg(msg, x); } });
    card.append(t(`${name} is evolving!`, { role: 'title' }), await bigImg(e.from, 64 * S.k), tagged(bt(`Level ${u.level}`), genderMark(genderOf(u))), b1);   // gender sign after the name's level line (the name is inside the sentence)
    return card;
  }));
  const later = el('button', '', 'Later'); later.onclick = once(() => { S.evoSeen = evoSig(run); next(); });
  show(header('Evolution'), bigChips(el('div', 'row', ...cards)), msg, later);
}

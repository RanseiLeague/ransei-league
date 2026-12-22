// REWARD PICK (1 of 3, after every won battle) - engine run.pending.options of kind 'reward'; shared option cards / pickOption also serve the EVENT screen.
import { S, el, t, show, typeBadges, moveRow, once, failMsg, linkChip } from './main.js';
import { monCard, cardWidth } from './moninfo.js';
import { previewUnit } from './levels.js';
import { tw, next, header, bigImg, preload, itemChip, itemName } from './flow.js';
const offerUnit = o => previewUnit(o.species, o.pokemon?.level ?? o.level ?? S.core.recruitLevel(S.run, 'reward'));
const unitOf = (S, uid) => S.run.army.find(u => u.uid === uid);
/** Card body of one reward option (art + text), plain data from the option and the ROM tables. */
export async function optionBody(S, o) {
  const { D, k, book } = S, c = el('div', 'optbody');
  if (o.kind === 'pokemon') return monCard(offerUnit(o), { art: 96, frame: false });   // the shared mon-info card, bare (the option card already frames)
  else if (o.kind === 'item') c.append(t(o.count > 1 ? 'Items' : 'Item', { role: 'title' }), el('div', '', itemChip(o.item, { fill: '#ffd24a' })), el('div', '', t('x' + o.count, { role: 'body' })));
  else if (o.kind === 'link') { const u = unitOf(S, o.unit); c.append(el('div', 'line', t('Link +' + o.gain, { role: 'title' }), linkChip()), await bigImg(u.species, 96), tw(`${D.species[u.species].name} Link ${u.link}, grows by up to ${o.gain}, limited by its pair cap`, { role: 'body' })); }
  else c.append(t('Gold', { role: 'title' }), el('div', '', t('+' + o.gold, { role: 'title', fill: '#ffd24a' })));
  return c;
}
/** Apply option i, then follow the flow (a Pokémon reward continues with its warrior pick). */
export function pickOption(S, i, msg) {
  const { core, D, run, k } = S;
  try { core.pickReward(run, D, i); next(); } catch (e) { failMsg(msg, e); }
}
export default async function reward(S) {
  const { run } = S, k = S.k, opts = run.pending.options, msg = el('div');
  await preload(opts.filter(o => o.kind === 'pokemon').map(o => o.species).concat(opts.filter(o => o.kind === 'link').map(o => unitOf(S, o.unit).species)));
  const cards = await Promise.all(opts.map(async (o, i) => { const c = el('div', 'win card ds-static'); if (o.kind === 'pokemon') c.style.width = cardWidth() + 'px'; c.append(await optionBody(S, o)); const b = el('button', 'go', 'Take'); b.onclick = once(() => pickOption(S, i, msg)); c.append(b); return c; }));
  show(header('Victory! Choose a reward'), el('div', 'row', ...cards), msg);
}

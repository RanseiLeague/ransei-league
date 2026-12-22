// RUN EVENT: LEGENDARY OFFER (core/src/run_events.ts; design choice, not ROM). run.pending = { kind: 'legend', species, level }: a strong Pokémon of a fixed list offers to join (once per run, after Gym 4).
// Take = core takeLegend (it joins like a recruit; a full team continues on the recruit screen), Leave walks on. Neutral descriptive text only; no stat changes.
import { el, t, show, once, failMsg } from './main.js';
import { header, next, preload } from './flow.js';
import { monCard, cardWidth } from './moninfo.js';
import { previewUnit } from './levels.js';
export default async function legend(S) {
  const { core, D, run } = S, p = run.pending, k = S.k, msg = el('div');
  if (p?.kind !== 'legend') return next();
  await preload([p.species]);
  const card = el('div', 'win card ds-static'); card.style.width = cardWidth() + 'px'; card.append(await monCard(previewUnit(p.species, p.level), { art: 96, frame: false }));
  const take = el('button', 'go', 'Take'); take.onclick = once(() => { try { core.takeLegend(run, D); next(); } catch (e) { failMsg(msg, e); } });
  const leave = el('button', '', 'Leave'); leave.onclick = once(() => { core.leaveNode(run); next(); });
  show(header('Legendary Pokémon'), el('div', 'win', t('A legendary Pokémon offers to join you.', { role: 'title' })), el('div', 'row', card), el('div', 'row', take, leave), msg);
}

// EVENT NODE: a text + art card (events.js, first content pass) whose choices are the engine's event options (core openNode 'event': pick-1-of-3).
import { el, t, show, once } from './main.js';
import { header, tw } from './flow.js';
import { eventFor } from './events.js';
import { line } from './lines.js';
import { optionBody, pickOption } from './reward.js';
import { cardWidth } from './moninfo.js';
import { preload } from './flow.js';
export default async function event(S) {
  const { core, run } = S, k = S.k, ev = eventFor(core.currentNode(run)), opts = run.pending.options, msg = el('div');
  await preload(opts.filter(o => o.kind === 'pokemon').map(o => o.species).concat(opts.filter(o => o.kind === 'link').map(o => run.army.find(u => u.uid === o.unit).species)));
  const scene = el('div', 'win scene'), art = el('img', 'ev'); art.src = `${S.DATA}stills/stl_stageobje/${String(ev.art).padStart(3, '0')}.png`; art.alt = line(`event.${ev.id}.title`);
  const evTitle = line(`event.${ev.id}.title`), evText = line(`event.${ev.id}.text`);   // blank wording (lines.json) = no empty block: the art and the option cards say what the event is
  scene.append(art, el('div', '', ...(evTitle ? [t(evTitle, { role: 'title' })] : []), ...(evText ? [el('div', '', t(evText, { role: 'body' }))] : [])));
  const cards = await Promise.all(opts.map(async (o, i) => { const c = el('div', 'win card ds-static'); c.style.minHeight = '230px'; if (S.run.levels && o.kind === 'pokemon') c.style.width = cardWidth() + 'px'; const cl = line(`event.${ev.id}.choice.${o.kind}`); if (cl) c.append(tw(cl, { role: 'body', fill: '#7fe0ff' }, 26)); c.append(await optionBody(S, o));   // the option card names its own reward (Item, Link +N ...), so a blank label is simply left out
    const b = el('button', 'go', 'Choose'); b.onclick = once(() => pickOption(S, i, msg)); c.append(b); return c; }));
  const leave = el('button', '', 'Walk on'); leave.onclick = once(() => { core.leaveNode(run); import('./flow.js').then(f => f.next()); });
  show(header('Event'), scene, el('div', 'row', ...cards), msg, leave);
}

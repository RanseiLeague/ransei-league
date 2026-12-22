// RUN EVENT: ITEM GIFT / STONE FIND (core/src/run_events.ts; design choice, not ROM). run.pending = { kind: 'gift', source: 'item' | 'stone', options: [item keys] }.
// A plain DS panel with neutral descriptive text only (no character lines): the items as chips, one Take button each, Leave walks on. The node keeps the Event icon / label on the map.
import { el, t, show, once, failMsg } from './main.js';
import { header, next, itemChip } from './flow.js';
export default async function gift(S) {
  const { core, run } = S, p = run.pending, msg = el('div');
  if (p?.kind !== 'gift') return next();
  const stone = p.source === 'stone', title = stone ? 'Stone found' : 'Item gift';
  const intro = el('div', 'win', t(stone ? 'You found an evolution stone.' : 'You found some items. Take one.', { role: 'title' }));
  const cards = p.options.map((id, i) => {
    const c = el('div', 'win card ds-static'); c.style.minHeight = '120px'; c.append(t('x1', { role: 'body' }), el('div', '', itemChip(id, { fill: '#ffd24a' })));
    const b = el('button', 'go', 'Take'); b.onclick = once(() => { try { core.pickGift(run, i); next(); } catch (e) { failMsg(msg, e); } }); c.append(b); return c;
  });
  const leave = el('button', '', 'Leave'); leave.onclick = once(() => { core.leaveNode(run); next(); });
  show(header(title), intro, el('div', 'row', ...cards), msg, leave);
}

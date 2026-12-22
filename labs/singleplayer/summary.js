// RUN STARTED: summary of the run state the engine built (army, items, money, first node) + the Debug panel (core runJumpTo, copy state JSON).
import { el, t, go, show, once } from './main.js';
import { meetingLines } from './rival.js';
import { saveTools } from './save.js';
import { itemName, preload } from './flow.js';
import { monCard, tagged } from './moninfo.js';
import { dsInput, dsSelect } from '../shared/dsui/dsField.js';
import { debugOn } from '../shared/debugmode.js';
const stageName = s => s < 8 ? 'Gym ' + (s + 1) : s < 12 ? 'Elite ' + (s - 7) : 'Champion';
const NODE = { trainer: 'Trainer battle', wild: 'Wild Pokémon', shop: 'Shop', event: 'Event', tutor: 'Move Tutor', relearner: 'Move Relearner', gym: 'Gym Leader', elite: 'Elite Four', champion: 'Champion' };
export default async function summary(S) {
  const { core, D, book, app } = S, run = S.run, k = S.k;
  await preload(run.army.map(u => u.species));
  const units = await Promise.all(run.army.map(u => monCard(u, { art: 96 })));
  const items = Object.entries(run.items).map(([id, n]) => `${itemName(id)} x${n}`);
  const node = core.currentNode(run), bits = [`${stageName(run.stage)}, Route ${(run.stage + 1) * 100 + run.node + 1}: ${NODE[node.type] ?? node.type}`, `Gold ${run.money}`, items.length ? 'Items: ' + items.join(', ') : 'Items: none', `Seed ${run.seed}`];
  const sumWin = el('div', 'win', el('div', '', t(run.phase === 'map' ? 'Run started' : 'Run state', { role: 'title' })), ...bits.concat(run.rival ? ['Rival: ' + run.rival.name, ...meetingLines(S)] : []).map(b => el('div', '', t(b, { role: 'body' }))));
  const cont = el('button', 'go', 'Continue to the map'); cont.onclick = once(() => go('map'));
  const side = el('div', 'stack'); side.style.alignItems = 'center'; side.append(sumWin, cont);   // levels: the run info beside the (taller) unit card so the screen fits 1280 x 720
  show(...[el('div', 'row', side, ...units)], ...(debugOn() ? [debugPanel(S, summary)] : []));   // runJumpTo / state JSON / save tools: debug mode only
}
function debugPanel(S, rerender) {
  const { core, D, run, k } = S, d = el('details', 'win dbg'); d.open = true; d.append(el('summary', '', t('Debug (runJumpTo)', { role: 'body' })));
  const num = (v, label) => dsInput({ font: S.small, k, value: v, w: 48, numeric: true, label });
  const gym = dsSelect(Array.from({ length: 13 }, (_, s) => ({ value: s, label: stageName(s) })), run.stage, { font: S.small, k, w: 90 });
  const node = num(run.node + 1, 'Route number'), money = num(run.money, 'Gold');
  const army = dsInput({ font: S.small, k, value: run.army.map(u => `${D.species[u.species].name}, ${u.warlord}, ${u.link}`).join('\n'), w: 280, rows: 6, label: 'One unit per line: species (name or id), warrior id (-1 none), Link' });
  const items = dsInput({ font: S.small, k, value: Object.entries(run.items).map(([i, n]) => `${i}:${n}`).join('\n'), w: 280, rows: 3, label: 'item id:count per line' });
  const lab = (n, c) => el('label', '', t(n, { role: 'body' }), c);
  const jump = el('button', '', 'Jump'), copy = el('button', '', 'Copy state JSON'), out = el('div', '', t('', { role: 'body' })), msg = el('div');
  const say = s => msg.replaceChildren(t(s, { role: 'body', fill: '#ffd24a' }));
  jump.onclick = () => {
    try {
      const parse = l => { const [a, w = '-1', lk] = l.split(',').map(x => x.trim()); const sp = /^\d+$/.test(a) ? +a : D.species.findIndex(s => s.name.toLowerCase() === a.toLowerCase()); if (sp < 0 || !D.species[sp]) throw new Error('unknown species ' + a); return { species: sp, warlord: +w, link: lk === undefined || lk === '' ? undefined : +lk }; };
      const units = army.value.split('\n').filter(l => l.trim()).map(parse), its = Object.fromEntries(items.value.split('\n').filter(l => l.includes(':')).map(l => l.split(':').map(x => +x.trim())));
      S.run = core.runJumpTo(D, S.seed, { gym: +gym.value, node: +node.value - 1, army: units, items: its, money: +money.value }); rerender(S);
    } catch (e) { say(e.message); }
  };
  copy.onclick = async () => { const s = core.serializeRun(S.run); try { await navigator.clipboard.writeText(s); say('State JSON copied (' + s.length + ' chars)'); } catch { const ta = dsInput({ font: S.small, k, value: s, w: 280, rows: 3, label: 'State JSON' }); d.append(ta); ta.select(); say('Clipboard blocked: JSON shown below'); } };
  // runJumpTo builds Link-rules armies (no level units yet): the jump form is not offered in levels runs
  d.append(...(run.levels ? [] : [el('div', 'line', lab('Gym', gym), lab('Route', node), lab('Gold', money)), lab('Team', army), lab('Items', items)]), el('div', 'line', ...(run.levels ? [] : [jump]), copy), ...saveTools(say, k), msg, out);
  return d;
}

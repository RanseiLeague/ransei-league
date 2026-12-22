// ARMY: roster from the run state (up to 6 Pokémon + warriors): Link, grade, held item (core giveItem / takeItem), Link items (core useLinkItem). Back returns to where it was opened.
import { dsSelect } from '../shared/dsui/dsField.js';
import { el, t, go, show, unitName } from './main.js';
import { next, header, bigImg, preload, itemChip, itemName, warriorName } from './flow.js';
import { armyBackTarget } from './movenav.js';
import { monCard, warriorSkillLine, portraitOf, cardWidth } from './moninfo.js';
import { dsConfirm } from '../shared/debugmode.js';
import { infoChip, BK } from './main.js';
import { xpBar } from './levels.js';
import { teachPanel } from './tm.js';
export default async function army(S, arg) {
  const { core, D, run } = S, k = S.k, back = arg?.back ?? 'map', msg = el('div'); S.armyBack = back;
  const act = fn => { try { fn(); } catch (e) { msg.replaceChildren(t(e.message, { role: 'body', fill: '#ffb0a0' })); return; } S.armySel = null; army(S, { back }); };
  // WARRIORS (levels runs): every Pokemon's warrior and every BENCHED warrior has one 'Move Warrior' button. It opens a small panel: 'Assign Warrior' (then click the target Pokemon; a holder swaps) and, for a warrior on a Pokemon, 'Bench Warrior' (disabled with the reason when the bench is full, max 2). Between battles only (core assignWarrior / benchWarrior).
  const sel = S.armySel && core.warriorById(run, S.armySel.wid) ? S.armySel : (S.armySel = null), wname = wid => S.book?.label(wid) ?? D.warlords[wid].name, uname = uid => unitName(run.army.find(x => x.uid === uid));
  const choose = wid => { S.armySel = { wid, mode: 'menu' }; army(S, { back }); };
  const assignTo = async u => {
    const w = core.warriorById(run, sel.wid), cur = core.warriorOfUnit(run, u.uid); if (!w || w.holder === u.uid) { S.armySel = null; return army(S, { back }); }
    if (cur && !await dsConfirm(`Swap ${wname(w.id)} and ${wname(cur.id)}?`)) return;
    act(() => core.assignWarrior(run, w.id, u.uid));
  };
  await preload(run.army.map(u => u.species));
  const holdable = Object.keys(run.items).filter(i => run.items[i] > 0 && D.items[i]?.valid);
  const cards = await Promise.all(run.army.map(async u => {
    const w = u.warlord >= 0 ? D.warlords[u.warlord] : null, lab = s => t(s, { role: 'body', fill: '#9ab' });
    const held = el('div', 'line'); held.append(lab('Item'));
    if (u.item !== undefined) { const tk = el('button', '', 'Take'); tk.onclick = () => act(() => core.takeItem(run, D, u.uid)); held.append(itemChip(u.item), tk); } else held.append(t('none', { role: 'body', fill: '#9ab' }));
    const bottom = [];
    if (run.levels) {   // the warrior row: portrait + ONE 'Move Warrior' button (monCard shows the name / skill / passive lines for the unit)
      const own = core.warriorOfUnit(run, u.uid), row = el('div', 'line');
      if (own) { const mv = el('button', '', 'Move Warrior'); mv.disabled = sel?.wid === own.id; mv.onclick = () => choose(own.id); row.append(portraitOf(own.id, 44, 42, own.rank), mv); }
      else row.append(t('No warrior', { role: 'body', fill: '#9ab' }));
      bottom.push(row);
      if (sel?.mode === 'assign' && sel.wid !== own?.id) { const gh = el('button', 'go', 'Select'); gh.onclick = () => assignTo(u); bottom.push(el('div', 'line', gh)); }
    }
    bottom.push(held);
    if (holdable.length) bottom.push(dsSelect([{ value: '', label: 'Give item...' }, ...holdable.map(i => ({ value: i, label: itemName(+i) + ' x' + run.items[i] }))], '', { font: S.small, k, onChange: v => v && act(() => core.giveItem(run, D, u.uid, +v)) }));
    const evoOpts = core.itemEvolutionOptions ? core.itemEvolutionOptions(run, D, u.uid) : [];   // stone / Link Cable / item evolutions the bag allows now (core run_levels.ts)
    if (evoOpts.length) {
      const via = o => o.kind === 'cable' ? 'Link Cable' : o.item !== undefined ? itemName(o.item) : 'item';
      bottom.push(dsSelect([{ value: '', label: 'Evolve with item...' }, ...evoOpts.map(o => ({ value: o.to, label: `${D.species[o.to]?.name ?? '?'} (${via(o)})` }))], '', { font: S.small, k, onChange: async v => { const o = v !== '' && evoOpts.find(x => x.to === +v); if (!o || !await dsConfirm(`Evolve ${unitName(u)} into ${D.species[o.to].name} using ${via(o)}?`)) return; act(() => core.useEvolutionItem(run, D, u.uid, o.to)); } }));
    }
    return monCard(u, { art: 64, width: cardWidth(innerWidth - 16), top: [xpBar(u, BK())], bottom });   // -16: the page scrollbar (the grid is taller than the window) must not shrink the card
  }));
  const b = el('button', 'go', 'Back'); b.onclick = () => { S.armySel = null; const tg = armyBackTarget(S, back); tg ? go(tg[0], tg[1]) : next(); };
  const bench = run.levels ? core.warriorsFree(run) : [], extra = [];
  if (run.levels) {
    const cn = () => { const x = el('button', '', 'Back'); x.onclick = () => { S.armySel = null; army(S, { back }); }; return x; };
    const bn = bench.map(w => { const c = el('div', 'win card ds-static'); c.style.width = '230px'; const mv = el('button', '', 'Move Warrior'); mv.disabled = sel?.wid === w.id; mv.onclick = () => choose(w.id);
      c.append(portraitOf(w.id, 88, 84, w.rank), warriorSkillLine(w.id, w.rank), mv); return c; });
    extra.push(el('div', 'win', t(`Bench (${bench.length}/${core.BENCH_MAX})`, { role: 'body' })));
    if (bn.length) extra.push(el('div', 'row', ...bn));
    if (sel?.mode === 'menu') {   // the Move Warrior panel
      const w = core.warriorById(run, sel.wid), onMon = w.holder !== null, as = el('button', 'go', 'Assign Warrior'); as.onclick = () => { S.armySel = { wid: w.id, mode: 'assign' }; army(S, { back }); };
      const bh = el('button', '', 'Bench Warrior'), full = !core.benchRoom(run); bh.disabled = full; bh.onclick = () => act(() => core.benchWarrior(run, w.id));
      const rows = [t(wname(w.id), { role: 'title', fill: '#ffd24a' }), el('div', 'line', as)];
      if (onMon) rows.push(el('div', 'line', bh, ...(full ? [t('The bench is full.', { role: 'body', fill: '#ffb0a0' })] : [])));
      extra.push(el('div', 'win stack', ...rows, el('div', 'line', cn())));
    } else if (sel?.mode === 'assign') extra.push(el('div', 'win line', t(`Choose a Pokemon for ${wname(sel.wid)}`, { role: 'body', fill: '#ffd24a' }), cn()));
  }
  const tmp = teachPanel({ act: fn => { S.armySel = null; try { fn(); } catch (e) { msg.replaceChildren(t(e.message, { role: 'body', fill: '#ffb0a0' })); return; } army(S, { back }); }, redraw: () => army(S, { back }), k });   // use a TM / HM here (shared with the Shop, tm.js)
  if (tmp) extra.push(tmp);
  show(header(`Team ${run.army.length}/${core.MAX_ARMY}`, { army: false }), ...extra, el('div', 'row armygrid', ...cards), msg, b);
}

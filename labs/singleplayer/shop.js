// SHOP: buy from core.shopStock (levels runs: always-stocked healing, party evolution items, a rotating item section and 12 rotating TMs / HMs), sell inventory at core.sellPrice (half),
// teach an owned TM / HM (reusable, tm.js: shared with the Team screen; 'Can learn' list from core tmCompat before you buy). ROM item names + Tips. Prices = Item.price x 100.
import { el, show, once, failMsg, genderMark, genderOf } from './main.js';
import { next, header, itemChip, itemName } from './flow.js';
import { tmChip, compatLines, teachPanel } from './tm.js';
import { tmItem } from './levels.js';
import { shopScale, txt, wrapTxt, inkBtn, pmBtn, sw, bw, PAD, GAP, CHIP } from './rowui.js';
// Re-render keeps the page / column scroll, the keyboard focus and the chosen quantities (the shop is rebuilt after every action; it used to jump back to the top).
const QTY = new Map(), MAXQ = 99;
const snapshot = () => ({ y: window.scrollY, cols: [...document.querySelectorAll('.win.list')].map(c => c.scrollTop), app: document.getElementById('app')?.scrollTop ?? 0, focus: document.activeElement?.dataset?.fk ?? null });
const restore = sn => { if (!sn) return; document.querySelectorAll('.win.list').forEach((c, i) => { c.scrollTop = sn.cols[i] ?? 0; }); const a = document.getElementById('app'); if (a) a.scrollTop = sn.app; window.scrollTo(0, sn.y);
  if (sn.focus) { const f = [...document.querySelectorAll('[data-fk]')].find(x => x.dataset.fk === sn.focus && !x.disabled) ?? null; f?.focus({ preventScroll: true }); } };
const SECTIONS = { always: 'Always in stock', evo: 'Evolution items for your team', item: 'Items today', tm: 'TMs and HMs today' };
export default function shop(S) {
  const { core, D, run } = S, msg = el('div');
  const act = once(fn => { const sn = snapshot(); try { fn(); } catch (e) { failMsg(msg, e); return; } shop(S); restore(sn); });
  const qtyOf = s => Math.max(1, Math.min(QTY.get(s.item) ?? 1, Math.min(MAXQ, Math.floor(run.money / s.price) || 1)));
  const setQty = (s, q, fk) => { const sn = snapshot(); QTY.set(s.item, q); shop(S); restore({ ...sn, focus: fk }); };
  const stock = core.shopStock(run, D), own = Object.entries(run.items).filter(([, n]) => n > 0);
  // ONE integer text scale for the whole screen (rowui.js shopScale): the largest whole k whose columns fit the window; names take the rest of the row and ellipsize
  const nameDs = id => (window.__dsFonts.small.width(tmItem(id)?.name ?? itemName(id)) + 2), longest = ids => Math.min(72, Math.max(24, ...ids.map(nameDs)));
  const buyNeed = k => PAD + 5 * GAP + 2 * bw('', k, 28) + sw('99', k) + sw('99999', k) + bw('Buy x99', k) + longest(stock.map(s => s.item)) * k + 2 * CHIP;
  const sellNeed = k => PAD + 3 * GAP + sw('x99', k) + sw('99999', k) + bw('Sell', k) + longest(own.map(([id]) => Number.isNaN(Number(id)) ? id : +id)) * k + CHIP;
  const teachNeed = k => PAD + 3 * GAP + sw('Already knows it', k) + bw('Teach', k) + 70 * k + 2 * CHIP + 12 * k;
  const k = shopScale(kk => Math.max(buyNeed(kk), sellNeed(kk), teachNeed(kk))), kh = k, ki = k, colW = n => Math.min(Math.ceil(n(k)), Math.floor(document.documentElement.clientWidth * 0.96));
  const buy = el('div', 'win list'), sell = el('div', 'win list');
  const buyW = colW(buyNeed), sellW = colW(kk => Math.max(sellNeed(kk), teachNeed(kk))), GAP2 = 14;
  // TILE GRID RULE: when the window has room for two Buy columns AND the Sell column beside them, the Buy rows flow two across (row-major); headings / notes / compat lines span both
  const two = 2 * buyW + GAP2 + sellW + 2 * GAP2 + 60 <= document.documentElement.clientWidth * 0.96 && stock.length > 8;
  buy.style.width = (two ? 2 * buyW + GAP2 : buyW) + 'px'; sell.style.width = sellW + 'px'; if (two) buy.classList.add('cols2');
  buy.append(txt('Buy', { role: 'title' }), el('div', '', wrapTxt(run.levels ? 'TMs and some items change in every shop. + / - picks how many to buy. A TM or HM is reusable: you can own each once.' : 'Stock grows with every Gym beaten.', {})));
  let last = null;
  for (const s of stock) {
    if (s.section && s.section !== last) { last = s.section; buy.append(el('div', '', txt(SECTIONS[s.section], { fill: '#9fd0ff', role: 'heading' }))); }
    const isTm = s.section === 'tm', ownedTm = isTm && run.items[s.item] > 0, q = isTm ? 1 : qtyOf(s), cap = Math.min(MAXQ, Math.floor(run.money / s.price)), fk = String(s.item), total = s.price * q;
    const mk = (label, key, dis, fn, aria) => pmBtn(label, { k, fk: fk + key, disabled: dis, onclick: () => setQty(s, fn(), fk + key) });
    const b = inkBtn(q > 1 ? 'Buy x' + q : 'Buy', { k, fk: fk + ':buy', disabled: ownedTm || run.money < s.price, onclick: () => act(() => core.buyItem(run, D, s.item, q)) });
    const qn = el('span', 'qn', txt(String(q))); qn.style.minWidth = sw('99', k) + 'px';
    const ctl = [mk('-', ':m', q <= 1, () => q - 1, 'Less'), qn, mk('+', ':p', q >= cap, () => q + 1, 'More')];
    const have = run.items[s.item] > 0 ? el('span', '', txt(isTm ? 'Already owned' : 'Owned ' + run.items[s.item], { fill: '#9ab' })) : null;
    const row = el('div', 'ln shrow', s.section === 'tm' ? tmChip(s.item, { k, fit: true }) : itemChip(s.item, { k, fit: true }), ...(have ? [have] : []), ...(isTm ? [] : ctl), el('span', '', txt(String(total), { fill: '#ffd24a' })), b);
    row.onkeydown = e => { if (e.target.tagName === 'INPUT') return; if ((e.key === '+' || e.key === '=') && q < cap) { e.preventDefault(); setQty(s, q + 1, fk + ':p'); } else if ((e.key === '-' || e.key === '_') && q > 1) { e.preventDefault(); setQty(s, q - 1, fk + ':m'); } };
    buy.append(row);
    if (s.section === 'tm') buy.append(compatLines(s.item, ki));   // who on YOUR team can learn it, before you buy
  }
  sell.append(txt('Sell', { role: 'title' }), el('div', '', wrapTxt('Items sell for half their price.', {})));
  if (!own.length) sell.append(el('div', '', wrapTxt('You carry no items.', {})));
  for (const [id, n] of own) { const key = Number.isNaN(Number(id)) ? id : +id, can = typeof key === 'string' || (D.items[id]?.valid && D.items[id].buy > 0), b = inkBtn('Sell', { k, fk: 'sell' + id, disabled: !can, onclick: () => act(() => core.sellItem(run, D, key)) });   // design items keep their string 
    sell.append(el('div', 'ln shrow', itemChip(key, { k, fit: true }), el('span', '', txt('x' + n)), el('span', '', txt(can ? String(core.sellPrice(D, key)) : '-', { fill: '#ffd24a' })), b)); }
  // teach panel (shared with the Team screen, tm.js): the owned TMs / HMs, only the Pokemon that can learn the chosen one are selectable
  const redraw = () => { const sn = snapshot(); shop(S); restore(sn); };
  const teach = teachPanel({ act, redraw, k }); if (teach) teach.style.width = sell.style.width;
  const leave = el('button', 'go', 'Leave shop  >'); leave.onclick = once(() => { QTY.clear(); core.leaveNode(run); next(); });
  show(header('Shop'), el('div', 'row top', buy, sell, ...(teach ? [teach] : [])), msg, leave);
  const onResize = () => { clearTimeout(onResize.t); onResize.t = setTimeout(() => { if (!buy.isConnected) return removeEventListener('resize', onResize); redraw(); }, 200); };   // the scale depends on the window
  removeEventListener('resize', shop.__rs ?? (() => {})); shop.__rs = onResize; addEventListener('resize', onResize);
}

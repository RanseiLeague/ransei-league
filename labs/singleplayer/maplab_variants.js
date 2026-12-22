// Three different compositions of the same map components (mapui.js). Each takes ctx = { run, k, revealAll, say, open } and returns the page element.
import { el } from './main.js';
import { dsArrow } from '../shared/dsui/arrow.js';
import { menuBar, progressionStrip, routesOf, routeSlot, heroTile, header, isForked, stageGraph } from './mapui.js';

/** A: tall progression rail on the LEFT, menu bar on top, hero tile centre, the stage's Routes as a row of slots under it. */
export function variantA(ctx) {
  const rs = routesOf(ctx.run), px = ctx.compact ? 24 : 40;
  return el('div', 'va', header(ctx), menuBar(ctx), el('div', 'cols', progressionStrip(ctx, { compact: true }), el('div', 'center', heroTile(ctx, { art: ctx.art ?? 352 }), (ctx.graph !== false && isForked(ctx.run)) ? stageGraph(ctx) : el('div', 'win routes', ...rs.map(r => routeSlot(ctx, r, { px, label: !ctx.compact }))))));
}
/** B: wide banner hero on top, the Routes as a horizontal trail with arrows, menu as a column on the LEFT, progression rail on the RIGHT. */
export function variantB(ctx) {
  const rs = routesOf(ctx.run), trail = el('div', 'win trail');
  rs.forEach((r, i) => { if (i) trail.append(el('span', 'arrow', dsArrow({ k: 2 }))); trail.append(routeSlot(ctx, r, { px: 32 })); });
  return el('div', 'vb', header(ctx), el('div', 'cols', menuBar(ctx, { vertical: true }), el('div', 'center', heroTile(ctx, { art: 352, wide: true }), trail), progressionStrip(ctx, { compact: true })));
}
/** C: the stage backdrop FILLS the screen (applied by the lab on the page layer), hero art large on the right, Routes as a bottom bar, thin progression rail, menu bar bottom-left. */
export function variantC(ctx) {
  const rs = routesOf(ctx.run), hero = heroTile(ctx, { art: 352, wide: true }); hero.classList.add('full');
  return el('div', 'vc', el('div', 'cols', progressionStrip(ctx, { compact: true }), el('div', 'center', header(ctx), hero)), el('div', 'bar', menuBar(ctx), el('div', 'win routes', ...rs.map(r => routeSlot(ctx, r, { px: 32, label: false })))));
}
export const VARIANTS = { A: variantA, B: variantB, C: variantC };

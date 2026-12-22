// SHOP LAYOUT TEST (browser; debug tool). In the page (after the lab booted):
//   const t = await import('./shoptest.js'); console.log(await t.shopSweep());          // current window size
// then resize the window / pane (800x600, 1024x600, 1080x720, 1280x720, 1600x900, 1920x1080) and run again
// Builds a real levels-run shop (core shopStock: always / item / evolution / 12 TMs + HMs, the longest names stocked first, money for every row, two TMs already owned so the Teach panel shows),
// renders the shop screen and returns __shopAudit() (every glyph canvas 1:1 pixels at a whole scale, inside its row, rows not overlapping) + __dsAudit() + the chosen scale and the visible-row count.
import { S } from './main.js';
import { loadLevelsData } from './levels.js';
export async function shopSweep(seed = 31) {
  await loadLevelsData();
  const s = S, run = s.core.runJumpTo(s.D, seed, { gym: 3, money: 99999 }); run.levels = true; s.run = run;
  let node = run.nodes[run.stage].findIndex(n => n.type === 'shop'); if (node >= 0) run.node = node;
  const tms = s.core.shopStock(run, s.D).filter(x => x.section === 'tm').slice(0, 2); for (const x of tms) run.items[x.item] = 1;
  const m = await import('./main.js'); await m.go('shop'); await new Promise(r => setTimeout(r, 700)); window.__dsAudit(); await new Promise(r => setTimeout(r, 300));
  const col = document.querySelector('.win.list'), rows = [...document.querySelectorAll('.shrow')], cr = col.getBoundingClientRect();
  const visible = rows.filter(r => { const b = r.getBoundingClientRect(); return b.top >= cr.top - 1 && b.bottom <= cr.bottom + 1; }).length;
  return { vw: innerWidth, vh: innerHeight, k: S.k, rowH: rows[0]?.getBoundingClientRect().height, rows: rows.length, visibleRows: visible, colW: Math.round(cr.width), shop: window.__shopAudit(), ds: window.__dsAudit(), scrollW: document.documentElement.scrollWidth };
}

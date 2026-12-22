// OVERFLOW CHECK for the world / area screens (browser side; tools/sp_world_overflow_sweep.mjs drives it, or run it by hand: `(await import('/labs/singleplayer/overflowcheck.js')).scan()`).
// Reports every element inside a side panel / overlay / cleared card whose box reaches outside its parent's box (or the window), and every container whose content is wider/taller than its box (scrollWidth > clientWidth).
// Map-layer pieces (nodes, roads, the figure) are positioned on the picture on purpose and are not scanned; the window-fit of the map itself is sp_fit_sweep.
const ROOTS = '.am .panel, .wm .panel, .overlay, .clearedhost, body > div[style*="z-index:50"]';
const name = e => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).join('.') : '') + (e.dataset?.fact ? `[${e.dataset.fact}]` : '');
export function scan(tol = 1.5) {
  const out = [], vw = innerWidth, vh = innerHeight, seen = new Set();
  for (const root of document.querySelectorAll(ROOTS)) for (const e of [root, ...root.querySelectorAll('*')]) {
    if (e.closest('svg') && e.tagName.toLowerCase() !== 'svg') continue;
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue; const cs = getComputedStyle(e); if (cs.position === 'fixed' || cs.visibility === 'hidden') continue;
    const p = e.parentElement, pr = p.getBoundingClientRect(), why = [];
    if (e !== root && !['absolute'].includes(cs.position) && (r.right > pr.right + tol || r.left < pr.left - tol)) why.push(`outside parent by ${Math.round(Math.max(r.right - pr.right, pr.left - r.left))}px`);
    if (r.right > vw + tol || r.left < -tol || r.bottom > vh + tol && !root.matches('.panel, .overlay') ) why.push('outside the window');
    if (cs.overflowX === 'visible' && e.scrollWidth > e.clientWidth + tol && e.clientWidth > 0 && !e.matches('canvas, img, svg, button')) why.push(`content ${e.scrollWidth} wider than box ${e.clientWidth}`);
    if (why.length) { const key = name(e) + why[0]; if (!seen.has(key)) { seen.add(key); out.push({ el: name(e), parent: name(p), why: why.join('; ') }); } }
  }
  for (const mc of document.querySelectorAll('.am .mapcol, .wm .mapcol')) {   // MAP LAYER: when the initial framing holds every node (data-allfit, mapcam.js) each node / stop / label / figure is fully inside the map column; otherwise the camera starts on the lead and off-screen markers point at the rest
    const m = mc.getBoundingClientRect(); if (mc.dataset.allfit === '0') { const lead = mc.querySelector('.token')?.getBoundingClientRect(); if (lead && (lead.right < m.left || lead.left > m.right || lead.bottom < m.top || lead.top > m.bottom)) out.push({ el: '.token', parent: 'mapcol', why: 'the lead is not in the initial view' }); continue; }
    for (const e of mc.querySelectorAll('.anode, .stop, .token, .plate, .anode .ico, .stop .ico')) { const r = e.getBoundingClientRect(); if (!r.width) continue;
      const pic = mc.querySelector('.mapimg')?.getBoundingClientRect(), edge = pic ? { l: pic.left >= m.left - tol, r: pic.right <= m.right + tol, t: pic.top >= m.top - tol, b: pic.bottom <= m.bottom + tol } : {};   // a node on the picture's own edge cannot be pulled inside by any pan: only an overshoot on a side the picture has room on counts
      if ((r.left < m.left - tol && !edge.l) || (r.right > m.right + tol && !edge.r) || (r.top < m.top - tol && !edge.t) || (r.bottom > m.bottom + tol && !edge.b)) out.push({ el: name(e), parent: 'mapcol', why: `outside the map by ${Math.round(Math.max(m.left - r.left, r.right - m.right, m.top - r.top, r.bottom - m.bottom))}px` }); }
  }
  for (const mc of document.querySelectorAll('.am .mapcol, .wm .mapcol')) {   // COVER + NO OVERLAP: the picture covers the whole map column (no letterbox band), no two Route nodes overlap (when all fit; world stops are pinned to the geography and may touch at cover scale), none under the world button
    const m = mc.getBoundingClientRect(), pic = mc.querySelector('.mapimg')?.getBoundingClientRect(), nodes = [...mc.querySelectorAll('.anode, .stop')].map(e => ({ e, r: e.getBoundingClientRect() })).filter(x => x.r.width);
    if (pic && (pic.left > m.left + tol || pic.top > m.top + tol || pic.right < m.right - tol || pic.bottom < m.bottom - tol)) out.push({ el: '.mapimg', parent: 'mapcol', why: 'the picture does not cover the map view' });
    const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > tol && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tol, back = mc.querySelector('.back')?.getBoundingClientRect();
    if (mc.dataset.allfit !== '0' && !mc.closest('.wm')) nodes.forEach((a, i) => { if (back && hit(a.r, back)) out.push({ el: name(a.e), parent: 'mapcol', why: 'under the world button' }); for (let j = i + 1; j < nodes.length; j++) if (hit(a.r, nodes[j].r)) out.push({ el: name(a.e), parent: name(nodes[j].e), why: 'overlaps another node' }); });
  }
  out.push(...scrollReach(tol));
  return out;
}

/** Scroll reach of overlays (Settings > Controls once bottomed out: a wrapper kept its content height and the window clipped the lower rows with no scroller). Every overlay window must either fit
 *  its content or clip it only through a real scroller (overflow-y auto / scroll with room to scroll), and a settings body scrolled to its end must show its last row inside the window. */
export function scrollReach(tol = 1.5) {
  const out = [];
  for (const ov of document.querySelectorAll('.overlay')) for (const win of ov.querySelectorAll(':scope > .win')) {
    const wr = win.getBoundingClientRect(), vh = innerHeight, cs = getComputedStyle(win);
    if (win.scrollHeight > win.clientHeight + tol && cs.overflowY !== 'visible' && cs.overflowY !== 'auto' && cs.overflowY !== 'scroll') {   // hidden: only fine when the excess is inside a scroller
      const kids = [...win.children].filter(c => c.getBoundingClientRect().bottom > wr.bottom + tol);
      if (kids.length) out.push({ el: 'overlay .win', why: `${kids.length} child(ren) below the window (${kids.map(k => k.className || k.tagName).join(', ')}) with no scroller` });
    }
    for (const sb of win.querySelectorAll('.setbody')) {
      const sc = getComputedStyle(sb); if (sb.scrollHeight <= sb.clientHeight + tol) continue;
      if (sc.overflowY !== 'auto' && sc.overflowY !== 'scroll') { out.push({ el: '.setbody', why: 'taller than its box but overflow-y is ' + sc.overflowY }); continue; }
      const top = sb.scrollTop; sb.scrollTop = sb.scrollHeight; const last = [...sb.children].filter(c => c.getBoundingClientRect().height).pop(), br = sb.getBoundingClientRect(), lr = last?.getBoundingClientRect();
      if (lr && lr.bottom > Math.min(br.bottom, vh) + tol) out.push({ el: '.setbody', why: `last row ends ${Math.round(lr.bottom - Math.min(br.bottom, vh))}px below the visible body at the end of the scroll` });
      sb.scrollTop = top;
    }
  }
  return out;
}

/** Opens every world / area / cleared screen of the real game in turn and scans each: { res: {screen: [violations]}, k }. Only the first violations of a screen are kept. */
export async function sweepScreens() {
    const s = window.__sp, m = await import('./main.js'), fl = await import('./flow.js'), cl = await import('./cleared.js'), wt = ms => new Promise(r => setTimeout(r, ms)), res = {};
    const check = async name => { await wt(700); const v = scan(); if (v.length) res[name] = v; };
    const area = async (name, run) => { s.run = run; s.evoSeen = null; fl.enterArea(run); await m.go('map'); await check(name); };
    for (const ty of ['trainer', 'rival', 'wild', 'shop', 'event', 'camp', 'gamecorner', 'tutor', 'relearner']) {
      const run = s.core.runJumpTo(s.D, 31, {}); let i = -1; for (let st = 0; st < run.nodes.length && i < 0; st++) { i = run.nodes[st].findIndex(n => ty === 'camp' ? n.camp : ty === 'gamecorner' ? n.gc : ty === 'rival' ? n.rival !== undefined : n.type === ty); if (i >= 0) run.stage = st; }
      if (i < 0) continue; run.node = i; await area('area ' + ty, run);
    }
    { const run = s.core.runJumpTo(s.D, 31, { gym: 2 }); run.node = run.nodes[run.stage].length - 1; await area('area boss', run); }
    { const run = s.core.runJumpTo(s.D, 31, { gym: 8 }); await area('league', run); }
    { const run = s.core.runJumpTo(s.D, 31, {}); await area('area settings', run); const lab = b => b.textContent.trim() || b.getAttribute('aria-label') || '', btn = t => [...document.querySelectorAll('button')].find(b => lab(b) === t);
      btn('Settings')?.click(); await wt(300); for (const t of ['Sound', 'Display', 'Gameplay', 'Controls']) { [...document.querySelectorAll('.overlay .tabbar button')].find(b => lab(b) === t)?.click(); await wt(200); const v = scrollReach(); if (v.length) res['settings ' + t] = v; }
      document.querySelectorAll('.overlay').forEach(o => o.remove()); }
    for (const g of [0, 3, 8]) { s.run = s.core.runJumpTo(s.D, 31, { gym: g }); fl.enterArea(s.run); await m.go('world'); await check('world gym ' + g); }
    s.run = s.core.runJumpTo(s.D, 31, { gym: 3 }); cl.showCleared(s, { gymNo: 3 }, () => {}); await check('cleared card'); document.querySelectorAll('body > div[style*="z-index:50"]').forEach(e => e.remove());
    cl.showCleared(s, { league: true, gymNo: 9 }, () => {}); await check('cleared league'); document.querySelectorAll('body > div[style*="z-index:50"]').forEach(e => e.remove());
  return { res, k: window.__sp.k };
}

/** Every area / world screen the frame tool shoots: name -> opens it (the real screens, as sweepScreens). */
export const SCREENS = ['home', 'gym 1', 'gym 2 fork', 'gym 3', 'gym 4', 'gym 5', 'gym 6', 'gym 7', 'gym 8', 'league', 'world home', 'world gym 3', 'world league'];
export async function showScreen(name) {
  const s = window.__sp, m = await import('./main.js'), fl = await import('./flow.js'), wt = ms => new Promise(r => setTimeout(r, ms)), jump = o => s.core.runJumpTo(s.D, 31, o);
  const area = async run => { s.run = run; s.evoSeen = null; fl.enterArea(run); await m.go('map'); await wt(700); }, world = async run => { s.run = run; fl.enterArea(run); await m.go('world'); await wt(700); };
  if (name === 'home') { const run = s.core.newRun(s.D, 31); await area(run); } else if (name === 'league') await area(jump({ gym: 8 })); else if (name.startsWith('gym')) { const g = +name.split(' ')[1] - 1; await area(jump({ gym: g })); }
  else await world(jump({ gym: name === 'world home' ? 0 : name === 'world league' ? 8 : 3 }));
  return scan();
}

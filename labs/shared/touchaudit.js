// TOUCH AUDIT (debug helper, loaded on demand by tools/sp_touch_audit.mjs or by hand: `(await import('/labs/shared/touchaudit.js')).touchAudit()`).
// Measures every interactive element of the CURRENT page in SCREEN CSS px (layout px x the phone scale factor, so what a finger sees), not layout px:
//   - visual size (the element's rect) and EFFECTIVE hit size (probed with elementFromPoint, so the invisible ::after areas of hit.js count),
//   - the nearest neighbouring target's gap (edge to edge, visual rects),
//   - distance to the screen edges (notch / home bar zones are judged by the caller, which knows the device),
//   - hover-only cues (a `:hover` rule without a matching focus / active / tap path cannot be seen from a stylesheet: only the cursor + title are reported),
//   - ROM-font text rows (data-ds-text) and DOM text in screen px.
// Pure DOM read; changes nothing. Returns plain JSON.
const lab = e => (e.getAttribute('aria-label') || e.dataset?.dsText || e.textContent || e.title || e.alt || '').trim().replace(/\s+/g, ' ').slice(0, 40);
const sel = e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
const TAGS = 'i.info,button,a[href],input,select,textarea,summary,[role=button],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[tabindex]:not([tabindex="-1"])';

/** Screen px per layout px (the phone layout viewport is scaled down by the browser). */
export const screenScale = () => { const land = innerWidth >= innerHeight, s = land ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height); return s / innerWidth; };

function targets(root) {
  const set = new Set([...root.querySelectorAll(TAGS)]);
  for (const e of root.querySelectorAll('*')) {                                  // div / canvas / li with a click handler show a pointer cursor
    if (e.tagName === 'HTML' || e.tagName === 'BODY' || e.tagName === 'IFRAME') continue;
    if (getComputedStyle(e).cursor === 'pointer' && !(e.parentElement && getComputedStyle(e.parentElement).cursor === 'pointer')) set.add(e);
  }
  return [...set];
}
const shown = e => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.pointerEvents !== 'none' && +cs.opacity > 0.05; };
/** Effective hit extent: probe outwards from the rect with elementFromPoint; counts the element or a descendant as a hit. */
function hitBox(e, r, probe) {
  const own = n => n === e || e.contains(n), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const ok = (x, y) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && own(document.elementFromPoint(x, y));
  const out = { l: 0, r: 0, t: 0, b: 0 };
  if (!ok(cx, cy)) return null;                                                 // covered at the centre
  const go = (dx, dy, base) => { let d = base; for (; d < base + probe; d += 2) if (!ok(cx + dx * d, cy + dy * d)) break; return Math.max(0, d - base); };
  out.l = go(-1, 0, r.width / 2); out.r = go(1, 0, r.width / 2); out.t = go(0, -1, r.height / 2); out.b = go(0, 1, r.height / 2);
  return out;
}
export function touchAudit({ root = document.body, probe = 40 } = {}) {
  const sc = screenScale(), list = [];
  for (const e of targets(root)) {
    if (!shown(e) || e.closest('#rotate,#__dbg')) continue;
    const r = e.getBoundingClientRect(); if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;   // scrolled out of the viewport
    const hb = hitBox(e, r, probe); if (!hb) continue;                          // covered: not tappable here
    const w = r.width * sc, h = r.height * sc;
    list.push({ el: sel(e), label: lab(e), kind: e.tagName === 'CANVAS' ? 'canvas' : e.tagName.toLowerCase(), x: r.left * sc, y: r.top * sc, w, h, hitW: (r.width + hb.l + hb.r) * sc, hitH: (r.height + hb.t + hb.b) * sc, hover: !!e.title, _r: r });
  }
  // canvas-drawn targets (DS docks) registered by their owners: window.__canvasTargets = [() => [{ label, x, y, w, h, slopX, slopY }]] in layout px
  for (const fn of window.__canvasTargets || []) for (const t of fn()) {
    const hw = t.w + 2 * (t.slopX || 0), hh = t.h + 2 * (t.slopY || 0);
    list.push({ el: 'canvas:' + t.label, label: t.label, kind: 'canvas-art', x: t.x * sc, y: t.y * sc, w: t.w * sc, h: t.h * sc, hitW: hw * sc, hitH: hh * sc, hover: false,
      _r: { left: t.x, top: t.y, right: t.x + t.w, bottom: t.y + t.h, width: t.w, height: t.h } });
  }
  // nearest-neighbour gap between visual rects of targets that are not nested in each other
  for (const a of list) {
    let g = Infinity, who = '';
    for (const b of list) {
      if (a === b) continue; const ar = a._r, br = b._r;
      const dx = Math.max(0, Math.max(ar.left - br.right, br.left - ar.right)), dy = Math.max(0, Math.max(ar.top - br.bottom, br.top - ar.bottom));
      if (dx === 0 && dy === 0) continue;                                       // overlapping or nested: not a gap
      const d = Math.hypot(dx, dy) * sc; if (d < g) { g = d; who = b.label || b.el; }
    }
    a.gap = g === Infinity ? null : g; a.gapTo = who;
    a.edgeL = a.x; a.edgeR = innerWidth * sc - (a.x + a.w); a.edgeT = a.y; a.edgeB = innerHeight * sc - (a.y + a.h);
  }
  for (const a of list) delete a._r;
  // text: ROM-font rows (data-ds-text: line height = cell rows x k) and plain DOM text
  const rows = new Map();
  for (const e of root.querySelectorAll('[data-ds-text]')) {
    if (!shown(e)) continue; const r = e.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) continue;
    const small = e.dataset.dsSmall === '1', k = +e.dataset.dsK || 1, cellRow = (small ? 11 : 14) * k, key = (small ? 'small' : 'regular') + ' k' + k + (e.dataset.dsRole ? ' ' + e.dataset.dsRole : '');
    const v = rows.get(key) || { key, small, k, role: e.dataset.dsRole || '', n: 0, rowPx: cellRow * sc, sample: e.dataset.dsText.slice(0, 24) }; v.n++; rows.set(key, v);
  }
  const dom = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n && dom.length < 40; n = w.nextNode()) {
    const t = n.nodeValue.trim(); if (!t) continue; const e = n.parentElement; if (!e || e.closest('script,style,#__dbg,#rotate') || !shown(e) || e.closest('[data-ds-text]')) continue;
    const cs = getComputedStyle(e); if (/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(cs.color)) continue; dom.push({ text: t.slice(0, 30), fontPx: parseFloat(cs.fontSize) * sc });
  }
  const scrollsX = document.documentElement.scrollWidth > innerWidth + 1, scrollsY = document.documentElement.scrollHeight > innerHeight + 1;
  return { scale: sc, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, k: window.__sp?.k ?? null, scrollsX, scrollsY, targets: list, text: [...rows.values()], domText: dom };
}
window.__touchAudit = touchAudit;

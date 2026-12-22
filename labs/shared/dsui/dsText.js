// Shared ROM-font text for DOM layouts. ds.text(str, opts) returns an element marked data-ds-text that NEVER exceeds its container:
// it measures the ROM font run (font.width, DS px), wraps on word boundaries to the available width (maxWidth, or the parent's content width resolved at layout time
// and re-resolved by a ResizeObserver), aligns each line, and falls back to shrink / clip / ellipsis when a single word is wider than the box. window.__dsAudit() (dsAudit.js) checks the result.
import { ROLES, roleSpec, ladder } from '../typescale.js';
const FONTS = {}, live = new Set(); const pendingAttach = new Set();
export const dsFonts = (font, small) => { FONTS.font = font; FONTS.small = small; if (typeof window !== 'undefined') { window.__dsFonts = { font, small }; window.dispatchEvent(new Event('ds-fonts')); } };   // shared/debuglog.js (a classic script) listens to draw its button / toast in the ROM font
export const fontsReady = () => !!(FONTS.font && FONTS.small);
/** The 'i' of the round info chips, in the ROM small font (dark on the light chip). Falls back to a plain text node only where the ROM fonts were never registered (pages outside the single-player lab). */
export const infoGlyph = () => fontsReady() ? dsText('i', { role: 'chip', fill: '#1c2c66', halo: '#e8eef8', maxLines: 1, nowrap: true }) : document.createTextNode('i');
let ro = null; const watch = (parent, fn) => { if (typeof ResizeObserver === 'undefined') return; ro ||= new ResizeObserver(es => { for (const e of es) e.target.__dsRelayout?.(); }); (parent.__dsKids ||= new Set()).add(fn); parent.__dsRelayout = () => parent.__dsKids.forEach(f => f()); ro.observe(parent); };
const cw = e => { const cs = getComputedStyle(e); return e.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };

/** One line of the ROM font as a canvas, `k` x DS px (natural size, never squeezed). */
function lineCanvas(font, s, fill, halo, k) {
  const c = font.draw(s, fill, halo), o = document.createElement('canvas'); o.width = c.width; o.height = c.height; o.getContext('2d').drawImage(c, 0, 0);
  o.className = 't'; const w = c.width * k, h = c.height * k; o.style.width = w + 'px'; o.style.height = h + 'px'; return o;
}
/** Greedy word wrap of `str` into lines of at most `maxDs` DS px (font.width + 2 outline); a single over-long word stays on its own line (handled by the caller's overflow mode). */
export function wrapRuns(font, str, maxDs, maxLines = Infinity) {
  const lines = []; let cur = '';
  for (const w of String(str).split(/ +/)) { const nx = cur ? cur + ' ' + w : w; if (cur && font.width(nx) + 2 > maxDs) { lines.push(cur); cur = w; } else cur = nx; }
  if (cur || !lines.length) lines.push(cur);
  if (lines.length > maxLines) { const keep = lines.slice(0, maxLines); keep[maxLines - 1] = lines.slice(maxLines - 1).join(' '); return { lines: keep, cut: true }; }
  return { lines, cut: false };
}
const ELL = '…';
/** Fit one line to maxDs by cutting characters (clip) or cutting + an ellipsis. */
function cutTo(font, s, maxDs, ell) { if (font.width(s) + 2 <= maxDs) return s; let a = Array.from(s); while (a.length > 1 && font.width(a.join('') + (ell ? ELL : '')) + 2 > maxDs) a.pop(); return a.join('') + (ell ? ELL : ''); }

/** dsText(str, { role, fill, halo, maxWidth (CSS px; default = the parent's content width at layout), maxLines, align 'center'|'left', nowrap }): the ONE ROM-text element (docs/TEXT_STANDARD.md). `role` is required and
 *  decides font and scale; there is no k / small / overflow option. Adaptation, in this order only: wrap, then step down the role's ladder (whole k, never below the floor), then an ellipsis. Never squeezed.
 *  Callers use txt(str, role) (shared/text.js), which validates the role and refuses size options. */
export function dsText(str, { role = null, fill = '#ffffff', halo = '#303030', maxWidth = null, maxLines = Infinity, align = 'center', nowrap = false } = {}) {
  if (!role || !ROLES[role]) throw new Error(`dsText(): a known role is required (got ${role})`);
  const rungs = ladder(role); let { k, small } = roleSpec(role);
  const d = document.createElement('div'); str = String(str);
  d.dataset.dsText = str.slice(0, 60); d.dataset.dsK = k; d.dataset.dsSmall = small ? 1 : 0; d.dataset.dsRole = role; d.className = 'dstext'; d.style.cssText = `box-sizing:border-box;max-width:100%;min-width:0;${nowrap ? 'flex-shrink:0;' : ''}display:flex;flex-direction:column;align-items:${align === 'left' ? 'flex-start' : 'center'}`;
  const layout = () => {
    const pa = d.isConnected && d.parentElement ? availOf(d) : Infinity, avail = Math.min(maxWidth ?? Infinity, pa);   // wrap at the nominal rung; a word still too wide steps down the ladder; at the floor the line is cut with an ellipsis
    let r = 0; const fontOf = s => s.small ? FONTS.small : FONTS.font, wrapAt = s => nowrap ? [str] : wrapRuns(fontOf(s), str, avail / s.k, maxLines).lines;
    for (; r < rungs.length; r++) { const s = rungs[r]; if (wrapAt(s).every(l => (fontOf(s).width(l) + 2) * s.k <= avail + 0.01)) break; }
    if (r === rungs.length) r = rungs.length - 1;
    const s = rungs[r]; k = s.k; small = s.small; const font = fontOf(s), lines = wrapAt(s).map(l => cutTo(font, l, avail / k, true)); if (lines.join('') !== wrapAt(s).join('')) d.dataset.dsCut = '1'; else delete d.dataset.dsCut;   // data-ds-cut: a line ended with an ellipsis (the layout audit lists these)
    d.dataset.dsK = k; d.dataset.dsSmall = small ? 1 : 0;
    d.replaceChildren(...lines.map(l => lineCanvas(font, l, fill, halo, k))); d.style.width = ''; d.__laid = avail;
  };
  d.__layout = layout;
  layout();   // first pass at the natural / explicit width; refined once attached
  const attach = () => { if (!d.isConnected || d.__watched) return; d.__watched = true; layout(); watch(d.parentElement, () => { if (d.isConnected) layout(); else live.delete(d); }); live.add(d); };
  d.__attach = attach; queueMicrotask(function poll(n = 0) { if (d.isConnected) attach(); else if (n < 100) setTimeout(() => poll(n + 1), 30); });
  return d;
}
/** Width available to `d` inside its parent: the parent's content width, minus its flex-row siblings and gaps (so a text next to an icon gets the remainder). */
function availOf(d) {
  const p = d.parentElement, cs = getComputedStyle(p); let w = cw(p); if (!(w > 0)) return Infinity;
  if (cs.display.includes('flex') && cs.flexDirection.startsWith('row')) {
    const gap = parseFloat(cs.columnGap) || 0, sibs = [...p.children].filter(c => c !== d && getComputedStyle(c).position !== 'absolute');
    w -= sibs.reduce((a, c) => a + c.getBoundingClientRect().width, 0) + gap * sibs.length;
  }
  else if (cs.display.includes('grid') && !/span/.test(getComputedStyle(d).gridColumnEnd)) {   // a grid item: its own column track (never the whole row, or a fixed-width column would not squeeze its text and the text would spill into the next column)
    const tr = cs.gridTemplateColumns.split(' ').map(parseFloat).filter(Number.isFinite), kids = [...p.children].filter(c => getComputedStyle(c).position !== 'absolute'), i = kids.indexOf(d);
    if (tr.length > 1 && i >= 0 && tr[i % tr.length] > 0) w = Math.min(w, tr[i % tr.length]);
  }
  return Math.max(8, Math.floor(w));
}
export const relayoutAll = () => { for (const d of live) d.isConnected ? d.__layout() : live.delete(d); };
export const ds = { text: dsText, fonts: dsFonts };
if (typeof window !== 'undefined') window.ds = ds;

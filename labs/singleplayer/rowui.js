import { roleSpec } from '../shared/typescale.js';
// Row UI rules for the shop / teach screens (design choice, not ROM; the user's screenshot 2026-11-23: microscopic names, tiny +/-, a stretched 'Buy').
//  * text is role body (TEXT STANDARD, M4): one size on every window; the name column takes the remaining width and ellipsizes; everything else keeps its natural width. `k` here is only the FRAME scale of the row buttons (and the width maths).
//  * buttons are DS cell buttons whose labels are centred by their measured glyph box on the frame face (inkBtn -> dsButton ink: true).
//  * rowAudit(root): every glyph canvas must be drawn 1:1 (width:height of the shown box = the canvas pixel ratio), at a whole scale >= 1, inside its row; rows may not overlap.
import { S } from './main.js';
import { txt as roleTxt } from '../shared/text.js';
import { dsButton, buttonWidth } from '../shared/dsui/domButton.js';

const small = () => window.__dsFonts.small;
export const sw = (str, k) => (small().width(String(str)) + 2) * k;                  // CSS px of a small-font text at scale k
export const bw = (label, k, w = null) => ((w ?? buttonWidth(label)) + 2) * k;          // CSS px of a dsButton
export const PM_W = 28;                                                                // DS px width of the '-' / '+' buttons
export const GAP = 8, PAD = 36, CHIP = 24;                                             // row gap, window padding + borders, one 'i' chip + its gap (CSS px)

/** The scale for the shop: largest k in 1..S.k so that `needW(k)` (CSS px of the widest column) fits the window and 3 rows + the column head fit 60vh. */
export function shopScale() { return roleSpec('body').k; }   // TEXT STANDARD (M4): text is role body on every window (never chosen from the window); a column that does not fit re-lays out (the .row wraps, names ellipsize), it does not shrink the text. Kept as the name callers import; also the frame scale of the row buttons
/** Text node(s): one line small ROM text at scale k. */
export const txt = (str, { fill = '#ffffff', role = 'body' } = {}) => roleTxt(String(str), role, { fill, nowrap: true });
/** Wrapping small text (intro / hint lines): wraps at the container width, never squeezed. */
export const wrapTxt = (str, { fill = '#ffffff', align = 'center', role = 'body' } = {}) => roleTxt(String(str), role, { fill, align });
/** DS cell button, label centred on the face by its glyph box. opts: { k, w (DS px), fk, onclick, disabled, cls } */
export function inkBtn(label, { k, w = null, fk, onclick, disabled = false, cls = '' } = {}) {
  const b = dsButton(label, null, { k, w, disabled, ink: true }); b.classList.add('rowbtn', ...cls.split(' ').filter(Boolean)); b.style.flex = 'none';
  if (fk) b.dataset.fk = fk; if (onclick) b.onclick = onclick; return b;
}
/** The '-' / '+' quantity button. */
export const pmBtn = (glyph, opts) => inkBtn(glyph, { ...opts, w: PM_W });

/** Runtime audit (window.__shopAudit). Returns { k, rows, bad }: bad = [{ kind, text, ... }] (empty = clean). */
export function rowAudit(root = document.getElementById('app')) {
  const bad = [], rows = [...root.querySelectorAll('.shrow')], rects = [];
  for (const c of root.querySelectorAll('canvas.t')) {
    const r = c.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const label = c.closest('[data-ds-text]')?.dataset.dsText ?? c.closest('button')?.getAttribute('aria-label') ?? '?', sx = r.width / c.width, sy = r.height / c.height;
    if (Math.abs(sx - sy) > 0.02 * Math.max(sx, sy)) bad.push({ kind: 'stretched (non-square pixels)', text: label, sx: +sx.toFixed(3), sy: +sy.toFixed(3) });
    else if (Math.abs(sx - Math.round(sx)) > 0.02 || sx < 1) bad.push({ kind: 'non-integer / sub-pixel scale', text: label, scale: +sx.toFixed(3) });
  }
  for (const row of rows) {
    const rr = row.getBoundingClientRect(), info = { h: Math.round(rr.height), scales: new Set() };
    for (const c of row.querySelectorAll('.dstext canvas.t')) {
      const r = c.getBoundingClientRect(); if (!r.width) continue; info.scales.add(Math.round(r.width / c.width));
      if (r.left < rr.left - 1 || r.right > rr.right + 1 || r.top < rr.top - 1 || r.bottom > rr.bottom + 1) bad.push({ kind: 'text outside row', text: c.closest('[data-ds-text]')?.dataset.dsText });
    }
    const chipless = [...row.querySelectorAll(':scope > .line.fit > .dstext canvas.t, :scope > .dstext canvas.t')].map(c => Math.round(c.getBoundingClientRect().width / c.width));
    if (new Set(chipless).size > 1) bad.push({ kind: 'mixed text scales in a row', text: [...new Set(chipless)].join(',') });
    for (const b of row.querySelectorAll('button')) {   // label ink centred on the face, measured from the button canvas pixels is btnlabel's audit; here: the button lies inside the row
      const r = b.getBoundingClientRect(); if (r.right > rr.right + 1 || r.left < rr.left - 1 || r.bottom > rr.bottom + 1) bad.push({ kind: 'button outside row', text: b.getAttribute('aria-label') });
    }
    const ink = row.querySelector('.dstext canvas.t'); if (ink && ink.getBoundingClientRect().height < 11) bad.push({ kind: 'text below readable height', text: ink.closest('[data-ds-text]')?.dataset.dsText, h: ink.getBoundingClientRect().height });
    rects.push(rr); info.scales = [...info.scales]; row.__info = info;
  }
  for (let i = 1; i < rects.length; i++) for (let j = 0; j < i; j++) if (rects[i].top < rects[j].bottom - 1 && rects[i].bottom > rects[j].top + 1 && Math.abs(rects[i].left - rects[j].left) < 2) bad.push({ kind: 'rows overlap', text: i + '/' + j });
  return { rows: rows.length, bad };
}
window.__shopAudit = () => rowAudit();

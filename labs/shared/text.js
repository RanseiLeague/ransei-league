// THE TEXT API (docs/TEXT_STANDARD.md): the only way new code draws ROM-font text. `role` is required and names a row of the ONE roles table in shared/typescale.js; there is no
// k / small / scale / size option. Adaptation, in this order only: wrap -> whole-k step down the role's ladder (never below its floor) -> re-layout (the caller) -> ellipsis. Nothing is squeezed.
// The singleplayer helpers (t, ink, tr, bt, ...) are thin wrappers over txt(); there is no legacy entry any more (M6).
import { dsText, fontsReady } from './dsui/dsText.js';
import { dsButton, dsHeroButton } from './dsui/domButton.js';
import { drawText as dsDraw, textWidth } from './dsui/text.js';
import { ROLES, ROLE_NAMES, CELL, OUTLINE, roleSpec, ladder, fit, layoutClass, violations } from './typescale.js';
export { ROLES, ROLE_NAMES, CELL, OUTLINE, roleSpec, ladder, fit, layoutClass, violations };
const FORBIDDEN = ['k', 'small', 'scale', 'size', 'font', 'fontSize', 'overflow'];
/** ROM-font text of a role as a DOM element (data-ds-role set). opts: fill, halo, align, maxWidth (CSS px), maxLines, nowrap. Throws on a missing / unknown role or a forbidden size option. */
export function txt(str, role, opts = {}) {
  if (!role || !ROLES[role]) throw new Error(`txt(): a known role is required (got ${role}); roles: ${ROLE_NAMES.join(', ')}`);
  for (const f of FORBIDDEN) if (f in opts) throw new Error(`txt(): option '${f}' is not allowed; the role '${role}' decides the size (docs/TEXT_STANDARD.md)`);
  return dsText(str, { ...opts, role });
}
/** The only button: `frameK` scales the frame (from the layout, e.g. S.k), the label is ALWAYS role 'button' (fixed by the table, whatever the frame). opts: w (DS px), disabled, on, fill, ink. Every DOM button (txtButton or the legacy dsButton) draws its label at role 'button' (domButton.js). */
export const txtButton = (label, onClick, { frameK = 2, ...o } = {}) => dsButton(label, onClick, { ...o, k: frameK });
/** The hero button ('Battle', 'Enter', 'Choose'): big frame, label still role 'button'. opts: w (DS px), fill. */
export const txtHeroButton = (label, onClick, { frameK = 4, ...o } = {}) => dsHeroButton(label, onClick, { ...o, k: frameK });
/** Choice plates (Settings options, tabs, toggles): ONE row of buttons whose labels are role 'choice' (small font, 22 px) and whose plates are all as wide as the measured LONGEST label + 8 DS px, so no label can overflow
 *  (the 'Bubble only' case). options: [[value, label]]; the one equal to `value` (compared as strings) is latched. opts: frameK (frame scale, default 2), disabled, minW (DS px). Returns an array of <button>. */
export function txtChoice(options, value, onPick, { frameK = 2, minW = 36, ...o } = {}) {
  const df = typeof window !== 'undefined' ? window.__dsFonts : null, fonts = df && { regular: df.font, small: df.small }, k = Math.max(2, frameK | 0), lk = roleSpec('choice').k;
  const w = Math.max(minW, ...options.map(([, l]) => Math.ceil(plateDs(fonts, 'choice', l) * lk / k)));
  return options.map(([v, l]) => dsButton(l, () => onPick(v), { ...o, k, role: 'choice', w, on: value !== undefined && String(v) === String(value) }));
}
/** Text on a map (node plates, stop plates): role `mapLabel` (22 px on the full layout, 11 px compact), ONE line that is never wrapped; the plate that holds it is sized from the label (mapPlateSize). opts: fill, halo. */
export const txtMap = (str, opts = {}) => txt(str, 'mapLabel', { ...opts, nowrap: true });
/** CSS px size { w, h } of the plate that holds a `txtMap` label: the measured label (current layout class) + the plate's padding and border (screens' .plate: padding 1 x 6, border 2). 0 x 0 until the ROM fonts are registered. */
export function mapPlateSize(str, { padX = 6, padY = 1, border = 2 } = {}) {
  const df = typeof window !== 'undefined' ? window.__dsFonts : null; if (!df) return { w: 0, h: 0 };
  const m = measure({ regular: df.font, small: df.small }, 'mapLabel', str); return { w: m.w + 2 * (padX + border), h: m.h + 2 * (padY + border) };
}
// ---- canvas text (M5): ROM text drawn on a DS-sized virtual screen that is scaled to the window ----
/** Glyph scale (device px per ROM glyph px) of `role` on a canvas whose DS layout is drawn at k device px per DS px and shown at `dpr` device px per CSS px.
 *  RULE (recommendation R1 in docs/TEXT_STANDARD.md 1.6, the user decides): the role's CSS size is honoured (roleK x dpr device px, whatever the window) as long as the picture is at least that big;
 *  text is never larger than the picture's own DS scale k (the fixed DS boxes of the original layout cannot hold more): tk = min(round(roleK x dpr), k). */
export function canvasTextScale(role, k, dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1, w, h) { return Math.max(1, Math.min(Math.round(roleSpec(role, w, h).k * dpr), Math.round(k))); }
/** Audit hook: when a page sets `window.__roleDraws = []` (tools/text_audit_m5.mjs), every canvas role text pushes { cv, role, text, tk, k, x0, x1, y0, y1 } (device px in the canvas, ctx translate included). */
function record(ctx, font, role, runs, x, y, k, tk, align) {
  const log = typeof window !== 'undefined' && window.__roleDraws; if (!Array.isArray(log) || log.length > 20000) return;
  const w = textWidth(font, runs) * tk, x0 = x * k + (align === 'c' ? -w / 2 : align === 'r' ? -w : 0), tr = ctx.getTransform?.() ?? { e: 0, f: 0 }, y0 = y * k + (tk < k ? font.h * (k - tk) / 2 : 0);
  log.push({ cv: ctx.canvas, role, text: typeof runs === 'string' ? runs : runs.map(r => r[0]).join(''), tk, k, cell: font.h, x0: x0 + tr.e, x1: x0 + w + tr.e, y0: y0 + tr.f, y1: y0 + font.h * tk + tr.f });
}
export const roleLog = [];   // font / role mismatches seen by drawRole (asserted empty by the tests and the audit)
/** Draw ROM text of a role on a canvas. `font` is the ROM GameFont the caller holds (must be the role's font); (x, y) in layout DS px at scale k; opts: align, fill, halo, box, clip (see dsui/drawText), dpr. */
export function drawRole(ctx, font, role, runs, x, y, k, { dpr, ...o } = {}) {
  if (!ROLES[role]) throw new Error(`drawRole(): a known role is required (got ${role})`);
  for (const f of FORBIDDEN) if (f in o) throw new Error(`drawRole(): option '${f}' is not allowed (docs/TEXT_STANDARD.md)`);
  const want = CELL[roleSpec(role).font]; if (font.h !== want) { const m = `canvas text '${String(typeof runs === 'string' ? runs : runs.map(r => r[0]).join('')).slice(0, 24)}' is role ${role} (font row ${want}) but drawn with a font of row ${font.h}`; roleLog.push(m); if (typeof window !== 'undefined') (window.__roleBad ||= []).push(m); }
  const tk = canvasTextScale(role, k, dpr); record(ctx, font, role, runs, x, y, k, tk, o.align); return dsDraw(ctx, font, runs, x, y, k, { ...o, tk });
}
/** Text on a canvas that is drawn AT the role's own scale (a DOM button's label canvas, CSS-sized 1:1): `k` must be the role's whole scale, else it throws. Positions are in canvas px / k. */
export function drawRoleK(ctx, font, role, runs, x, y, k, o = {}) {
  if (!ROLES[role]) throw new Error(`drawRoleK(): unknown role ${role}`);
  if (k !== roleSpec(role).k) throw new Error(`drawRoleK(): ${role} is scale ${roleSpec(role).k}, got ${k}`);
  record(ctx, font, role, runs, x, y, k, k, o.align); return dsDraw(ctx, font, runs, x, y, k, o);
}
/** Role of a canvas text whose font is only known at run time (wrapper helpers): the regular ROM font is a `title`, the small font is `bodyRole` (default `body`). */
export const fontRole = (font, bodyRole = 'body') => font.h === CELL.regular ? 'title' : bodyRole;
/** DS-px width (at layout scale k) of a runs / string drawn with drawRole: what boxes and plates must use. */
export const roleWidthDs = (font, role, runs, k, dpr) => textWidth(font, runs) * canvasTextScale(role, k, dpr) / k;
// ---- measuring helpers (pure; `font` is a ROM GameFont with width(str) in DS px, or any { width } object) ----
/** DS px width of a string in the font of `role` (no outline). */
export const widthDs = (fonts, role, str, w, h) => fonts[roleSpec(role, w, h).small ? 'small' : 'regular'].width(String(str));
/** CSS px size of one line of `role`: { w, h, k } incl. the outline margin. */
export function measure(fonts, role, str, w, h) { const s = roleSpec(role, w, h); return { w: (widthDs(fonts, role, str, w, h) + OUTLINE) * s.k, h: CELL[s.font] * s.k, k: s.k }; }
/** DS px width of a plate / button sized to its label: label + margin (default 8 DS px, the standard's margin). */
export const plateDs = (fonts, role, str, margin = 8, w, h) => widthDs(fonts, role, str, w, h) + OUTLINE + margin;
/** True when `str` at `role` fits `maxCss` at the floor of its ladder (what a plate / button must guarantee). */
export const fitsAtFloor = (fonts, role, str, maxCss, w, h) => { const f = fit(role, str, maxCss, (small, s) => fonts[small ? 'small' : 'regular'].width(s), w, h); return f.fits; };
/** Number of lines `str` wraps to in `maxCss` at the role's nominal size (rule 1: wrap, with the caller's maxLines). */
export function linesOf(fonts, role, str, maxCss, w, h) {
  const s = roleSpec(role, w, h), f = fonts[s.small ? 'small' : 'regular'], max = maxCss / s.k; let n = 1, cur = '';
  for (const word of String(str).split(/ +/)) { const nx = cur ? cur + ' ' + word : word; if (cur && f.width(nx) + OUTLINE > max) { n++; cur = word; } else cur = nx; }
  return n;
}
export { fontsReady };

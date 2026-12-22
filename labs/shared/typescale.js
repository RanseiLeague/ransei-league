// TYPE SCALE: THE ONE ROLES TABLE of the game's text (design choice, not ROM: the ROM font and its glyph shapes are untouched, only the whole-number scale we draw it at is decided here).
// Long form: docs/TEXT_STANDARD.md. To change a size, edit ONE line of ROLES below; nothing else holds a text size.
//
// Fonts: 'regular' = ROM font, cell 10 x 14 DS px; 'small' = ROM small font, cell 8 x 11 DS px (both + a 1 px outline margin). A role is a (font, whole-number scale k) per layout class:
//   full    = window at least 1000 x 600 CSS px      compact = anything smaller.
// Nothing else changes a role's size: not the window unit S.k, not the content, not the container width. The window unit scales panels, frames, sprites and spacing, never text.
// Adaptation (only fit() / txt(), in this order): wrap -> step down to the next rung of the role's ladder (whole k, never below `floor`) -> re-layout (caller) -> ellipsis. No squeeze.
//   role      full         compact      floor        use
import { dsUnit } from './fitscale.js';
import { UI } from './uiprofile.js';
export const CELL = { regular: 14, small: 11 };                 // DS px row height of the two ROM fonts (cell 10x14 / 8x11)
export const OUTLINE = 2;                                       // outline margin added to the drawn canvas (DS px)
export const LAYOUT = { fullMinW: 1000, fullMinH: 600 };        // layout classes: full at least this big, else compact
// [font, k]. `max` caps the mobile-profile step up (UI.mobile adds one whole step: the phone layout is scaled to about 0.65-0.72; KNOWN DEVIATION from one-size-per-class, user to decide in M6).
export const ROLES = {
  title:    { full: ['regular', 2], compact: ['regular', 2], floor: ['regular', 2], max: 3, use: 'screen / panel / card titles, place and route names' },
  heading:  { full: ['small', 2],   compact: ['small', 2],   floor: ['small', 2],   max: 3, use: 'section headings, accent labels' },
  body:     { full: ['small', 2],   compact: ['small', 2],   floor: ['small', 2],   max: 3, use: 'every line of ordinary text: tables, card lines, panel stat lines, paragraphs, gift / item names' },
  label:    { full: ['small', 2],   compact: ['small', 2],   floor: ['small', 2],   max: 3, use: 'stat names, key / value keys (colour differs, size does not)' },
  button:   { full: ['regular', 2], compact: ['regular', 2], floor: ['small', 2],   max: 3, use: 'the label inside any button except the hero button (the frame may be bigger, the label is not)' },
  heroButton: { full: ['regular', 3], compact: ['regular', 3], floor: ['regular', 2], max: 3, use: 'the label of the hero / main progressing button only (Battle, Enter and the equivalent on other screens; dsHeroButton)' },
  choice:   { full: ['small', 2],   compact: ['small', 2],   floor: ['small', 2],   max: 3, use: 'option / choice rows (Settings, tabs, toggles); plates are sized to the labels' },
  mapLabel: { full: ['small', 2],   compact: ['small', 1],   floor: ['small', 1],   max: 2, use: 'text drawn on a map (node plates, markers)' },
  tip:      { full: ['small', 2],   compact: ['small', 2],   floor: ['small', 2],   max: 3, use: 'Tip bodies' },
  wordmark: { full: ['regular', 6], compact: ['regular', 4], floor: ['regular', 3], max: 6, clamp: 84, use: 'the game name on the title screen only' },   // user decision 2026-12-22 (picked with the title concept)
  chip:     { full: ['small', 1],   compact: ['small', 1],   floor: ['small', 1],   max: 2, use: "the 'i' glyph and badges; never carries words" },
};
export const ROLE_NAMES = Object.keys(ROLES);
export const MIN_GLYPH_CSS = 11, MAX_GLYPH_CSS = 42;           // clamp for the audit: smaller / larger cell rows are violations on any window
const win = (w, h) => [w ?? (typeof innerWidth === 'number' ? innerWidth : 1280), h ?? (typeof innerHeight === 'number' ? innerHeight : 720)];
/** 'full' (window at least 1000 x 600) or 'compact'. */
export const layoutClass = (w, h) => { [w, h] = win(w, h); return w >= LAYOUT.fullMinW && h >= LAYOUT.fullMinH ? 'full' : 'compact'; };
/** The base unit of a window (S.k in labs/singleplayer/main.js: 3 from 1500 x 900, else 2): scales panels and frames, NEVER text. */
export const baseUnit = (w, h) => { [w, h] = win(w, h); return dsUnit(w, h); };   // 1 | 2 | 3
const spec = (role, font, k) => ({ role, font, small: font === 'small', k, h: CELL[font] * k });
/** (font, scale) of a role on a window: { role, font, small, k, h } where h = CSS px of one cell row. */
export function roleSpec(role, w, h) {
  const r = ROLES[role]; if (!r) throw new Error('typescale: unknown role ' + role);
  const [font, k0] = r[layoutClass(w, h)], k = Math.min(r.max, k0 + (UI.mobile ? 1 : 0));
  return spec(role, font, k);
}
/** Rungs a role may use, nominal first: same font from k down to 1 while the row is at least the floor's, then the floor itself. `[{role,font,small,k,h}]`. */
export function ladder(role, w, h) {
  const r = ROLES[role], top = roleSpec(role, w, h), [ff, fk] = r.floor, floorPx = CELL[ff] * fk, out = [top];
  for (let k = top.k - 1; k >= 1; k--) if (CELL[top.font] * k >= floorPx) out.push(spec(role, top.font, k));
  if (!out.some(s => s.font === ff && s.k === fk) && floorPx < top.h) out.push(spec(role, ff, fk));
  return out;
}
/** dsText / t() options for a role: spread into the call, `t(str, ts('body'))`. Legacy helper; new code uses txt(str, role) from shared/text.js. */
export const ts = (role, w, h) => { const s = roleSpec(role, w, h); return { small: s.small, k: s.k, role }; };
/** First rung of the role's ladder at which `widthDs(small, str)` DS px (+ outline) times k fits `maxCss`; the floor rung (fits: false) when none does. `widthDs(small, str)` measures with the ROM font. */
export function fit(role, str, maxCss, widthDs, w, h) {
  const L = ladder(role, w, h);
  for (const s of L) if ((widthDs(s.small, str) + OUTLINE) * s.k <= maxCss) return { ...s, fits: true };
  return { ...L.at(-1), fits: false };
}
/** Audit of one measured element: [] when fine, else reasons. el = { role?, k, small } on a window. */
export function violations(el, w, h) {
  const out = [], cell = CELL[el.small ? 'small' : 'regular'];
  if (!Number.isInteger(el.k) || el.k < 1) out.push('non-integer scale ' + el.k);
  if (cell * el.k < MIN_GLYPH_CSS || cell * el.k > (ROLES[el.role]?.clamp ?? MAX_GLYPH_CSS)) out.push(`out of clamp: ${cell * el.k} px row (${MIN_GLYPH_CSS}-${ROLES[el.role]?.clamp ?? MAX_GLYPH_CSS})`);
  if (el.role) {
    if (!ROLES[el.role]) out.push('unknown role ' + el.role);
    else if (!ladder(el.role, w, h).some(s => s.small === !!el.small && s.k === el.k)) { const s = roleSpec(el.role, w, h); out.push(`role mismatch: ${el.role} is ${s.small ? 'small' : 'regular'} x${s.k}, drawn ${el.small ? 'small' : 'regular'} x${el.k}`); }   // a lower rung of the ladder is a legal fit() step down
  }
  return out;
}
if (typeof window !== 'undefined') window.TypeScale = { CELL, ROLES, roleSpec, ladder, ts, fit, violations, baseUnit, layoutClass };

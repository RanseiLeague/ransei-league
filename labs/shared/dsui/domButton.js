// DS cell button as a DOM <button> for the lab pages: the frame is built from the blank `cmn` button cells 42..45
// (normal / selected = hover + keyboard focus / disabled / selected + pressed; the same cells as the End Turn Yes / No buttons, kit: button.js STATE)
// and the label is the ROM 'font' drawn through drawText. The frame is stretched to any width from the cell's own columns (10 px caps + the repeated centre column), never
// smoothed, at a whole factor k. No letter is ever cropped out of a button image.
import { loadAtlas } from './atlas.js';
import { drawRoleK } from '../text.js';
import { installDomFrame } from './frame.js';
import { faceRect, drawBtnLabel } from '../../skirmish/btnlabel.js';
import { roleSpec } from '../typescale.js';
// TEXT STANDARD (docs/TEXT_STANDARD.md): `k` of a button is the FRAME scale only (at least 2, so the frame is always taller than its label); the LABEL is always the 'button' role (typescale.js ROLES.button), whatever the frame or the window.
const frameScale = k => Math.max(2, k | 0);
const CELL = { normal: 42, hover: 43, disabled: 44, pressed: 45 }, BW = 55, BH = 24, CAP = 10;
let assets = null;
/** Load the atlas + font once (font = the ROM 'font' from loadGameFont). */
export async function initDomButtons(root, font) {
  assets = { cmn: await loadAtlas(root, 'cmn'), font };
  try { installDomFrame(await loadAtlas(root, 'msgwin')); } catch {}   // art audit item 4: the ROM window frame for the host page's `.win` (frame.js); no atlas = the page's old CSS look
}
/** True once initDomButtons has run (callers outside a lab's boot, e.g. the art modal, fall back to a plain button before that). */
export const buttonsReady = () => !!assets;
/** The ROM font a role's label is drawn in: 'choice' = the small font (window.__dsFonts, set by dsFonts()), everything else the regular font. */
export const labelFont = role => (roleSpec(role).small && typeof window !== 'undefined' && window.__dsFonts?.small) || assets.font;
/** Natural width in DS px for a label (never narrower than the 55 px cell). */
/** The label is drawn at the button role's own scale (labelK), the frame at its scale k (min 2): the frame width in DS px of scale k that holds the measured label + pad (pad in DS px at the label's scale). */
const needDs = (font, label, k, pad = 16, role = 'button') => Math.ceil((font.width(label) + pad) * roleSpec(role).k / k);
/** Width in DS px of a frame at scale k that holds the label of the button role (what dsButton enforces). */
export const buttonWidthAt = (label, k) => Math.max(BW, needDs(assets.font, label, Math.max(2, k | 0)));
/** Natural width in DS px (of a frame at the minimum scale 2; dsButton grows it for a bigger frame scale, never shrinks it) for a button label (never narrower than the 55 px cell). */
export const buttonWidth = (label, pad = 16) => Math.max(BW, needDs(assets.font, label, 2, pad));
/** Same for the hero button (role heroButton, x3 label): DS px of a frame at scale 2. */
export const heroButtonWidth = (label, pad = 16) => Math.max(BW, needDs(assets.font, label, 2, pad, 'heroButton'));
function frame(ctx, cmn, i, w, k, flat = false) {   // flat: ignore the cell's origin offset (cell 43 sits at +1,+1) so it lies exactly over cell 42
  const c = cmn.cells[i], [sx, sy, cw, ch, ox, oy] = c, x0 = Math.round((1 + (flat ? 0 : ox)) * k), y0 = Math.round((1 + (flat ? 0 : oy)) * k);
  ctx.imageSmoothingEnabled = false;
  const extra = w - BW;
  ctx.drawImage(cmn.img, sx, sy, CAP, ch, x0, y0, CAP * k, ch * k);                                         // left cap
  ctx.drawImage(cmn.img, sx + cw - CAP, sy, CAP, ch, x0 + (cw - CAP + extra) * k, y0, CAP * k, ch * k);    // right cap
  const mid = cw - 2 * CAP + extra;                                                                           // centre: repeat the middle column of the cell
  for (let x = 0; x < mid; x++) ctx.drawImage(cmn.img, sx + (cw >> 1), sy, 1, ch, x0 + (CAP + x) * k, y0, k, ch * k);
}
/** Label of a button drawn centred on the frame's solid FACE by its measured glyph box (btnlabel.js), at the role's own scale (the canvas is CSS-sized 1:1). Frame and label share the canvas origin. */
const faceLabel = (ctx, font, label, cell, w, k, role, fill) => drawBtnLabel(ctx, font, label, faceRect(assets.cmn, cell, w, BH, (x, cm, ce, px, py, ww, hh, kk) => { x.save(); x.translate(px * kk, py * kk); frame(x, cm, ce, ww, kk); x.restore(); }).map(v => v * k / roleSpec(role).k), roleSpec(role).k, { fill, role, exactK: true });
/** dsButton(label, onClick, { k, w (DS px; default natural), disabled, on (latched: pressed cell + gold label), fill }) -> <button> holding one canvas. */
export function dsButton(label, onClick, { k = 2, role = 'button', w = null, disabled = false, on = false, fill = '#ffffff', ink = false } = {}) {   // k = FRAME scale (min 2); the label is ALWAYS role 'button' (labelK below)   // ink: centre the label by its measured glyph box on the frame's solid FACE (btnlabel.js; '-' / '+' / any label), not by the font's advance box
  label = String(label); k = frameScale(k); const spec = roleSpec(role), labelK = spec.k, lfont = () => labelFont(role), cellH = spec.small ? 11 : 14, b = document.createElement('button'), c = document.createElement('canvas'); w = Math.max(w ?? 0, BW, Math.ceil((lfont().width(label) + 16) * labelK / k));   // sized from the measured label: a caller's w can only widen it (buttons never overflow, docs/TEXT_STANDARD.md)   // role: 'button' (28 px, regular font) or 'choice' (22 px, small font: option plates, tabs, toggles; txtChoice in shared/text.js)
  b.type = 'button'; b.className = 'dsbtn'; b.setAttribute('aria-label', label); Object.assign(b.dataset, { dsRole: role, dsK: labelK, dsSmall: spec.small ? 1 : 0, dsLabelW: Math.round((lfont().width(label) + 2) * labelK), dsFrameK: k });   // read by tools/text_layout_audit.mjs b.dataset.dsClick = '1'; b.toggleAttribute('disabled', disabled);
  b.style.cssText = 'background:none;border:0;padding:0;margin:0;border-radius:0;box-shadow:none;line-height:0;cursor:' + (disabled ? 'default' : 'pointer');
  c.width = (w + 2) * k; c.height = (BH + 2) * k; c.style.cssText = `display:block;image-rendering:pixelated;width:${c.width}px;height:auto;max-width:100%`; c.className = 't';   // height:auto keeps the 1:1 pixel ratio when max-width squeezes it (a fixed height beside a squeezed width was the stretched 'Buy' label)
  let hover = false, down = false;
  const draw = () => {
    const { cmn } = assets, font = lfont(), ctx = c.getContext('2d'); ctx.clearRect(0, 0, c.width, c.height);
    const cell = disabled ? CELL.disabled : on || down ? CELL.pressed : hover ? CELL.hover : CELL.normal; frame(ctx, cmn, cell, w, k);
    const col = on ? '#ffe070' : disabled ? '#a0a0a0' : fill;
    faceLabel(ctx, font, label, cell, w, k, role, on ? '#ffe070' : disabled ? '#a0a0a0' : fill);   // measured glyph box on the face, never a nudge constant (user decision 2026-12-22: both button kinds)
  };
  b.append(c); draw();
  Object.defineProperty(b, 'disabled', { get: () => disabled, set: v => { disabled = !!v; b.toggleAttribute('disabled', disabled); b.style.cursor = disabled ? 'default' : 'pointer'; draw(); } });   // later `b.disabled = x` redraws the cell state
  const set = (h, d) => { hover = h; down = d; draw(); };
  // Hover / pressed visuals only for a MOUSE pointer. A touch tap makes iOS Safari fire emulated mouseover/mousemove first; if those change the page it treats the tap as a hover and never sends click.
  // Touch therefore changes nothing at all on enter/move (pressed look = a CSS filter on pointerdown, undone on up/cancel; never a canvas redraw) and activates on click.
  const mouse = e => e.pointerType === 'mouse';
  b.style.touchAction = 'manipulation';
  b.addEventListener('pointerenter', e => { if (mouse(e)) set(true, down); }); b.addEventListener('pointerleave', e => { if (mouse(e)) set(false, false); });
  b.addEventListener('pointerdown', e => { if (mouse(e)) set(true, true); else b.style.filter = 'brightness(.8)'; });
  const up = e => { if (mouse(e)) set(hover, false); else b.style.filter = ''; };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  b.addEventListener('focus', () => { if (b.matches(':focus-visible')) set(true, down); }); b.addEventListener('blur', () => set(false, false));
  b.addEventListener('click', e => { if (!disabled) onClick?.(e); });
  return b;
}

/** HERO action button (the map's primary 'Battle' / 'Search' / 'Enter' / 'Rest'): the same `cmn` frame layers, drawn big (whole factor k), with idle motion:
 *  a bob, the selected frame (cell 43, yellow) pulsing over the normal one (cell 42), and a shine sweep clipped to the button. Hover = selected frame held, press = cell 45 + a sink.
 *  Every moving part is a CSS animation on a layer; no pixel of any art is edited. `prefers-reduced-motion` stops bob, pulse and shine (rules in the host page: .hero*, see singleplayer/maplab.html). */
export function dsHeroButton(label, onClick, { k = 4, w = 90, fill = '#ffffff' } = {}) {   // k = FRAME scale (min 2); the label is ALWAYS role 'heroButton'
  k = frameScale(k); const labelK = roleSpec('heroButton').k;
  w = Math.max(w, needDs(assets.font, label, k, 16, 'heroButton'));   // never narrower than the measured label
  const { cmn, font } = assets, b = document.createElement('button'), W = (w + 2) * k, H = (BH + 2) * k;
  b.type = 'button'; b.className = 'dsHero'; b.setAttribute('aria-label', label); Object.assign(b.dataset, { dsRole: 'heroButton', dsK: labelK, dsSmall: 0, dsLabelW: Math.round((font.width(label) + 2) * labelK), dsFrameK: k }); b.dataset.dsClick = '1';
  const layer = (cell, cls, flat = false) => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.className = 't ' + cls; c.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;image-rendering:pixelated`; if (!flat) { frame(c.getContext('2d'), cmn, cell, w, k, flat); return c; }
    // glow: bottom edge one DS px higher, top untouched: draw the frame, then drop its second-to-last row and move the last row (the yellow bottom line) up into its place
    const t = document.createElement('canvas'); t.width = W; t.height = H; frame(t.getContext('2d'), cmn, cell, w, k, true);
    const ch = cmn.cells[cell][3], g = c.getContext('2d'), yb = (1 + ch) * k;   // yb = first device row below the cell
    g.drawImage(t, 0, 0, W, yb - 2 * k, 0, 0, W, yb - 2 * k); g.drawImage(t, 0, yb - k, W, k, 0, yb - 2 * k, W, k); return c; };
  const lab = document.createElement('canvas'); lab.width = W; lab.height = H; lab.className = 't hl'; lab.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;image-rendering:pixelated`;
  faceLabel(lab.getContext('2d'), font, label, CELL.normal, w, k, 'heroButton', fill);   // centred by the measured glyph box on the face
  const bob = document.createElement('span'); bob.className = 'hbob'; bob.style.cssText = `display:block;position:relative;width:${W}px;height:${H}px`;
  const clip = document.createElement('span'); clip.style.cssText = `position:absolute;inset:${k}px;overflow:hidden;border-radius:${k * 3}px;pointer-events:none`;
  const shine = document.createElement('span'); shine.className = 'hshine'; clip.append(shine);
  bob.append(layer(CELL.normal, 'hbase'), layer(CELL.hover, 'hglow', true), layer(CELL.pressed, 'hpress'), clip, lab);
  b.style.cssText = 'background:none;border:0;padding:0;margin:0;box-shadow:none;line-height:0;cursor:pointer;display:block;max-width:100%;touch-action:manipulation';
  b.append(bob); b.addEventListener('click', e => onClick?.(e)); return b;
}

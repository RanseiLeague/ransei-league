// ROM-font replacements for NATIVE text controls (FONT RULE: no system-font text on screen).
//  dsInput({ font, k, value, w, rows, ... })  one-line field (rows = 1) or multi-line (rows > 1). A real <input> / <textarea> sits on top, fully transparent, and does the typing, selection keys, IME and paste;
//    the visible text and the caret are drawn with the ROM font on a canvas (the caret blinks unless prefers-reduced-motion). Selection highlight is not drawn (the native selection is transparent). Lines are not wrapped (clipped at the box).
//  dsSelect(options, value, { font, k, w })  a DS cell button showing the current label; a click opens a list of DS buttons (never a native <select>).
// Both return an element with `.value` (get / set), `.onchange`, `.focus()`; dsInput also `.native` (the real control, for key handlers).
import { dsButton, buttonWidth } from './domButton.js';
/** The native control paints its text in the SYSTEM font in two cases `color: transparent` does not cover: the selected text (::selection, e.g. after focus + select-all) and autofill. Both are made fully transparent here, once, by a
 *  document style that exists before any field does; the selection highlight is drawn by us (ROM font canvas, below). Audited by dsAudit ('::selection'). */
if (typeof document !== 'undefined' && !document.getElementById('ds-field-style')) {
  const st = document.createElement('style'); st.id = 'ds-field-style';
  st.textContent = '.dsnative,.dsnative:-webkit-autofill{color:transparent!important;-webkit-text-fill-color:transparent!important;caret-color:transparent!important;background:transparent!important;font-family:inherit}.dsnative::selection{color:transparent!important;-webkit-text-fill-color:transparent!important;background:transparent!important;text-shadow:none!important}.dsnative::-moz-selection{color:transparent!important;background:transparent!important}.dsnative::placeholder{color:transparent!important}';
  document.head.append(st);
}
/** Scroll cue of a list that scrolls: a soft shadow at the edge that still has content (background-attachment local / scroll trick). */
const SCROLL_CUE = 'linear-gradient(#1c2c66 30%,#1c2c6600) 0 0/100% 28px local no-repeat,linear-gradient(#1c2c6600,#1c2c66 70%) 0 100%/100% 28px local no-repeat,radial-gradient(farthest-side at 50% 0,#000a,#0000) 0 0/100% 12px scroll no-repeat,radial-gradient(farthest-side at 50% 100%,#000a,#0000) 0 100%/100% 12px scroll no-repeat #1c2c66';
const BOX = 'position:relative;box-sizing:border-box;background:#10204e;border:2px solid #4a6ab8;border-radius:4px;max-width:100%;overflow:hidden';
export function dsInput({ font, k = 2, value = '', w = 120, rows = 1, numeric = false, label = '', fill = '#ffffff', placeholder = '', onInput = null } = {}) {
  const lh = font.h + 2, pad = 3, W = w * k, H = (rows * lh + pad * 2) * k;
  const box = document.createElement('div'); box.style.cssText = `${BOX};width:${W + 4}px;height:${H + 4}px`; box.dataset.dsClick = '1';
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.className = 't'; cv.style.cssText = `display:block;image-rendering:pixelated;width:${W}px;height:${H}px`;
  const nat = document.createElement(rows > 1 ? 'textarea' : 'input'); if (rows === 1) { nat.type = 'text'; if (numeric) nat.inputMode = 'numeric'; }
  nat.className = 'dsnative'; nat.autocapitalize = 'off'; nat.setAttribute('autocorrect', 'off'); nat.enterKeyHint = rows > 1 ? 'enter' : 'done'; nat.addEventListener('focus', () => setTimeout(() => nat.isConnected && box.scrollIntoView?.({ block: 'center', inline: 'nearest' }), 350));   // MB5: no auto-caps / autocorrect on seeds, the field stays visible above the soft keyboard
   nat.setAttribute('aria-label', label || 'Text field'); nat.spellcheck = false; nat.autocomplete = 'off'; nat.value = String(value);
  nat.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;outline:0;background:transparent;color:transparent;caret-color:transparent;resize:none;opacity:1;overflow:hidden;font-size:16px';   // 16 px: no iOS zoom; text is never visible (transparent)
  const caret = document.createElement('div'); caret.className = 'dscaret'; caret.style.cssText = `position:absolute;width:${k}px;height:${font.h * k}px;background:${fill};pointer-events:none;display:none`;
  const draw = () => {
    const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, W, H); ctx.imageSmoothingEnabled = false; const lines = nat.value.split('\n');
    const a = nat.selectionStart ?? 0, b = nat.selectionEnd ?? 0;   // our own selection highlight (the native one is transparent)
    if (b > a && document.activeElement === nat) { let off = 0; lines.slice(0, rows).forEach((s, i) => { const x0 = Math.max(a, off) - off, x1 = Math.min(b, off + s.length) - off; if (x1 > x0 || (x1 === x0 && a <= off && b > off + s.length)) { ctx.fillStyle = '#3a5ad0'; ctx.fillRect((pad - 1 + font.width(s.slice(0, x0))) * k, (pad + i * lh - 1) * k, Math.max(2, font.width(s.slice(x0, x1))) * k, lh * k); } off += s.length + 1; }); }
    if (placeholder && !nat.value) { const c = font.draw(placeholder, '#7a8ab8', '#303030'); ctx.drawImage(c, (pad - 1) * k, (pad - 1) * k, c.width * k, c.height * k); }   // dim hint while empty (QA F8)
    lines.slice(0, rows).forEach((s, i) => { if (!s) return; const c = font.draw(s, fill, '#303030'); ctx.drawImage(c, (pad - 1) * k, (pad + i * lh - 1) * k, c.width * k, c.height * k); });
    const pos = nat.selectionStart ?? nat.value.length, before = nat.value.slice(0, pos).split('\n'), line = before.length - 1;
    caret.style.left = 2 + (pad + font.width(before[line] ?? '')) * k + 'px'; caret.style.top = 2 + (pad + line * lh) * k + 'px'; caret.style.display = document.activeElement === nat && line < rows ? 'block' : 'none';
  };
  for (const ev of ['input', 'keyup', 'keydown', 'click', 'focus', 'blur', 'select', 'pointerup']) nat.addEventListener(ev, () => requestAnimationFrame(draw));
  nat.addEventListener('change', e => e.stopPropagation());   // the native `change` (blur / Enter after typing) bubbles to `box`, whose `.onchange` is OUR string callback below: it would be called with an Event
  nat.addEventListener('input', () => { onInput?.(nat.value); box.onchange?.(nat.value); });
  box.append(cv, nat, caret); draw();
  Object.defineProperty(box, 'value', { get: () => nat.value, set: v => { nat.value = String(v); draw(); } });
  Object.assign(box, { native: nat, focus: () => nat.focus(), select: () => nat.select(), redraw: draw });
  requestAnimationFrame(draw); return box;
}
/** dsSelect([{ value, label }] or [value, ...], value, { font, k, w, onChange }): a DS button; the list opens as DS buttons over the page (Esc / outside click closes). */
export function dsSelect(options, value, { font, k = 2, w = null, onChange = null } = {}) {
  const opts = options.map(o => (typeof o === 'object' ? o : { value: o, label: String(o) })), W = Math.max(w ?? 0, ...opts.map(o => buttonWidth(o.label)));   // the widest option's measured label is the minimum: the button keeps one width for every value
  const wrap = document.createElement('span'); wrap.style.cssText = 'display:inline-block'; let cur = value;
  const label = () => (opts.find(o => String(o.value) === String(cur)) ?? opts[0])?.label ?? '';
  const build = () => { const b = dsButton(label(), () => openList(b), { k, w: W }); wrap.replaceChildren(b); return b; };
  const set = (v, fire) => { cur = v; build(); if (fire) { onChange?.(v); wrap.onchange?.(v); } };
  function openList(anchor) {
    const ov = document.createElement('div'); ov.style.cssText = 'position:fixed;inset:0;z-index:80;background:#0006'; ov.dataset.dsSkip = '1';
    const r = anchor.getBoundingClientRect(), list = document.createElement('div'); list.className = 'win'; list.style.cssText = `position:fixed;left:${Math.max(4, Math.min(innerWidth - 300, r.left))}px;top:${Math.min(innerHeight - 120, r.bottom + 4)}px;max-height:${innerHeight - 16}px;box-sizing:border-box;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:3px;background:${SCROLL_CUE};border:3px solid #e8eef8;padding:6px;border-radius:6px`;
    const close = () => { ov.remove(); document.removeEventListener('keydown', esc, true); }, esc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    for (const o of opts) list.append(dsButton(o.label, () => { close(); set(o.value, true); }, { k, w: W, on: String(o.value) === String(cur) }));
    ov.onpointerdown = e => { if (e.target === ov) close(); }; document.addEventListener('keydown', esc, true); ov.append(list); document.body.append(ov);
    list.style.top = Math.max(8, Math.min(r.bottom + 4, innerHeight - 8 - list.offsetHeight)) + 'px';   // the whole list stays on the screen (it used to be cut at the bottom edge and scrolled without a cue)
  }
  build();
  Object.defineProperty(wrap, 'value', { get: () => cur, set: v => set(v, false) });
  return wrap;
}

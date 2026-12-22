// ROM-font building blocks for lab modals (FONT RULE). A modal that runs on a page which has not booted the dsui kit (Skirmish, Team Draft)
// calls `await ensureDsUi(root)` once: it loads the two ROM fonts + the `cmn` button atlas (idempotent; the same registration the single-player lab does at boot).
// Every helper falls back to a plain element marked data-ds-font-ok ONLY when the ROM font data is missing (older builds), so the audit reports real problems and not the fallback.
import { loadGameFont } from '../../../fx/gamefont.js';
import { dsFonts, fontsReady, dsText } from './dsText.js';
import { initDomButtons, buttonsReady, dsButton } from './domButton.js';
import { txtButton, txt as txtRole } from '../text.js';
import { dsInput, dsSelect } from './dsField.js';
const FB = 'plain system text: the ROM font data is not in this build';
let pending = null;
/** Load fonts + button atlas once. Resolves true when the ROM font UI is usable. */
export function ensureDsUi(root) {
  if (fontsReady() && buttonsReady()) return Promise.resolve(true);
  return pending ||= (async () => {
    try {
      const [font, small] = await Promise.all([loadGameFont(root, 'font'), loadGameFont(root, 'small')]);
      if (!font || !small) return false;
      if (!fontsReady()) dsFonts(font, small);
      if (!buttonsReady()) await initDomButtons(root, font);
      return true;
    } catch { return false; }
  })().finally(() => { pending = null; });
}
export const romReady = () => fontsReady() && buttonsReady();
/** ROM-font text (type-scale role or explicit small / k). Plain marked span if the font is missing. */
export function txt(str, { overflow, role = 'body', ...o } = {}) {   // `overflow` is accepted for old callers and ignored: txt() wraps within maxLines, steps down, then ellipsises
  if (fontsReady()) return txtRole(String(str), role, { align: 'left', maxLines: 1, ...o });
  const s = document.createElement('span'); s.textContent = String(str); s.dataset.dsFontOk = FB; return s;
}
/** DS cell button. */
export function btn(label, onClick, o = {}) {
  if (buttonsReady()) return txtButton(label, onClick, { frameK: 2, ...o });
  const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-label', label); b.dataset.dsFontOk = FB; b.onclick = onClick; return b;
}
/** One-line ROM-font text field; `onInput(value)`. */
export function field(o) {
  if (fontsReady()) return dsInput({ font: window.__dsFonts.font, k: 2, ...o });
  const i = document.createElement('input'); i.type = 'search'; i.placeholder = o.placeholder || ''; i.setAttribute('aria-label', o.label || 'Search'); i.dataset.dsFontOk = FB; i.oninput = () => o.onInput?.(i.value); return i;
}
/** Select as a DS button + list; `onChange(value)`. */
export function select(options, value, o = {}) {
  if (fontsReady() && buttonsReady()) return dsSelect(options, value, { font: window.__dsFonts.font, k: 2, ...o });
  const s = document.createElement('select'); s.dataset.dsFontOk = FB; for (const x of options) s.add(new Option(x.label, x.value)); s.value = value; s.onchange = () => o.onChange?.(s.value); return s;
}
/** A clickable row (role=button, keyboard focusable) holding ROM-font text children; no title tooltip. */
export function rowButton(children, { cls = '', onClick, disabled = false, onFocus } = {}) {
  const d = document.createElement('div'); d.className = cls; d.setAttribute('role', 'option'); d.dataset.dsClick = '1'; d.tabIndex = disabled ? -1 : 0; if (disabled) d.setAttribute('aria-disabled', 'true');
  d.append(...children);
  if (!disabled) { d.addEventListener('click', onClick); d.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(e); } }); }
  if (onFocus) { d.addEventListener('mouseenter', onFocus); d.addEventListener('focus', onFocus); }
  return d;
}

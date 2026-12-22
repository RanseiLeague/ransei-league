// Click-to-enlarge for key art (Dex species and warriors; any lab can use it). The player's own local ROM art, nothing committed.
// The modal shows a REAL <img src=url> at an integer scale of its native size (image-rendering: pixelated, no smoothing), so right click -> Save / Copy image gives the native file;
// (no download button: user decision 2026-12-05, right click -> Save / Open image in new tab is enough). Close: button, click outside, Esc. Focus is trapped and returned to the opener.
// Usage: enlargeable(element, { url, name, dex? })  or  openArtModal({ url, name, dex?, opener? }).
import { dsButton, buttonsReady } from './dsui/domButton.js';
import { txtButton } from './text.js';
let open = null;
const STYLE = `.artmodal{position:fixed;inset:0;z-index:100000;background:rgba(5,8,20,.88);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box}
.artmodal .box{display:flex;flex-direction:column;align-items:center;gap:10px;max-width:100%;max-height:100%}
.artmodal img{display:block;image-rendering:pixelated;image-rendering:crisp-edges;background:#0c1840;border:2px solid #4a6ab8;border-radius:4px;max-width:none}
.artmodal .bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center;font:inherit;color:#dfe7ff}
.artmodal button.dsbtn{min-height:0;min-width:0;padding:0;border:0;background:none}
.artmodal button.dsbtn:focus-visible{outline:none}
.artmodal button{min-height:48px;min-width:48px;padding:0 18px;display:inline-flex;align-items:center;justify-content:center;border:2px solid #4a6ab8;border-radius:8px;background:#1f3070;color:#fff;font:inherit;text-decoration:none;cursor:pointer}
.artmodal button:focus-visible{outline:3px solid #ffd34a;outline-offset:2px}
[data-enlarge]{cursor:zoom-in}[data-enlarge]:focus-visible{outline:3px solid #ffd34a;outline-offset:2px}`;
export function openArtModal({ url, name, dex = null, opener = document.activeElement }) {
  closeArtModal(true);
  if (!document.getElementById('artmodal-css')) { const st = document.createElement('style'); st.id = 'artmodal-css'; st.textContent = STYLE; document.head.append(st); }
  const ov = document.createElement('div'); ov.className = 'artmodal'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', name + ' art');
  const box = document.createElement('div'); box.className = 'box';
  const img = document.createElement('img'); img.alt = name; img.src = url; img.draggable = false;
  const bar = document.createElement('div'); bar.className = 'bar';
  // FONT RULE: the ROM-font DS button, the same dsButton as the Dex Back / Close button. Plain text button only if the lab has not loaded the ROM font + button atlas.
  let close; if (buttonsReady() && window.__dsFonts?.font) { close = txtButton('Close', () => closeArtModal(), { frameK: innerWidth >= 1500 ? 3 : 2 }); }
  else { close = document.createElement('button'); close.type = 'button'; close.textContent = 'Close'; close.setAttribute('aria-label', 'Close'); close.dataset.dsFontOk = 'art modal Close before the ROM font / button atlas loaded'; close.onclick = () => closeArtModal(); }
  bar.append(close); box.append(img, bar); ov.append(box); document.body.append(ov);
  const fit = () => {   // integer scale of the native size that fits the viewport (crisp); smaller than 1x: exact fit
    const nw = img.naturalWidth || 128, nh = img.naturalHeight || 128, aw = innerWidth - 32, ah = innerHeight - 32 - 70, f = Math.min(aw / nw, ah / nh), k = f >= 1 ? Math.floor(f) : f;
    img.style.width = Math.round(nw * k) + 'px'; img.style.height = Math.round(nh * k) + 'px'; img.style.imageRendering = k >= 1 ? 'pixelated' : 'auto';
  };
  img.onload = fit; fit(); addEventListener('resize', fit);
  const focusables = () => [close];
  const key = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeArtModal(); }
    else if (e.key === 'Tab') { const f = focusables(), i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
  };
  document.addEventListener('keydown', key, true);
  ov.addEventListener('click', e => { if (!box.contains(e.target) || e.target === box) closeArtModal(); });   // outside the picture / buttons
  open = { ov, key, fit, opener }; close.focus();
}
export function closeArtModal(quiet) {
  if (!open) return; const { ov, key, fit, opener } = open; open = null;
  document.removeEventListener('keydown', key, true); removeEventListener('resize', fit); ov.remove();
  if (!quiet) { try { opener?.focus?.(); } catch { /* gone */ } }
}
/** Make `el` open the art modal on click / Enter / Space (role=button, focusable, zoom cursor). */
export function enlargeable(el, { url, name, dex = null }) {
  if (!url) return el;
  el.dataset.enlarge = '1'; el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-label', `Enlarge the art of ${name}`);
  const go = () => openArtModal({ url, name, dex, opener: el });
  el.addEventListener('click', go); el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  return el;
}

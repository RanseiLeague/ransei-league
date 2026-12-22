// MAP CAMERA (design choice, not ROM). The DOM half of the pinned-picture camera (the maths are the pure arealayout.js view functions): a view window onto the picture used by the area
// screens and the world screen. Pan = mouse drag / one finger / arrow keys; zoom = wheel, trackpad pinch, two fingers, + / - keys, the zoom buttons; reset button / 0 / double-click = back to the initial framing; the warrior walking is followed.
// A click / tap (moved less than the slop) is NOT a pan, so node selection is never fought; the slop is 4 px for a mouse and 10 px for touch / pen (the long-press rule of labs/shared/longpress.js). Nodes off the view get an edge marker (tap = glide there).
// The view the player changed survives the screen being rebuilt (selecting a Route redraws) and a resize: `saved` keeps zoom ratio + centre per key; an untouched view is re-framed.
import { el } from './main.js';
import { coverScale, clampView, panView, zoomAt, centreOn, followView, offscreen, initialView, viewState, viewFromState, toScreen, ZOOM_MAX } from './arealayout.js';
import { reduced } from './motion.js';
import { LAYERS } from './maplayers.js';
import { Tip } from '../skirmish/tip.js';
import { longPress } from '../shared/longpress.js';
/** The game's own Tip instead of a native title tooltip (system font): mouse hover, keyboard focus and touch long-press; aria-label stays for assistive tech. */
export const gameTip = (b, text) => { if (!text) return; b.onpointerenter = e => { if (e.pointerType === 'mouse') Tip.note(b, text); }; b.onpointerleave = () => Tip.leave(); b.addEventListener('focus', () => Tip.note(b, text)); b.addEventListener('blur', () => Tip.leave()); longPress(b, () => Tip.note(b, text, { pin: true })); };

const saved = new Map();
const CSS = `
.mapcol{overflow:clip;touch-action:none;user-select:none;-webkit-user-select:none;outline:none}.mapcol.panning{cursor:grabbing}.mapcol:focus-visible{box-shadow:inset 0 0 0 3px #fff}
.camui{position:absolute;right:10px;bottom:10px;display:flex;flex-direction:column;gap:8px;z-index:${LAYERS.camui}}
.camui button,.cammark{display:flex;align-items:center;justify-content:center;border:3px solid #1a2040;border-radius:8px;background:#1c2c66e8;color:#fff;padding:0;cursor:pointer;min-width:max(44px,var(--hit,0px));min-height:max(44px,var(--hit,0px))}
.camui button:disabled{opacity:.4;cursor:default}.camui button:active:not(:disabled),.cammark:active{transform:translateY(2px)}.camui button:focus-visible,.cammark:focus-visible{outline:3px solid #fff;outline-offset:2px}
.cammarks{position:absolute;inset:0;pointer-events:none;z-index:${LAYERS.edge}}.cammark{position:absolute;transform:translate(-50%,-50%);pointer-events:auto;border-radius:50%;border-color:var(--mc,#8fb0ff);width:max(44px,var(--hit,0px));height:max(44px,var(--hit,0px));box-shadow:0 0 8px #0009}
.cammark svg{display:block;pointer-events:none}
`;
const css = () => { if (!document.getElementById('camcss')) { const s = el('style'); s.id = 'camcss'; s.textContent = CSS; document.head.append(s); } };
const SLOP = { mouse: 4, touch: 10, pen: 10 }, KEYPAN = 80, ZSTEP = 1.25;
const arrow = (ux, uy) => { const a = Math.atan2(uy, ux) * 180 / Math.PI; return `<svg viewBox="-10 -10 20 20" width="20" height="20" style="transform:rotate(${a}deg)"><path d="M-6 -7 L8 0 L-6 7 L-3 0 Z" fill="currentColor"/></svg>`; };

/** @param {{ mapcol: HTMLElement, key: string, pic: [number, number], onChange: () => void }} o */
export function mapCamera({ mapcol, key, pic: [PW, PH], onChange }) {
  css(); mapcol.classList.add('mapcol'); mapcol.tabIndex = 0; mapcol.dataset.dsClick = '1';   // keyboard / drag / wheel camera: interactive, so its focus ring is not a hover-only affordance
   mapcol.setAttribute('aria-label', 'Map. Arrow keys pan, plus and minus zoom, 0 resets the view.');
  const cam = { view: { s: 1, ox: 0, oy: 0 }, w: 0, h: 0, init: null, all: true, items: [], PW, PH };
  const ui = el('div', 'camui'), marks = el('div', 'cammarks'); mapcol.append(marks, ui);
  const btn = (label, aria, fn) => { const b = el('button', '', label); b.type = 'button'; b.setAttribute('aria-label', aria); gameTip(b, aria); b.onclick = e => { e.stopPropagation(); fn(); mapcol.focus({ preventScroll: true }); }; return b; };
  const bIn = btn('+', 'Zoom in', () => cam.zoomBy(ZSTEP)), bOut = btn('-', 'Zoom out', () => cam.zoomBy(1 / ZSTEP)), bHome = btn('', 'Reset the view', () => cam.recentre()); bHome.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5"/></svg>';
  ui.append(bIn, bOut, bHome); ui.dataset.cam = '1';
  const cover = () => coverScale(cam.w, cam.h, PW, PH), save = () => saved.set(key, viewState(cam.view, cam.w, cam.h, PW, PH));
  const refresh = () => {
    const c = cover(), s = cam.view.s; bIn.disabled = s >= c * ZOOM_MAX - 1e-6; bOut.disabled = s <= c + 1e-6; bHome.disabled = false;
    marks.replaceChildren(...offscreen(cam.view, cam.items, cam.w, cam.h, 28).map(m => { const it = cam.items.find(i => i.id === m.id), b = el('button', 'cammark'); b.type = 'button'; b.style.cssText = `left:${m.x}px;top:${m.y}px;--mc:${it.color ?? '#8fb0ff'}`; b.innerHTML = arrow(m.ux, m.uy);
      b.setAttribute('aria-label', `${it.label ?? 'Place'}: off the view, tap to go there`); gameTip(b, it.label ?? ''); b.onclick = e => { e.stopPropagation(); cam.glide(centreOn(cam.view, it.pt, cam.w, cam.h, PW, PH)); }; return b; }));
  };
  const set = v => { cam.view = clampView(v, cam.w, cam.h, PW, PH); save(); onChange(); refresh(); };
  let anim = 0;
  cam.set = v => { cancelAnimationFrame(anim); set(v); };
  /** Glide to a view (reduce motion: instant). */
  cam.glide = v => { v = clampView(v, cam.w, cam.h, PW, PH); if (reduced()) return cam.set(v); const a = cam.view, t0 = performance.now(), D = 220; cancelAnimationFrame(anim);
    const step = now => { const t = Math.min(1, (now - t0) / D), e = t * (2 - t); set({ s: a.s + (v.s - a.s) * e, ox: a.ox + (v.ox - a.ox) * e, oy: a.oy + (v.oy - a.oy) * e }); if (t < 1) anim = requestAnimationFrame(step); }; anim = requestAnimationFrame(step); };
  /** (Re)frame for a measured size: the saved view of this key when there is one, else the initial framing. `items` = [{ id, pt (picture px), label, color }] for the off-screen markers. */
  cam.frame = ({ w, h, pts, reach, focus, near, items }) => {
    cam.w = w; cam.h = h; cam.items = items; const f = initialView({ pts, reach, w, h, picW: PW, picH: PH, focus, near }); cam.init = f.view; cam.all = f.all; mapcol.dataset.allfit = f.all ? '1' : '0';
    const st = saved.get(key); cam.view = st ? viewFromState(st, w, h, PW, PH) : f.view; refresh();   // only a view the player (or the follow) changed is saved: a resize re-frames an untouched view return cam.view;
  };
  cam.recentre = () => { saved.delete(key); cam.glide(cam.init); };
  cam.zoomBy = (f, px = cam.w / 2, py = cam.h / 2) => cam.set(zoomAt(cam.view, cam.view.s * f, px, py, cam.w, cam.h, PW, PH));
  cam.follow = pt => { const v = followView(cam.view, pt, cam.w, cam.h, PW, PH, 90); if (v !== cam.view) cam.set(v); else refresh(); };
  /** Make sure picture point `pt` is on screen (keyboard focus on a node off the view). */
  cam.reveal = pt => { const [x, y] = toScreen(cam.view, pt); if (x < 40 || y < 40 || x > cam.w - 40 || y > cam.h - 40) cam.glide(centreOn(cam.view, pt, cam.w, cam.h, PW, PH)); };

  // ---- pointer: drag pans (past the slop), a still click / tap is the node's own; two fingers pinch ----
  const ptrs = new Map(); let drag = null, pinch = null, suppress = false;
  const local = e => { const r = mapcol.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const onUi = e => e.target.closest?.('.camui, .cammark, .back');
  mapcol.addEventListener('pointerdown', e => {
    if (e.button > 0 || onUi(e)) return; suppress = false; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType || 'mouse' });
    if (ptrs.size === 1) drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, moved: false };
    else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: cam.view.s }; drag = null; suppress = true; }
  });
  mapcol.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return; p.x = e.clientX; p.y = e.clientY;
    if (pinch && ptrs.size >= 2) { const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, r = mapcol.getBoundingClientRect(); cam.set(zoomAt(cam.view, pinch.s * d / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, cam.w, cam.h, PW, PH)); return; }
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.moved) { if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) <= (SLOP[p.type] ?? 10)) return; drag.moved = true; suppress = true; try { mapcol.setPointerCapture(e.pointerId); } catch {} mapcol.classList.add('panning'); }
    cam.set(panView(cam.view, e.clientX - drag.lx, e.clientY - drag.ly, cam.w, cam.h, PW, PH)); drag.lx = e.clientX; drag.ly = e.clientY;
  });
  const up = e => { ptrs.delete(e.pointerId); if (drag?.id === e.pointerId) drag = null; if (ptrs.size < 2) pinch = null; if (!ptrs.size) mapcol.classList.remove('panning'); };
  mapcol.addEventListener('pointerup', up); mapcol.addEventListener('pointercancel', up);
  mapcol.addEventListener('click', e => { if (suppress) { e.stopPropagation(); e.preventDefault(); suppress = false; } }, true);   // the click that ends a drag / pinch selects nothing
  mapcol.addEventListener('dblclick', e => { if (!e.target.closest('button')) cam.recentre(); });
  mapcol.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = local(e), d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY; cam.zoomBy(Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0018)), x, y); }, { passive: false });
  mapcol.addEventListener('scroll', () => { mapcol.scrollLeft = 0; mapcol.scrollTop = 0; });
  mapcol.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; const onMap = e.target === mapcol;
    if (e.key === '+' || e.key === '=') cam.zoomBy(ZSTEP); else if (e.key === '-' || e.key === '_') cam.zoomBy(1 / ZSTEP); else if (e.key === '0' || e.key === 'Home') cam.recentre();
    else if (onMap && { ArrowLeft: 1, ArrowRight: 1, ArrowUp: 1, ArrowDown: 1 }[e.key]) cam.set(panView(cam.view, { ArrowLeft: KEYPAN, ArrowRight: -KEYPAN }[e.key] ?? 0, { ArrowUp: KEYPAN, ArrowDown: -KEYPAN }[e.key] ?? 0, cam.w, cam.h, PW, PH)); else return;
    e.preventDefault(); e.stopPropagation();
  });
  return cam;
}

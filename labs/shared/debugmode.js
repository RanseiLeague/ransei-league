// ONE shared debug switch for every lab page (Skirmish, single-player, title). Default OFF; the flag lives in localStorage ('conquest.debug' = '1'), safe when storage is
// unavailable (then it is a per-page session flag). `?debug=1` in the URL also turns it on for that load (developer shortcut, never persisted).
// Toggle: the Konami code (Up Up Down Down Left Right Left Right B A) on any page -> a DS confirm window "TOGGLE DEBUG ON?" / "TOGGLE DEBUG OFF?" (default No).
// The window is built from the original assets only: the `cmn` dialog panel (cell 20, stretched like the End Turn question, lowerdock.js), the blank `cmn` 42..45 buttons
// (domButton.js) and the ROM font (text.js drawText); no letter is cropped from any button art. When debug is ON a small 'DEBUG' tag is shown.
// What is gated. Gate code with `debugOn()`; react to changes with `onDebugChange(fn)`.
import { loadAtlas } from './dsui/atlas.js';
import { loadGameFont } from './dsui/text.js';
import { drawRole } from './text.js';
import { dsButton, initDomButtons, buttonWidthAt } from './dsui/domButton.js';
import { wrapRuns } from './dsui/dsText.js';

export const DEBUG_KEY = 'conquest.debug';
let session = false; const subs = new Set();
const urlOn = () => { try { return new URLSearchParams(location.search).has('debug'); } catch { return false; } };
const stored = () => { try { return localStorage.getItem(DEBUG_KEY) === '1'; } catch { return session; } };
export const debugOn = () => urlOn() || stored();
export function setDebug(on) {
  session = !!on; try { localStorage.setItem(DEBUG_KEY, on ? '1' : '0'); } catch {}
  changed();
}
const changed = () => { tag(); subs.forEach(f => { try { f(debugOn()); } catch (e) { console.error(e); } }); try { window.dispatchEvent(new CustomEvent('conquest-debug', { detail: debugOn() })); } catch {} };
export const onDebugChange = f => { subs.add(f); return () => subs.delete(f); };

const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
let cfg = { root: null, k: () => 2 }, assets = null, seq = [], dlg = null, tagEl = null;

/** Wire once per page. root = data root (the viewer folder), k = () => whole DS pixel factor for the window (default 2). */
export function installDebugMode({ root, k } = {}) {
  if (typeof window === 'undefined' || window.__debugModeInstalled) return; window.__debugModeInstalled = true;
  cfg = { root, k: k || (() => 2) };
  addEventListener('keydown', e => {
    if (dlg) return;   // the window handles its own keys
    const t = e.target, tn = t?.tagName; if (tn === 'INPUT' || tn === 'TEXTAREA' || tn === 'SELECT' || t?.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key; seq.push(key); if (seq.length > KONAMI.length) seq.shift();
    if (seq.length === KONAMI.length && KONAMI.every((x, i) => x === seq[i])) { seq = []; ask(); }
  }, true);
  addEventListener('storage', e => { if (e.key === DEBUG_KEY) changed(); });   // the other frame (battle iframe <-> run page) flipped it
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', tag); else tag();
}

async function load() {
  if (assets) return assets;
  const [cmn, font, small] = await Promise.all([loadAtlas(cfg.root, 'cmn'), loadGameFont(cfg.root, 'font'), loadGameFont(cfg.root, 'small')]);
  await initDomButtons(cfg.root, font); return assets = { cmn, font, small };
}

/** The small 'DEBUG' tag (ROM small font), bottom centre, only while debug is on. */
async function tag() {
  if (typeof document === 'undefined' || !document.body) return;
  if (!debugOn()) { tagEl?.remove(); tagEl = null; return; }
  if (tagEl || !cfg.root) return;
  const el = tagEl = document.createElement('canvas'); el.id = 'debugtag'; el.setAttribute('aria-label', 'Debug mode is on');
  const a = await load(); if (tagEl !== el) return;
  const k = Math.max(1, Math.round(cfg.k() / 2)), w = a.small.width('DEBUG') + 4;
  el.width = w * k; el.height = 14 * k; el.style.cssText = `position:fixed;left:50%;bottom:4px;transform:translateX(-50%);z-index:99990;pointer-events:none;image-rendering:pixelated;width:${el.width}px;height:${el.height}px`;
  drawRole(el.getContext('2d'), a.small, 'label', 'DEBUG', 3, 2, k, { fill: '#ffd86a', halo: '#303030' }); document.body.append(el);
}

/** DS choice window (same panel as dsConfirm): a question, one latched DS button per option (label, text), the chosen option's text under them, Confirm / Back.
 *  opts: [{id,label,text}], initial: id, side: optional { label } = one extra button beside the choices (never selectable, never changes Confirm): pressing it closes the window and resolves { side: true, cur } (cur = the highlighted id) so the caller can do its thing and ask again with initial = cur. style: { text } = the role of the question and option text, 'title' (default, a one-line question) or 'body' (a paragraph). The window never draws below scale 2 (dsButton frames do not), is never wider than the viewport (the side button moves to its own row) and scrolls when taller. Resolves the chosen id on Confirm, null on Back / Esc. Keys: Left / Right / Up / Down pick, Enter / Z confirm, Esc / Backspace / X back (pad buttons arrive as the same keys). */
export async function dsChoice(q, opts, initial, side = null, { text: role = 'title' } = {}) {
  if (dlg || !cfg.root) return null;
  const a = await load(), k = Math.max(2, cfg.k()), font = role === 'title' ? a.font : a.small, LH = role === 'title' ? 14 : 12, BWD = l => buttonWidthAt(l, k), OW = Math.max(55, ...opts.map(o => BWD(o.label)), ...(side ? [BWD(side.label)] : [])), GAP = 8, SGAP = 16;   // option / side plates are as wide as the longest measured label (the window grows with them)
  const rowW = opts.length * OW + (opts.length - 1) * GAP + (side ? SGAP + OW : 0), OKW = Math.max(62, BWD('Confirm')), BKW = Math.max(55, BWD('Back')), MAXW = Math.floor((innerWidth - 16) / k), WIN = Math.min(MAXW, Math.max(256, rowW + 32, OKW + BKW + 40)), stack = !!side && rowW > WIN - 16; let done, cur = opts.some(o => o.id === initial) ? initial : opts[0].id;
  const result = new Promise(r => { done = r; });
  const wrap = dlg = document.createElement('div'); wrap.setAttribute('role', 'alertdialog'); wrap.setAttribute('aria-label', q);
  wrap.style.cssText = 'position:fixed;inset:0;z-index:99995;background:rgba(0,0,0,.45);display:flex;overflow:auto';
  const ql = wrapRuns(font, q, (WIN - 32)).lines, dl = Math.max(...opts.map(o => wrapRuns(font, o.text, (WIN - 32)).lines.length));
  const yOpt = 8 + ql.length * LH + 2, ySide = stack ? yOpt + 26 : yOpt, yDesc = ySide + 28, yBtn = yDesc + dl * LH + 6, H = Math.min(yBtn + 30, Math.max(yBtn + 26, Math.floor(innerHeight / k)));   // the bottom margin gives way (8 to 4 DS px) before the window has to scroll
  const box = document.createElement('div'); box.style.cssText = `position:relative;width:${WIN * k}px;height:${H * k}px;margin:auto;flex:none`;
  const c = document.createElement('canvas'); c.width = WIN * k; c.height = H * k; c.style.cssText = 'display:block;image-rendering:pixelated;width:100%;height:100%';
  const ctx = c.getContext('2d'), ph = a.cmn.cells[20][3] || 47; ctx.imageSmoothingEnabled = false;
  ctx.save(); ctx.scale(WIN / (a.cmn.cells[20][2] || 256), H / ph); a.cmn.draw(ctx, 20, 0, 0, k); ctx.restore();
  ql.forEach((l, i) => drawRole(ctx, font, role, l, WIN / 2, 8 + i * LH, k, { align: 'c', fill: '#3c3c3c', halo: '#dfd7d7', box: [16, WIN - 16] }));
  const dc = document.createElement('canvas'); dc.width = WIN * k; dc.height = dl * LH * k; dc.style.cssText = `position:absolute;left:0;top:${yDesc * k}px;width:100%;height:${dl * LH * k}px;image-rendering:pixelated;pointer-events:none`;
  const close = v => { document.removeEventListener('keydown', onKey, true); wrap.remove(); dlg = null; done(v); };
  const x0 = Math.round((WIN - (stack ? rowW - SGAP - OW : rowW)) / 2);
  const row = [], place = (b, x, y) => { b.style.position = 'absolute'; b.style.left = x * k + 'px'; b.style.top = y * k + 'px'; return b; };
  const paint = () => {
    row.forEach(b => b.remove()); row.length = 0;
    opts.forEach((o, i) => { const b = place(dsButton(o.label, () => { cur = o.id; paint(); b.focus(); }, { k, w: OW, on: o.id === cur }), x0 + i * (OW + GAP), yOpt); b.setAttribute('aria-pressed', String(o.id === cur)); b.dataset.choice = o.id; row.push(b); box.append(b); });
    const x = dc.getContext('2d'); x.clearRect(0, 0, dc.width, dc.height);
    wrapRuns(font, opts.find(o => o.id === cur).text, (WIN - 32)).lines.forEach((l, i) => drawRole(x, font, role, l, WIN / 2, i * LH, k, { align: 'c', fill: '#3c3c3c', halo: '#dfd7d7', box: [16, WIN - 16] }));
  };
  const sideBtn = side ? place(dsButton(side.label, () => close({ side: true, cur }), { k, w: OW }), stack ? Math.round((WIN - OW) / 2) : x0 + opts.length * (OW + GAP) - GAP + SGAP, ySide) : null; if (sideBtn) box.append(sideBtn);
  const ok = place(dsButton('Confirm', () => close(cur), { k, w: OKW }), Math.round((WIN - OKW - BKW - 16) / 2), yBtn), back = place(dsButton('Back', () => close(null), { k, w: BKW }), Math.round((WIN - OKW - BKW - 16) / 2) + OKW + 16, yBtn);
  box.append(c, dc, ok, back); wrap.append(box); document.body.append(wrap); paint();
  const step = d => { const i = opts.findIndex(o => o.id === cur); cur = opts[(i + d + opts.length) % opts.length].id; paint(); };
  const onKey = e => {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'x' || e.key === 'X') { e.preventDefault(); close(null); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'Enter' || e.key === 'z' || e.key === 'Z') { e.preventDefault(); if (document.activeElement === back) back.click(); else if (sideBtn && document.activeElement === sideBtn) sideBtn.click(); else ok.click(); }
  };
  document.addEventListener('keydown', onKey, true); wrap.addEventListener('pointerdown', e => e.stopPropagation(), true);
  ok.focus(); ok.dispatchEvent(new Event('pointerenter'));
  return result;
}
/** The DS question window: panel 256 x 53 DS px (lowerdock.js DLG_ROWS[0]), text at (16, 8), Yes (56, 25) / No (139, 25); default highlight = No. */
async function ask() { const next = !debugOn(); if (await dsConfirm(next ? 'TOGGLE DEBUG ON?' : 'TOGGLE DEBUG OFF?')) setDebug(next); }
/** DS confirm window (replaces window.confirm, which draws in the system font): resolves true on Yes, false on No / Esc. Same window as the debug toggle; default highlight = No. Needs installDebugMode({ root }). */
export async function dsConfirm(q) {
  if (dlg || !cfg.root) return false;
  const a = await load(), k = Math.max(2, cfg.k()); let done;
  const result = new Promise(r => { done = r; });
  const wrap = dlg = document.createElement('div'); wrap.setAttribute('role', 'alertdialog'); wrap.setAttribute('aria-label', q);
  wrap.style.cssText = 'position:fixed;inset:0;z-index:99995;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center';
  // the message is word-wrapped by measured ROM-font width into the 224 px text rect (16 px margins); every extra line grows the window by one 14 px line pitch (text, buttons and panel move together)
  const lines = wrapRuns(a.font, q, 224).lines, extra = (lines.length - 1) * 14, H = 53 + extra;
  const box = document.createElement('div'); box.style.cssText = `position:relative;width:${256 * k}px;height:${H * k}px;max-width:100vw`;
  const c = document.createElement('canvas'); c.width = 256 * k; c.height = H * k; c.style.cssText = 'display:block;image-rendering:pixelated;width:100%;height:100%';
  const ctx = c.getContext('2d'), ph = a.cmn.cells[20][3] || 47; ctx.imageSmoothingEnabled = false;
  ctx.save(); ctx.scale(1, H / ph); a.cmn.draw(ctx, 20, 0, 0, k); ctx.restore();
  lines.forEach((l, i) => drawRole(ctx, a.font, 'title', l, 128, 8 + i * 14, k, { align: 'c', fill: '#3c3c3c', halo: '#dfd7d7', box: [16, 240] }));
  const close = yes => { document.removeEventListener('keydown', onKey, true); wrap.remove(); dlg = null; done(!!yes); };
  const yes = dsButton('Yes', () => close(true), { k, w: 55 }), no = dsButton('No', () => close(false), { k, w: 55 });
  for (const [b, x] of [[yes, 55], [no, 138]]) { b.style.position = 'absolute'; b.style.left = x * k + 'px'; b.style.top = (24 + extra) * k + 'px'; }
  box.append(c, yes, no); wrap.append(box); document.body.append(wrap);
  const onKey = e => {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'x' || e.key === 'X') { e.preventDefault(); close(false); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); sel(e.key === 'ArrowLeft' ? yes : no); }
    else if (e.key === 'Enter' || e.key === 'z' || e.key === 'Z') { e.preventDefault(); (document.activeElement === yes ? yes : no).click(); }
  };
  document.addEventListener('keydown', onKey, true); wrap.addEventListener('pointerdown', e => e.stopPropagation(), true);
  // highlight (the selected cell, yellow frame) = the focused button; default No. dsButton draws hover for pointerenter, so the highlight is driven by those events
  const sel = b => { for (const o of [yes, no]) o.dispatchEvent(new Event(o === b ? 'pointerenter' : 'pointerleave')); b.focus(); };
  sel(no);
  return result;
}

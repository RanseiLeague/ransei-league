// Generic overflow audit. window.__dsAudit() -> [{kind, sel, text, over:{l,r,t,b}, px}] (empty = clean).
//  1. every [data-ds-text] box lies inside the CONTENT box of its parent and inside the padding box of every further ancestor up to the window;
//  2. no element under #app / body exceeds its parent's padding box horizontally (position:fixed/absolute and scroll containers excluded; scroll containers: vertical only is allowed);
//  3. canvas text drawn with a box through text.js drawText (fitLog) that left its box;
//  4. the page itself does not scroll sideways.
//  5. FONT RULE: the only visible text is the ROM font drawn on canvas (dsText / drawText). Any visible DOM text node, native text control (input / select / textarea showing text), `title` tooltip or native dialog (confirm / alert /
//     prompt) is a violation ('non-ROM font', computed font-family reported). Exceptions carry `data-ds-font-ok="reason"`.
// ?debug=1 outlines violations in red and shows the count (bottom left). Tolerance 1 px (sub-pixel layout).
import { fitLog } from './text.js';
import { relayoutAll } from './dsText.js';
import { violations, CELL, baseUnit } from '../typescale.js';
const TOL = 1;
const sel = e => { const p = []; for (let n = e; n && n.nodeType === 1 && p.length < 4; n = n.parentElement) p.unshift(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).join('.') : '')); return p.join(' > '); };
const content = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e), f = n => parseFloat(s[n]) || 0; return { l: r.left + f('borderLeftWidth') + f('paddingLeft'), r: r.right - f('borderRightWidth') - f('paddingRight') }; };
const padbox = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return { l: r.left + (parseFloat(s.borderLeftWidth) || 0), r: r.right - (parseFloat(s.borderRightWidth) || 0) }; };
const scrolls = e => /(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowX);
const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
const nativeDialogs = [];
if (typeof window !== 'undefined' && !window.__dsDialogsPatched) {   // record native dialogs (they render in the system font); the call still goes through
  window.__dsDialogsPatched = true;
  for (const n of ['confirm', 'alert', 'prompt']) { const o = window[n]; window[n] = (...a) => { nativeDialogs.push(n + ': ' + String(a[0]).slice(0, 40)); return o.apply(window, a); }; }
}
/** FONT RULE: visible DOM text, text controls and title tooltips are system fonts. Elements marked data-ds-font-ok="reason" (or inside one) are the listed exceptions. */
function fontAudit(root = document.body) {
  const out = [], ok = e => e.closest('[data-ds-font-ok],#__dbg,script,style,noscript'), shown = e => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.02; };
  const clear = cs => /rgba\(\d+, \d+, \d+, 0\)|transparent/.test(cs.color);
  const add = (kind, e, text) => out.push({ kind, sel: sel(e), text: String(text).slice(0, 40), family: getComputedStyle(e).fontFamily.slice(0, 40), px: 0, overL: 0, overR: 0 });
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = n.nodeValue.trim(); if (!t) continue; const e = n.parentElement; if (!e || ok(e) || !shown(e) || clear(getComputedStyle(e))) continue;
    if (e.tagName === 'OPTION' || e.tagName === 'TEXTAREA') continue;   // reported through their control
    add('non-ROM font (DOM text)', e, t);
  }
  for (const e of root.querySelectorAll('input,select,textarea')) {
    if (ok(e) || !shown(e)) continue; const type = (e.type || '').toLowerCase(); if (['checkbox', 'radio', 'range', 'file', 'color', 'hidden'].includes(type) || clear(getComputedStyle(e))) continue;
    add('non-ROM font (native ' + e.tagName.toLowerCase() + ')', e, e.value || e.placeholder || '');
  }
  // a transparent native control still shows system-font text when its text is SELECTED (::selection) or autofilled: the selection must be fully transparent too
  for (const e of root.querySelectorAll('input,textarea')) {
    if (ok(e) || !shown(e) || ['checkbox', 'radio', 'range', 'file', 'color', 'hidden'].includes((e.type || '').toLowerCase())) continue;
    // computed ::selection does not show the browser's default highlight colour, so require the transparent-selection rule (dsField's style) and the control's class instead
    const rule = document.getElementById('ds-field-style');
    if (!rule || !e.classList.contains('dsnative') || !/::selection\{[^}]*transparent/.test(rule.textContent) || getComputedStyle(e).caretColor !== 'rgba(0, 0, 0, 0)') add('non-ROM font (native ' + e.tagName.toLowerCase() + ' selection / caret)', e, e.value || '');
  }
  for (const e of root.querySelectorAll('[title]')) if (!ok(e) && shown(e)) add('native title tooltip', e, e.getAttribute('title'));
  for (const d of nativeDialogs) out.push({ kind: 'native dialog (system font)', sel: 'window', text: d, family: 'system', px: 0, overL: 0, overR: 0 });
  return out;
}
export function dsAudit(root = document.body) {
  for (const e of root.querySelectorAll('[data-ds-text]')) if (e.isConnected && !e.__watched) e.__attach?.();   // settle layout (timers may be throttled in a hidden pane)
  relayoutAll();
  const out = [];
  const add = (kind, e, box, r, text) => { const l = Math.max(0, box.l - r.left), rr = Math.max(0, r.right - box.r); if (l > TOL || rr > TOL) out.push({ kind, sel: sel(e), text: text ?? e.dataset?.dsText ?? '', overL: Math.round(l), overR: Math.round(rr), px: Math.round(Math.max(l, rr)) }); };
  for (const e of root.querySelectorAll('[data-ds-text]')) {
    if (!vis(e)) continue; const r = e.getBoundingClientRect(); let p = e.parentElement, first = true;
    for (; p && p !== document.documentElement; p = p.parentElement) { if (getComputedStyle(p).position === 'fixed' && !first) break; add(first ? 'text>parent content' : 'text>ancestor', e, first ? content(p) : padbox(p), r); first = false; if (scrolls(p) && p !== document.body && p.scrollWidth > p.clientWidth + TOL) break; }
    add('text>window', e, { l: 0, r: innerWidth }, r);
    for (const c of e.children) { const cr = c.getBoundingClientRect(); add('text line>text box', c, padbox(e), cr, e.dataset.dsText); }
  }
  for (const e of root.querySelectorAll('*')) {
    const p = e.parentElement; if (!p || p === document.body || p === document.documentElement || !vis(e)) continue;
    const cs = getComputedStyle(e); if (cs.position === 'fixed' || cs.position === 'absolute' || e.closest('.overlay,.note,#__dbg,[data-ds-skip]') || e.tagName === 'IFRAME' || e.tagName === 'svg' || e.closest('svg')) continue;
    if (scrolls(p) || getComputedStyle(p).display === 'contents') continue;
    if (e.closest('[data-ds-text]') && !e.hasAttribute('data-ds-text')) continue;   // lines are checked through their text box
    add('child>parent', e, padbox(p), e.getBoundingClientRect(), (e.textContent || '').trim().slice(0, 40));
  }
  // SIBLING OVERLAP: the text of one cell must not run into a neighbouring text / chip / icon (the 'Lv 17' over the type chip bug): any two visible ROM-font texts, or a text and a canvas / img / svg leaf, that are not nested in each other and whose boxes intersect
  { const clipped = e => { const r = e.getBoundingClientRect(); for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p); if (o.overflowX === 'visible' && o.overflowY === 'visible') continue; const q = p.getBoundingClientRect(); if (r.right <= q.left + 1 || r.left >= q.right - 1 || r.bottom <= q.top + 1 || r.top >= q.bottom - 1) return true; } return false; };   // scrolled out of its scroll box: not on screen
    const txt = [...root.querySelectorAll('[data-ds-text]')].filter(e => vis(e) && !clipped(e)), leaves = [...root.querySelectorAll('img,svg,canvas:not(.t)')].filter(e => vis(e) && !clipped(e) && !e.closest('[data-ds-text],[data-ds-skip],.overlay,#__dbg,.note') && !(e.tagName === 'CANVAS' && e.closest('canvas')));
    const box = e => { const r = e.getBoundingClientRect(); return { e, l: r.left, r: r.right, t: r.top, b: r.bottom }; }, tb = txt.map(box), lb = leaves.map(box);
    const hit = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1.5, layer = e => { for (let p = e; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === 'fixed') return p; return null; }, skip = (a, b) => layer(a.e) !== layer(b.e) || a.e.contains(b.e) || b.e.contains(a.e) || a.e.closest('[data-ds-overlap]') && a.e.closest('[data-ds-overlap]') === b.e.closest('[data-ds-overlap]');
    for (let i = 0; i < tb.length; i++) { const a = tb[i]; if (a.e.closest('[data-ds-skip]')) continue;
      for (let j = i + 1; j < tb.length; j++) { const b = tb[j]; if (b.l > a.r && b.t > a.b) continue; if (hit(a, b) && !skip(a, b)) out.push({ kind: 'text overlaps text', sel: sel(a.e), text: a.e.dataset.dsText + ' | ' + b.e.dataset.dsText, overL: 0, overR: 0, px: Math.round(Math.min(a.r, b.r) - Math.max(a.l, b.l)) }); }
      for (const b of lb) if (hit(a, b) && !skip(a, b) && getComputedStyle(b.e).position !== 'absolute') out.push({ kind: 'text overlaps icon', sel: sel(a.e), text: a.e.dataset.dsText + ' | ' + sel(b.e), overL: 0, overR: 0, px: Math.round(Math.min(a.r, b.r) - Math.max(a.l, b.l)) }); } }
  for (const [name, v] of fitLog) out.push({ kind: 'canvas text', sel: 'canvas', text: name, px: Math.round(Math.max(v.box[0] - v.x0, v.x1 - v.box[1], 0)), overL: 0, overR: 0 });
  out.push(...fontAudit(root));
  for (const f of window.__dsFloaters || []) if (!f.rom) out.push({ kind: 'non-ROM font (canvas floater)', sel: 'canvas', text: f.text, family: 'system', px: 0, overL: 0, overR: 0 });   // 3D floaters: stage.floatText logs each one
  const sw = document.documentElement.scrollWidth - innerWidth; if (sw > TOL) out.push({ kind: 'page scrolls sideways', sel: 'html', text: '', px: sw, overL: 0, overR: sw });
  return out;
}
/** CONTROLS-IN-VIEWPORT sweep (one window size; tools/sp_fit_sweep.mjs runs it over many sizes / DPRs): every visible control (button, [data-ds-click], input) and the screen's main panels lie fully inside the window
 *  and are not covered by another element (elementFromPoint at the four corners and the centre must hit the control or a child). Elements with data-ds-skip, scroll-container contents and overlays' backdrops are excluded.
 *  Returns [{kind, sel, text, over:{l,r,t,b}}] (empty = clean). `panels` = extra selectors that must also be inside (the map passes '.hero,.hinfo,.hteam,.prog,.menubar,.routes'). */
export function controlsInViewport(panels = '') {
  const vw = innerWidth, vh = innerHeight, out = [], seen = new Set(), skip = e => e.closest('[data-ds-skip],#__dbg,.note');
  const inside = (e, kind) => { if (seen.has(e) || skip(e) || !vis(e)) return; seen.add(e); const r = e.getBoundingClientRect(), o = { l: Math.round(-r.left), r: Math.round(r.right - vw), t: Math.round(-r.top), b: Math.round(r.bottom - vh) };
    if (Math.max(o.l, o.r, o.t, o.b) > TOL) out.push({ kind: kind + ' outside window', sel: sel(e), text: e.getAttribute('aria-label') || '', over: o }); return r; };
  for (const e of document.querySelectorAll('button,[data-ds-click],input,select,textarea')) {
    const r = inside(e, 'control'); if (!r) continue;
    for (const [x, y] of [[r.left + 3, r.top + 3], [r.right - 3, r.top + 3], [r.left + 3, r.bottom - 3], [r.right - 3, r.bottom - 3], [r.left + r.width / 2, r.top + r.height / 2]]) {
      if (x < 0 || y < 0 || x >= vw || y >= vh) continue; const hit = document.elementFromPoint(x, y);
      if (!hit || !(e === hit || e.contains(hit) || hit.contains(e))) { out.push({ kind: 'control covered / clipped', sel: sel(e), text: e.getAttribute('aria-label') || '', over: { x: Math.round(x), y: Math.round(y), by: hit ? sel(hit) : 'nothing' } }); break; } } }
  if (panels) for (const e of document.querySelectorAll(panels)) inside(e, 'panel');
  return out;
}
window.__dsControlsInViewport = controlsInViewport;
/** HOVER RULE: only clickable things react to the mouse. Opt-in (window.__dsAuditHover = true). Interactive = native control, role=button, data-ds-click or an onclick handler
 *  (own or an ancestor's). Flags: an element matched by a :hover / :active / :focus-visible style rule, or showing cursor:pointer, that is not interactive. */
function hoverAudit(root = document.body) {
  const out = [], isInt = e => !!e.closest('button,a[href],input,select,textarea,summary,label,[role=button],[data-ds-click],[data-ds-skip],.ds-static i.info') || (() => { for (let p = e; p; p = p.parentElement) if (typeof p.onclick === 'function') return true; return false; })();
  const seen = new Set(), flag = (e, why) => { if (!vis(e) || isInt(e) || e.matches('i.info') || seen.has(e)) return; seen.add(e); out.push({ kind: 'hover without click', sel: sel(e), text: why, px: 0, overL: 0, overR: 0 }); };
  for (const ss of document.styleSheets) { let rules; try { rules = ss.cssRules; } catch { continue; }
    for (const r of rules) { if (!r.selectorText) continue;
      for (const part of r.selectorText.split(',')) { if (!/:(hover|active|focus-visible)/.test(part)) continue;
        const base = part.replace(/:(hover|active|focus-visible)/g, '').trim(); if (!base) continue;
        try { for (const e of root.querySelectorAll(base)) flag(e, ':hover rule ' + part.trim()); } catch {} } } }
  for (const e of root.querySelectorAll('*')) if (getComputedStyle(e).cursor === 'pointer') flag(e, 'cursor:pointer');
  return out;
}
const dedupe = v => { const seen = new Set(); return v.filter(x => { const k = x.kind + '|' + x.sel + '|' + x.text; if (seen.has(k)) return false; seen.add(k); return true; }); };
/** TEXT SIZE AUDIT (shared/typescale.js): window.__textAudit() -> { unit, rows: [{ text, role, small, k, px (CSS px of one cell row), sel }], violations: [{ ..., why }] } for every visible dsText on the page.
 *  Violations: non-integer scale, a cell row outside the clamp (11-42 CSS px), a text whose scale exceeds its role's, a text with no role (listed as 'unroled', not counted as a violation until its screen is migrated). */
window.__textAudit = () => {
  const w = innerWidth, h = innerHeight, rows = [], bad = [];
  for (const e of document.querySelectorAll('[data-ds-text]')) {
    if (!vis(e)) continue; const k = +e.dataset.dsK, small = e.dataset.dsSmall === '1', role = e.dataset.dsRole || null;
    const r = { text: e.dataset.dsText.slice(0, 30), role: role ?? 'unroled', small, k, px: CELL[small ? 'small' : 'regular'] * k, sel: sel(e) }; rows.push(r);
    const why = violations({ role, k, small }, w, h); if (why.length) bad.push({ ...r, why: why.join('; ') });
  }
  const combos = {}; for (const r of rows) { const key = `${r.role} ${r.small ? 'small' : 'regular'} x${r.k}`; combos[key] = (combos[key] ?? 0) + 1; }
  return { unit: baseUnit(w, h), size: w + 'x' + h, combos, rows, violations: bad };
};
window.__dsAudit = () => dedupe(window.__dsAuditHover ? [...dsAudit(), ...hoverAudit()] : dsAudit());
if (/[?&]debug=1/.test(location.search)) addEventListener('DOMContentLoaded', () => {
  const b = document.createElement('div'); b.id = '__dbg'; b.style.cssText = 'position:fixed;left:6px;top:6px;z-index:99999;font:11px sans-serif;background:#000a;color:#fff;padding:2px 6px;border-radius:3px;pointer-events:none';
  document.body.append(b); let prev = [];
  setInterval(() => { for (const e of prev) e.style.outline = e.__o ?? ''; prev = []; const v = window.__dsAudit(); b.textContent = 'text audit: ' + v.length; b.style.color = v.length ? '#f66' : '#8f8';
    if (v.length) for (const x of v) { let e = null; try { e = x.sel && x.sel !== 'canvas' ? document.querySelector(x.sel.split(' > ').pop().replace(/\.\d[^.]*/g, '')) : null; } catch {} if (e) { e.__o = e.style.outline; e.style.outline = '2px solid red'; prev.push(e); } } }, 1000);
});

/** FLOATER SWEEP: shows every kind of canvas / sprite floater once (status, item, gold, miss, stat change, heal) on the first unit of the battle `stage` and returns the font violations ([] = all ROM font).
 *  The strings are the ones game.js prints (labs/skirmish/game.js floatText sites). Call after the battle has started and the font has loaded (stage.banner.font). */
window.__dsFloaterSweep = async stage => {
  const id = [...stage.views.keys()][0]; window.__dsFloaters = [];
  for (const t of ['Flinched!', 'Zzz...', "Can't move!", 'Miss', 'No effect', 'Super effective!', 'Atk +', '+12', '+300 gold', 'Potion', 'Warrior Skill']) stage.floatText(id, t, '#fff');
  const bad = window.__dsFloaters.filter(f => !f.rom); return bad.length ? bad : window.__dsFloaters.length ? [] : [{ text: 'no floaters were created' }];
};

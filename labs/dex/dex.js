// DEX UI: the in-game Pokedex / Movedex / Items / Warriors reference. ONE module for every entry point:
//   openDex({ onClose, tab, species, move, team, level, k })  full-window overlay (run map 'Dex' button, Skirmish setup 'Dex' button); Esc / Back = the previous dex page, then onClose
//   mountDex(host, opts)                                        the same UI inside a page (labs/dex/index.html, no Back out)
// Read-only. DS look: the ROM font via dsText for every string, DS cell buttons, ROM type icons / sprites / art. Effect wording = the ONE shared formatter labs/shared/movefx.js.
import { loadGameFont } from '../shared/dsui/text.js';
import { roleSpec } from '../shared/typescale.js';
import { txt } from '../shared/text.js';
import { dsFonts, fontsReady, infoGlyph } from '../shared/dsui/dsText.js';
import { initDomButtons, dsButton, buttonWidth } from '../shared/dsui/domButton.js';
import { dsInput, dsSelect } from '../shared/dsui/dsField.js';
import { loadTypeIcons, typeIcon } from '../shared/typeicons.js';
import { bigArt, preloadBigArt, bigArtUrl } from '../shared/bigart.js';
import { enlargeable } from '../shared/artmodal.js';
import { dsArrow } from '../shared/dsui/arrow.js';
import { loadWarlordBook } from '../shared/warlords.js';
import { effectLines, NOT_IMPL } from '../shared/movefx.js';
import { describe as fxDescribe, SPECIAL as FX_SPECIAL } from '../design/effects_text.js';
import { buildEntries } from '../mechanics/entries.js';
import { loadDex, statsOf, evoCondition, genderText, TYPES, STAT_ROWS, CAT_NAME } from './data.js';

const TABS = [['dex', 'Pokédex'], ['moves', 'Movedex'], ['items', 'Items'], ['warriors', 'Warriors'], ['mechanics', 'Mechanics']];
const CAT_FILL = { physical: '#ff9a5a', special: '#7fb8ff', status: '#c8c8d0' }, GOLD = '#ffd24a', DIM = '#9ab', RED = '#ffb0a0';
const h = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const x of kids) if (x != null) e.append(x); return e; };
const CSS = `
.dx{container-type:inline-size;position:relative;display:flex;flex-direction:column;gap:8px;box-sizing:border-box;height:100%;width:100%;padding:10px;color:#fff;line-height:1.4}
.dx *{box-sizing:border-box}.dx [hidden]{display:none!important}
.dx .win{background:#1c2c66;border:3px solid #e8eef8;outline:3px solid #4a6ab8;border-radius:6px;padding:8px 10px;box-shadow:0 4px 14px #0008}
.dx .bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.dx .sp{flex:1}
.dx .main{flex:1;min-height:0;display:grid;grid-template-columns:minmax(250px,340px) minmax(0,1fr);gap:12px}
.dx .pane{min-height:0;min-width:0;display:flex;flex-direction:column;gap:6px}.dx .scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
.dx .filters{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.dx .row{display:flex;align-items:center;gap:8px;width:100%;min-height:38px;padding:2px 6px;margin:0 0 3px;background:#10204e;border:2px solid #4a6ab8;border-radius:4px;color:#fff;text-align:left;cursor:pointer;touch-action:manipulation}
.dx .row.cur{background:#2a3c78;border-color:#ffd24a}.dx .row:focus-visible{outline:2px solid #ffd24a}@media (hover:hover) and (pointer:fine){.dx .row:hover{border-color:#ffd24a}}
.dx .row>*{min-width:0}.dx .ico{flex:none;width:32px;height:32px;image-rendering:pixelated;background-repeat:no-repeat}
.dx .line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.dx .stack{display:flex;flex-direction:column;gap:6px;min-width:0}
.dx .grid2{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;align-items:center}
.dx .sec{margin-top:6px;min-width:0;align-self:stretch;display:flex;flex-direction:column;gap:4px}
.dx .mrow{display:grid;grid-template-columns:var(--c);gap:6px;align-items:center;padding:2px 4px;border-bottom:1px solid #2a3c78;min-height:26px}
.dx .mrow>*{min-width:0}.dx .mrow.head{border-bottom:2px solid #4a6ab8}
/* MOBILE PROFILE (labs/shared/uiprofile.js; the class exists only there): list and move rows are whole-row tap targets of at least --hit (48 screen px); the lists scroll, so the height costs nothing */
html.ui-mobile .dx .row,html.ui-mobile .dx .mrow:not(.head){min-height:var(--hit,48px)}html.ui-mobile .dx .bar,html.ui-mobile .dx .filters{gap:12px}html.ui-mobile .dx input,html.ui-mobile .dx select{min-height:var(--hit,48px)}html.ui-mobile .dx input[type=range]{height:var(--hit,48px)}
.dx .anim{display:flex;flex-direction:column;gap:6px;max-width:360px}.dx .anim .anc{width:100%;height:auto;aspect-ratio:8/5;background:#0d0f14;border:2px solid #4a6ab8;border-radius:4px;display:block}.dx .anim.off .anc{display:none}.dx .anbar{display:flex;flex-wrap:wrap;gap:8px}.dx .anbar .dsbtn{position:relative}.dx .anbar .dsbtn::after{content:"";position:absolute;left:50%;top:50%;width:max(100%,var(--hit,0px));height:max(100%,var(--hit,0px));transform:translate(-50%,-50%)}
.dx .link{background:none;border:0;padding:0;margin:0;color:inherit;cursor:pointer;text-align:left;border-radius:3px;touch-action:manipulation}.dx .link:focus-visible{outline:2px solid #ffd24a}
@media (hover:hover) and (pointer:fine){.dx .link:hover{background:#2a3c78}}
.dx i.info{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:#e8eef8;border:1px solid #4a6ab8;cursor:pointer;padding:0;touch-action:manipulation}
.dx i.info.on{background:#ffd24a}.dx .xp{padding:4px 6px 6px 40px;display:flex;flex-direction:column;gap:6px;background:#0c1840;border-bottom:1px solid #2a3c78}
.dx .bar2{height:8px;background:#0c1840;border:1px solid #4a6ab8;border-radius:2px;overflow:hidden;min-width:60px}.dx .bar2>b{display:block;height:100%;background:#7fb8ff}
.dx input[type=range]{width:min(260px,100%);accent-color:#ffd24a;padding:0;background:none;border:0}
.dx .chipb{display:inline-flex;align-items:center;gap:4px;padding:1px 6px 1px 2px;background:#10204e;border:2px solid #4a6ab8;border-radius:4px;color:#fff;cursor:pointer;touch-action:manipulation}
@media (hover:hover) and (pointer:fine){.dx .chipb:hover{border-color:#ffd24a}}.dx .chipb:focus-visible{outline:2px solid #ffd24a}
.dx canvas.t{image-rendering:pixelated;display:block}
/* TILE GRID RULE: on a wide dex (1400+ px) the list column grows to two tiles across, row-major (Left / Right step one, Up / Down one row) */
@container (min-width:1400px){.dx .main{grid-template-columns:minmax(540px,680px) 1fr}.dx .tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:8px;align-content:start}}
@media (max-width:760px){.dx .main{grid-template-columns:1fr;grid-template-rows:minmax(160px,38%) 1fr}}
`;
const BG = 'url(' + new URL('../../_out/viewer/uiart/bg_usual_lo.png', import.meta.url).href + ')';

async function ensureDs(DATA) {   // fonts + DS buttons + type icons; no-op where the host page already loaded them (single-player)
  if (!fontsReady()) { const [font, small] = await Promise.all([loadGameFont(DATA, 'font'), loadGameFont(DATA, 'small')]); dsFonts(font, small); }
  await Promise.all([initDomButtons(DATA, window.__dsFonts.font), loadTypeIcons(DATA)]);
}
if (typeof document !== 'undefined' && !document.getElementById('dex-style')) { const s = document.createElement('style'); s.id = 'dex-style'; s.textContent = CSS; document.head.append(s); }

/** Full-window overlay. Returns close(). opts.onClose runs after the overlay is gone. */
export async function openDex(opts = {}) {
  const ov = h('div'); ov.id = 'dex-overlay'; ov.style.cssText = `position:fixed;inset:0;z-index:90;background:#2a3c78 ${BG} 0 0/512px auto;image-rendering:pixelated;overflow:hidden`;
  const inner = h('div'); inner.style.cssText = 'position:absolute;inset:0;image-rendering:auto'; ov.append(inner); document.body.append(ov);
  const prevOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
  let done = false;
  const close = () => { if (done) return; done = true; ctl?.destroy(); ov.remove(); document.body.style.overflow = prevOverflow; opts.onClose?.(); };
  let ctl = null;
  try { ctl = await mountDex(inner, { ...opts, onClose: close }); } catch (e) { if (window.__errorbox && await window.__errorbox.loadFailed(e)) { close(); return close; } inner.append(h('div', 'win', 'Dex could not load: ' + e.message)); inner.firstChild.dataset.dsFontOk = 'load failure message: the ROM font may be what failed'; const b = h('button', '', 'Close'); b.dataset.dsFontOk = 'load failure fallback button'; b.onclick = close; inner.append(b); }
  return close;
}

/** Mount the dex into `host`. opts: { tab, species (Pokemon.dat index), move (id), team: [species index], level, k, data, onClose, standalone }. Returns { destroy, go }. */
export async function mountDex(host, opts = {}) {
  const DATA = opts.data ?? new URL('../../_out/viewer/', import.meta.url).href;
  host.replaceChildren(); const root = h('div', 'dx'); host.append(root);
  const D = await loadDex(DATA); await ensureDs(DATA);
  const k = Math.min(opts.k ?? 2, roleSpec('body').k), team = new Set(opts.team ?? []);   // k: one scale for text / buttons / icons, never above the type scale's body scale (labs/shared/typescale.js)
  let book = null; loadWarlordBook({ root: DATA, rows: await fetch(new URL('../../_out/data/decoded/Warlord.json', import.meta.url)).then(r => r.ok ? r.json() : null).catch(() => null) }).then(b => { book = b; if (st.tab === 'warriors') renderDetail(); }).catch(() => {});
  preloadBigArt(DATA, D.species.map(s => s.entry)).then(() => { if (st.tab === 'dex') renderDetail(); });
  // ---------------------------------------------------------------- state / navigation
  const st = { tab: opts.tab ?? 'dex', sel: { dex: opts.species ?? D.species.slice().sort((a, b) => a.dex - b.dex)[0].index, moves: opts.move ?? D.moves[0].id, items: null, warriors: null, mechanics: opts.mechanic ?? null }, level: opts.level ?? 10, q: { dex: '', moves: '', items: '', warriors: '', mechanics: '' }, f: { dex: {}, moves: {}, items: {}, warriors: {}, mechanics: {} }, open: new Set() };
  const hist = [];
  const snap = () => ({ tab: st.tab, sel: { ...st.sel } });
  const nav = (tab, id) => { hist.push(snap()); if (hist.length > 40) hist.shift(); st.tab = tab; if (id != null) st.sel[tab] = id; st.open.clear(); renderAll(); };
  const back = () => { const p = hist.pop(); if (!p) { if (opts.onClose) opts.onClose(); return; } st.tab = p.tab; st.sel = p.sel; st.open.clear(); renderAll(); };
  // ---------------------------------------------------------------- text / small widgets
  const T = (s, o = {}) => txt(s, o.big ? 'title' : 'body', { fill: o.fill ?? '#fff', ...(o.halo ? { halo: o.halo } : {}), maxLines: 1, nowrap: true, align: o.align ?? 'left', ...(o.w ? { maxWidth: o.w } : {}) });   // one line; role by what it is (title / body), never a scale
  const P = (s, o = {}) => txt(s, o.big ? 'title' : 'body', { fill: o.fill ?? '#fff', align: 'left' });   // wrapping paragraph
  const tIcon = (type, sc = 1) => { const s = h('span'); s.style.cssText = 'display:inline-flex;flex:none;line-height:0'; s.innerHTML = typeIcon(DATA, TYPES.indexOf(type), sc, type); return s; };
  const ico = s => { const d = h('i', 'ico'); if (s.entry) d.style.backgroundImage = `url(${DATA}${s.entry.sheet})`; return d; };
  const catT = (c, o = {}) => T(CAT_NAME[c] ?? c ?? '-', { fill: CAT_FILL[c] ?? '#fff', ...o });
  const num = v => (v == null || v === 0 ? '-' : String(v));
  const spChip = (s, extra = '') => { const b = h('button', 'chipb'); b.type = 'button'; b.setAttribute('aria-label', s.name); b.append(ico(s), T(s.name + extra)); b.onclick = () => nav('dex', s.index); return b; };
  const mvLink = m => { const b = h('button', 'link'); b.type = 'button'; b.setAttribute('aria-label', m.name + ' (open in Movedex)'); b.append(T(m.name)); b.onclick = () => nav('moves', m.id); return b; };
  const shapeCanvas = (m, size = 14) => {   // 9 x 9 range grid facing up, drawn like labs/design/shapes.js but WITHOUT letters (blue = the user, orange = hit cells); no system font on screen
    const N = 9, c = document.createElement('canvas'), x = c.getContext('2d'), lit = new Set(m.cells.map(([a, b]) => a + ',' + b)); c.width = c.height = N * size + 1;
    for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) { const dx = gx - 4, dy = gy - 4, on = lit.has(dx + ',' + dy); x.fillStyle = dx === 0 && dy === 0 ? '#2d5fd0' : on ? '#d2562f' : (gx + gy) & 1 ? '#161a24' : '#1b2030'; x.fillRect(gx * size, gy * size, size, size);
      if (dx === 0 && dy === 0 && on) { x.fillStyle = '#d2562f'; x.fillRect(gx * size + size * .55, gy * size + size * .55, size * .4, size * .4); } x.strokeStyle = '#2c3344'; x.strokeRect(gx * size + .5, gy * size + .5, size, size); }
    c.style.cssText = 'max-width:100%;height:auto;image-rendering:pixelated;flex:none'; return c;
  };
  /** Effect lines + range grid of a move: the one shared formatter (labs/shared/movefx.js effectLines), then the dim 'Effect not implemented yet' line. */
  const effectBlock = (m, grid = true) => {
    const b = h('div', 'stack'), lines = m.lines ? m.lines.map(text => ({ text })) : effectLines(m.row, m.g, { describe: fxDescribe, special: FX_SPECIAL });   // Struggle (data.js STRUGGLE_ENTRY) carries its own lines
    for (const l of lines) b.append(P(l.text, { fill: l.dim ? '#c9a46a' : '#fff' }));
    if (!lines.length) b.append(P(m.category === 'status' ? 'No extra effect is listed.' : 'A plain hit with no extra effect.', { fill: DIM }));
    if (grid && m.cells.length) { const r = h('div', 'line'); r.append(shapeCanvas(m), P(m.shapeName ? `Range: ${m.shapeName}.` : 'Range, facing up (blue = the user).', { fill: DIM })); b.append(r); }
    return b;
  };
  const infoChip = (key, label, expand) => {   // 'i' chip: toggles the move's effect panel under its row (works on touch; hover tips need the battle Tip layer)
    const i = h('i', 'info'); i.append(infoGlyph()); i.tabIndex = 0; i.setAttribute('role', 'button'); i.setAttribute('aria-label', label + ' details'); i.classList.toggle('on', st.open.has(key));
    const toggle = e => { e.stopPropagation(); if (st.open.has(key)) st.open.delete(key); else st.open.add(key); expand(); };
    i.onclick = toggle; i.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } }; return i;
  };
  // move table: [lv | type | move | cat | pow | acc | i] ; `lead` = text of the first column
  const dsw = (str, kk = k) => Math.ceil((window.__dsFonts.small.width(String(str)) + 2) * kk);   // natural width of a ROM small-font string, CSS px
  const colW = (...strs) => Math.max(...strs.map(s => dsw(s)));   // a column is as wide as its widest content (never a guessed width: 'Lv 100', 'Physical', 'Pow.' all fit at every scale)
  const TYPE_W = 35 + 4;
  const moveTable = (items, leadHead, tag) => {
    const t = h('div'), LEAD = colW(leadHead, ...items.map(i => i.lead), ...(items.some(i => /^Lv /.test(i.lead)) ? ['Lv 100'] : [])), COLS = `${LEAD}px ${TYPE_W}px minmax(80px,1fr) ${colW('Physical', 'Special', 'Status', 'Cat.')}px ${colW('100', 'Pow.', 'Acc.')}px ${colW('100', 'Pow.', 'Acc.')}px 24px`; t.style.setProperty('--c', COLS);
    const hd = h('div', 'mrow head'); for (const x of [leadHead, 'Type', 'Move', 'Cat.', 'Pow.', 'Acc.', '']) hd.append(T(x, { fill: DIM })); t.append(hd);
    items.forEach((it, n) => {
      const key = tag + n, m = it.move, row = h('div', 'mrow'); row.append(T(it.lead), tIcon(m.type), mvLink(m), catT(m.category), T(num(m.power)), T(num(m.accuracy)), infoChip(key, m.name, () => relist()));
      t.append(row); if (st.open.has(key)) { const x = h('div', 'xp'); x.append(effectBlock(m)); t.append(x); }
    });
    return t;
  };
  const relist = () => { const y = detail.scrollTop; renderDetail(); detail.scrollTop = y; };
  // ---------------------------------------------------------------- layout
  const header = h('div', 'bar win'), tabs = h('div', 'bar'), filters = h('div', 'filters'), listEl = h('div', 'scroll tiles'), detail = h('div', 'scroll win'), main = h('div', 'main'), left = h('div', 'pane'), right = h('div', 'pane');
  header.style.padding = '6px 10px'; const ttl = h('span'); ttl.style.cssText = 'flex:none;display:flex'; ttl.append(T('Dex', { big: true, fill: GOLD })); header.append(ttl, tabs, h('span', 'sp'));
  const backBtn = () => dsButton(hist.length || opts.onClose ? 'Back' : 'Close', back, { k, w: buttonWidth('Close') }); let backHost = h('span');
  header.append(backHost); left.append(filters, listEl); right.append(detail); main.append(left, right); root.append(header, main);
  if (!opts.onClose && !opts.standalone) backHost.hidden = true;
  const renderTabs = () => { tabs.replaceChildren(...TABS.map(([id, label]) => dsButton(label, () => { if (st.tab !== id) { st.tab = id; st.open.clear(); renderAll(); } }, { k, w: buttonWidth(label), on: st.tab === id }))); backHost.replaceChildren(backBtn()); if (opts.standalone && !hist.length && !opts.onClose) backHost.hidden = true; else backHost.hidden = false; };
  // ---------------------------------------------------------------- lists (chunked: a long list never builds hundreds of canvases at once)
  // ---------------------------------------------------------------- Mechanics tab: the entries come from labs/mechanics/entries.js (shared with the standalone Mechanics Dex lab, no copied text); the rules engine and data pack load on first use
  const MX = { E: null, GROUPS: null, entryNodes: null, entryTag: null, err: null, p: null };
  const loadMx = () => MX.p ||= (async () => {
    const core = await import('../../core/dist/core.js'), { loadDataPack } = await import('../skirmish/datapack.js');
    const index = await (await fetch(DATA + 'index.json')).json(), pack = await loadDataPack(core, index.pokemon);
    MX.texts = []; const rec = f => (t, o) => { MX.texts.push(String(t)); return f(t, o); };   // every string the entries draw, for the player-facing text check (tools/dex_mechanics_check.mjs)
    Object.assign(MX, await buildEntries({ core, D: pack.data, DATA, T: rec(T), P: rec(P), k, openMove: id => nav('moves', id), moveName: r => { const m = D.mv.get(r.id); return m ? mvLink(m) : P(r.name); }, hasMove: id => D.mv.has(id) }));   // no dev flag: player-facing text only; the 'i' of a listed move opens its Movedex page in place (back returns here)
  })().then(() => { if (st.tab === 'mechanics') { if (!st.sel.mechanics) st.sel.mechanics = MX.E[0].id; renderAll(); } }, e => { MX.err = e.message; if (st.tab === 'mechanics') renderAll(); });
  const mechanicsPage = e => {
    const w = h('div', 'mx'); w.style.cssText = 'height:auto;width:auto;padding:0;display:flex;flex-direction:column;gap:8px;container-type:normal;font:inherit'; const top = h('div', 'line');
    top.append(T(e.title, { big: true, fill: GOLD }), MX.entryTag(e)); w.append(top, ...MX.entryNodes(e));
    return w;
  };
  const LISTS = {
    dex: () => D.species.filter(s => {
      const f = st.f.dex, q = st.q.dex.toLowerCase().trim();
      if (q && !(s.name.toLowerCase().includes(q) || String(s.dex) === q.replace(/^#|^no\.?\s*/, ''))) return false;
      if (f.type && !s.types.includes(f.type)) return false; if (f.stage != null && f.stage !== '' && s.stage !== +f.stage) return false; if (f.team && !team.has(s.index)) return false; return true;
    }).sort((a, b) => a.dex - b.dex).map(s => ({ id: s.index, build: () => { const f = h('span', 'line'); f.style.cssText = 'flex:1;min-width:0;flex-wrap:nowrap;gap:6px'; f.append(T('#' + String(s.dex).padStart(3, '0'), { fill: DIM }), T(s.name), ...(team.has(s.index) ? [T('Team', { fill: GOLD })] : []));
      const r = h('span', 'line'); r.style.cssText = 'flex:none;gap:2px;flex-wrap:nowrap'; for (const t of s.types) r.append(tIcon(t)); return [ico(s), f, r]; }, label: s.name })),
    moves: () => D.moves.filter(m => {
      const f = st.f.moves, q = st.q.moves.toLowerCase().trim(); if (q && !m.name.toLowerCase().includes(q)) return false;
      if (f.type && m.type !== f.type) return false; if (f.cat && m.category !== f.cat) return false; if (f.src === 'rom' && !m.rom) return false; if (f.src === 'new' && m.rom) return false; return true;
    }).sort((a, b) => a.name.localeCompare(b.name)).map(m => ({ id: m.id, build: () => { const f = h('span', 'line'); f.style.cssText = 'flex:1;min-width:0;flex-wrap:nowrap;gap:6px'; f.append(T(m.name)); return [tIcon(m.type), f, catT(m.category)]; }, label: m.name })),
    mechanics: () => { if (!MX.E) { loadMx(); return []; } const f = st.f.mechanics, q = st.q.mechanics.toLowerCase().trim(), gi = g => MX.GROUPS.findIndex(x => x[0] === g);
      const es = MX.E.filter(e => (!q || (e.title + ' ' + e.id + ' ' + e.grp).toLowerCase().includes(q)) && (!f.src || e.src === f.src)).map((e, n) => ({ e, n })).sort((a, b) => gi(a.e.grp) - gi(b.e.grp) || a.n - b.n).map(({ e }) => e);
      // the same grouping as the Mechanics lab (mechanics.js renderList): a foldable heading per group in GROUPS order, the selected entry's group open at first, a search shows every match
      if (!MX.open) MX.open = new Set([MX.E.find(e => e.id === st.sel.mechanics)?.grp]);
      return MX.GROUPS.flatMap(([g, label]) => { const mine = es.filter(e => e.grp === g); if (!mine.length) return []; const shown = !!q || MX.open.has(g);
        return [{ head: { g, label, n: mine.length, shown }, id: 'grp:' + g, label }, ...(shown ? mine : [])]; })
        .map(e => e.head ? e : ({ id: e.id, label: e.title, build: () => { const f2 = h('span', 'line'); f2.style.cssText = 'flex:1;min-width:0;flex-wrap:nowrap;gap:6px'; f2.append(T(e.title)); const g = h('i'); g.style.cssText = `flex:none;width:12px;height:12px;border-radius:2px;background:${e.src === 'rom' ? '#4a9a5a' : e.src === 'unused' ? '#5a6a8a' : '#d29040'}`; g.title = e.src === 'rom' ? 'ROM' : e.src === 'unused' ? 'Not used' : 'Design choice'; return [f2, g]; } })); },
    items: () => D.items.filter(i => { const f = st.f.items, q = st.q.items.toLowerCase().trim(); return (!q || i.name.toLowerCase().includes(q)) && (!f.cat || i.cat === f.cat); })
      .map(i => ({ id: i.key, build: () => { const f = h('span', 'line'); f.style.cssText = 'flex:1;min-width:0;flex-wrap:nowrap;gap:6px'; f.append(T(i.name)); return [f, T(i.cat, { fill: DIM })]; }, label: i.name })),
    warriors: () => D.warriors.filter(w => { const q = st.q.warriors.toLowerCase().trim(); return !q || w.name.toLowerCase().includes(q) || (w.skill_name || '').toLowerCase().includes(q); })
      .map(w => ({ id: String(w.group), build: () => { const f = h('span', 'line'); f.style.cssText = 'flex:1;min-width:0;flex-wrap:nowrap;gap:6px'; f.append(T(w.name + (w.player ? (w.female ? ' (f)' : ' (m)') : ''))); const p = h('span'); p.style.cssText = 'width:36px;height:36px;flex:none;overflow:hidden'; p.innerHTML = book ? book.portrait(w.records[0], 36, 36) : ''; return [p, f, T(w.skill_name || '', { fill: DIM })]; }, label: w.name })),
  };
  let items = [], shown = 0;
  const addRows = () => {
    const sel = String(st.sel[st.tab]), end = Math.min(items.length, shown + 40), frag = document.createDocumentFragment();
    for (; shown < end; shown++) { const it = items[shown];
      if (it.head) { const gh = h('button', 'grp gtog'); gh.type = 'button'; gh.setAttribute('aria-expanded', String(it.head.shown)); gh.setAttribute('aria-label', it.head.label); const gm = h('span', 'gm'); gm.textContent = it.head.shown ? '-' : '+'; gh.append(gm, T(it.head.label + ' (' + it.head.n + ')', { fill: DIM }));
        gh.onclick = () => { if (MX.open.has(it.head.g)) MX.open.delete(it.head.g); else MX.open.add(it.head.g); const y = listEl.scrollTop; renderList(); listEl.scrollTop = y; }; frag.append(gh); continue; }
      const b = h('button', 'row'); b.type = 'button'; b.setAttribute('aria-label', it.label); b.dataset.id = String(it.id); if (String(it.id) === sel) b.classList.add('cur'); b.append(...it.build()); b.onclick = () => { st.sel[st.tab] = it.id; st.open.clear(); for (const r of listEl.querySelectorAll('.row.cur')) r.classList.remove('cur'); b.classList.add('cur'); renderDetail(); detail.scrollTop = 0; }; frag.append(b); }
    listEl.append(frag);
  };
  const renderList = () => {
    items = LISTS[st.tab](); shown = 0; listEl.replaceChildren(); listEl.scrollTop = 0;
    if (!items.length) { const gone = D.missing.filter(m => (st.tab === 'items' && /items_rom/.test(m)) || (st.tab === 'warriors' && /warriors_rom/.test(m)) || (st.tab === 'moves' && /moves_rom/.test(m)));
      listEl.append(P(st.tab === 'mechanics' && !MX.E ? (MX.err ? 'Could not load the mechanics: ' + MX.err : 'Loading the rules...') : gone.length ? 'Data missing in this build: ' + gone.join('; ') + '.' : 'Nothing matches.', { fill: DIM })); return; }
    const ix = items.findIndex(i => String(i.id) === String(st.sel[st.tab])); addRows(); while (ix >= shown) addRows();   // make sure the selected row exists, then scroll to it
    const cur = listEl.querySelector('.row.cur'); if (cur) listEl.scrollTop = Math.max(0, cur.offsetTop - listEl.clientHeight / 2);
  };
  listEl.addEventListener('scroll', () => { if (shown < items.length && listEl.scrollTop + listEl.clientHeight > listEl.scrollHeight - 200) addRows(); });
  listEl.addEventListener('keydown', e => {   // arrow keys walk the list
    const cols = Math.max(1, getComputedStyle(listEl).gridTemplateColumns.split(' ').length), step = { ArrowDown: cols, ArrowUp: -cols, ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step || (cols === 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))) return;   // Left / Right only with 2 columns
    const rows = [...listEl.querySelectorAll('.row')], i = rows.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault(); const n = rows[i + step]; if (n) { n.focus(); n.click(); n.focus(); } else if (step > 0 && shown < items.length) addRows();
  });
  const renderFilters = () => {
    filters.replaceChildren(); const f = st.f[st.tab], q = dsInput({ font: window.__dsFonts.small, k, value: st.q[st.tab], w: 120, label: 'Search' });
    q.onchange = v => { st.q[st.tab] = v; renderList(); }; const ql = h('span'); ql.style.cssText = 'flex:none;display:flex'; ql.append(T('Search', { fill: DIM })); filters.append(ql, q);
    const sel = (opts2, key, w) => { const s = dsSelect(opts2, f[key] ?? '', { font: window.__dsFonts.small, k, w, onChange: v => { f[key] = v === '' ? undefined : v; renderList(); } }); filters.append(s); };
    if (st.tab === 'dex') { sel([{ value: '', label: 'Any type' }, ...TYPES.map(t => ({ value: t, label: t }))], 'type', 70); sel([{ value: '', label: 'Any stage' }, { value: 0, label: 'Basic' }, { value: 1, label: 'Stage 1' }, { value: 2, label: 'Stage 2' }], 'stage', 70);
      if (team.size) { const b = dsButton('In my team', () => { f.team = !f.team; renderFilters(); renderList(); }, { k, w: buttonWidth('In my team'), on: !!f.team }); filters.append(b); } }
    if (st.tab === 'moves') { sel([{ value: '', label: 'Any type' }, ...TYPES.map(t => ({ value: t, label: t }))], 'type', 70); sel([{ value: '', label: 'Any category' }, ...Object.entries(CAT_NAME).map(([v, l]) => ({ value: v, label: l }))], 'cat', 84); sel([{ value: '', label: 'All moves' }, { value: 'rom', label: 'Conquest' }, { value: 'new', label: 'New' }], 'src', 70); }
    if (st.tab === 'mechanics') sel([{ value: '', label: 'Any kind' }, { value: 'rom', label: 'ROM' }, { value: 'design', label: 'Design choice' }, { value: 'unused', label: 'Not used' }], 'src', 110);
    if (st.tab === 'items') sel([{ value: '', label: 'Any kind' }, ...[...new Set(D.items.map(i => i.cat))].sort().map(c => ({ value: c, label: c }))], 'cat', 110);
  };
  // ---------------------------------------------------------------- detail pages
  const sec = (title, ...kids) => { const s = h('div', 'sec'); s.append(T(title, { fill: GOLD }), ...kids); return s; };
  const evoRow = (e, other, dir) => { const r = h('div', 'line'); r.style.gap = '10px'; r.append(T(dir === 'to' ? 'Evolves into' : 'Evolves from', { fill: DIM }), spChip(other), P(evoCondition(e) + '.', { fill: '#dfe7ff' })); r.lastChild.style.flex = '1'; r.lastChild.style.minWidth = '160px'; return r; };
  const speciesPage = s => {
    const p = h('div', 'stack'), top = h('div', 'line'), art = h('div'); art.style.cssText = 'flex:none;width:128px;height:128px;background:#0c1840;border:2px solid #4a6ab8;border-radius:4px'; art.innerHTML = bigArt(DATA, s.entry, 124, 124); if (s.entry) enlargeable(art, { url: bigArtUrl(DATA, s.entry), name: s.name, dex: s.dex });
    const info = h('div', 'stack'); info.style.cssText = 'flex:1;min-width:200px';
    const tl = h('div', 'line'); tl.append(...s.types.map(t => tIcon(t, 2)));
    const ab = s.abilities.filter(Boolean); const g = h('div', 'grid2'); g.append(T('Ability', { fill: DIM }), T(ab.join(' / ') || '-', { fill: GOLD }), T('Gender', { fill: DIM }), T(genderText(s.gender)), ...(s.legend ? [T('Kind', { fill: DIM }), T('Legendary', { fill: GOLD })] : []));
    info.append(T('#' + String(s.dex).padStart(3, '0') + '  ' + s.name, { big: true }), tl, g); top.append(art, info);
    // stats at a level (core formula via labs/design/stats.js) next to the base values
    const lv = h('div', 'line'), lvT = h('span'), slide = h('input'); slide.type = 'range'; slide.min = 1; slide.max = 100; slide.value = st.level; slide.setAttribute('aria-label', 'Level');
    const sTab = h('div', 'stack'); const draw = () => {
      const v = statsOf(s, st.level), cols = `${colW('Stat', 'Sp. Atk', 'Sp. Def', 'Defense', 'Attack', 'HP', 'Speed')}px ${colW('Lv 100', '999')}px minmax(60px,1fr) ${colW('Base', '999')}px`; sTab.replaceChildren();
      const hd = h('div', 'mrow'); hd.style.setProperty('--c', cols); hd.append(T('Stat', { fill: DIM }), T('Lv ' + st.level, { fill: DIM }), T('', {}), T('Base', { fill: DIM })); sTab.append(hd);
      for (const [n, key] of STAT_ROWS) { const r = h('div', 'mrow'), b = h('div', 'bar2'), f = h('b'); f.style.width = Math.min(100, s.base[key] / 1.8) + '%'; b.append(f); r.style.setProperty('--c', cols); r.append(T(n), T(String(v[key])), b, T(String(s.base[key]))); sTab.append(r); }
    };
    slide.oninput = () => { st.level = +slide.value; lvT.replaceChildren(T('Level ' + st.level)); draw(); }; lvT.append(T('Level ' + st.level)); lv.append(lvT, slide); draw();
    const evo = h('div', 'stack'); for (const e of s.from) evo.append(evoRow(e, e.a, 'from')); for (const e of s.to) evo.append(evoRow(e, e.b, 'to')); if (!s.from.length && !s.to.length) evo.append(P('Does not evolve.', { fill: DIM }));
    p.append(top, sec('Stats', lv, sTab), sec('Evolution', evo));
    p.append(sec('Moves learned by level', s.level.length ? moveTable(s.level.map(e => ({ lead: 'Lv ' + e.lv, move: e.move })), 'Level', 'l') : P('None.', { fill: DIM })));
    if (s.tutor.length) p.append(sec('Move tutors', moveTable(s.tutor.map(t => ({ lead: '-', move: t.move })), 'Via', 'u')));
    p.append(sec('TMs and HMs', s.machine.length ? moveTable(s.machine.map(m => ({ lead: D.slotOf.get(m.id) ?? '-', move: m })), 'Disc', 'm') : P('None.', { fill: DIM })));
    return p;
  };
  const learners = (m, tag) => {
    if (m.struggle) { const o = h('div', 'stack'); o.append(sec('Availability', P(m.avail, {})), sec('Learned by', P(m.notLearnable, { fill: '#ff9a9a' }))); return o; }
    const out = h('div', 'stack'); const byLv = [...m.level].sort((a, b) => a.sp.dex - b.sp.dex);
    out.append(sec('Learned by level', ...(byLv.length ? [(() => { const w = h('div', 'line'); for (const e of byLv) w.append(spChip(e.sp, '  Lv ' + e.lv)); return w; })()] : [P('No Pokémon learns it by level.', { fill: DIM })])));
    const slot = D.slotOf.get(m.id); out.append(sec(slot ? `Taught by ${slot}` : 'Taught by a TM or HM', ...(m.machine.length ? [(() => { const w = h('div', 'line'); for (const s of [...m.machine].sort((a, b) => a.dex - b.dex)) w.append(spChip(s)); return w; })()] : [P(slot ? 'No Pokémon in this game can learn it.' : 'Not on the TM / HM shelf.', { fill: DIM })])));
    return out;
  };
  const movePage = m => {
    const p = h('div', 'stack'), tl = h('div', 'line'); tl.append(tIcon(m.type, 2), T(m.name, { big: true }), ...(m.struggle ? [T('Not learnable', { fill: '#ff9a9a' })] : m.rom ? [] : [T('New move', { fill: GOLD })]));
    const g = h('div', 'grid2'); g.append(T('Category', { fill: DIM }), catT(m.category), T('Power', { fill: DIM }), T(num(m.power)), T('Accuracy', { fill: DIM }), T(num(m.accuracy)));
    if (m.struggle) g.append(T('Type', { fill: DIM }), T('Typeless'));
    if (m.placeholder) g.append(T('Status', { fill: DIM }), T('Plain hit for now', { fill: '#c9a46a' }));
    const an = h('div', 'anslot'); p.append(tl, g, sec('Animation', an), sec('Effect', effectBlock(m)), learners(m));
    import('./moveanim.js').then(mod => { if (an.isConnected || true) { const from = hist.length && hist[hist.length - 1].tab === 'dex' ? D.sp.get(hist[hist.length - 1].sel.dex) : null, a = mod.mountMoveAnim(D, m, { dsButton, buttonWidth, k, T }, opts.inGame ? { picker: false, atk: from?.dex } : {}); /* in-game Dex: no species pickers; attacker = the species page the player came from (else first learner), target = Quagsire (moveanim.js) */ an.append(a.el); window.__dexAnim = a; } }).catch(e => an.append(P('Animation unavailable: ' + e.message, { fill: '#c9a46a' })));
    return p;
  };
  const itemPage = i => {
    const p = h('div', 'stack'); p.append(T(i.name, { big: true }), T(i.cat + (i.price ? `  -  ${i.price} gold` : ''), { fill: DIM }), P(i.desc || '', {}));
    if (i.avail) p.append(P(i.avail, { fill: DIM }));
    if (i.note && i.note !== i.desc) p.append(sec('Details', P(i.note, { fill: '#dfe7ff' })));
    if (i.uses?.length) { const seen = new Set(), w = h('div', 'line'); for (const e of i.uses) { if (seen.has(e.a.dex + '>' + e.b.dex)) continue; seen.add(e.a.dex + '>' + e.b.dex); const r = h('div', 'line'); r.append(spChip(e.a), dsArrow({ k, fill: '#aab8e0' }), spChip(e.b)); w.append(r); } p.append(sec('Evolves', w)); }
    if (i.move) { const m = i.move, g = h('div', 'grid2'); g.append(T('Move', { fill: DIM }), mvLink(m), T('Type', { fill: DIM }), tIcon(m.type, 2), T('Category', { fill: DIM }), catT(m.category), T('Power', { fill: DIM }), T(num(m.power)), T('Accuracy', { fill: DIM }), T(num(m.accuracy))); p.append(g, sec('Effect', effectBlock(m)), learners(m)); }
    return p;
  };
  const warriorPage = w => {
    const p = h('div', 'stack'), top = h('div', 'line'), art = h('div'); art.style.cssText = 'flex:none;width:176px;height:176px;background:#0c1840;border:2px solid #4a6ab8;border-radius:4px;overflow:hidden'; art.innerHTML = book ? book.portrait(w.records[0], 176, 176) : ''; { const u = book?.portraitUrl(w.records[0]); if (u) enlargeable(art, { url: u, name: w.name }); }
    const info = h('div', 'stack'); info.style.cssText = 'flex:1;min-width:200px';
    const AREA = ['the Pokémon holding it', 'the holder and adjacent allies', 'all allies', 'all units under a skill'], FORM = w.ranks >= 3 ? 'Forms at holder level 40 and 60' : w.ranks === 2 ? 'Form at holder level 40' : 'No other forms';
    info.append(T(w.name + (w.player ? (w.female ? ' (female)' : ' (male)') : ''), { big: true }), T(FORM, { fill: DIM }));
    top.append(art, info);
    p.append(top, sec('Skill: ' + (w.skill_name || '-'), P(w.skillText || '-'), P(`Once per battle. Affects ${AREA[w.area] ?? 'its target'}${w.turns > 1 ? `, for ${w.turns} turns` : ''}.`, { fill: DIM })));
    if (w.passiveInfo) p.append(sec('Passive: ' + w.passiveInfo.name, P(w.passiveInfo.effect)));
    return p;
  };
  const PAGES = { mechanics: () => { if (!MX.E) return P(MX.err ? 'Could not load the mechanics: ' + MX.err : 'Loading the rules...', { fill: DIM }); const e = MX.E.find(x => x.id === st.sel.mechanics) ?? MX.E[0]; return mechanicsPage(e); }, dex: () => { const s = D.sp.get(st.sel.dex); return s ? speciesPage(s) : null; }, moves: () => { const m = D.mv.get(st.sel.moves); return m ? movePage(m) : null; },
    items: () => { const i = D.items.find(x => x.key === st.sel.items) ?? D.items[0]; return i ? itemPage(i) : null; }, warriors: () => { const w = D.warriors.find(x => String(x.group) === String(st.sel.warriors)) ?? D.warriors[0]; return w ? warriorPage(w) : null; } };
  function renderDetail() { let pg = null; try { pg = PAGES[st.tab](); } catch (e) { pg = P('Could not show this page: ' + e.message, { fill: RED }); } detail.replaceChildren(pg ?? P('Pick an entry on the left.', { fill: DIM })); }
  function renderAll() { renderTabs(); renderFilters(); renderList(); renderDetail(); detail.scrollTop = 0; }
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.artmodal') && !document.querySelector('.dx ~ .ds-tip') && !(e.target?.closest?.('input,textarea'))) { e.stopPropagation(); back(); } };
  addEventListener('keydown', onKey, true);
  renderAll();
  window.__dex = { st, nav, back, D, mxTexts: () => MX.texts ?? [] };
  return { destroy: () => removeEventListener('keydown', onKey, true), go: nav, st };
}

import { UI } from '../shared/uiprofile.js';
import { roleSpec } from '../shared/typescale.js';
import { txt } from '../shared/text.js';
// TEXT: every line of the card is a role of shared/typescale.js (name = title, stat names / table header / key labels = label, everything else = body); the card never picks a text size, it only decides its LAYOUT.
const bodyK = () => roleSpec('body').k;   // the body role's scale: a LAYOUT unit here (column widths, icon scale), never a text option
// SHARED MON INFO (single-player UI; design choice, not ROM): the ONE mon-info card (name, art, types, level, ability, stat grid, move table) used by every screen that shows a Pokémon's info
// (starter pick, wild encounter, recruit / replace, opponent preview, team screen, run-start summary, event pokemon) and the ONE move table every move list uses.
// Also the rule helper `tagged`: a label and its 'i' chip are one nowrap unit, so a chip never wraps onto its own line.
import { el, S, TYPE_NAMES, noteChip, infoChip, typeBadges, tagged, genderMark, genderOf, unitName } from './main.js';
import { typeIcon } from '../shared/typeicons.js';
import { bigImg } from './flow.js';
import { tipLoad, tipText } from '../skirmish/tip.js';
import { warriorName } from './flow.js';
import { moveInfo, moveChip, catIcon, statsOf, STAT_ROWS, SHORT, STAT_TIPS, levelChip, previewUnit, loadLevelsData } from './levels.js';

export { tagged, genderOf };

export const NO_ABILITY = 511;
/** The ability the core uses for a species: the first of ability1..3 that is set (core/src/data.ts). */
export const abilityOf = (S_, id) => { const p = S_.pokemonRows[id]; const a = [p.ability1, p.ability2, p.ability3].findIndex(x => x !== NO_ABILITY); return a < 0 ? null : { id: [p.ability1, p.ability2, p.ability3][a], name: p.abilities[a] }; };

// ---- MOVE TABLE: one 2D structure (COLUMNS x rows) -> one render. Column widths are computed ONCE from the measured ROM-font text and shared by the header and every row, so rows always align.
const COLUMNS = [
  { key: 'name', head: 'Move', align: 'l', text: m => m.name },
  { key: 'type', head: 'Type', align: 'c', icon: 35 },
  { key: 'cat', head: 'Cat', align: 'c', icon: 11 },
  { key: 'pow', head: 'Pow', align: 'r', text: m => m.power ? String(m.power) : '-', sample: '100' },
  { key: 'acc', head: 'Acc', align: 'r', text: m => m.acc ? String(m.acc) : '-', sample: '100' },
  { key: 'tip', head: '', align: 'c', icon: 20 },
];
const PAD = 4;   // px each side of a cell's content ... the gap between columns is 2 x 3
const cellNode = (col, m, key, k, maxW) => {
  if (col.key === 'type') { const b = el('span'); b.innerHTML = typeIcon(S.DATA, m.type, 1, TYPE_NAMES[m.type]); return b; }   // the compact 35 x 11 badge the original draws beside move names
  if (col.key === 'cat') return catIcon(m.cat, k);
  if (col.key === 'tip') return moveChip(key, m);
  return txt(col.text(m), 'body', { nowrap: true, ...(maxW ? { maxWidth: maxW } : {}) });
};
/** Rows x columns data for a list of move keys (null entries are skipped). */
export const moveRows = (keys, species = null) => keys.filter(x => x != null).map(key => ({ key, m: moveInfo(key, species) })).filter(r => r.m);
/** Render the move table of `keys`. opts: header (true), onRow(key, index) makes each row a button (the forget-move list), maxName (DS px cap of the name column, longer names are squeezed by the text's shrink mode),
 *  label(key, i) = aria-label of a button row. All columns get the same px template; one row height. */
/** Column widths (px) of the move table at scale k for `rows`; `avail` = px the table may use. fits = the Move column shows the longest name unsqueezed. */
export function tableWidths(rows, k, avail) {
  const sm = S.small, kk = Math.max(1, Math.round(k));
  const w = c => c.icon ? Math.max(c.icon + (c.key === 'cat' ? 2 : 0), c.head ? (sm.width(c.head) + 2) * kk : 0) : Math.max(...[sm.width(c.head), ...(c.sample ? [sm.width(c.sample)] : []), ...rows.map(r => sm.width(c.text(r.m)))]) * kk + 2 * kk;
  const widths = COLUMNS.map(c => Math.ceil(c.key === 'cat' ? Math.max(11 * Math.max(1, Math.round(k > S.k ? k * 0.75 : k / 2)) + 4, (sm.width('Cat') + 2) * kk) : w(c)) + 2 * PAD);
  const rest = widths.reduce((a, b, i) => a + (i ? b : 0), 0), room = avail - 4 - rest, natural = widths[0];
  widths[0] = Math.max(40, Math.min(natural, room));   // the name column takes what is left of the available width (a longer name is squeezed by the text's shrink mode)
  return { widths, fits: natural <= room };
}
export function moveTable(keys, { header = true, onRow = null, avail = 324, label = null, species = null } = {}) {
  const rows = moveRows(keys, species), k = bodyK(), kk = Math.max(1, Math.round(k));
  const { widths } = tableWidths(rows, k, avail);
  const rowH = Math.max(11 * kk, 12 * kk) + 8, tpl = widths.map(x => x + 'px').join(' ');
  const tb = el('div', 'mtab'); tb.style.cssText = `--cols:${tpl};--rh:${rowH}px;width:${widths.reduce((a, b) => a + b, 0) + 4}px`;
  if (header) { const h = el('div', 'mrow mhead'); for (const c of COLUMNS) { const d = el('div', 'mc ' + c.align); if (c.head) d.append(txt(c.head, 'label', { fill: '#9ab', nowrap: true })); h.append(d); } tb.append(h); }
  rows.forEach((r, i) => {
    const row = onRow ? el('button', 'mrow pick') : el('div', 'mrow'); if (i % 2) row.classList.add('alt');
    if (onRow) { row.onclick = () => onRow(r.key, i); row.setAttribute('aria-label', label ? label(r.key, i) : r.m.name); }
    for (const c of COLUMNS) { const d = el('div', 'mc ' + c.align); d.append(cellNode(c, r.m, r.key, k, c.key === 'name' ? widths[0] - 2 * PAD : 0)); row.append(d); }
    if (UI.mobile && !onRow) { row.style.cursor = 'pointer'; row.addEventListener('click', e => { if (e.target.closest('i.info')) return; e.stopPropagation(); row.querySelector('i.info')?.click(); }); }   // mobile profile: the whole move row is the target of its (i) mark (the mark alone is 13 screen px), no hover needed; stopPropagation: the card behind picks the Pokemon, a row tap only reads the move
    tb.append(row);
  });
  return tb;
}

// ---- CARD LAYOUT: the card's text never changes size (roles). The card has ONE width, the least at which the stat grid (3 x 2 cells of label + value + chip, 3-digit values) and the move table (the longest move
// name of the game shown whole) fit at the roles' sizes. A window narrower than that holds fewer cards per row (the rows wrap: the tiles STACK, the page scrolls) and below one card's width the card takes the window (the grid then wraps to fewer columns).
const CHIP = 18, TAG_GAP = 4, SGAP = 6;   // 'i' chip px, gap inside a label+value+chip unit, gap between stat cells (index.html .tag / mapui.css .sgrid)
const FRAME = 36;                         // .win border 3 + padding 12 each side
/** Width one stat cell needs (px): the widest 'label value chip' unit at the roles' sizes. */
function statCellNeed(st, deltas) {
  const sm = S.small, kk = bodyK(); let need = 0;
  for (const [n, key] of STAT_ROWS) need = Math.max(need, (sm.width(SHORT[n] ?? n) + sm.width(String(st[key])) + 4) * kk + TAG_GAP * 2 + CHIP + (deltas?.[key] ? TAG_GAP + (sm.width('+' + deltas[key]) + 2) * kk : 0));
  return need;
}
let longestMove = null;
/** The longest move name of the game's move table (cached): the widest Move cell any card can need. */
const longestName = () => longestMove ??= Object.values(S.bdata?.moves ?? {}).reduce((a, m) => (m?.name?.length ?? 0) > a.length ? m.name : a, '');
let needCache = null;
/** Outer width (px) every mon-info card needs at the roles' sizes (same for all cards, so tiles side by side match). */
export function cardNeed({ deltas = null } = {}) {
  if (needCache && !deltas) return needCache;
  const st = Object.fromEntries(STAT_ROWS.map(([, key]) => [key, 999])), row = { key: -1, m: { name: longestName(), power: 100, acc: 100, type: 0, cat: 'physical' } };
  const table = tableWidths([row], bodyK(), 1e5).widths.reduce((a, b) => a + b, 0) + 4;
  const w = Math.ceil(Math.max(3 * statCellNeed(st, deltas) + 2 * SGAP, table) + FRAME);
  return deltas ? w : (needCache = w);
}
/** Card width (px) in a viewport `vw` wide: the card's own need, or the window (minus page padding) when that is narrower. Cards in a `.row` (flex-wrap) fill each row and STACK when the row is full. */
export const cardWidth = (vw = innerWidth) => Math.max(200, Math.min(vw - 32, cardNeed()));

// ---- STAT GRID: 3 columns x 2 rows of equal cells (inner width / 3); each cell = label + value + 'i' chip as ONE nowrap unit (the chip never wraps)
export function statGridOf(u, { deltas = null } = {}) {
  const st = statsOf(u), g = el('div', 'sgrid');
  for (const [n, key] of STAT_ROWS) g.append(tagged(txt(SHORT[n] ?? n, 'label', { fill: '#9ab', nowrap: true }), txt(String(st[key]), 'body', { nowrap: true }), deltas && deltas[key] ? txt('+' + deltas[key], 'body', { fill: '#9fe89f', nowrap: true }) : null, noteChip(STAT_TIPS[n])));
  return g;
}

/** THE mon-info card. `u` = a run unit or a previewUnit (species, level, moves, bonus). opts: art (px, 0 = none), width (px; default cardWidth(), the card's own need),
 *  frame (true: a 'win card' window; false: the bare body for a parent that already frames; the parent's frame is assumed to be the same .win, so `width` is its outer width),
 *  top / bottom: extra nodes of a screen (XP bar after the level line; warrior / item rows after the table) -- the layout itself never changes. Text: name = title, the rest body / label (no size option). */
export async function monCard(u, { art = 96, width = cardWidth(), frame = true, top = [], bottom = [], moveOpts = {} } = {}) {
  await loadLevelsData();   // the card is the level model's (Level, level stats): a card drawn with no run (Hall of Fame from the title) must have the design data first; cached after the first load, throws the build hint when the pack lacks it
  const sp = S.D.species[u.species], c = frame ? el('div', 'win card ds-static') : el('div', 'optbody'); if (frame) c.style.width = width + 'px';
  const inner = width - FRAME, ab = abilityOf(S, u.species), unit = u.bonus ? u : { ...u, bonus: [...(S.core.BONUS ?? [15, 15, 15, 15])] }, kc = bodyK();
  c.dataset.moncard = kc; c.style.setProperty('--card-inner', inner + 'px');
  c.append(tagged(txt(unitName(u), 'title', { nowrap: true, maxWidth: Math.max(60, inner - 30) }), genderMark(genderOf(u), { role: 'title' })));
  if (S.core.hasNickname(u)) c.append(txt(sp.name, 'body', { fill: '#9ab', nowrap: true, maxWidth: inner }));   // NICKNAMES: the species stays visible under the nickname
  if (art) c.append(await bigImg(u.species, art));
  const tb = el('span', 'line'); tb.innerHTML = sp.types.filter(i => i < 17).map(i => typeIcon(S.DATA, i, kc, TYPE_NAMES[i])).join(' ');
  c.append(tb, tagged(txt('Level ' + u.level, 'body', { nowrap: true }), levelChip()), ...top, statGridOf(unit));
  c.append(moveTable(u.moves ?? [], { avail: inner, species: u.species, ...moveOpts }));
  if (ab) c.append(tagged(txt(ab.name, 'body', { fill: '#ffd24a', nowrap: true, maxWidth: inner - 30 }), infoChip('ability', ab.id, ab.name)));
  if (u.warlord !== undefined && u.warlord >= 0) c.append(warriorSkillLine(u.warlord));   // warrior + skill + chip + passive, one place for every context
  c.append(...bottom);
  return c;
}
export const SKILL_FILL = '#7fe0ff';     // the existing DS accent of Warrior Skills (name colour everywhere)
export const PASSIVE_FILL = '#ffb870';   // the passive's own accent (distinct from the skill's blue; design choice, not ROM)

// ---- WARRIOR TEXT: THE one formatter for every warrior-related name / Tip / chip. Skill text = the reworked wording of data/design/warrior_skills.json (S.skillOverlay) when the
// skill was reworked, else the ROM text of the skill Tip; passive text = core PASSIVES. Nothing else builds a skill / passive string or chip.
/** Full description of a skill ({ name, id, desc } from the book): our overlay text, else the ROM message (Tip text), else the book's. */
export const skillDesc = sk => S.skillOverlay?.get(sk.id) || tipText('skill', sk.id) || sk.desc || '';
/** The 'i' chip of a warrior's skill: the ROM Tip for an unchanged skill, a plain note with the overlay text for a reworked one. */
export function skillChip(sk) { return S.skillOverlay?.has(sk.id) ? noteChip(sk.name + ': ' + S.skillOverlay.get(sk.id)) : infoChip('skill', sk.id, sk.name); }
/** The passive id of warrior record `wid` (null when none / no table). */
export const passiveIdOf = wid => wid >= 0 && S.core?.passiveOfWarriorId ? S.core.passiveOfWarriorId(S.D, wid) : null;
export const passiveChip = pid => noteChip(S.core.passiveName(pid) + ': ' + S.core.passiveText(pid));
/** The record whose ART shows a warrior of wardrobe form `rank` (follow the nextRank chain from the rank-1 record `wid`; the skill / passive stay the record `wid`'s). */
export function formOf(wid, rank = 1) { let id = wid; for (let r = 1; r < rank; r++) { const nx = S.D.warlords[id]?.nextRank; if (nx === undefined || nx < 0) break; id = nx; } return id; }
/** The owned warrior's wardrobe form (1..3), 1 when it is not owned. */
export const rankOf = wid => S.run?.warriors?.find(w => w.id === wid)?.rank ?? 1;
/** The warrior's portrait box (the form's art when owned at rank 2 / 3). */
export function portraitOf(wid, w, h, rank = rankOf(wid)) { const d = el('div'); d.innerHTML = S.book ? S.book.portrait(formOf(wid, rank), w, h) : ''; d.style.cssText = `width:${w}px;height:${h}px`; return d; }
/** The passive line: 'Passive' label, the passive's name in its accent colour and its 'i' chip (one nowrap unit). null without a passive. */
export function passiveLine(wid) {
  const pid = passiveIdOf(wid); if (!pid) return null;
  return tagged(txt('Passive:', 'label', { fill: '#9ab', nowrap: true }), txt(S.core.passiveName(pid), 'body', { fill: PASSIVE_FILL, nowrap: true }), passiveChip(pid));
}
/** The warrior's name (form label when `rank` > 1), then their SKILL name in the skill accent colour and its 'i' chip, then the passive line. THE shared implementation: every mon-info / team card uses it. */
export function warriorSkillLine(wid, rank = rankOf(wid)) {
  const sk = wid >= 0 ? S.book?.skill(wid) : null;
  return el('div', 'stack', txt(warriorName(formOf(wid, rank)), 'body', { nowrap: true }), skillLine(wid), passiveLine(wid));
}
/** The skill line: 'Skill:' label (same style as 'Passive:'), the skill name in its accent colour and its 'i' chip (one nowrap unit). null without a skill. */
export function skillLine(wid) {
  const sk = wid >= 0 ? S.book?.skill(wid) : null; if (!sk) return null;
  return tagged(txt('Skill:', 'label', { fill: '#9ab', nowrap: true }), txt(sk.name, 'body', { fill: SKILL_FILL, nowrap: true }), skillChip(sk));
}
/** Warrior select screens (start pick, camp): the skill's name and FULL description inline, then the passive's name (accent colour) and its description. No chips while choosing. */
export async function skillText(wid, width = 320) {
  const sk = wid >= 0 ? S.book?.skill(wid) : null, box = el('div', 'stack'); if (!sk) return box;
  await tipLoad(S.DATA);
  const wrap = x => txt(x, 'body', { maxLines: 8, maxWidth: width, align: 'left' }), body = skillDesc(sk), pid = passiveIdOf(wid);
  box.append(txt('Skill: ' + sk.name, 'title', { fill: SKILL_FILL, maxWidth: width, nowrap: true }), ...(body ? [wrap(body)] : []));
  if (pid) box.append(txt('Passive: ' + S.core.passiveName(pid), 'title', { fill: PASSIVE_FILL, maxWidth: width, nowrap: true }), wrap(S.core.passiveText(pid)));
  return box;
}
/** An offered Pokémon that is not in the team yet (starter / wild / event): the same card from its level and the engine's fresh moves. */
export const offerCard = (species, level, opts) => monCard(previewUnit(species, level), opts);

// ---- RUNTIME AUDIT (debug): window.__cardAudit() -> every text / chip / icon rectangle of every mon-info card checked against its card, its clipping cell and the other cards. [] = clean.
const LEAF = '.dstext,i.info,img.typeicon,canvas.t', hit = (a, b, m = 0.5) => a.left < b.right - m && b.left < a.right - m && a.top < b.bottom - m && b.top < a.bottom - m;
window.__cardAudit = (root = document) => {
  const out = [], cards = [...root.querySelectorAll('[data-moncard]')], rects = cards.map(c => c.getBoundingClientRect());
  const nm = n => (n.dataset?.dsText ?? n.getAttribute?.('aria-label') ?? n.className?.toString?.() ?? n.tagName).slice(0, 24);
  cards.forEach((c, ci) => {
    const cr = rects[ci], pad = c.classList.contains('win') ? 3 : 0, leaves = [...c.querySelectorAll(LEAF)].filter(n => !n.closest('.dstext') || n.classList.contains('dstext'))
      .filter(n => !(n.classList.contains('dstext') && n.parentElement.closest('.dstext')) && !n.closest('i.info') || n.matches('i.info'));
    const lr = leaves.map(n => n.getBoundingClientRect());
    leaves.forEach((n, i) => {
      const r = lr[i]; if (!(r.width > 0)) return;
      if (r.left < cr.left + pad - 0.5 || r.right > cr.right - pad + 0.5 || r.top < cr.top + pad - 0.5 || r.bottom > cr.bottom - pad + 0.5) out.push({ kind: 'outside-card', card: ci, node: nm(n), rect: [r.left, r.right], cardRect: [cr.left, cr.right] });
      const cell = n.closest('.mc'); if (cell) { const q = cell.getBoundingClientRect(); if (r.left < q.left - 0.5 || r.right > q.right + 0.5) out.push({ kind: 'outside-cell', card: ci, node: nm(n) }); }
      rects.forEach((o, oi) => { if (oi !== ci && hit(r, o)) out.push({ kind: 'on-neighbour', card: ci, other: oi, node: nm(n) }); });
      for (let j = i + 1; j < leaves.length; j++) if (hit(r, lr[j]) && !leaves[j].contains(n) && !n.contains(leaves[j]) && !(n.matches('img') || leaves[j].matches('img') ? false : false)) out.push({ kind: 'overlap', card: ci, a: nm(n), b: nm(leaves[j]) });
    });
  });
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) if (hit(rects[i], rects[j])) out.push({ kind: 'cards-overlap', a: i, b: j });
  return out;
};

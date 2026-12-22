// MECHANICS ENTRIES: the shared content of the Mechanics Dex (the standalone lab labs/mechanics and the 'Mechanics' tab of the Dex, labs/dex/dex.js).
// ONE place for the text: both import buildEntries(). Every entry is tagged ROM (kept Conquest behaviour) or DESIGN (our own choice, NOT ROM).
// Numbers come from the rules engine (core/dist/core.js exports) and the loaded data pack, not retyped (tools/sp_lint.mjs checks that no bare number is typed in a body).
import { TYPES } from '../dex/data.js';
import { loadTypeIcons, typeIcon } from '../shared/typeicons.js';
import { infoGlyph } from '../shared/dsui/dsText.js';
import { groupMoves, moveDexHref, cellKindMoves, GUARD_FAMILIES } from './movegroups.js';
export { loadTypeIcons };
const GOLD = '#ffd24a', DIM = '#9ab', GREEN = '#9be8a0', ORANGE = '#ffb070', YEL = '#f8d230', GREY = '#b8b8b8';
const h = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const x of kids) if (x != null) e.append(x); return e; };
const CSS = `
.mx{container-type:inline-size;display:flex;flex-direction:column;gap:8px;box-sizing:border-box;height:100%;width:100%;padding:10px;color:#fff;line-height:1.4}
.mx *{box-sizing:border-box}.mx [hidden]{display:none!important}
.mx .win{background:#1c2c66;border:3px solid #e8eef8;outline:3px solid #4a6ab8;border-radius:6px;padding:8px 10px;box-shadow:0 4px 14px #0008}
.mx .bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.mx .sp{flex:1}
.mx .main{flex:1;min-height:0;display:grid;grid-template-columns:minmax(230px,320px) 1fr;gap:12px}
.mx .pane{min-height:0;min-width:0;display:flex;flex-direction:column;gap:6px}.mx .scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
.mx .row{display:flex;align-items:center;gap:8px;width:100%;min-height:38px;padding:2px 8px;margin:0 0 3px;background:#10204e;border:2px solid #4a6ab8;border-radius:4px;color:#fff;text-align:left;cursor:pointer;touch-action:manipulation}
.mx .row.cur{background:#2a3c78;border-color:#ffd24a}.mx .row:focus-visible{outline:2px solid #ffd24a}@media (hover:hover) and (pointer:fine){.mx .row:hover{border-color:#ffd24a}}
.mx .grp{margin:8px 0 3px}.mx .stack{display:flex;flex-direction:column;gap:8px;min-width:0}.mx .line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.mx .tag{display:inline-flex;flex:none;padding:1px 6px;border-radius:3px;border:2px solid}.mx .tag.rom{border-color:#4a9a5a;background:#12351f}.mx .tag.unused{border-color:#5a6a8a;background:#1a2244}.mx .row.unused{opacity:.65;background:#0c1840}.mx .tag.design{border-color:#c98a3a;background:#3a2410}
.mx .tbl{display:grid;gap:3px 12px;align-items:center;padding:6px 8px;background:#0c1840;border:2px solid #2a3c78;border-radius:4px}.mx .tbl>*{min-width:0}
.mx .chip{display:inline-flex;align-items:center;padding:0 5px;min-height:18px;border:2px solid;border-radius:2px}
.mx .ctl{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:6px 8px;background:#0c1840;border:2px solid #4a6ab8;border-radius:4px}
.mx input[type=range]{width:min(260px,100%);accent-color:#ffd24a;padding:0;background:none;border:0}
.mx button.gtog,.dx button.gtog{display:flex;align-items:center;gap:6px;width:100%;background:none;border:0;padding:4px 2px;color:#fff;cursor:pointer;text-align:left;touch-action:manipulation}.mx button.gtog .gm,.dx button.gtog .gm{flex:none;width:12px;height:12px;color:#ffd24a;background:linear-gradient(currentColor,currentColor) center/10px 2px no-repeat,linear-gradient(currentColor,currentColor) center/2px 10px no-repeat}.mx button.gtog[aria-expanded=true] .gm,.dx button.gtog[aria-expanded=true] .gm{background:linear-gradient(currentColor,currentColor) center/10px 2px no-repeat}.mx button.gtog:focus-visible,.dx button.gtog:focus-visible{outline:2px solid #ffd24a}.dx button.gtog{grid-column:1/-1;width:100%;margin:6px 0 3px;padding:4px 8px;background:#1c2c66;border:2px solid #4a6ab8;border-radius:4px}html.ui-mobile .mx button.gtog,html.ui-mobile .dx button.gtog{min-height:var(--hit,48px)}
.mx details.mg{margin:0;border:2px solid #2a3c78;border-radius:4px;background:#0c1840}.mx details.mg>summary{cursor:pointer;padding:4px 8px;min-height:30px;display:flex;align-items:center;gap:8px;list-style:none;touch-action:manipulation}.mx details.mg>summary::-webkit-details-marker{display:none}.mx details.mg>summary::before{content:'';color:#ffd24a;width:12px;height:12px;flex:none;background:linear-gradient(currentColor,currentColor) center/10px 2px no-repeat,linear-gradient(currentColor,currentColor) center/2px 10px no-repeat}.mx details.mg[open]>summary::before{background:linear-gradient(currentColor,currentColor) center/10px 2px no-repeat}.mx details.mg>summary:focus-visible{outline:2px solid #ffd24a}.mx details.mg>.mgb{padding:2px 8px 8px;display:flex;flex-direction:column;gap:6px}
.mx .mv{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.mx .mi{position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:#e8eef8;border:1px solid #4a6ab8;cursor:pointer;padding:0;touch-action:manipulation}.mx .mi:focus-visible{outline:2px solid #ffd24a}html.ui-mobile .mx .mi::after{content:'';position:absolute;inset:calc((18px - var(--hit,48px)) / 2)}
.mx canvas.t{image-rendering:pixelated;display:block}
html.ui-mobile .mx .row{min-height:var(--hit,48px)}html.ui-mobile .mx input[type=range]{height:var(--hit,48px)}
@media (max-width:760px){.mx .main{grid-template-columns:1fr;grid-template-rows:minmax(150px,34%) 1fr}}
`;
if (typeof document !== 'undefined' && !document.getElementById('mx-style')) { const s = document.createElement('style'); s.id = 'mx-style'; s.textContent = CSS; document.head.append(s); }

import { affinityRows } from './affinity.js';
const SIGN = v => (v > 0 ? '+' : '') + v;
const pct = f => Math.round((f - 1) * 100);
const TERRAIN_EXTRA = { 17: 'Sand', 18: 'Soil', 19: 'Snow', 20: 'Swamp', 21: 'Bog', 22: 'Scaffolding' };   // the game's terrain name list past the 17 types
const terrainName = id => id < 17 ? TYPES[id] : TERRAIN_EXTRA[id] ?? 'Blocked tile';
export { h, GOLD, DIM, GREEN, ORANGE, YEL, GREY, SIGN, pct };
export const ROM = 'rom', DES = 'design';
/** env: { core, D (data pack data), DATA (viewer url), T, P (text helpers, caller's scale), k, dev, openMove, moveName, hasMove }. openMove(id) = what the 'i' of a listed move does (the Dex: open that Movedex page in place); without it the 'i' is a link that opens the Move Dex page in a new tab. moveName(row) = the node for a move's name (the Dex: a link to its page); hasMove(id) = false hides the 'i' of a move the caller cannot open. dev = the standalone lab: adds the dev notes, the source lines, the replaced original behaviour and the 'Not used in game' entries; the Dex passes no dev flag (player-facing text only). Returns { E, GROUPS }. */
export async function buildEntries({ core, D, DATA, T, P, k, dev = false, openMove = null, moveName = null, hasMove = () => true }) {
  const dv = (...mk) => (dev ? mk.map(f => f()) : []);   // each argument is a thunk, so a dev text is never even built for the Dex   // dev-only paragraphs (the standalone lab page): process notes, engine words; never shown in the player's Dex
  const H = s => T(s, { big: true, fill: GOLD });
  /** The shared 'i' chip of one move: opens that move's Move Dex entry (a button calling openMove, or a link in a new tab). */
  const moveChip = m => {
    if (!hasMove(m.id)) return null;
    const label = m.name + ' (open in the Move Dex)';
    if (openMove) { const b = h('button', 'mi'); b.type = 'button'; b.setAttribute('aria-label', label); b.append(infoGlyph()); b.onclick = () => openMove(m.id); return b; }
    const a = h('a', 'mi'); a.href = moveDexHref(m.id, new URL('../dex/index.html', import.meta.url).href); a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-label', label); a.append(infoGlyph()); return a;
  };
  const moveItem = (m, icon = false) => { const r = h('span', 'mv'); if (icon) r.append(tIcon(m.type)); r.append(moveName ? moveName(m) : P(m.name)); const c = moveChip(m); if (c) r.append(c); return r; };
  /** A collapsible heading (native details): open by default, so nothing is hidden until the player folds it. */
  const fold = (title, kids, open = true) => { const d = h('details', 'mg'), s = h('summary'); s.append(T(title, { fill: GOLD })); const b = h('div', 'mgb'); b.append(...kids); d.append(s, b); d.open = open; return d; };
  const tIcon = type => { const s = h('span'); s.style.cssText = 'display:inline-flex;flex:none;line-height:0'; s.innerHTML = typeIcon(DATA, TYPES.indexOf(type), 1, type); return s; };
  // The game's own terrain tile pictures (stills stl_chikei, one 32 px picture per terrain id), with the terrain name under them.
  const tile = (id, label = true) => { const w = h('span'); w.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin-right:8px'; const i = h('i'); i.style.cssText = `display:block;width:32px;height:32px;image-rendering:pixelated;background:url(${DATA}stills/stl_chikei/${String(id).padStart(3, '0')}.png) 0 0/32px 32px no-repeat`; i.setAttribute('role', 'img'); i.setAttribute('aria-label', terrainName(id)); w.append(i); if (label) w.append(T(terrainName(id), { fill: DIM })); return w; };
  const tiles = (ids, label = true) => { const r = h('div', 'line'); r.append(...ids.map(i => tile(i, label))); return r; };
  // Small canvas diagrams, labels in the ROM small font (like the rest of the page). draw(g) gets { c, x (2d context), txt(str, cx, y, fill) }.
  const diagram = (w, hgt, draw) => {
    const c = document.createElement('canvas'), x = c.getContext('2d'), f = window.__dsFonts.small; c.width = w; c.height = hgt; c.className = 't'; c.style.cssText = `width:${w * 2}px;max-width:100%;height:auto;image-rendering:pixelated;background:#0c1840;border:2px solid #2a3c78;border-radius:4px`; x.imageSmoothingEnabled = false;
    draw({ c, x, txt: (str, cx, y, fill = '#fff') => { const t = f.draw(str, fill, '#0c1840'); x.drawImage(t, Math.round(cx - t.width / 2), y); } });
    c.setAttribute('role', 'img'); return c;
  };
  const chip = (s, col, ink = '#2a1a00') => { const c = h('span', 'chip'); c.style.cssText = `background:${col};border-color:${col === YEL ? '#b87810' : '#707070'}`; c.append(T(s, { fill: ink, halo: col })); return c; };   // the outline takes the chip colour, like the in-game bonus tab (hud.js bonusTab): the default dark halo showed as a black shadow on the yellow / grey chip
  const table = (cols, head, rows) => {   // cols: CSS grid template; cells are strings or nodes
    const t = h('div', 'tbl'); t.style.gridTemplateColumns = cols;
    for (const x of head) t.append(T(x, { fill: DIM }));
    for (const r of rows) for (const c of r) t.append(typeof c === 'string' ? P(c) : c);
    return t;
  };
  const slider = (label, min, max, val, on, signed = true) => {
    const w = h('div', 'ctl'), out = h('span'), r = h('input'); r.type = 'range'; r.min = min; r.max = max; r.step = 1; r.value = val; r.setAttribute('aria-label', label);
    const upd = () => { out.replaceChildren(T(label + ': ' + (signed ? SIGN(+r.value) : r.value), { fill: GOLD })); on(+r.value); };
    r.oninput = upd; w.append(out, r); return { el: w, upd };
  };

  // Which cell kinds any move can actually create (data/design/moves.json, the design move set): the rest exist in the engine only.
  let usedKinds = null; try { const t = await (await fetch(new URL('../../data/design/moves.json', import.meta.url))).text(); usedKinds = new Set([...t.matchAll(/"cell"\s*:\s*"([a-z_]+)"/g)].map(m => m[1])); } catch {}
  let guardMoves = []; try { guardMoves = (await (await fetch(new URL('../../data/design/moves.json', import.meta.url))).json()).data.filter(m => m.effect && ['protect', 'counter', 'screen', 'substitute'].includes(m.effect.kind)); } catch {}
  const frac = f => f ? f[0] + '/' + f[1] : '', GUARD_NAME = { protect: 'Protect', counter: 'Counter', screen: 'Screen', substitute: 'Substitute' };
  const guardText = m => { const e = m.effect;
    if (e.kind === 'protect') return (e.variant === 'endure' ? 'Survives every hit with at least 1 HP' : 'Blocks every attack') + (e.blocks && e.blocks !== 'all' ? ', but only ' + ({ melee: 'melee (adjacent) attacks', ranged: 'ranged attacks', spread: 'area attacks' }[e.blocks]) : '') + (e.radius ? `; also covers allies within ${e.radius} cell${e.radius > 1 ? 's' : ''}` : '') + ', until the user\'s next phase.';
    if (e.kind === 'counter') return `Sends back ${e.mult[0] === e.mult[1] * 2 ? 'twice' : (e.mult[0] / e.mult[1]) + ' times'} the damage taken from ${e.against === 'any' ? 'any attack' : e.against + ' attacks'}, until the user\'s next phase.`;
    if (e.kind === 'screen') return e.screen === 'status' ? `Your whole side cannot get a status condition for ${e.turns} rounds.` : `Your whole side takes ${frac(e.reduction)} less ${e.screen} damage for ${e.turns} rounds.`;
    return `Costs ${frac(e.cost)} of the user's max HP (at least 1; fails if the user would not keep any HP, or already has a decoy) and leaves a decoy with that much HP, shown as a small pink shield chip with its HP beside the unit. A hit that lands on the unit takes its damage off the decoy instead: the unit loses nothing, no effect of the move reaches it, and damage beyond the decoy's HP is lost. A move that only changes the target is blocked. A missed move does not touch it. It lasts until it breaks ("Decoy broke!").`; };
  const guardTable = kind => { const ms = guardMoves.filter(m => m.effect.kind === kind); return ms.length ? table('auto 1fr', ['Move', 'What it does'], ms.map(m => { return [moveItem(m, true), guardText(m)]; })) : null; };
  const isUsed = id => !usedKinds || usedKinds.has(id);
  // ---- numbers read from the rules engine and the data pack
  const FD = core.FLANK_DAMAGE_PCT_PER_STEP, FH = core.FLANK_HIT_PCT_PER_STEP, SL = core.STEP_LIMITS, HL = D.range.heightLimit;
  const contact = { category: core.HEIGHT_MOVE_CATEGORIES[0] };   // a stand-in contact move for core.heightFactor
  const hf = d => core.heightFactor(contact, d), tabOf = (n, d) => ({ tot: Math.round(((1 + FD * n / 100) * hf(d) - 1) * 100), why: [n ? (n >= 2 ? 'BACK' : 'SIDE') : '', hf(d) > 1 ? 'HIGH' : hf(d) < 1 ? 'LOW' : ''].filter(Boolean).join(' + ') });
  const tabChips = (n, d) => { const t = tabOf(n, d), box = h('div', 'stack'); box.style.gap = '3px';
    if (!t.tot) { box.append(P('No tab is drawn: both factors are exactly 1.0.', { fill: DIM })); return box; }
    const col = t.tot > 0 ? YEL : GREY, row = h('div', 'line'); row.append(chip(SIGN(t.tot) + '%', col)); const why = h('div', 'line'); why.append(chip(t.why, col)); box.append(row, why); return box; };

  // ---- diagrams (top view of the flank; side view of height), numbers from the core constants
  const flankDiagram = () => diagram(300, 150, ({ x, txt }) => {
    const S = 28, cx = 150, cy = 68, cell = (gx, gy, fill) => { x.fillStyle = fill; x.fillRect(cx + gx * S - S / 2 + 1, cy + gy * S - S / 2 + 1, S - 2, S - 2); }, arrow = (gx, gy, dx, dy, col) => { const px = cx + gx * S, py = cy + gy * S; x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 2; x.beginPath(); x.moveTo(px - dx * 8, py - dy * 8); x.lineTo(px + dx * 8, py + dy * 8); x.stroke(); x.beginPath(); x.moveTo(px + dx * 11, py + dy * 11); x.lineTo(px + dx * 3 - dy * 5, py + dy * 3 + dx * 5); x.lineTo(px + dx * 3 + dy * 5, py + dy * 3 - dx * 5); x.fill(); };
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) cell(gx, gy, '#1c2c66');
    cell(0, 0, '#2d5fd0'); arrow(0, 0, 0, -1, '#fff');   // defender, facing up
    cell(0, -1, '#6a6a74'); arrow(0, -1, 0, 1, '#fff');   // attacker in front, facing the defender
    cell(-1, 0, '#c9a020'); arrow(-1, 0, 1, 0, '#3a2400'); cell(1, 0, '#c9a020'); arrow(1, 0, -1, 0, '#3a2400');
    cell(0, 1, YEL); arrow(0, 1, 0, -1, '#3a2400');
    txt('Blue = defender', 58, 4, '#9ab'); txt('Front +0%', cx, 4, '#fff');
    for (const sx of [cx - S * 1.5 - 42, cx + S * 1.5 + 42]) { txt('Side', sx, cy - 12, YEL); txt(SIGN(FD) + '% / ' + SIGN(FH) + '%', sx, cy, YEL); }
    txt('Back ' + SIGN(2 * FD) + '% / ' + SIGN(2 * FH) + '%', cx, cy + S * 1.5 + 6, YEL); txt('damage / hit chance. Arrows show which way each unit faces.', cx, 138, '#9ab');
  });
  const heightDiagram = () => diagram(250, 150, ({ x, txt }) => {
    const U = 13, base = 120, W = 24, ds = [3, 2, 1, 0, -1, -2, -3], colX = i => 6 + i * 30;   // columns = the attacker's height relative to the target (the blue column at the right)
    ds.forEach((d, i) => { const top = base - (d + 4) * U, f = hf(d), col = f > 1 ? YEL : f < 1 ? GREY : '#6a8ad0';
      x.fillStyle = col; x.fillRect(colX(i), top, W, base - top + 1); x.fillStyle = '#0c1840'; x.fillRect(colX(i), top, W, 2);
      txt(f === 1 ? 'x1' : 'x' + f.toFixed(1), colX(i) + W / 2, top - 12, col); txt((d > 0 ? '+' : '') + d, colX(i) + W / 2, base + 4, '#9ab'); });
    x.fillStyle = '#2d5fd0'; x.fillRect(colX(7), base - 4 * U, W, 4 * U + 1); txt('Target', colX(7) + W / 2, base - 4 * U - 12, '#fff');
    txt('Attacker height compared with the target', 125, 140, '#9ab');
  });
  // ---- entries
  const E = [
    { id: 'facing', grp: 'Position', title: 'Facing', src: ROM, cite: '',
      body: () => [P('Every unit faces north, east, south or west. When you attack you pick a direction, not a cell, and the unit turns to that facing. Facing does nothing by itself: it is the input of the flank bonus (see Flank and back attacks), because the game compares the attacker\'s facing with the defender\'s.'),
        P('So the way a unit ends its attack decides how exposed it stays against the next one. The enemy AI weighs this too: it looks at every reachable cell and every facing and picks the best damage times hit chance.', { fill: DIM })] },
    { id: 'flank', grp: 'Position', title: 'Flank and back attacks', src: ROM, cite: 'core/src/damage.ts flankValue',
      body: () => [P(`Hit a unit from the side and you deal ${SIGN(FD)}% damage and gain ${SIGN(FH)}% hit chance. Hit it from behind and the bonus doubles: ${SIGN(2 * FD)}% damage and ${SIGN(2 * FH)}% hit chance. The game works out "side" and "back" from the defender's facing, the attacker's facing and the cell of the move's range shape the defender stands on.`),
        table('auto 1fr 1fr', ['Position', 'Damage', 'Hit chance'], [0, 1, 2].map(n => [['Front', 'Side', 'Back'][n], SIGN(n * FD) + '%', SIGN(n * FH) + '%'])),
        flankDiagram(),
        P('Which moves get it: every move whose range is a line, a front row or a single cell, including beams. The four self-centred area shapes (the ones that hit all around the user, like Petal Dance, Hyper Voice, Fiery Dance and Fire Spin) get no flank at all. A flank bonus is not a critical hit and never changes status chances. It also stays on in Levels mode.'),
        H('Reading it in battle'), P('The target bubble shows the combined result in a tab beside it; see "The bonus tab".', { fill: DIM })] },
    { id: 'height', grp: 'Position', title: 'Height and damage', src: ROM, cite: 'core/src/damage.ts heightFactor',
      body: () => {
        const out = h('div', 'stack'), sl = slider('Attacker minus defender (height units)', -4, 4, 1, d => { rows.replaceChildren(...render(d)); }), rows = h('div', 'stack');
        const render = d => [table('1fr 1fr', ['Damage factor', 'Result'], [[`x${hf(d).toFixed(1)}`, hf(d) === 1 ? 'no change' : SIGN(pct(hf(d))) + '% damage']])];
        out.append(P(`Fight from higher ground and contact attacks hit harder; fight from lower ground and they hit softer. The difference is counted in whole height units between the attacker's cell and the defender's. At 3 or more higher the factor is x${core.HEIGHT_FACTORS.high3.toFixed(1)}; 1 to 2 higher, x${core.HEIGHT_FACTORS.high12.toFixed(1)}; level or one lower, x1.0; two lower, x${core.HEIGHT_FACTORS.low2.toFixed(1)}; 3 or more lower, x${core.HEIGHT_FACTORS.low3.toFixed(1)}.`),
          heightDiagram(),
          table('auto 1fr', ['Height difference', 'Damage'], [-3, -2, -1, 0, 1, 2, 3].map(d => [(d > 0 ? '+' : '') + d + (d === 3 ? ' or more' : d === -3 ? ' or less' : ''), `x${hf(d).toFixed(1)}`])),
          sl.el, rows);
        out.append(P('Only close-combat (contact) moves use it. Beams, bursts and most elemental ranged moves ignore height. Two abilities build on it: one gives x1.5 when the user is higher, another x1.5 when lower.'),
          P('The physical front-cell moves added in this game count as close combat too, so they follow the same rule.')); sl.upd(); return [out]; } },
    { id: 'hmove', grp: 'Position', title: 'Height and movement', src: ROM, cite: 'core/src/movement.ts',
      body: () => [P(`A step compares the height at the middle of the shared edge of the two cells. A walking unit can climb up to ${SL.up.toFixed(1)} and drop down to ${SL.down.toFixed(1)}; a Flying or Levitating unit manages ${SL.flyer.toFixed(1)} either way. A unit with a climbing bonus (from an ability, a held item or a skill) adds ${SL.climbBonus.toFixed(1)} more on foot. Every step costs 1 move, whatever the slope.`),
        table('1fr auto', ['Unit', 'Up / down'], [['Walking', SL.up.toFixed(1) + ' / ' + SL.down.toFixed(1)], ['Flying or Levitate', SL.flyer.toFixed(1) + ' / ' + SL.flyer.toFixed(1)], ['Climb test (on foot)', '+' + SL.climbBonus.toFixed(1)]]),
        P(`The Climber warrior passive adds ${core.PASSIVE_VALUES.climberHeight} more.`)] },
    { id: 'fire', grp: 'Position', title: 'Line of fire', src: ROM, cite: '',
      body: () => [P(`A target cell is out of reach when its centre is more than ${HL.toFixed(1)} height units higher than the cell the attack comes from. Below that, height neither extends nor shortens a move's range. Units never block a line, not even enemies; only solid objects such as trees and rocks do.`),
        P('Tip: a unit standing on a cliff edge cannot be hit by ranged moves from far below, but it can hit down at them.', { fill: DIM })] },
    { id: 'affinity', grp: 'Position', title: 'Favourite terrain', src: ROM, cite: 'core/src/damage.ts terrainFactor',
      body: () => { const rows = affinityRows(D.tables.terrainAffinity).map(r => [tIcon(TYPES[r.type]), r.note ? T('No tile on any map', { fill: DIM }) : tiles(r.ids)]);
        return [P(`A Pokémon standing on the kind of ground it likes deals x${core.TERRAIN_AFFINITY_FACTOR.toFixed(1)} damage (${SIGN(pct(core.TERRAIN_AFFINITY_FACTOR))}%). The bonus is for the Pokémon standing on the tile, never the one being hit, and it depends on the attacker's own type, not the move's type: a Grass Pokémon on a grass tile hits harder with any move. The game ties this to the Pokémon's type, not to the species. The pictures are the game's own terrain tiles; the table lists every tile that counts for each type and appears on a map.`),
          table('auto 1fr', ['Pokémon type', 'Tiles that give the bonus'], rows),
          P('A dual-type Pokémon gets it on the tiles of either type. Plain Normal ground counts only for Normal types. A type marked "No tile on any map" has no tile that appears on any battle map (or none with its own picture), so it never gets the bonus in practice. Tiles not shown here give no bonus to anyone.', { fill: DIM })]; } },
    { id: 'tab', grp: 'Position', title: 'The bonus tab', src: DES, cite: 'labs/skirmish/hud.js bonusTab',
      body: () => {
        const out = h('div', 'stack'), box = h('div', 'stack'), dl = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
        let n = 0, d = 0; const show = () => box.replaceChildren(tabChips(n, d));
        const a = slider('Flank (0 front, 1 side, 2 back)', 0, 2, 2, v => { n = v; show(); }, false), b = slider('Height difference', -4, 4, 0, v => { d = v; show(); });
        out.append(P('When you aim an attack, a small tab sits flush against the yellow target bubble. Its top line is the combined damage change from flank and height; its second line says why. Yellow means a bonus, grey a reduction. (An orange bubble still means a sure knock-out.) It is always shown, so you can compare facings before you commit.'),
          table('auto 1fr', ['Word', 'Meaning'], [['BACK', `attacking from behind, ${SIGN(2 * FD)}%`], ['SIDE', `attacking from the side, ${SIGN(FD)}%`], ['HIGH', 'you stand higher (contact moves)'], ['LOW', 'you stand lower (contact moves)']]),
          H('Try it'), a.el, b.el, box,
          ...dv(() => P('This is a pure display: no rule was changed. Damage and hit chance are exactly the original numbers, only now visible.', { fill: DIM }))); a.upd(); b.upd(); void dl; return [out]; } },

    { id: 'ice', grp: 'Terrain', title: 'Ice', src: ROM, cite: 'core/src/movement.ts iceSlide',
      body: () => [tiles([5]), P('A unit that is not Ice-type, not Flying and not levitating slides when it ends a move on an ice cell: it keeps going in a straight line until it reaches a cell that is not ice, or the next step is refused (too steep, off the board, or a unit in the way, in which case it stops on the last ice cell). Only straight (row or column) moves slide; a diagonal pick does not. While such a unit stands on ice, its move range is just 1, and a route that crosses ice must stay in the start cell\'s row or column. An ice-skating ability adds one extra step out of an ice cell, like a water-riding ability on water.')] },
    { id: 'slow', grp: 'Terrain', title: 'Swamp, bog and snow', src: ROM, cite: 'core/src/movement.ts effectiveRange',
      body: () => [tiles([20, 21, 19]), P('Standing in swamp (or bog, unless the unit is Ground-type, or snow, unless it is Ice-type) at the start of an action shortens its move range by 1 (a range of 1 drops to 0). Flying and levitating units are not affected. It is the cell you start the move on that counts, not the ones you cross.')] },
    { id: 'hazard', grp: 'Terrain', title: 'Water, lava and electric floors', src: ROM, cite: '',
      body: () => [tiles([2, 1, 3]), P('Water, lava (unless a burning pillar stands on it) and electric floors can only be entered by a unit of the matching type (Water on water, Fire on lava, Electric on electric floors), by Flying or Levitate units, and by units with a lava-walking ability on lava. Water-riding and ice-skating abilities add one extra step from water and from ice. Other units treat them as walls, and two special terrain kinds are never enterable.')] },
    { id: 'gimmick', grp: 'Terrain', title: 'Traps and gimmick objects', src: ROM, cite: 'core/src/gimmicks.ts',
      body: () => [P('Many arenas carry objects with rules of their own: poison swamps, burning pillars, cracking ice, holes, switches, lifts, and trees and rocks that block movement and the line of fire. Some can be destroyed or switched, others tick down each turn. They work as in the original game.')] },
    { id: 'cells', grp: 'Fields', title: 'Cell layers (hazards, fields)', src: DES, cite: 'core/src/cellfx.ts CELL_KINDS',
      body: () => { const cat = { weather: 'Weather', terrain: 'Terrain fields', field: 'Fields', hazard: 'Hazards', pool: 'Pools' }, rows = [], makers = cellKindMoves(allMoves), who = kind => { const c = h('span', 'line'); c.append(...(makers.get(kind) ?? []).map(m => moveItem(m))); return c; };
        for (const c of ['weather', 'terrain', 'field', 'hazard', 'pool']) for (const d of Object.values(core.CELL_KINDS).filter(x => x.category === c && isUsed(x.kind))) rows.push([cat[c], d.name, `${d.text} (${d.turns} turns)`, who(d.kind)]);
        return [P(`Some moves leave an effect on the cells they hit: hazards on the ground (Spikes, Stealth Rock, Toxic Spikes) and fields around a spot (Mud Sport, Water Sport, Gravity).`),
        ...dv(() => P('Kinds that no move can make yet are listed under Not used in game.', { fill: DIM })),
          P(`It belongs to the cell, so a unit that walks out of it leaves the effect behind. One cell holds at most ${core.CELL_LAYER_CAP} layers; past that, the lowest-priority oldest layer is replaced. Combined damage changes from layers are limited to between half and double.`),
          table('auto auto 1fr auto', ['Kind', 'Name', 'What it does', 'Move'], rows)]; } },

    { id: 'speed', grp: 'Combat', title: 'Speed and hit chance', src: ROM, cite: 'core/src/damage.ts hitChance',
      body: () => [P('Hit chance is the move\'s accuracy plus a speed term: a third of the speed advantage of the attacker over the target (a slower attacker loses chance), scaled by the warriors\' Charisma, then multiplied by the flank bonus. It is capped at 100%. Moves that cannot miss show 100%.'),
        P('Accuracy and evasion stages work as in the main Pokémon games, and warrior Charisma counts for nothing.')] },
    { id: 'link', grp: 'Combat', title: 'Link', src: ROM, cite: 'core/src/damage.ts',
      body: () => [P('In the original, a warrior and Pokémon build a Link bond whose tier boosts the damage dealt. The bond is the game\'s pairing mechanic.'),
        P('In this game the Link damage bonus is switched off (it is exactly x1). Warriors give Pokémon passives instead.')] },
    { id: 'passives', grp: 'Combat', title: 'Warrior passives', src: DES, cite: 'core/src/passives.ts',
      body: () => [P('In Levels runs every warrior gives the Pokémon they hold one small, flat passive. They never depend on position, and none stacks with itself.'),
        table('auto 1fr', ['Passive', 'Effect'], core.PASSIVE_IDS.map(id => [core.PASSIVES[id].name, core.PASSIVES[id].text]))] },
    { id: 'skillstages', grp: 'Combat', title: 'Warrior skills, abilities and stat stages', src: DES, replaces: 'the original\'s skill, ability and map-object boosts, which had one Attack and one Defense channel and no Special Attack or Special Defense (and the Attack-only text of those abilities and of skill 51)', cite: 'core/src/skills.ts syncSkillStages',
      body: () => [P('In Levels runs a warrior skill that raises Attack raises both Attack and Special Attack, and a skill that raises Defense raises both Defense and Special Defense. The boost is an ordinary stat stage, the same kind a move gives: it stacks with move stages, is capped at the same limit, shows in the stage display and the battle log, and ends when the skill runs out. A skill that lowers Defense lowers both Defense and Special Defense. Skill 51 also multiplies Special Attack damage by its female-Pokemon bonus, not only Attack.'),
        P('Abilities and map objects work the same way: one that raises Attack raises both Attack and Special Attack, one that raises Defense raises both Defense and Special Defense, and one that lowers them lowers both. Their stages are added to the stages from moves and skills (never multiplied), the total stops at +6 and -6, and each one ends when its own condition or time runs out.'),
        P('Boosts to Speed, accuracy, critical hits or Move range work as before. In Classic rules the original boosts and the original texts apply unchanged.')] },
    { id: 'guards', grp: 'Combat', title: 'Protect, counters, screens', src: DES, cite: 'core/src/types.ts (GUARD family); core/src/guard.ts',
      body: () => [P('Some Levels moves are defensive. Protect or Endure blocks (or survives) every attack until the user\'s next phase; Substitute leaves a decoy (a shield chip with its HP beside the unit; the attack preview says when a target has one) that takes the hits until it breaks; Counter reflects the damage taken until the user\'s next phase; a Screen is a side-wide damage cut with a duration. Protect can be limited to melee, ranged or area attacks, and using it again right away succeeds only half as often each time. A Counter sends back twice the damage taken by default (a move can set another factor).'),
        ...GUARD_FAMILIES.flatMap(([k]) => { const t = guardTable(k); return t ? [fold(GUARD_NAME[k] + ' moves', [t])] : []; }),
        P('There is no passive retaliation: attacking a unit never triggers a free counter-attack, and moving past enemies is free (no zone of control, no opportunity attacks).', { fill: DIM })] },
    { id: 'push', grp: 'Combat', title: 'Knockback', src: ROM, cite: 'core/src/movement.ts pushStep',
      body: () => [P('Only moves flagged as pushing (and attackers with a pushing ability) knock the target back, along the attack direction, by the move\'s own distance. The target slides cell by cell and stops at the board edge, at a cell the push rule refuses (a rise of more than 1 height unit, or terrain it cannot enter) or at a unit in the way. A pushed unit takes no extra damage. Some new moves push too, and the Anchor warrior passive makes a unit immune.')] },
  ];
  // ---- DERIVED ENTRIES BEGIN (lint tools/sp_lint.mjs: no digit may be typed inside a string of this block; every figure is a ${...} read from the core or the move data, or the line says nums-ok)
  let allMoves = []; try { allMoves = (await (await fetch(new URL('../../data/design/moves.json', import.meta.url))).json()).data; } catch { /* the tables below say so */ }
  const mvOf = name => allMoves.find(m => m.name === name), turnsOf = name => mvOf(name)?.effect?.turns ?? '?';
  const RN = n => (n === 1 ? '1 round' : n + ' rounds');   // nums-ok: grammar (singular), not a game value
  const [MV_LO, MV_HI] = core.battleMoves([[1, 1000]])[0], MV_MID = core.battleMoves([[10, 10]])[0][0], TIE_PCT = Math.round((core.MOVE_TIE - 1) * 100);
  const EX_SPEEDS = [[120, 95, 60], [90, 55, 30]], EX_MOVES = core.battleMoves(EX_SPEEDS);   // example inputs (made up for the picture), outputs from the core
  const zmul = (kind, type, special, defTypes) => { const r = core.zoneDamageMul({ zone: { kind, turns: 1 }, data: { species: [{ types: defTypes }] } }, { type, fx: null }, { species: 0 }, special); return r ? r[0] / r[1] : 1; };
  const zoneImmune = zone => TYPES.filter((_, i) => !core.zoneHurts({ data: { species: [{ types: [i] }] } }, { species: 0 }, zone));
  const chipTxt = core.ZONE_CHIP[0] + '/' + core.ZONE_CHIP[1], fireId = TYPES.indexOf('Fire'), waterId = TYPES.indexOf('Water'), rockId = TYPES.indexOf('Rock');
  const x = v => 'x' + +v.toFixed(2);
  const WEATHER = [['Sunny Day', 'sun'], ['Rain Dance', 'rain'], ['Sandstorm', 'sand'], ['Hail', 'hail']];
  const chargeMoves = allMoves.filter(m => (m.side_effects || []).some(e => e.kind === 'charge'));
  const HIDE_WHO = { underground: 'Ground', airborne: 'Flying', underwater: 'Water' };
  E.push(
    { id: 'move', grp: 'Battle', title: 'Move range per battle', src: DES, replaces: 'the original gives every species a fixed Move', cite: 'core/src/movebattle.ts',
      body: () => [P(`How far a unit walks (its Move, ${MV_LO} to ${MV_HI}) is set for each battle from the CURRENT Speed of every unit on the field, both sides together. The fastest units walk furthest and the slowest walk least; similar Speeds get the same Move. A unit alone gets ${MV_MID}.`),
        P(`With three or more units the Speeds are sorted and cut into three groups at the natural gaps (slowest ${MV_LO}, middle ${MV_MID}, fastest ${MV_HI}). Speeds within ${TIE_PCT}% of each other are kept together where possible, and equal Speeds always are. With two units the faster gets ${MV_HI} and the slower ${MV_LO} only if it is at least x${core.MOVE_STEP2} faster, otherwise both get ${MV_MID}.`),
        P('Example (made-up Speeds, Moves worked out by the game rules):', { fill: DIM }), table('auto auto 1fr', ['Side', 'Speed', 'Move'], EX_SPEEDS.flatMap((g, s) => g.map((sp, i) => [['Your side', 'Their side'][s], String(sp), String(EX_MOVES[s][i])]))),
        H('When it changes'), P('The Move is worked out again whenever any Speed changes (stat stages, paralysis and so on). A rise applies at once. A drop waits until the end of the round of the side whose action caused it, so a buff on one unit that pushes a teammate down a group does not cost the teammate any Move that turn. The Info screen shows a waiting drop next to the Move, like "(N at end)".'),
        P('Abilities and bonuses that change Move still add on top. Trick Room reverses the groups for a while (see Trick Room).', { fill: DIM })] },
    { id: 'weather', grp: 'Moves', title: 'Weather moves', moves: () => WEATHER.map(w => w[0]), src: DES, replaces: 'the original has no battlefield weather', cite: 'core/src/fxstate.ts (zone); labs/skirmish/weatherfx.js',
      body: () => [P('Four moves set one weather for the whole battle. Only one weather is active at a time: a new one replaces the old one, and using the weather that is already active does nothing. The counter runs down by one at the end of every round, and the round it is used in counts as the first.'),
        table('auto auto 1fr', ['Move', 'Lasts', 'Effect'], WEATHER.map(([n, k]) => [n, RN(turnsOf(n)), k === 'sun' ? `Fire moves ${x(zmul('sun', fireId, false, [0]))}, Water moves ${x(zmul('sun', waterId, false, [0]))}.` : k === 'rain' ? `Water moves ${x(zmul('rain', waterId, false, [0]))}, Fire moves ${x(zmul('rain', fireId, false, [0]))}.` : `At the end of each unit's phase, units that are not ${zoneImmune(k).join(', ')} lose ${chipTxt} of their max HP (at least 1).` + (k === 'sand' ? ` Special moves against Rock types deal ${x(zmul('sand', 0, true, [rockId]))}.` : '')])),   // nums-ok: fxstate.ts zoneChip = max(1, floor(maxHP x ZONE_CHIP))
        P('Solar Beam skips its charge turn in sun, and deals half damage in rain, sand or hail (see Two-turn moves).'),
        P('While a weather lasts, the battle screen shows its name and the rounds left, and a light look drifts over the board edges (sand, rain, hail or a warm glare). You can switch the look off in Settings (Display), and "Reduce screen motion" makes it a still tint.', { fill: DIM })] },
    { id: 'charge', grp: 'Moves', title: 'Two-turn moves', moves: () => chargeMoves.map(m => m.name), src: DES, replaces: 'the original has one-action jump attacks (Fly, Dig style) with a landing cell, not a charge', cite: 'core/src/fxstate.ts (charge)',
      body: () => [P('A two-turn move does not strike the first time you use it. The unit commits: its action is spent (it may move first, and the move still needs a target in its range shape). On its next turn it may move, then must use the charged move and nothing else, in any of the four facings; it cannot wait. The strike then lands like a normal attack from the cell it stands on.'),
        P('A charge is lost if the unit cannot act on its next turn (it flinched, or is asleep, frozen or paralysed at the start of the phase). A unit that does nothing is released in its stored facing when its phase ends.'),
        P('Some of them also hide the unit while it charges: it cannot be targeted at all, except by moves of one matching type, and weather damage spares it.'),
        table('auto 1fr', ['Move', 'While charging'], chargeMoves.map(m => { const e = m.side_effects.find(z => z.kind === 'charge'); return [m.name, (e.hide ? `Hidden: only ${HIDE_WHO[e.hide] ?? 'no'} moves can hit it. ` : '') + (e.sunSkip ? 'In sun it strikes at once with no charge.' : e.hide ? '' : 'Not hidden.')]; })),
        P('A move another move calls (Metronome, Copycat and so on) never charges: two-turn moves are not called.', { fill: DIM })] },
    { id: 'provoked', grp: 'Moves', title: 'Provoked (After You, Rage Powder)', moves: () => ['After You', 'Rage Powder'], src: DES, replaces: 'the Gen V redirect and move-order effects of these moves', cite: 'core/src/lingering.ts',
      body: () => [P('The target is provoked until the end of its own side\'s phase. While it can hit something from where it stands with any damaging move it knows, in any facing, it may not move or wait: it must attack first. After that attack it may still move, up to its Move range. With nothing in range it moves normally.'),
        P('After You and Rage Powder both do this, each with its own look. There is no redirection of attacks and no turn order here.', { fill: DIM })] },
    { id: 'snatch', grp: 'Moves', title: 'Snatch', moves: () => ['Snatch'], src: DES, replaces: 'the Gen V "steal the next status move" effect', cite: 'core/src/lingering.ts',
      body: () => [P('Until the user\'s side next starts its phase, the user is shielded. A status condition or an enemy stat drop that would hit it is sent back to whoever applied it (unless that unit is shielded too). A stat boost used by anyone within two cells in every direction (a 5 by 5 area around the shielded unit), or a heal the user itself casts, also lands on the shielded unit.')] },   // nums-ok: lingering.ts snatchMirror |dx|,|dy| <= 2
    { id: 'copycat', grp: 'Moves', title: 'Copycat', moves: () => ['Copycat'], src: DES, replaces: 'the Gen V "last move used" rule, which has no turn order here', cite: 'core/src/lingering.ts chooseProxy',
      body: () => [P('Copycat uses the last move anybody used in this battle, with your chosen facing and that move\'s own range. If no move has been used yet, it fails. Moves that call other moves (Metronome, Sleep Talk, Copycat itself) record the move they called, not themselves, and move-callers and a few battle-flow moves are never copied. Two-turn moves are never copied either.')] },
    { id: 'mefirst', grp: 'Moves', title: 'Me First', moves: () => ['Me First'], src: DES, replaces: 'the Gen V "use the target\'s move first" effect', cite: 'core/src/lingering.ts meFirstReactors',
      body: () => [P('Me First is a status move aimed at an enemy. It fails unless the user is faster than the target right now. Until the user\'s side next starts, the first time that enemy attacks with a damaging move, the user uses that same move on it first, from where it stands, in the first facing that reaches it, and it hits x1.5 as hard. Then the enemy\'s own attack follows, unless the first hit defeated it. The user does not spend its own action on this. If nothing can be done (no facing reaches, the user was defeated or is now slower, the move is not damaging) the chance is simply spent.')] },   // nums-ok: battle.ts helped = [3, 2]
    { id: 'trickroom', grp: 'Moves', title: 'Trick Room', moves: () => ['Trick Room'], src: DES, replaces: 'the Gen V turn-order reversal (there is no speed order here)', cite: 'core/src/lingering.ts applyRoomFx; core/src/movebattle.ts setMoveReverse',
      body: () => [P(`For ${RN(turnsOf('Trick Room'))} the Move groups are reversed: the slowest units get Move ${MV_HI} and the fastest get ${MV_LO} (see Move range per battle). A rise applies at once and a drop waits like any other drop. Using Trick Room again while it is active ends it. It counts down at the end of every round.`)] },
    { id: 'magicroom', grp: 'Moves', title: 'Magic Room', moves: () => ['Magic Room'], src: DES, replaces: 'the Gen V item suppression, applied to the grid game', cite: 'core/src/abilities.ts itemOf; core/src/lingering.ts',
      body: () => [P(`For ${RN(turnsOf('Magic Room'))} held items and the Item command are switched off for every unit, warrior items included. It counts down at the end of every round.`)] },
    { id: 'tailwind', grp: 'Moves', title: 'Tailwind', moves: () => ['Tailwind'], src: DES, replaces: 'the Gen V doubled Speed (there is no speed order here)', cite: 'core/src/lingering.ts',
      body: () => { const e = mvOf('Tailwind')?.effect ?? {}; return [P(`For ${RN(e.turns ?? '?')} every unit on the user's side gets Speed +${e.stages ?? '?'} through the normal stat stages (so it can also change the Move groups). When it ends, each unit gives back exactly the stages it gained. Using it again replaces the timer.`)]; } },
    { id: 'gastro', grp: 'Moves', title: 'Gastro Acid', moves: () => ['Gastro Acid'], src: DES, replaces: 'the earlier Defense drop stand-in', cite: 'core/src/fxmore.ts',
      body: () => [P('The target\'s ability is switched off for the rest of the battle (it is treated as having no ability).')] },
    { id: 'locks', grp: 'Moves', title: 'Taunt, Encore, Disable and other locks', moves: () => allMoves.filter(m => (m.effect || {}).kind === 'lock').map(m => m.name), src: DES, replaces: 'nothing: the original cannot limit which move a unit may choose', cite: 'core/src/locks.ts',
      body: () => [P('A lock limits what the afflicted unit may do. It falls by one at the end of each of THAT unit\'s own phases, so the number below is how many of its own phases it lasts (a lock a unit puts on itself, Imprison, gets one extra because the phase that applies it also ends).'),
        table('auto auto 1fr', ['Lock', 'Own phases', 'Effect'], core.LOCK_KINDS.map(k => [({ taunt: 'Taunt', encore: 'Encore', disable: 'Disable', torment: 'Torment', imprison: 'Imprison', heal_block: 'Heal Block', embargo: 'Embargo' })[k], String(core.LOCK_TURNS[k]), ({ taunt: 'Cannot use moves that do no damage.', encore: 'Must keep using the move it chose.', disable: 'One of its moves cannot be used.', torment: 'Cannot use the same move twice in a row.', imprison: 'Enemies cannot use any move the user also knows.', heal_block: 'Cannot be healed by anything, and cannot use healing moves.', embargo: 'Cannot use its held item.' })[k]])),
        P('A unit that is holding a charged move can always release it.', { fill: DIM })] },
    { id: 'levels', grp: 'Run', title: 'Levels and XP', src: DES, replaces: 'the original has no levels: Link and warrior ranks decide strength', cite: 'core/src/xp.ts; core/src/levels.ts',
      body: () => [P(`Every Pokémon has a level, from ${core.LEVELS_DEFAULTS.minLevel} to ${core.LEVELS_DEFAULTS.maxLevel}. A run starts at level ${core.START_LEVEL}. Stats come from the species base stats and the level, and a Pokémon knows up to ${core.MOVE_SLOTS} moves.`),
        P(`The XP needed for level n in total is n x n x n (level ${core.START_LEVEL + 5}: ${core.xpForLevel(core.START_LEVEL + 5)}, level ${core.START_LEVEL + 45}: ${core.xpForLevel(core.START_LEVEL + 45)}).`),
        P(`Every defeated enemy pays a pot. It is split among the living Pokémon on your side: the one that landed the killing blow gets ${Math.round(core.LEVELS_DEFAULTS.xpKillingBlow * 100)}% of it, and the rest is shared by everyone alive, weighted by the gap between their level and the enemy's. The pot never grows with how you play, so XP cannot be farmed. Trainer battles pay x${core.LEVELS_DEFAULTS.xpTrainerBonus} (wild enemies pay no bonus).`)] },
    { id: 'difficulty', grp: 'Run', title: 'Difficulty presets', src: DES, replaces: 'the original has no difficulty setting', cite: 'core/src/difficulty.ts',
      body: () => [P(`Chosen when a run starts and never changed. Normal is the plain game. The full effect starts at Gym ${core.RAMP.from + 1}; before that only ${Math.round(core.RAMP.early * 100)}% of the effect applies.`),
        table('auto auto auto auto auto', ['', 'Enemy strength', 'Enemy one fewer', 'Enemy one more', 'XP'], core.DIFFICULTIES.map(d => { const n = core.NOTCHES[d]; return [d[0].toUpperCase() + d.slice(1), x(n.budget), n.smallerPct + '% of trainer fights', n.plusPct + '% of fights', x(n.xp)]; })),
        P(`Hard also lets Gym and Elite Four enemy teams reach the full team size of six (${core.NOTCHES.hard.liftPct}% of those battles). Gold, shops, species rules and the enemy AI do not change.`, { fill: DIM })] },
    { id: 'tags', grp: 'Run', title: 'Original or design choice?', src: DES, replaces: 'nothing: this explains the tags', cite: '',
      body: () => [P('Each entry is tagged. ROM means it works as in the original Pokémon Conquest. Design choice means this game does it its own way, mostly following the main Pokémon games.')] },
  );
  // ---- DERIVED ENTRIES END
  const UNUSED_NOTE = 'Kept for reference only. Nothing in the game uses this.';
  if (dev) E.push({ id: 'unused_cells', grp: 'Unused', title: 'Cell effects no move creates', src: 'unused', cite: 'core/src/cellfx.ts CELL_KINDS',
      body: () => { const rows = Object.values(core.CELL_KINDS).filter(d => !isUsed(d.kind)).map(d => [d.name, `${d.text} (${d.turns} turns)`]);
        return [P(UNUSED_NOTE + ' These cell kinds are built into the rules engine, but no move can place them (the user decided to leave them engine-only for now).', { fill: DIM }),
          rows.length ? table('auto 1fr', ['Kind', 'What it would do'], rows) : P('Every kind is used by some move.', { fill: DIM })]; } },
    { id: 'unused_tiles', grp: 'Unused', title: 'Blocked tiles', src: 'unused', cite: '',
      body: () => [tiles([23]), P(UNUSED_NOTE + ' The game has a few terrain ids marked as blocked. No unit can stand on them, so they never give a favourite-terrain bonus even where the rules table lists one.', { fill: DIM })] });
  const GROUPS = [['Position', 'Position and bonuses'], ['Terrain', 'Terrain'], ['Fields', 'Cell effects'], ['Combat', 'Combat'], ['Battle', 'Per-battle rules'], ['Moves', 'Move effects'], ['Run', 'Levels and difficulty'], ['Unused', 'Not used in game']];
  /** The nodes of an entry's page: the replaced original behaviour (design choices), the body, the source. Shared by the lab and the Dex tab. */
  /** The tag chip ROM / Design choice / Not used (text helper T of the caller). */
  const entryTag = e => { const t = h('span', 'tag ' + e.src); t.append(T(e.src === ROM ? 'ROM' : e.src === 'unused' ? 'Not used' : 'Design choice', { fill: e.src === ROM ? GREEN : e.src === 'unused' ? DIM : ORANGE })); return t; };
  /** The moves an entry lists: collapsible groups with a why-line each (movegroups.js), every move with its 'i'. An entry with one list gets the why-line and the moves, no heading. */
  const moveSection = e => {
    if (!e.moves) return [];
    const names = new Set(e.moves()), groups = groupMoves(e.id, allMoves.filter(m => names.has(m.name))); if (!groups.length) return [];
    const list = ms => { const r = h('div', 'line'); r.append(...ms.map(m => moveItem(m, true))); return r; };
    return [H('Moves'), ...groups.map(g => g.title ? fold(g.title + ' (' + g.moves.length + ')', [P(g.why, { fill: DIM }), list(g.moves)]) : h('div', 'stack', P(g.why, { fill: DIM }), list(g.moves)))];
  };
  const entryNodes = e => [...(dev && e.replaces ? [P('Replaces: ' + e.replaces + '.', { fill: ORANGE })] : []), ...e.body(), ...moveSection(e), ...(dev ? [P('Source: ' + e.cite, { fill: DIM })] : [])];
  return { E, GROUPS, entryNodes, entryTag };
}

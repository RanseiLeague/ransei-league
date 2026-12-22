// Title scene "Rivals" (design choice, not ROM; picked by the user 2026-12-22 in labs/titlelab/): two random warlords face each other, each with a random Pokemon, behind the title menu.
// Any warlord with any Pokemon (user decision: no Link pairing). A plain random draw per visit of the title (Math.random: the title is outside any run, no engine stream is touched).
// Art is read from the player's own build and shown at whole-number scales only; no sprite pixel is altered. Without the art (or the tables) the images are left out and the menu works as before.
import { txt } from '../shared/text.js';
import { layoutClass } from '../shared/typescale.js';

const SPECIES = 200;
/** Two different warlord characters (BaseBushou `group`), each { id (rank record), species }, with two different species. Uniform over characters, then over that character's ranks,
 *  so characters with more ranks are not drawn more often. `hasArt(id)` filters records without a portrait. Fewer than two characters: fewer entries. */
export function drawRivals(rows, hasArt = () => true, rnd = Math.random) {
  const by = new Map();
  for (const w of rows) if (hasArt(w.index)) { if (!by.has(w.group)) by.set(w.group, []); by.get(w.group).push(w.index); }
  const take = a => a.splice(Math.min(a.length - 1, Math.floor(rnd() * a.length)), 1)[0];
  const groups = [...by.values()], mons = Array.from({ length: SPECIES }, (_, s) => s), out = [];
  while (out.length < 2 && groups.length) { const g = take(groups); out.push({ id: take(g), species: take(mons) }); }
  return out;
}

const div = cls => { const e = document.createElement('div'); e.className = cls; return e; };
/** Whole-number scale: the art takes at most --frac of the window height and --wfrac of its width (CSS, per element). */
function size(i) {
  if (!i.naturalWidth) return;
  const cs = getComputedStyle(i), frac = parseFloat(cs.getPropertyValue('--frac')) || 0.5, wfrac = parseFloat(cs.getPropertyValue('--wfrac')) || 0.3;
  i.style.width = i.naturalWidth * Math.max(1, Math.floor(Math.min(innerHeight * frac / i.naturalHeight, innerWidth * wfrac / i.naturalWidth))) + 'px';
}
if (typeof window !== 'undefined') addEventListener('resize', () => document.querySelectorAll('img.rv-px').forEach(size));
function art(src, cls) {
  const i = document.createElement('img'); i.className = 'rv-px ' + cls; i.alt = '';
  i.addEventListener('load', () => size(i)); i.addEventListener('error', () => i.remove()); i.src = src;
  return i;
}

/** The fixed layer behind the menu. */
export function rivalsLayer(S) {
  const layer = div('rv-back'); layer.setAttribute('aria-hidden', 'true');
  layer.append(div('rv-slash rv-l'), div('rv-slash rv-r'));
  const pair = S.book ? drawRivals(S.book.rows, id => !!S.book.portraitUrl(id)) : [];
  pair.forEach((p, n) => {
    const side = div('rv-side ' + (n ? 'rv-r' : 'rv-l'));
    side.dataset.warlord = p.id; side.dataset.species = p.species;
    side.append(art(S.book.portraitUrl(p.id), 'rv-lord'), art(`${S.DATA}stills/stl_pokemon_l/${String(p.species).padStart(3, '0')}.png`, 'rv-mon'));
    layer.append(side);
  });
  return layer;
}

/** The game name in the ROM font (role `wordmark`): two lines on the full layout, one on a compact window. */
export function wordmark(name) {
  const box = div('splash'); box.setAttribute('role', 'heading'); box.setAttribute('aria-label', name);
  for (const l of layoutClass() === 'full' ? name.split(' ') : [name]) box.append(txt(l, 'wordmark', { fill: '#ffd86a', halo: '#3a1c10', nowrap: true }));
  return box;
}

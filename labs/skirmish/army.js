// Army colours for the Skirmish lab's labels, CSS and rings. The game colours a unit by its army class, not by the map's side id
// blue = the player's kingdom, red = another kingdom (the multiplayer team flag gives green / brown, unused here). In the lab the armies are numbered in setup order (the first = the player's, blue; the second = red); the
// third and fourth are yellow #ffd800 and purple #b45cff [G, user decision 2026-11-07; the original never has a 3rd / 4th single-player army].
import { SIDE_COLORS } from '../viewer/grid.js';

export const ARMY_NAMES = ['Blue', 'Red', 'Yellow', 'Purple'];
const army = { order: [], names: new Map() };

/** Set the armies' side ids in setup order (player first). */
export function setArmyOrder(sides) { army.order = [...sides]; army.names = new Map(); }
/** Display names of the armies (user decision 2026-11-14, BATCH 4): the WARRIOR of the army's highest-level Pokemon (level, then max HP; no Strength under levels) among units that have one,
 *  else the side's trainer (run mode: the borrowed trainer warlord in `info`), else 'Player' / 'Opponent'; never the colour names. [design choice, not ROM] */
export function setArmyNames(S, core, book, info) {
  army.names = new Map();
  for (const side of army.order) {
    const us = S.units.filter(u => u.side === side), wl = us.filter(u => u.warlord >= 0 && book?.get(u.warlord));
    let name;
    if (wl.length) name = book.get(wl.reduce((b, u) => ((u.level ?? 0) * 1e4 + u.maxHp > (b.level ?? 0) * 1e4 + b.maxHp ? u : b)).warlord).name;
    else if (info?.[side]?.warlord != null && book?.get(info[side].warlord)) name = book.get(info[side].warlord).name;
    else if (us.length && !wl.length && side !== army.order[0] && S.data.species[us[0].species]) name = 'Wild ' + S.data.species[us[0].species].name;
    else name = side === army.order[0] ? 'Player' : 'Opponent';
    army.names.set(side, name.replace(/ \([^)]*\)/, ''));
  }
}
/** Army class 0..3 of a map side id. */
export function armyOf(side) { const i = army.order.indexOf(side); return (i < 0 ? side : i) % 4; }
export const sideLabel = side => army.names.get(side) ?? ARMY_NAMES[armyOf(side)];
/** CSS colour of a side: SIDE_COLORS, which the HUD refreshes with the ROM's bar-fill colours once its atlas has loaded. */
export const sideCss = side => '#' + SIDE_COLORS[armyOf(side)].toString(16).padStart(6, '0');

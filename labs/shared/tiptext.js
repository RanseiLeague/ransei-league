// Tip texts written for the port, labelled [G]: the ROM has no description for the base stats (its Help bubbles cover only move / ability / item / skill).
// Each line states only what the stat does in battle, (damage section 2: base = floor(floor(POW * ATK * T) / DEF); hit chance section 3: + floor(spdDiff / 3) scaled by Charisma).
/** The Speed 'i' text: ONE shared constant (Info screen, roster, plate); wording from the core Speed investigation. */
export const SPEED_TIP = 'Speed. In the original game Speed does not decide who moves first or how far a Pokemon walks. It works as accuracy and dodging together: a Pokemon faster than its target hits it more often, a slower one misses more often (about 1 % per 3 points of Speed difference).';
export const STAT_TIPS = {
  HP: 'Damage this unit can take before it is knocked out.',
  Level: 'Every stat grows with the level (Gen V formula); a higher level also learns more moves.',
  Attack: 'Raises the damage of its physical attacks: damage scales with the move power times this Attack.',
  Defense: 'Lowers the damage it takes from physical attacks: the attacker\'s damage is divided by this Defense.',
  'Sp. Atk': 'Raises the damage of its special attacks (the Special class of the move card).',
  'Sp. Def': 'Lowers the damage it takes from special attacks.',
  Move: 'Movement range: how many cells it walks in one turn. It is set from the CURRENT Speed of every Pokemon in the fight, both sides (2 to 4: the fastest walk furthest, similar Speeds get the same), and is worked out again whenever a Speed changes (stat stages, paralysis, effects ending). A rise counts at once; a drop only at the end of the round of the side that caused it, so you keep your Move the turn you boost a teammate, and a unit you slow loses it on its own turn. A number in brackets, like 4 (3 at end), is the Move it will drop to at the end of the round. Every step costs one cell; abilities can still add or remove cells.',
  Speed: SPEED_TIP,
};

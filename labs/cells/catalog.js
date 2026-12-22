// Cell Effects catalogue as lab data + the stack rules of section 1 (design choice, not ROM).
// The lab is visual only: `rule` strings are what the engine would do, shown in the tooltip; nothing here runs core.
//
// art: 'rom'   = ground decal cut from a ROM prop sheet (_out/viewer/props/OBJnnn.png, built from the player's ROM by tools/gimmicks.py), tinted
//      'field' = no object art: a tinted floor fill + category pattern, drawn by code (fields / auras are areas, not objects)
//      'placeholder' = code-drawn tinted shape standing in until a ROM sheet is chosen (labelled PLACEHOLDER in the lab legend)
// fxKey: the ROM WazaEffect key (effect.bin scene) used for the creation / trigger particles. [G] guessed from the gimmick handlers' keys
//        (labs/skirmish/gimmickfx.js: Gimmick w18_b / w18_c); editable in the lab and the Effect Library lists them all.

export const CATS = {
  hazard:  { name: 'Hazard',        pattern: 'hatch', prio: 2, desc: 'walk onto it and get hurt / slowed' },
  pool:    { name: 'Pool',          pattern: 'wave',  prio: 1, desc: 'hurts whoever ends a phase on it' },
  weather: { name: 'Weather field', pattern: 'dots',  prio: 3, desc: 'local weather: type damage for units inside', group: 'field' },
  terrain: { name: 'Terrain field', pattern: 'grid',  prio: 4, desc: 'type boost / protection for units on it', group: 'terrain' },
  screen:  { name: 'Screen',        pattern: 'chev',  prio: 5, desc: 'a protective membrane over the cells' },
};

// colours: Okabe-Ito based, separated in luminance too (not hue only)
export const KINDS = [
  { id: 'spikes',       name: 'Spikes',        gen5: 'Spikes',           cat: 'hazard',  color: '#e0a030', maxLevel: 3, turns: 5, art: 'rom', sheet: 16, frame: 1, glyph: 'spike',   fxKey: 216, rule: 'enter: chip 1/8, 1/6, 1/4 max HP by level; Flying / Levitate immune', shape: 'wall3' },
  { id: 'stealth_rock', name: 'Stealth Rock',  gen5: 'Stealth Rock',     cat: 'hazard',  color: '#b08a60', maxLevel: 1, turns: 6, art: 'placeholder', glyph: 'rock', fxKey: 129, rule: 'enter: chip 1/8 x Rock effectiveness vs the unit\'s types', shape: 'wall3' },
  { id: 'toxic_spikes', name: 'Toxic Spikes',  gen5: 'Toxic Spikes',     cat: 'hazard',  color: '#b45cff', maxLevel: 2, turns: 5, art: 'rom', sheet: 16, frame: 1, glyph: 'drop',   fxKey: 96,  rule: 'enter: Poison (lvl 1) / Badly poisoned (lvl 2); a grounded Poison unit absorbs it', shape: 'wall3' },
  { id: 'sticky_web',   name: 'Sticky Web',    gen5: 'Sticky Web',       cat: 'hazard',  color: '#e8e8e8', maxLevel: 1, turns: 4, art: 'placeholder', glyph: 'web', fxKey: 59,  rule: 'enter: Speed -1 (movement -1 next phase); Flying / Levitate immune', shape: 'ring1' },
  { id: 'fire_pool',    name: 'Fire Pool',     gen5: 'Fire Pledge + Grass Pledge', cat: 'pool', color: '#ff6a2a', maxLevel: 1, turns: 3, art: 'rom', sheet: 9, frames: 4, glyph: 'flame', fxKey: 202, rule: 'phase end: 1/16 max HP to units on it (not Fire)', shape: 'cross1', fill: true },
  { id: 'poison_pool',  name: 'Poison Pool',   gen5: 'ROM swamp (terrain 7)', cat: 'pool', color: '#a05ce0', maxLevel: 1, turns: 3, art: 'rom', sheet: 10, frame: 0, glyph: 'drop', fxKey: 96, rule: 'phase end: Poison status (not Poison / Steel / Flying)', shape: 'blast1', fill: true },
  { id: 'sun_field',    name: 'Sun Field',     gen5: 'Sunny Day',        cat: 'weather', color: '#ffd23a', maxLevel: 1, turns: 4, art: 'field', glyph: 'sun',   fxKey: 76,  rule: 'attacker on it: Fire x1.5, Water x0.5', shape: 'blast1' },
  { id: 'rain_field',   name: 'Rain Field',    gen5: 'Rain Dance',       cat: 'weather', color: '#3a9bff', maxLevel: 1, turns: 4, art: 'field', glyph: 'rain',  fxKey: 26,  rule: 'attacker on it: Water x1.5, Fire x0.5; removes Fire Pools', shape: 'blast1' },
  { id: 'sand_field',   name: 'Sand Field',    gen5: 'Sandstorm',        cat: 'weather', color: '#d9b36a', maxLevel: 1, turns: 4, art: 'field', glyph: 'sand',  fxKey: 129, rule: 'phase end: 1/16 chip (not Rock / Ground / Steel)', shape: 'blast1' },
  { id: 'hail_field',   name: 'Hail Field',    gen5: 'Hail',             cat: 'weather', color: '#9fe8ff', maxLevel: 1, turns: 4, art: 'field', glyph: 'flake', fxKey: 69,  rule: 'phase end: 1/16 chip (not Ice)', shape: 'blast1' },
  { id: 'electric_terrain', name: 'Electric Terrain', gen5: 'Electric Terrain', cat: 'terrain', color: '#f0f040', maxLevel: 1, turns: 4, art: 'rom', sheet: 24, frame: 0, glyph: 'bolt', fxKey: 39, rule: 'on it: Electric x1.3; blocks Sleep', shape: 'blast1', fill: true },
  { id: 'grassy_terrain',   name: 'Grassy Terrain',   gen5: 'Grassy Terrain',   cat: 'terrain', color: '#4fd05a', maxLevel: 1, turns: 4, art: 'rom', sheet: 53, frame: 0, glyph: 'leaf', fxKey: 59, rule: 'on it: Grass x1.3; phase end heal 1/16', shape: 'blast1', fill: true },
  { id: 'misty_terrain',    name: 'Misty Terrain',    gen5: 'Misty Terrain',    cat: 'terrain', color: '#ff9fd0', maxLevel: 1, turns: 4, art: 'field', glyph: 'mist', fxKey: 203, rule: 'on it: blocks status; Dragon moves x0.5', shape: 'blast1' },
  { id: 'psychic_terrain', name: 'Psychic Terrain', gen5: 'Psychic Terrain', cat: 'terrain', color: '#ff7ad9', maxLevel: 1, turns: 4, art: 'field', glyph: 'diamond', fxKey: 62, rule: 'on it: Psychic x1.3', shape: 'blast1' },
  { id: 'water_sport',  name: 'Water Sport',   gen5: 'Water Sport',      cat: 'pool',    color: '#4aa8ff', maxLevel: 1, turns: 4, art: 'field', glyph: 'rain', fxKey: 26, rule: 'Fire moves used by or against units here x1/2', shape: 'blast1', fill: true },
  { id: 'reflect',      name: 'Reflect',       gen5: 'Reflect',          cat: 'screen',  color: '#6fb8ff', maxLevel: 1, turns: 5, art: 'field', glyph: 'shield', fxKey: 62, rule: 'defender on it: physical damage x2/3', shape: 'wall3', side: true },
  { id: 'light_screen', name: 'Light Screen',  gen5: 'Light Screen',     cat: 'screen',  color: '#ffb0e8', maxLevel: 1, turns: 5, art: 'field', glyph: 'diamond', fxKey: 62, rule: 'defender on it: special damage x2/3', shape: 'wall3', side: true },
  { id: 'wish_pad',     name: 'Wish Pad',      gen5: 'Wish / Healing Wish', cat: 'hazard', color: '#ffe680', maxLevel: 1, turns: 3, art: 'rom', sheet: 56, frame: 0, glyph: 'star', fxKey: 100, rule: 'enter (allies): heal 1/2 max HP, then it is consumed', shape: 'single', ally: true },
  { id: 'gravity_field',name: 'Gravity Field', gen5: 'Gravity',          cat: 'weather', color: '#8a7bd8', maxLevel: 1, turns: 4, art: 'field', glyph: 'down', fxKey: 255, rule: 'fliers count as grounded for hazards here', shape: 'blast2' },
  { id: 'mud_sport',    name: 'Mud Sport',     gen5: 'Mud Sport / Mud Slap', cat: 'pool', color: '#a0764a', maxLevel: 1, turns: 4, art: 'rom', sheet: 21, frame: 1, glyph: 'mud', fxKey: 32, rule: 'Electric moves used by or against units here x1/2', shape: 'blast1', fill: true },
];
export const KIND = Object.fromEntries(KINDS.map(k => [k.id, k]));
for (const k of KINDS) { if (k.ally) k.side = true; }

// ---- cast shapes (offsets from the clicked cell; the real moves use the shape builder's shapes) ----
const R = (r) => { const o = []; for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x || y) o.push([x, y]); return o; };
export const SHAPES = {
  single: { name: 'single cell', cells: [[0, 0]] },
  plus:   { name: 'plus (5)', cells: [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] },
  cross1: { name: 'cross r1', cells: [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] },
  blast1: { name: 'blast 3x3', cells: [[0, 0], ...R(1)] },
  ring1:  { name: 'ring r1 (8)', cells: R(1) },
  wall3:  { name: 'wall 3', cells: [[-1, 0], [0, 0], [1, 0]] },
  wall5:  { name: 'wall 5', cells: [[-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0]] },
  blast2: { name: 'blast 5x5', cells: [[0, 0], ...R(2)] },
  cross2: { name: 'cross r2', cells: [[0, 0], [1, 0], [2, 0], [-1, 0], [-2, 0], [0, 1], [0, 2], [0, -1], [0, -2]] },
};

// ---- stack rules ----
export const CAP = 4;                          // layers per cell
const PRIO = k => CATS[KIND[k].cat].prio;      // screen > terrain > weather > hazard > pool (higher number = replaced last)
const PRIO_REPL = { pool: 0, hazard: 1, weather: 2, terrain: 3, screen: 4 };

/** May `kind` be placed on this map cell? Returns null when yes, else the reason (design 1.1; pass class 3 = the ROM's water / lava). */
export function hostReason(cell, kind) {
  if (!cell) return 'outside the map';
  if (cell.terrain === 23 || cell.terrain === 24 || cell.terrain === 26) return 'blocked / void cell';
  if (cell.obj != null && (cell.cls === 1 || cell.cls === 2)) return 'solid gimmick object';
  if (cell.cls === 3 && !['rain_field', 'fire_pool', 'sun_field', 'hail_field', 'misty_terrain', 'gravity_field'].includes(kind)) return 'water / lava (pass class 3): it would sink';
  return null;
}

/** Add `lvl` of `kind` from `side` to a cell's stack following the doc's rules. Returns { cause, replaced?: layer } and mutates `stack`.
 *  A layer = { id, kind, side, turns, dur, level, born }. */
export function addToStack(stack, spec, round, nextId) {
  const k = KIND[spec.kind], res = { cause: 'cast', replaced: [] };
  const same = stack.find(l => l.kind === spec.kind && l.side === spec.side);
  if (same) {
    const nl = Math.min(k.maxLevel, same.level + (spec.level || 1));
    res.cause = nl > same.level ? 'stacked' : 'refreshed'; same.level = nl; same.dur = spec.turns; same.born = round; res.layer = same; return res;
  }
  const grp = CATS[k.cat].group;                                         // exclusive groups: one weather field / one terrain field per cell
  if (grp) for (let i = stack.length - 1; i >= 0; i--) if (CATS[KIND[stack[i].kind].cat].group === grp) { res.replaced.push(stack[i]); stack.splice(i, 1); res.cause = 'replaced'; }
  if (stack.length >= CAP) {                                             // cap: drop the oldest layer of the lowest category
    const v = [...stack].sort((a, b) => PRIO_REPL[KIND[a.kind].cat] - PRIO_REPL[KIND[b.kind].cat] || a.born - b.born || a.id - b.id)[0];
    stack.splice(stack.indexOf(v), 1); res.replaced.push(v); res.cause = 'replaced';
  }
  const layer = { id: nextId(), kind: spec.kind, side: spec.side, dur: spec.turns, level: Math.min(k.maxLevel, spec.level || 1), born: round };
  stack.push(layer); res.layer = layer; return res;
}
export const remaining = (l, round) => l.dur - (round - l.born);
export { PRIO };

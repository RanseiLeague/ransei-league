// Army generation and Setup construction. Pure functions of (map grid, pokemon list, seed, size).

/**
 * Default stat inputs of every Skirmish unit (the mode itself is not in the original).
 *  link 70, grade 2: the game's own values for a Pokemon that joins a battle by script event (stats.ts EVENT_JOIN_LINK /
 *    EVENT_JOIN_GRADE), used here because Skirmish has no roster to read a Link from. [G] choice, the values themselves are the original's.
 *  bonus 15 on all four stats: [OBS] every live unit observed in the original's battles has
 *    bonuses [15, 15, 15, 15]; still to find: where the roster entry's 4 x 5-bit bonuses are set for ordinary Pokemon.
 */
export const SKIRMISH_DEFAULTS = Object.freeze({ link: 70, grade: 2, bonus: Object.freeze([15, 15, 15, 15]) });

/**
 * The two armies' start slots, the game's deployment rule: army k stands on MLSP start slots 6k..6k+5,
 * in slot order; slots 12+ (a few maps) are not used by the deployment. Returns [[army, slots]] for each army that has slots (army = side id 0 / 1).
 * The start byte 2 (`side` in grid.json) is each unit's facing, not its army.
 */
export function startSides(grid) {
  const out = [];
  for (const k of [0, 1]) {
    const slots = (grid.starts || []).filter(s => s.slot >= 6 * k && s.slot < 6 * k + 6).sort((a, b) => a.slot - b.slot);
    if (slots.length) out.push([k, slots]);
  }
  return out;
}

/** Largest army both fighting sides can field on this map. */
export function maxArmy(grid) {
  const s = startSides(grid); if (s.length < 2) return 0;
  return Math.min(s[0][1].length, s[1][1].length);
}

/**
 * Build the units for a battle: random species (positions in the pokemon list) per slot.
 * Army 0 (slots 0..5) is side 0, the player; army 1 (slots 6..11) is side 1. Each unit faces the way its start slot says (MLSP start byte 2: 0 N, 1 E, 2 S, 3 W;
 * the game sets unit +0 bits 28..29 from it).
 * `picks` (optional) = [speciesListA, speciesListB] overriding the random species per slot (positions in the pokemon list);
 * the random stream is consumed identically, so unpicked slots keep their seeded species.
 * `stats` = {link, grade, bonus} for every unit (default SKIRMISH_DEFAULTS).
 * `wl` (optional) = { book: WarlordBook (labs/shared/warlords.js), rec: species position -> Pokemon.dat record, fixed?: [[id|undefined]...] per fighting side and slot }:
 *  every unit gets a default warlord that can link perfectly with its species (WarlordBook.assign, drawn from `seed` on a stream of its own, so the battle's RNG is
 *  untouched; order = army 0 slot 0, army 1 slot 0, army 0 slot 1, ...; no warlord character twice) and its Link is capped at the pair's max Link. Without `wl` units are warlord-less.
 */
export function buildArmies(core, grid, pokemonCount, seed, size, picks, stats = SKIRMISH_DEFAULTS, wl = null) {
  const sides = startSides(grid);
  const [A, B] = [sides[0], sides[1]];
  const n = Math.min(size, A[1].length, B[1].length);
  const rng = core.streamOf(core.sfc32, core.sfc32.init((seed ^ 0xA5A5A5A5) >>> 0));
  const units = [];
  let id = 0;
  for (const [k, [side, slots]] of [A, B].entries()) {
    for (let i = 0; i < n; i++) {
      const rolled = core.randInt(rng, pokemonCount), p = picks?.[k]?.[i];
      units.push({ id: id++, side, species: Number.isInteger(p) && p >= 0 && p < pokemonCount ? p : rolled, warlord: -1,
        x: slots[i].x, y: slots[i].y, dir: slots[i].side & 3,
        link: stats.link, grade: stats.grade, bonus: [...(stats.bonus ?? SKIRMISH_DEFAULTS.bonus)] });
    }
  }
  if (wl?.book) {
    const order = [];                                      // the fixed assignment order: army 0 slot 0, army 1 slot 0, army 0 slot 1, ...
    for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) order.push(units[k * n + i]);
    const fixed = order.map((u, j) => wl.fixed?.[j % 2]?.[Math.floor(j / 2)]);
    const ids = wl.book.assign(order.map(u => wl.rec(u.species)), seed, fixed);
    order.forEach((u, j) => {
      u.warlord = ids[j];
      if (u.warlord >= 0) u.link = Math.max(1, Math.min(u.link, wl.book.maxLink(u.warlord, wl.rec(u.species))));     // the pair's max Link caps the Link
    });
  }
  return { units, sides: [A[0], B[0]], size: n };
}

/**
 * The core Setup of a battle. `opts`: { mapId: 'NN_MM' (gimmick placements + the scenario key), timeoutDraw: time-up is a draw (lab aid, off) }.
 *  * Time-up: the original ends the battle in favour of the non-attacker, army slot 1, so sides[0] is the attacker and loses
 *    ('attackerLoses'). `timeoutDraw` switches to the draw the lab used before.
 *  * Gimmick objects: the map carries the placements of `pack.gimmicks` (the core builds the live pool when the tables are loaded) and the scenario key is the map
 *    number NN of mapNN_MM: the random removal of kingdom 0's logs and trees etc. runs on the battle RNG [G: whether the game applies
 *    it outside the campaign; the lab does so that the maps start with the game's object set].
 */
export function makeSetup(core, pack, grid, units, sides, turnLimit = 30, opts = {}) {
  const { mapId, timeoutDraw = false, stock = false, levels = false, tutorialSide, aiDifficulty } = opts;   // levels: LEVEL RULES (slice E2, levelsbattle.js; units then carry level / moves)   // stock: the default consumable per unit (run mode only; the Skirmish lets the setup screen pick each unit's item, default none)
  const gj = pack.gimmicks, placed = gj?.maps?.[mapId]?.objects;
  const objects = pack.data.gimmicks && placed ? core.placementsFromGimmicks(placed) : undefined;
  const key = mapId ? parseInt(mapId.slice(0, 2), 10) : NaN;
  const variant = mapId ? parseInt(mapId.slice(3, 5), 10) : NaN;
  // Map.dat record of the map; [G] a variant Map.dat does not list (01_00 .. 16_00 have one record each, e.g. 11_01) takes its map number's first record
  const cfgs = pack.data.battleConfigs || [];
  let battleConfig = cfgs.findIndex(b => b.map === key && b.variant === variant);
  if (battleConfig < 0) battleConfig = cfgs.findIndex(b => b.map === key);
  return {
    data: pack.data,
    map: core.mapFromGrid(grid, 25, objects, mapId),
    rules: { turnOrder: sides.slice(), turnLimit, attackerSide: sides[0], timeout: timeoutDraw ? 'draw' : 'attackerLoses',
      passThroughAllies: true, friendlyFire: true, allowEmptyAttack: false, ...(levels ? { levels: true } : {}), ...(levels && tutorialSide !== undefined ? { tutorialSide } : {}), ...(levels && aiDifficulty ? { aiDifficulty } : {}) },   // tutorialSide: the opening rival battle (BattleRequest.tutorial): that side's AI plays the tutorial rival (ai.ts)
    ...(objects && pack.data.gimmicks.exclusions?.[key] ? { objectExclusion: key } : {}),
    ...(battleConfig >= 0 ? { battleConfig } : {}),   // Map.dat record of this map (its treasure list: holes, gimmick 47)
    playerSide: sides[0],                             // the player's army: the KO drop skips its units
    units: stock ? stockUnits(pack, units) : units,
  };
}

/**
 * Default item stock [G]: the ROM's items come from the campaign inventory and treasure, which the skirmish has no source for (G-07). Every unit whose warlord holds no
 * item gets a consumable that the core can apply, cycling Potion, Antidote, Parlyz Heal, Burn Heal, Full Heal, Super Potion by unit id (one held item per unit: the ROM's
 * use command takes the unit's own held item).
 */
const STOCK = [0, 13, 11, 14, 16, 1];
function stockUnits(pack, units) {
  if (!pack.data.items) return units;
  return units.map(u => (u.warlord >= 0 && pack.data.warlords[u.warlord]?.item !== undefined && pack.data.warlords[u.warlord].item >= 0) ? u : { ...u, item: STOCK[u.id % STOCK.length] });
}

// ONE shared formatter for the authored move effects of data/design/moves.json (`effect` = a pure status move, `side_effects` = side effects of a damaging move: stat stages 9.19 / 9.22, ailment / flinch / recoil / drain / heal / multi-hit / crit / one-hit KO 9.26) and for the gap against the Gen V facts of data/design/gen5_moves.json. Used by the Design Review Lab (labs/design/design.js) and the
// in-game move Tips (labs/singleplayer/levels.js). Pure functions, no DOM; wording is ours (docs/DATA_PROVENANCE.md D-1). Tested by tools/test_movefx.mjs.
/** Stat ids of the effects -> the names the game shows. */
export const STAT_NAMES = { atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', acc: 'Accuracy', eva: 'Evasiveness' };
const stages = n => `${Math.abs(n)} stage${Math.abs(n) === 1 ? '' : 's'}`;
/** Ailment ids of the authored `ailment` kind -> [phrase for "N% chance to <phrase>", sentence of a sure status move]. */
export const AILMENT_TEXT = {
  paralysis: ['paralyze the target', 'Paralyzes the target'], sleep: ['put the target to sleep', 'Puts the target to sleep'], poison: ['poison the target', 'Poisons the target'],
  bad_poison: ['badly poison the target', 'Badly poisons the target'], burn: ['burn the target', 'Burns the target'], freeze: ['freeze the target', 'Freezes the target'], confusion: ['confuse the target', 'Confuses the target'] };
const frac = f => `${f[0]}/${f[1]}`;
const fracWord = f => f[0] === 1 && f[1] === 2 ? 'half' : frac(f) + ' of';
/** Protect / endure wording. */
function guardText(e) {
  const rep = ' Using it again right away fails half the time, then more often.';
  if (e.variant === 'endure') return 'Until its next turn the user survives any hit with at least 1 HP.' + rep.replace(/^ /, ' ');
  const W = { all: 'all attacks', melee: 'attacks from adjacent units', ranged: 'attacks from 2 or more cells away', spread: 'attacks that cover more than one cell' };
  let t = `Until its next turn the user is protected from ${W[e.blocks || 'all']}` + (e.only === 'damage' ? ' that do damage' : ', including status moves');
  if (e.radius) t += `; allies within ${e.radius === 1 ? '1 cell' : `${e.radius} cells`} are covered too`;
  if (e.punish) t += `; an adjacent attacker loses ${frac(e.punish)} of its max HP`;
  return t + '.' + rep;
}
/** One authored effect -> a plain sentence. `damaging` = it is a side effect of a damaging move (chance wording even at 100 %). Kinds: stat_stage, ailment, flinch, recoil, drain, heal, multi_hit, crit, ohko; push, dash, trap, power_by_hp, zone, charge, recharge. */
export function formatEffect(e, damaging = false) {
  if (!e) return '';
  const c = e.chance ?? 100;
  switch (e.kind) {
    case 'ailment': { const [v, s] = AILMENT_TEXT[e.status] ?? [`inflict ${e.status}`, `Inflicts ${e.status}`]; return c < 100 || damaging ? `${c}% chance to ${v}` : s; }
    case 'flinch': return `${c}% chance to make the target flinch`;
    case 'recoil': return `The user takes recoil damage equal to ${fracWord(e.fraction)} the damage dealt`;
    case 'drain': return `Heals the user for ${fracWord(e.fraction)} the damage dealt`;
    case 'heal': return (t => e.weather === true ? `${t} (2/3 in sun, 1/4 in rain, sand or hail)` : t)( e.target === 'allies' ? `Heals every ally in the area for ${fracWord(e.fraction)} its max HP` : e.target === 'user_and_allies' ? `Heals the user and every ally in the area for ${fracWord(e.fraction)} its max HP` : `Heals the user for ${fracWord(e.fraction)} its max HP`);
    case 'multi_hit': return e.min === e.max ? (e.min === 2 ? 'Hits twice' : `Hits ${e.min} times`) : `Hits ${e.min} to ${e.max} times`;
    case 'crit': return e.stage > 1 ? `Critical-hit stage +${e.stage}` : 'High critical-hit ratio';
    case 'push': { const n = e.cells === 1 ? '1 cell' : `${e.cells} cells`; if (e.direction === 'toward') return c < 100 ? `${c}% chance to pull the target ${n} toward the user` : `Pulls the target ${n} toward the user`; return c < 100 ? `${c}% chance to push the target back ${n}` : `Pushes the target back ${n}`; }
    case 'root': return `Roots the target: it cannot move (it can still act and attack)${e.fraction ? ` and loses ${frac(e.fraction)} of its max HP each of its turns` : ''}; it holds while the user keeps it up and breaks if the user moves, uses another move, aims at someone else or is knocked out, or if the target is pushed away. A unit that is already rooted cannot be rooted again, and once freed it cannot be rooted again for 2 of its turns`;
    case 'trap': { const [a, b] = e.turns || [2, 2], tn = a === b ? `${a} turns` : `${a} to ${b} turns`; return `Traps the target for ${tn}: it cannot move and loses ${frac(e.fraction)} of its max HP each turn`; }
    case 'power_by_hp': return e.formula === 'user_hp_fraction' ? "Power scales with the user's remaining HP (full HP = full power)" : e.formula === 'target_hp_fraction' ? "Power scales with the target's remaining HP (full HP = full power)" : 'Power rises as the user loses HP (20 at high HP, up to 200 near 1 HP)';
    case 'zone': { const n = e.turns ?? 5, r = n === 1 ? '1 round' : `${n} rounds`, Z = { sun: `Turns the sun harsh for ${r}: Fire moves deal 50% more damage and Water moves 50% less`, rain: `Makes it rain for ${r}: Water moves deal 50% more damage and Fire moves 50% less`,
      sand: `Whips up a sandstorm for ${r}: units that are not Rock, Ground or Steel lose 1/16 of their max HP each turn, and Rock units take less damage from special moves`, hail: `Starts hail for ${r}: units that are not Ice lose 1/16 of their max HP each turn` }; return Z[e.zone] || `Effect "${e.kind}"`; }
    case 'cell_effect': return cellEffectText(e);
    case 'cell_clear': return cellClearText(e);
    case 'charge': return 'Charges for one turn (it can be hit meanwhile), then strikes on its next turn.' + (e.stage ? ` ${e.stage.stat === 'atk' ? 'Attack' : e.stage.stat === 'def' ? 'Defense' : e.stage.stat === 'spa' ? 'Sp. Atk' : e.stage.stat === 'sdf' ? 'Sp. Def' : 'Speed'} ${e.stage.stages > 0 ? '+' : ''}${e.stage.stages} while charging.` : '') + (e.sunSkip ? ' No charge in harsh sunlight; half power in rain, sand or hail.' : '');
    case 'weather_acc': return [e.sure ? `Never misses in ${{ rain: 'rain', hail: 'hail' }[e.sure]}` : '', e.sun ? `${e.sun}% accuracy in harsh sunlight` : ''].filter(Boolean).join('; ');
    case 'never_miss': return 'Never misses';
    case 'away': { const H = { underground: 'It digs underground', airborne: 'It flies up', underwater: 'It dives underwater', shadow: 'It vanishes into shadow' }; return (H[e.hide] || 'It leaves the arena') + ' on the first turn (nothing can touch it), then strikes its target on its next turn and lands next to it.' + (e.carry ? ' The target is carried off too and cannot act meanwhile; a Flying Pokemon is carried but takes no damage.' : ''); }
    case 'recharge': return 'The user cannot act on its next turn';
    case 'protect': return guardText(e);
    case 'substitute': return `Pays ${frac(e.cost || [1, 4])} of its max HP to create a decoy with that much HP: landed hits and status effects aimed at the user hit the decoy instead (extra damage is lost) until it breaks`;
    case 'counter': { const A = { physical: 'a physical hit', special: 'a special hit', any: 'any hit' }, m = e.mult || [2, 1], x = m[1] === 1 ? `${m[0]} times` : `${m[0] / m[1]} times`; return `Prepares to answer ${A[e.against] || 'a hit'}: if the user is hit by one before its next turn, it returns ${x} the damage taken to the attacker`; }
    case 'screen': { const K = { physical: 'physical damage', special: 'special damage', both: 'all damage', status: null, stats: null, crit: null }, n = e.turns ?? 5, r = n === 1 ? '1 round' : `${n} rounds`, rd = e.reduction || [1, 3];
      return K[e.screen] ? `Puts up a screen for the user's whole side for ${r}: it takes ${Math.round(100 * rd[0] / rd[1])}% less ${K[e.screen]}` : e.screen === 'stats' ? `Protects the user's whole side from stat drops by enemies for ${r}` : e.screen === 'crit' ? `Protects the user's whole side from critical hits for ${r}` : `Protects the user's whole side from status ailments for ${r}`; }
    case 'dash': return e.afterHit ? `Hit and run: the user retreats up to ${e.cells === 1 ? '1 cell' : `${e.cells} cells`} after attacking` : `Dashes up to ${e.cells === 1 ? '1 cell' : `${e.cells} cells`} before attacking`;
    case 'ohko': return "One-hit KO: fails against a higher-level target, otherwise 30% accuracy plus the level difference";
    case 'stat_stage': if (Array.isArray(e.changes)) return changesText(e, damaging); break;
    case 'stat_random': { const who = e.target === 'user' ? 'the user' : 'the target', n = e.count > 1 ? `${e.count} random stats` : 'one random stat', up = e.stages > 0; return `${up ? 'Raises' : 'Lowers'} ${n} (Attack, Defense, Sp. Atk, Sp. Def or Speed) of ${who} by ${stages(e.stages)}`; }
    case 'stage_op': return stageOpText(e);
    case 'cure': return e.status === 'any' ? (e.target === 'allies' ? 'Cures the status condition of the user and every ally in the area' : "Cures the user's status condition") : `Cures ${e.target === 'allies' ? 'the user and allies in the area' : 'the user'} of ${listOr(e.status.map(s => STATUS_WORD[s] || s))}`;
    case 'self_ailment': return `${e.cure_first === false ? 'The user' : 'Cures its own status, then the user'} falls ${e.status === 'sleep' ? 'asleep' : `under ${e.status}`} for ${e.turns ?? 2} turns`;
    case 'regen': { const w = e.target === 'allies' ? 'the user and allies in the area' : 'the user', n = e.turns === 1 ? 'once' : `for ${e.turns} turns`; return e.delay ? `${w[0].toUpperCase()}${w.slice(1)} heal${e.target === 'allies' ? '' : 's'} ${fracWord(e.fraction)} its max HP at the end of ${e.delay === 1 ? 'the next turn' : `${e.delay + 1} turns later`}` + (e.turns > 1 ? `, then ${n}` : '') : `Heals ${w} for ${fracWord(e.fraction)} its max HP at the end of each turn ${n}`; }
    case 'fixed_damage': return fixedText(e);
    case 'power_by': return powerByText(e);
    case 'self_ko': return 'The user faints after using it';
    case 'damage_rule': return e.rule === 'no_ko' ? 'Never takes the target below 1 HP' : "Ignores the target's stat changes (Defense, Sp. Def, evasion)";
    case 'linger': { const f = e.fraction ?? { seed: [1, 8], nightmare: [1, 4], curse: [1, 4] }[e.effect], fs = f ? `${f[0]}/${f[1]}` : ''; return { seed: `Seeds the target: it loses ${fs} of its max HP at the end of each of its turns and the user heals that much (Grass units are immune; ends when the user falls)`, nightmare: `Only works on a sleeping target: it loses ${fs} of its max HP at the end of each of its turns while it sleeps`, curse: `Ghost user: pays half its max HP to curse the target, which loses ${fs} of its max HP at the end of each of its turns. Other users: Attack and Defense +1, Speed -1 (see the stat line)`, bond: 'Until its next turn, an attack that knocks the user out also knocks out the attacker', grudge: 'For the rest of the battle, or until the user is knocked out: an enemy that knocks the user out with a move can never use that move again this battle' }[e.effect] ?? `Effect "${e.kind}"`; }
    case 'hidden_type': return e.mode === 'primary' ? "The move's type is the user's primary type" : `The move's type depends on the user's primary type, a fixed coverage type: ${Object.entries(HP_TABLE).map(([a, b]) => a + ' → ' + b).join(', ')}`;
    case 'proxy': return e.mode === 'last' ? 'Repeats the last move used by anyone in the battle (not another move-caller); it uses your chosen facing and that move\'s own range; fails if nobody has used a move yet' : e.mode === 'pool' ? 'Uses a random move from the whole move list (not itself, not other move-callers or guard / setup moves)' : 'Usable while asleep: uses a random other move the user knows';
    case 'snatch': return 'Until the user\'s next turn: an ailment or stat drop an enemy applies to it is reflected onto the applier, and a buff or heal anyone uses within 5x5 of the user also lands on it';
    case 'provoke': return 'The target is Provoked: on its next turn it must attack before it can move (it attacks from where it stands with whatever is in range, and may move afterwards). With nothing in range it moves normally. One turn';
    case 'me_first': return "If the user is faster than the target when that target attacks (until the user's next turn), the user interrupts and uses that attack on it first at ×1.5, then the target's attack follows (if it can still act)";
    case 'room': if (e.room === 'trick') return `Trick Room for ${e.turns} rounds: the Move ranking is reversed (the slowest units get the most Move, the fastest the least); using it again ends it`; return `Magic Room for ${e.turns} rounds: held items and the Item command are suppressed for every unit`;
    case 'side_stage': { const nm = { atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', acc: 'Accuracy', eva: 'Evasiveness' }[e.stat] ?? e.stat; return `The user's whole side gets ${nm} ${e.stages > 0 ? '+' : ''}${e.stages} for ${e.turns} rounds, then loses it`; }
    case 'bide': return 'Locks the user in for 2 turns while it stores the damage it takes, then deals double that damage to the target in front (nothing if it took none)';
    case 'stockpile': return { add: 'Adds a Stockpile charge (up to 3; fails when full)', swallow: 'Swallows the stockpile: restores 1/4, 1/2 or all of max HP for 1, 2 or 3 charges, then the stockpiled Defense and Sp. Def are lost (fails with no charges)', spit: 'No damage without a charge; the stockpile is lost after the hit' }[e.op];
    case 'rampage': return `Locks the user into this move for ${e.turns[0] === e.turns[1] ? e.turns[0] : e.turns[0] + '-' + e.turns[1]} uses${e.confuse === false ? '' : ', then it becomes confused'}`;
    case 'levitate': return e.op === 'ground' ? 'Knocks the target to the ground: Flying types and Levitate no longer avoid Ground moves or the ground for the rest of the battle' : `${e.target === 'user' ? 'The user floats' : 'The target floats'} for ${e.turns ?? 5} turns (immune to Ground moves, crosses water and lava)${e.tk ? '; attacks never miss it' : ''}`;
    case 'hp_split': return 'The user and the target share their HP: both end with the average of their current HP';
    case 'crit_boost': return `Raises the user's critical-hit stage by ${e.stages} for the rest of the battle`;
    case 'ailment_random': return `${e.chance ?? 100}% chance to inflict one of ${listOr(e.statuses.map(x => x === 'bad_poison' ? 'bad poison' : x))} (picked at random)`;
    case 'perish': return `Every unit in the area, the user included, faints after ${e.turns ?? 3} of its own turns`;
    case 'yawn': return 'Makes the target drowsy: it falls asleep at the end of its next turn unless it already has a status';
    case 'lock': return lockText(e);
    case 'cure_lock': return `Ends ${e.lock === 'any' ? 'every lock (Taunt, Encore, Disable, Torment, Imprison, Heal Block, Embargo)' : listOr(e.lock.map(k => LOCK_NAME[k]))} on ${e.target === 'allies' ? 'the user and allies in the area' : 'the user'}`;
    case 'priority': return e.last ? 'Moves last: it can only be used once every other unit of the army has acted' : `Strikes first: after the attack the user may still move up to ${e.after_move ?? 2} cells (only if it had not moved this turn)`;
    case 'pursuit': return "Takes a stance instead of attacking: until the user's next turn, the first enemy that tries to move out of the user's reach is struck first at double power (the user dashes after it, up to the dash distance). Used up by the strike; wasted if nobody flees";
    case 'first_attack': return "Only works on the user's first attack of the battle: used later, it fails";
    case 'unmoved_only': return 'Can only be used if the unit has not moved this turn (use it before walking)';
    case 'last_resort': return 'Can only be used after every other move this unit knows has been used in the battle (never, if it knows no other move)';
    case 'sucker': return 'Only works if the target has not acted yet this round and knows a damaging move: otherwise it fails';
    case 'assist': { const q = e.mult ?? [3, 2]; return `Helps allies in the area that have not acted yet: their next damaging attack this turn deals x${q[0] / q[1]} damage`; }
    case 'ability': return { swap: 'The user and the target swap abilities', copy: "The user takes the target's ability", give: "The target takes the user's ability", set: e.ability === 'none' ? "The target's ability is suppressed until the battle ends" : 'The target gets the ability Simple' }[e.op] ?? 'Changes abilities';
    case 'item': return { throw: "The user throws its held item at the target (power by the item's rank, 30 to 100, no item effect). The item is gone for good: lost for the rest of the run, not given back after the battle. Fails if the user holds no item", take: "Takes the target's held item for the rest of the battle (only if the user holds none)", remove: `Knocks the target's held item away for the rest of the battle${e.boost ? `; x${e.boost[0] / e.boost[1]} damage if it held one` : ''}`, swap: 'The user and the target swap held items for the rest of the battle' }[e.op] ?? 'Moves held items';
    case 'mimic': return "The user's slot of this move becomes the move the target used last, for the rest of the battle";
    case 'quash': return 'Each target that has not acted yet this round must act last in its army\'s turn';
    case 'scatter': return e.target === 'user' ? `The user teleports to a random free cell within ${e.radius ?? 3} cells` : `Sends each target to a random free cell within ${e.radius ?? 3} cells of where it stood`;
    case 'swap_places': return e.pass_stages ? 'The user swaps places with the nearest ally in the area, who takes over its stat changes' : 'The user swaps places with the nearest ally in the area';
    case 'attract': return `${c < 100 ? `${c}% chance to infatuate` : 'Infatuates'} a target of the opposite gender: it loses its action half the time until the user falls`;
    default: return `Effect "${e.kind}"`;
  }
  const who = e.target === 'user' ? "the user's" : "the target's", st = STAT_NAMES[e.stat] ?? e.stat, verb = e.stages > 0 ? 'raise' : 'lower';
  if (c < 100 || damaging) return `${c}% chance to ${verb} ${who} ${st} by ${stages(e.stages)}`;
  return `${verb === 'raise' ? 'Raises' : 'Lowers'} ${who} ${st} by ${stages(e.stages)}`;
}
const listOr = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' or ' + a[a.length - 1];
const listAnd = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const STATUS_WORD = { paralysis: 'paralysis', sleep: 'sleep', poison: 'poison', bad_poison: 'bad poison', burn: 'burn', freeze: 'freeze', confusion: 'confusion' };
/** Multi-stat entry {changes: [{stat, stages}], target, chance}: stats with the same change are grouped ("Raises the user's Attack and Sp. Atk by 1 stage and Speed by 2 stages"). */
function changesText(e, damaging) {
  const c = e.chance ?? 100, who = e.target === 'user' ? "the user's" : "the target's", groups = [];
  for (const ch of e.changes) { const g = groups.find(x => x.stages === ch.stages); if (g) g.names.push(STAT_NAMES[ch.stat] ?? ch.stat); else groups.push({ stages: ch.stages, names: [STAT_NAMES[ch.stat] ?? ch.stat] }); }
  const part = (verb, gs) => gs.length ? `${verb} ${who} ${gs.map(g => `${listAnd(g.names)} by ${stages(g.stages)}`).join(' and ')}` : '';
  const ch = c < 100 || damaging, ups = part(ch ? 'raise' : 'raises', groups.filter(g => g.stages > 0)), downs = part(ch ? 'lower' : 'lowers', groups.filter(g => g.stages < 0));
  const body = [ups, downs].filter(Boolean).join(' and ').replace('and lowers the target\'s', "and lowers its").replace('and lowers the user\'s', 'and lowers its');
  return c < 100 || damaging ? `${c}% chance to ${body}` : body[0].toUpperCase() + body.slice(1);
}
const statName = s => STAT_NAMES[s] ?? s;
function stageOpText(e) {
  const only = e.only?.length ? ` (${listAnd(e.only.map(statName))} only)` : '';
  switch (e.op) {
    case 'reset': return e.target === 'user' ? "Resets all the user's stat changes" : e.target === 'enemy' ? "Resets all the target's stat changes" : 'Resets all stat changes of the user and every unit in the area';
    case 'copy': return `The user copies the target's stat changes${only}`;
    case 'swap': return `The user and the target swap their stat changes${only}`;
    case 'invert': return "Inverts the target's stat changes: raises become drops and drops become raises";
    case 'set': return `${e.cost ? `Pays ${fracWord(e.cost)} its max HP (fails if it has that little or less) to set` : 'Sets'} the user's ${statName(e.stat)} to ${e.stage > 0 ? '+' : ''}${e.stage}`;
  }
  return `Stat operation "${e.op}"`;
}
function fixedText(e) {
  const a = e.amount;
  if (typeof a === 'number') return `Always deals ${a} damage`;
  if (a === 'level') return "Deals damage equal to the user's level";
  if (a === 'level_random') return "Deals 50% to 150% of the user's level as damage";
  if (a === 'to_match_hp') return "Lowers the target's HP to the user's HP (fails if the target does not have more)";
  const w = a === 'target_hp_fraction' ? "the target's" : "the user's";
  return e.fraction && e.fraction[0] === e.fraction[1] ? `Deals damage equal to ${w} current HP` : `Deals damage equal to ${fracWord(e.fraction)} ${w} current HP`;
}
const statusPhrase = s => !s || s === 'any' ? 'a status condition' : listOr(s.map(x => STATUS_WORD[x] || x));
function powerByText(e) {
  switch (e.by) {
    case 'target_status': return `Power ×${e.mult} if the target has ${statusPhrase(e.status)}`;
    case 'user_status': return `Power ×${e.mult} while the user has ${statusPhrase(e.status)}`;
    case 'target_hp_below_half': return `Power ×${e.mult} if the target is at half HP or less`;
    case 'item_rank': return e.lo ? `Power ${e.lo} to ${e.hi} by the held item's rank (no damage without an item)` : "Power 60-80 by the held item's rank (no damage without an item)";
    case 'user_damaged': return `Power ×${e.mult} if the user took damage from an enemy since its last turn`;
    case 'fusion': return `Power ×${e.mult} if ${e.group === 'bolt' ? 'Fusion Flare' : 'Fusion Bolt'} was used earlier in the same round, by anyone`;
    case 'stock': return 'Power 100 per Stockpile charge';
    case 'chain': return e.mode === 'double' ? `Power doubles each time the user uses it again in a row (up to ${e.max} uses)` : `Power grows by its base each time the user uses it again in a row (up to ${e.max} uses)`;
    case 'target_acted': return `Power ×${e.mult} if the target has already acted this round`;
    case 'user_no_item': return `Power ×${e.mult} if the user holds no item`;
    case 'target_hidden': return `Power ×${e.mult} against a target that is ${{ underground: 'underground', airborne: 'high in the air', underwater: 'underwater' }[e.hide] ?? 'hidden'}`;
    case 'user_stages': return `Power rises by ${e.per} for each stat boost the user has`;
    case 'level': return "Power rises with the user's level (up to " + e.max + ')';
    case 'level_inverse': return "Power falls as the user's level rises (down from " + e.max + ')';
    case 'weight_target': return 'Heavier targets (judged by their total base stats) take more damage, from 20 up to 120 power';
    case 'speed_target_ratio': return 'Power rises the faster the target is compared with the user (Speed stat), from 1 up to 150';
    case 'speed_user_ratio': return 'Power rises the faster the user is compared with the target (Speed stat), from 40 up to 150';
    case 'weight_ratio': return 'Power rises the larger the user is compared with the target (judged by total base stats), from 40 up to 120';
  }
  return `Power by ${e.by}`;
}
/** DESIGN `aoe_mode` of a move row: the sentence for 'split' / 'random', '' for the default 'all'. */
export const AOE_TEXT = { split: 'Splits its damage between all targets in the area', random: 'Strikes one random target in the area for full damage' };
export const aoeText = mode => AOE_TEXT[mode] || '';
/** All authored effects of a design move row -> [{text, kind: 'effect' | 'side', e}]. */
export function authoredEffects(row) {
  if (!row) return [];
  const out = []; if (row.never_miss === true) out.push({ text: 'Never misses', kind: 'never_miss', e: { kind: 'never_miss' } });
  if (row.effect) out.push({ text: formatEffect(row.effect, false), kind: 'effect', e: row.effect });
  for (const s of row.side_effects || []) out.push({ text: formatEffect(s, true), kind: 'side', e: s });
  if (aoeText(row.aoe_mode)) out.push({ text: aoeText(row.aoe_mode), kind: 'aoe', e: { kind: 'aoe_mode', mode: row.aoe_mode } });
  return out;
}
/** DESIGN cell effects (core/src/cellfx.ts CELL_KINDS): name + what the layer does. Mirror of the core catalogue's `name` / `turns` / `maxLevel` / `text`; tools/test_movefx.mjs checks the two agree. */
export const CELL_TEXT = {
  spikes: ['Spikes', 5, 3, 'foes that step here lose 1/8 of their max HP (1/6 with 2 layers, 1/4 with 3)'],
  stealth_rock: ['Stealth Rock', 6, 1, 'foes that step here lose 1/8 of their max HP, scaled by Rock-type effectiveness against them'],
  toxic_spikes: ['Toxic Spikes', 5, 2, 'grounded foes that step here are poisoned (badly poisoned with 2 layers); a grounded Poison-type foe absorbs it'],
  sticky_web: ['Sticky Web', 4, 1, 'grounded foes that step here lose a Speed stage'],
  fire_pool: ['Sea of Fire', 3, 1, 'units here lose 1/16 of their max HP at the end of their phase (Fire types are spared); rain puts it out'],
  poison_pool: ['Toxic Pool', 3, 1, 'grounded units here are poisoned at the end of their phase (Poison and Steel types are spared)'],
  sun_field: ['Harsh Sunlight', 4, 1, 'attackers here deal 50% more Fire and 50% less Water damage'],
  rain_field: ['Rain', 4, 1, 'attackers here deal 50% more Water and 50% less Fire damage; puts out Sea of Fire on these cells'],
  sand_field: ['Sandstorm', 4, 1, 'units here that are not Rock, Ground or Steel lose 1/16 of their max HP each phase; Rock units take less special damage'],
  hail_field: ['Hail', 4, 1, 'units here that are not Ice lose 1/16 of their max HP each phase'],
  electric_terrain: ['Electric Terrain', 4, 1, 'Electric moves of attackers here deal 30% more damage; units here cannot fall asleep'],
  grassy_terrain: ['Grassy Terrain', 4, 1, 'Grass moves of attackers here deal 30% more damage; allies of the caster here heal 1/16 of their max HP each phase'],
  misty_terrain: ['Misty Terrain', 4, 1, 'units here cannot get a status condition; Dragon moves against units here deal half damage'],
  psychic_terrain: ['Psychic Terrain', 4, 1, 'Psychic moves of attackers here deal 30% more damage'],
  mud_sport: ['Mud Sport', 4, 1, 'Electric moves used by or against units here deal half damage'],
  water_sport: ['Water Sport', 4, 1, 'Fire moves used by or against units here deal half damage'],
  gravity_field: ['Gravity', 4, 1, 'Flying and Levitate units here count as grounded for hazards and pools'],
};
const CELL_AT = (e, verb) => { const at = e.at ?? 'range', r = e.radius ?? 0; return at === 'range' ? `on the cells it covers` : at === 'user' ? (r ? `on the cells within ${r} of the user` : `on the user's cell`) : (r ? `on the cell in front of the user and the cells within ${r} of it` : 'on the cell in front of the user'); };
function cellEffectText(e) {
  const c = CELL_TEXT[e.cell]; if (!c) return `Effect "${e.kind}"`;
  const n = e.turns ?? c[1], r = n === 1 ? '1 round' : `${n} rounds`, lv = e.level ?? 1, hit = e.needs_hit === false || e.needs_hit === undefined ? '' : '';
  return `Leaves ${c[0]}${lv > 1 ? ` (${lv} layers)` : ''} ${CELL_AT(e)} for ${r}${c[2] > 1 ? `, stacking up to ${c[2]} layers` : ''}: ${c[3]}`;
}
const CELL_CLEAR_KINDS = { all: 'every layer', hazard: 'hazards', pool: 'pools', weather: 'weather fields', terrain: 'terrain fields', field: 'fields' };
function cellClearText(e) {
  const ks = Array.isArray(e.kinds) ? listOr(e.kinds.map(k => (CELL_TEXT[k] || [k])[0])) : CELL_CLEAR_KINDS[e.kinds ?? 'all'], o = e.owner === 'own' ? 'the user\'s side' : e.owner === 'foe' ? 'the foes\'' : 'either side';
  return `Clears ${ks} (${o}) ${CELL_AT(e)}`;
}
/** Sentences, ending in a full stop. */
export const authoredLines = row => authoredEffects(row).map(x => x.text + '.');
/** Wave-1 kinds (core/src/fxmore.ts): an authored row carrying one covers the dataset's 'unique' flag of its move. */
const LOCK_NAME = { taunt: 'Taunt', encore: 'Encore', disable: 'Disable', torment: 'Torment', imprison: 'Imprison', heal_block: 'Heal Block', embargo: 'Embargo' };
function lockText(e) {
  const n = e.turns ?? { taunt: 3, encore: 3, disable: 4, torment: 5, imprison: 5, heal_block: 5, embargo: 5 }[e.lock], t = `for ${n} of its own turns`, c = e.chance < 100 ? `${e.chance}% chance: ` : '';
  const body = { taunt: `the target cannot use non-damaging moves ${t}`, encore: `the target must repeat the move it used last ${t}`, disable: `the target cannot use the one move it used last ${t}; fails if the target already has a disabled move`, torment: `the target cannot use the same move twice in a row ${t}`, imprison: `enemies cannot use any move the user also knows, for ${n} of the user's own turns`, heal_block: `the target cannot heal (moves, drain, regeneration) ${t}`, embargo: `the target cannot use its held item ${t}` }[e.lock];
  return c + body[0].toUpperCase() + body.slice(1);
}
const HP_TABLE = { Normal: 'Fighting', Fire: 'Grass', Water: 'Electric', Electric: 'Ice', Grass: 'Fire', Ice: 'Fighting', Fighting: 'Flying', Poison: 'Ground', Ground: 'Ice', Flying: 'Rock', Psychic: 'Fighting', Bug: 'Fire', Rock: 'Water', Ghost: 'Fighting', Dragon: 'Ice', Dark: 'Fighting', Steel: 'Fire' };   // = core HIDDEN_POWER_TYPE (damage.ts)
const WAVE1_KINDS = ['pursuit', 'root', 'weather_acc', 'never_miss', 'away', 'cell_effect', 'cell_clear', 'lock', 'cure_lock', 'priority', 'first_attack', 'unmoved_only', 'last_resort', 'sucker', 'quash', 'assist', 'ability', 'mimic', 'item', 'scatter', 'swap_places', 'stat_random', 'stage_op', 'cure', 'self_ailment', 'regen', 'fixed_damage', 'power_by', 'self_ko', 'perish', 'yawn', 'attract', 'damage_rule', 'hp_split', 'crit_boost', 'ailment_random', 'linger', 'rampage', 'levitate', 'stockpile', 'bide', 'hidden_type', 'proxy', 'room', 'side_stage', 'provoke', 'snatch', 'me_first', 'power_by_hp'];
/** Gen V ailment ids that an authored kind of its own implements (not an `ailment` row): infatuation = attract, yawn, perish, ingrain = regen, the lock family (lock.lock names it). */
const AILMENT_KIND = { infatuation: ['attract'], yawn: ['yawn'], 'perish-song': ['perish'], ingrain: ['regen'], disable: ['lock:disable'], torment: ['lock:torment'], embargo: ['lock:embargo'], 'heal-block': ['lock:heal_block'], 'leech-seed': ['linger'], nightmare: ['linger'], curse: ['linger'], telekinesis: ['levitate'], 'smack-down': ['levitate'], 'tri-attack': ['ailment_random'], unknown: ['ailment_random', 'levitate'] };
/** Gen V 'unique' effects the user decided to DROP on the grid (nothing to implement): Earthquake's double damage vs Dig (an away unit is off the board, user 2026-12-05, TWO_TURN_MOVES Q4; fxmore.ts powerBy target_hidden is dropped). */
const DECIDED_DROPPED = new Set(['earthquake']);
const GUARD_COVERS = { protect: 'protect', detect: 'protect', endure: 'protect', 'wide-guard': 'protect', 'quick-guard': 'protect', 'mat-block': 'protect', substitute: 'substitute', counter: 'counter', 'mirror-coat': 'counter', 'metal-burst': 'counter' };
/** Field moves coded in the core by move id (no authored effect row): Trick Room / Magic Room (move waves H / F, core/src/movebattle.ts, fxstate) and Tailwind (wave F, side Speed +1). Without this the card showed 'Effect not implemented yet' for them. */
const ENGINE_FIELD = new Set(['trick-room', 'magic-room', 'tailwind']);
/** The Gen V effect kinds (from the structured facts g of gen5_moves.json) that the authored row does NOT implement. [] = nothing missing (plain hit, or everything implemented).
 *  Kinds: ailment, flinch, drain, recoil, multi-hit, healing, crit, charge, recharge, ohko, force-switch, field, unique (the dataset's special effects), stat (a stat change not authored). */
export function missingKinds(g, row, special = {}) {
  if (!g) return [];
  const k = [], cat = g.effect_category || '', have = authoredEffects(row), kinds = have.map(h => h.e.kind);
  const kindIds = have.map(h => h.e.kind === 'lock' ? 'lock:' + h.e.lock : h.e.kind);
  const ails = have.filter(h => h.e.kind === 'ailment').map(h => h.e.status);
  // an ailment is covered when the row authors that status (poison: either poison or bad_poison; the Gen V identifiers are paralysis, burn, confusion, poison, sleep, freeze); trap / leech-seed / disable ... stay missing
  if (g.ailment && g.ailment !== 'none' && !(g.ailment === 'protect' && kinds.includes('protect')) && !(g.ailment === 'trap' && (kinds.includes('trap') || kinds.includes('root'))) && !(AILMENT_KIND[g.ailment] ?? []).some(x => kindIds.includes(x)) && !(['paralysis', 'burn', 'confusion', 'sleep', 'freeze'].includes(g.ailment) ? ails.includes(g.ailment) : g.ailment === 'poison' && (ails.includes('poison') || ails.includes('bad_poison')))) k.push('ailment');
  if (g.flinch_chance && !kinds.includes('flinch')) k.push('flinch');
  if (g.drain && !kinds.includes('drain')) k.push('drain');
  if ((g.recoil || g.recoil_max_hp) && !kinds.includes('recoil')) k.push('recoil');
  if (g.max_hits > 1 && !kinds.includes('multi_hit')) k.push('multi-hit');
  if (g.healing && !kinds.includes('heal') && !kinds.includes('regen') && !kinds.includes('stockpile')) k.push('healing');
  if (g.crit_rate && !kinds.includes('crit')) k.push('crit');
  if (g.flags?.includes('charge') && !kinds.includes('charge') && !kinds.includes('away')) k.push('charge');
  if (g.flags?.includes('recharge') && !kinds.includes('recharge')) k.push('recharge');
  if (cat === 'ohko' && !kinds.includes('ohko')) k.push('ohko');
  if (cat === 'force-switch' && !kinds.includes('scatter')) k.push('force-switch');
  if (g.field && !ENGINE_FIELD.has(g.id) && !(g.field === 'screen' && kinds.includes('screen')) && !(kinds.includes('cell_effect') || kinds.includes('cell_clear')) && !(g.field === 'screen' && kinds.includes('screen')) && !(/^weather-(sun|rain|sand|hail)$/.test(g.field) && have.some(h => h.e.kind === 'zone' && h.e.zone === g.field.slice(8)))) k.push('field');   // an authored weather zone covers its weather move
  if (special[g.id] && !ENGINE_LINES[g.id] && !kinds.some(x => WAVE1_KINDS.includes(x)) && !(GUARD_COVERS[g.id] && kinds.includes(GUARD_COVERS[g.id])) && !DECIDED_DROPPED.has(g.id) && !(/^(u-turn|volt-switch|flip-turn)$/.test(g.id) && have.some(h => h.e.kind === 'dash' && h.e.afterHit))) k.push('unique');   // U-turn family: the authored `dash afterHit` (hit and run, retreat up to 2 cells) is the grid form of 'switch out' (user 2026-12-05: relabel only)   // protect / substitute / counter family: covered by the authored guard kind
  const sc = g.stat_changes || [];
  const authoredStats = h => h.e.kind === 'stat_stage' ? (Array.isArray(h.e.changes) ? h.e.changes : [h.e]) : [];
  if (sc.length && !sc.every(c => have.some(h => authoredStats(h).some(a => a.stat === c.stat && Math.sign(a.stages) === Math.sign(c.stages))) || kinds.includes('stat_random') || kinds.includes('stage_op'))) k.push('stat');
  return k;
}
export const KIND_TEXT = { ailment: 'status ailment', flinch: 'flinch', drain: 'drain', recoil: 'recoil', 'multi-hit': 'multi-hit', healing: 'healing', crit: 'high crit rate', charge: 'charge turn', recharge: 'recharge turn', ohko: 'one-hit KO', 'force-switch': 'forced switch', field: 'field / weather', unique: 'unique effect', stat: 'stat change' };
/** Short list for a move that has Gen V effects the game lacks: 'Not implemented: status ailment, flinch'. '' when nothing is missing. */
export const missingText = kinds => kinds.length ? 'Not implemented: ' + kinds.map(x => KIND_TEXT[x] ?? x).join(', ') : '';

/** Gen V wording of the effects the game lacks, where a plain list of kinds is too vague (our own sentence from the facts g: ailment id + turn counts). */
const GAP_SHORT = { trap: () => 'traps the target for 4-5 turns, 1/16 max HP damage each turn' };   // Gen V: the dataset's turn counts are the current gens, Gen V is 4-5 turns
export const NOT_IMPL = 'Effect not implemented yet';
/** THE one function every surface uses to show a move's effect text (Design Lab, in-game Tips, move cards, the battle attack card, level-up / forget-move screens).
 *  row = the design row of data/design/moves.json (authored `effect` / `side_effects`, `m1`), g = its gen5_moves.json facts (or undefined), opts = { describe, special } of labs/design/effects_text.js (optional).
 *  -> [{ text, dim }]: the authored sentences (dim false), then ONE dim line 'Effect not implemented yet: <short Gen V effect>' when the placeholder / Gen V facts show an effect the game lacks. [] = a plain hit. */
/** Sentences for ROM moves whose effect is coded in the engine and has no authored effect row (move id -> text). Teleport: DESIGN (user 2026-12-03), core/src/teleport.ts. */
export const ENGINE_LINES = { teleport: 'The user teleports to a random open cell anywhere on the battlefield.' };
export function effectLines(row, g, opts = {}) {
  if (!row) return [];
  const out = authoredLines(row).map(text => ({ text, dim: false })), ph = row.m1 === 'placeholder', gap = g ? missingKinds(g, row, opts.special ?? {}) : [];
  if (gap.length || (ph && !g)) {
    let why = '';
    if (g?.ailment && GAP_SHORT[g.ailment] && gap.includes('ailment')) why = GAP_SHORT[g.ailment](g);
    else if (g && opts.describe) why = String(opts.describe(g, g.id).short || '').replace(/\.$/, '');
    else if (gap.length) why = gap.map(x => KIND_TEXT[x] ?? x).join(', ');
    out.push({ text: why ? `${NOT_IMPL}: ${why}.` : `${NOT_IMPL}.`, dim: true });
  }
  if (ENGINE_LINES[row.id] && !out.length) out.push({ text: ENGINE_LINES[row.id], dim: false });
  return out;
}

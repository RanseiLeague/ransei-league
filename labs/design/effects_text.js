// Gen V effect reference text for the Design Review Lab. Maps the STRUCTURED FACTS of data/design/gen5_moves.json (numbers / enums, tools/design_gen5_moves.py)
// to short plain-language sentences written by us (docs/DATA_PROVENANCE.md, D-1: no copied descriptive text). Pure functions, no DOM; tested by tools/test_effects_text.mjs.
import { STAT_NAMES as STAT } from '../shared/movefx.js';   // stat names: one shared table
const AIL = { paralysis: 'paralyse', sleep: 'put to sleep', freeze: 'freeze', burn: 'burn', poison: 'poison', confusion: 'confuse', infatuation: 'infatuate', trap: 'trap', nightmare: 'give nightmares to', torment: 'torment', disable: 'disable a move of', yawn: 'make drowsy (sleeps next turn)', 'heal-block': 'block healing of', 'no-type-immunity': 'remove type immunities of', 'leech-seed': 'seed (drains HP each turn)', embargo: 'embargo (no items for)', 'perish-song': 'doom (faints in 3 turns)', ingrain: 'root', unknown: 'afflict' };
const AIL_NOUN = { paralysis: 'paralysis', sleep: 'sleep', freeze: 'freeze', burn: 'burn', poison: 'poison', confusion: 'confusion', infatuation: 'infatuation', trap: 'trap', nightmare: 'nightmare', torment: 'torment', disable: 'disable', yawn: 'yawn', 'heal-block': 'heal block', 'no-type-immunity': 'type-immunity removal', 'leech-seed': 'leech seed', embargo: 'embargo', 'perish-song': 'perish count', ingrain: 'ingrain', unknown: 'ailment' };
const TARGET = { 10: 'one selected Pokémon', 7: 'the user', 8: 'a random foe', 9: 'all other Pokémon', 11: 'all foes', 14: 'all Pokémon', 4: "the user's side", 6: "the foes' side", 12: 'the whole field', 3: 'one ally', 5: 'the user or an ally', 13: 'the user and allies', 2: 'one selected Pokémon (Me First)', 1: 'depends on the move', 15: 'all allies', 16: 'a fainting Pokémon' };
const TARGET_SHORT = { 10: 'selected', 7: 'user', 8: 'random foe', 9: 'all others', 11: 'all foes', 14: 'all', 4: 'own side', 6: 'foe side', 12: 'field', 3: 'ally', 5: 'user / ally', 13: 'user + allies', 2: 'selected', 1: 'varies', 15: 'all allies', 16: 'fainted' };
const FIELD = { 'weather-rain': 'Sets rain for several turns (boosts Water, weakens Fire).', 'weather-sun': 'Sets harsh sunlight for several turns (boosts Fire, weakens Water).', 'weather-sand': 'Sets a sandstorm for several turns (chips non-Rock / Ground / Steel Pokémon).', 'weather-hail': 'Sets hail for several turns (chips non-Ice Pokémon).',
  hazard: 'Sets an entry hazard on the foes\' side of the field.', screen: 'Sets a protective effect on the user\'s side for several turns.', room: 'Changes a field-wide rule for several turns.', 'hazard-clear': 'Clears hazards / screens and lowers the target\'s evasion.' };
// moves whose effect the structured fields cannot express (the dataset's "unique" effects): our own one-line wording per move id
const SPECIAL = {
  disable: 'Blocks the target\'s last-used move for a few turns.', mimic: 'Copies the target\'s last move into a user slot for the battle.', metronome: 'Uses a random move.', 'focus-energy': 'Raises the user\'s critical-hit rate.', rest: 'User sleeps 2 turns; fully heals HP and cures status.',
  substitute: 'User pays 1/4 of its max HP for a decoy that takes the hits (excess damage is lost) and blocks status moves until it breaks.', 'spider-web': 'Stops the target from switching or fleeing.', 'mind-reader': 'The user\'s next move on the target cannot miss.', 'lock-on': 'The user\'s next move on the target cannot miss.',
  curse: 'Ghost user: pays half its max HP to curse the target (loses 1/4 HP each turn). Other users: Attack and Defense +1, Speed -1.', spite: 'Cuts 4 PP from the target\'s last-used move.', protect: 'Blocks all attacks this turn; chance to fail if used in a row.', detect: 'Blocks all attacks this turn; chance to fail if used in a row.',
  endure: 'Survives any hit this turn with at least 1 HP; chance to fail if used in a row.', 'belly-drum': 'User pays half its max HP to raise Attack to the maximum (+6).', 'destiny-bond': 'If the user faints to a move this turn, the attacker faints too.', 'mean-look': 'Stops the target from switching or fleeing.', block: 'Stops the target from switching or fleeing.',
  'sleep-talk': 'Uses a random other move of the user while asleep.', 'heal-bell': 'Cures status conditions of the whole party.', aromatherapy: 'Cures status conditions of the whole party.', 'pain-split': 'User and target average their current HP.', 'baton-pass': 'User switches out and passes its stat changes to the replacement.',
  encore: 'Forces the target to repeat its last move for a few turns.', 'psych-up': 'Copies the target\'s stat changes.', stockpile: 'Stores power (up to 3): raises Defense and Sp. Def by 1 per stack.', memento: 'User faints; target\'s Attack and Sp. Atk -2.', taunt: 'The target can only use damaging moves for a few turns.',
  'helping-hand': 'Boosts the ally\'s attack this turn.', trick: 'Swaps held items with the target.', switcheroo: 'Swaps held items with the target.', 'role-play': 'Copies the target\'s ability.', wish: 'Heals half of the user\'s max HP at the end of the next turn.', recycle: 'Restores the user\'s used-up held item.',
  imprison: 'Foes cannot use moves the user also knows.', refresh: 'Cures the user\'s burn, poison or paralysis.', grudge: 'If the user faints to a move, that move loses all its PP.', snatch: 'Steals the effect of a self-targeting move used this turn.', 'healing-wish': 'User faints; fully heals the replacement and cures its status.',
  'lunar-dance': 'User faints; fully heals the replacement (HP, status, PP).', acupressure: 'Raises a random stat of the user by 2.', 'gastro-acid': 'Suppresses the target\'s ability.', 'me-first': 'Uses the foe\'s chosen move first, with extra power.', copycat: 'Uses the last move used by anyone.', 'power-swap': 'Swaps Attack / Sp. Atk stat changes with the target.',
  'guard-swap': 'Swaps Defense / Sp. Def stat changes with the target.', 'heart-swap': 'Swaps all stat changes with the target.', 'aqua-ring': 'Heals 1/16 of the user\'s max HP each turn.', 'magnet-rise': 'User floats for 5 turns (immune to Ground moves).', 'rage-powder': 'Draws foes\' single-target moves to the user this turn.',
  'follow-me': 'Draws foes\' single-target moves to the user this turn.', 'simple-beam': 'Changes the target\'s ability to Simple.', entrainment: 'Gives the target the user\'s ability.', 'after-you': 'The target moves next this turn.', 'ally-switch': 'The user and its ally swap places.', quash: 'The target moves last this turn.',
  'worry-seed': 'Changes the target\'s ability to Insomnia.', 'guard-split': 'Averages Defense / Sp. Def with the target.', 'power-split': 'Averages Attack / Sp. Atk with the target.', camouflage: 'Changes the user\'s type to match the terrain.', teleport: 'The user teleports to a random open cell anywhere on the battlefield.',
  bestow: 'Gives the user\'s held item to the target.', sketch: 'Permanently copies the target\'s last move.', 'psycho-shift': 'Moves the user\'s status condition to the target.', 'skill-swap': 'Swaps abilities with the target.', splash: 'Does nothing.', transform: 'User becomes a copy of the target (moves, stats, type, ability).',
  'shell-smash': 'Defense and Sp. Def -1; Attack, Sp. Atk and Speed +2.', 'reflect-type': 'User copies the target\'s types.', 'magic-coat': 'Reflects status moves aimed at the user this turn.', 'power-trick': 'Swaps the user\'s Attack and Defense stats.', 'mirror-move': 'Uses the target\'s last move.',
  conversion: 'Changes the user\'s type to the type of one of its moves.', soak: 'Changes the target\'s type to Water.', 'conversion-2': 'Changes the user\'s type to resist the last move used on it.', 'nature-power': 'Uses a move depending on the terrain.', assist: 'Uses a random move from the party.',
  explosion: 'The user faints after attacking.', 'self-destruct': 'The user faints after attacking.', flail: 'Stronger the lower the user\'s HP is.', reversal: 'Stronger the lower the user\'s HP is.', 'grass-knot': 'Power depends on the target\'s weight.', 'low-kick': 'Power depends on the target\'s weight.', 'heavy-slam': 'Stronger the heavier the user is compared with the target.', 'heat-crash': 'Stronger the heavier the user is compared with the target.',
  'gyro-ball': 'Stronger the slower the user is than the target.', 'electro-ball': 'Stronger the faster the user is than the target.', endeavor: 'Cuts the target\'s HP down to the user\'s current HP.', 'final-gambit': 'The user faints; deals damage equal to the user\'s remaining HP.', fling: 'Throws the user\'s held item; power and effect depend on the item.',
  facade: 'Double power if the user is burned, poisoned or paralysed.', hex: 'Double power if the target has a status condition.', eruption: 'Stronger the more HP the user has.', 'water-spout': 'Stronger the more HP the user has.', frustration: 'Power depends on how little the user likes its trainer.', return: 'Power depends on how much the user likes its trainer.', 'foul-play': 'Uses the target\'s Attack stat for the damage.',
  'false-swipe': 'Always leaves the target with at least 1 HP.', acrobatics: 'Double power if the user holds no item.', assurance: 'Double power if the target already took damage this turn.', brine: 'Double power if the target is at half HP or less.', 'fusion-bolt': 'Stronger if Fusion Flare was used earlier this turn.', 'fusion-flare': 'Stronger if Fusion Bolt was used earlier this turn.', 'echoed-voice': 'Stronger each consecutive turn it is used.',
  'chip-away': 'Ignores the target\'s Defense / evasion stat changes.', covet: 'Steals the target\'s held item.', thief: 'Steals the target\'s held item.', earthquake: 'Hits every adjacent Pokémon, and hits targets underground.', 'seismic-toss': 'Deals damage equal to the user\'s level.', 'night-shade': 'Deals damage equal to the user\'s level.', 'dragon-rage': 'Always deals 40 damage.', 'sonic-boom': 'Always deals 20 damage.',
  'super-fang': 'Halves the target\'s current HP.', 'counter': 'Returns double the physical damage taken this turn.', 'mirror-coat': 'Returns double the special damage taken this turn.', 'metal-burst': 'Returns 1.5× the damage taken this turn.', 'bide': 'Waits two turns, then deals double the damage taken.', 'knock-off': 'Removes the target\'s held item.', 'u-turn': 'The user switches out after attacking.', 'volt-switch': 'The user switches out after attacking.', 'pursuit': 'Double power against a target that is switching out.', 'payback': 'Double power if the target moved first.', 'revenge': 'Double power if the user was hit earlier this turn.', 'avalanche': 'Double power if the user was hit earlier this turn.', 'wring-out': 'Stronger the more HP the target has.', 'crush-grip': 'Stronger the more HP the target has.', 'natural-gift': 'Type and power depend on the user\'s held berry.', 'judgment': 'Type depends on the user\'s held plate.', 'weather-ball': 'Type and power change in weather.', 'hidden-power': 'Type depends on the user\'s hidden stats.', 'psywave': 'Random damage (about 0.5×–1.5× the user\'s level).', 'present': 'Random damage, or heals the target.', 'magnitude': 'Random power (10–150).', 'rollout': 'Hits for up to 5 turns, doubling power each turn.', 'ice-ball': 'Hits for up to 5 turns, doubling power each turn.', 'outrage': 'Locks the user in for 2–3 turns, then confuses it.', 'thrash': 'Locks the user in for 2–3 turns, then confuses it.', 'petal-dance': 'Locks the user in for 2–3 turns, then confuses it.',
  haze: 'Resets every Pokémon\'s stat changes.', 'mud-sport': 'Weakens Electric moves for several turns.', 'water-sport': 'Weakens Fire moves for several turns.', 'wide-guard': 'Blocks multi-target moves for the user\'s side this turn.', 'quick-guard': 'Blocks priority moves for the user\'s side this turn.'};
const sgn = n => (n > 0 ? '+' : '−') + Math.abs(n);
const tgtWho = t => ({ 7: 'the user', 3: 'the ally', 5: 'the user or ally', 13: 'the user and allies', 15: 'all allies', 4: 'the user\'s side' })[t];
const foeSide = t => [10, 8, 11, 9, 14, 6, 2].includes(t);   // who a stat change / ailment lands on when the move targets others
const who = g => g.effect_category === 'damage-raise' ? 'user' : (g.target === 7 || g.target === 4 || g.target === 13) ? 'user' : g.target === 11 || g.target === 9 || g.target === 14 ? 'targets' : g.target === 3 || g.target === 5 ? 'ally' : 'target';
const plural = n => n + (n === 1 ? ' turn' : ' turns');
function statText(g) {
  const sc = g.stat_changes || []; if (!sc.length) return null;
  const w = who(g), pos = sc.filter(c => c.stages > 0), neg = sc.filter(c => c.stages < 0);
  const group = list => { const by = {}; for (const c of list) (by[Math.abs(c.stages)] ||= []).push(STAT[c.stat]); return Object.entries(by).map(([n, a]) => `${a.join(' and ')} by ${n} stage${+n > 1 ? 's' : ''}`).join(', '); };
  const poss = { user: 'the user\'s', target: 'the target\'s', targets: 'each target\'s', ally: 'the ally\'s' }[w], pc = g.stat_chance && g.stat_chance < 100 ? g.stat_chance : 0;
  const parts = [], v = (x, y) => pc ? `${pc} % chance to ${x}` : y;
  if (pos.length) parts.push(`${v('raise', 'Raises')} ${poss} ${group(pos)}`); if (neg.length) parts.push(`${v('lower', 'Lowers')} ${poss} ${group(neg)}`);
  return cap(parts.join('; ')) + '.';
}
const cap = s => s[0].toUpperCase() + s.slice(1);
// describe(g, id) -> { chips:[{t, k}], lines:[string], head:string, secondary:bool, status:bool, short:string }. g = a gen5_moves.json row (facts only).
export function describe(g, id) {
  if (!g) return null;
  const chips = [], lines = [], dmg = g.category !== 'status', p = g.priority || 0, w = who(g), cat = g.effect_category || '';
  const chip = (t, k) => chips.push({ t, k });
  // hits / damage-shape facts first
  if (dmg) {
    if (g.max_hits > 1) lines.push(g.min_hits === g.max_hits ? `Hits ${g.max_hits} times.` : `Hits ${g.min_hits}–${g.max_hits} times.`), chip(g.min_hits === g.max_hits ? `${g.max_hits} hits` : `${g.min_hits}-${g.max_hits} hits`, 'hit');
    if (cat === 'ohko') lines.push('Knocks the target out in one hit if it lands (fails against a higher-level target).'), chip('OHKO', 'hit');
    if (g.drain) lines.push(`Heals the user by ${g.drain} % of the damage dealt.`), chip(`drain ${g.drain} %`, 'heal');
    if (g.recoil) lines.push(`The user takes ${g.recoil} % of the damage dealt as recoil.`), chip(`recoil ${g.recoil} %`, 'bad');
    if (g.recoil_max_hp) lines.push(`The user loses ${g.recoil_max_hp} % of its max HP.`), chip(`recoil ${g.recoil_max_hp} % max HP`, 'bad');
    if (g.crit_rate) lines.push(g.crit_rate >= 6 ? 'Always a critical hit.' : 'High critical-hit rate.'), chip('high crit', 'hit');
    if (g.flags?.includes('charge')) lines.push('Takes a turn to charge first.'), chip('charge turn', 'bad');
    if (g.flags?.includes('recharge')) lines.push('The user must recharge next turn.'), chip('recharge', 'bad');
  }
  // status / ailment
  if (g.ailment && g.ailment !== 'none' && cat !== 'swagger') {
    const pct = g.ailment_chance ? g.ailment_chance : (dmg ? null : 100), n = AIL_NOUN[g.ailment] || g.ailment;
    if (dmg && pct && pct < 100) lines.push(`${pct} % chance to cause ${n} on the target.`); else if (dmg && pct === 100) lines.push(`Causes ${n} on the target.`); else lines.push(`Inflicts ${n} on the target.`);
    chip(`${n}${pct ? ' ' + pct + ' %' : ''}`, 'ail');
  }
  if (cat === 'swagger') lines.push(`Confuses the target and ${g.stat_changes?.[0]?.stages > 0 ? 'raises' : 'lowers'} its ${STAT[g.stat_changes?.[0]?.stat] || 'stats'} sharply (+2).`), chip('confusion', 'ail');
  if (g.flinch_chance) lines.push(g.flinch_chance >= 100 ? 'Always makes the target flinch (only on the user\'s first turn out).' : `${g.flinch_chance} % chance to make the target flinch.`), chip(`flinch ${g.flinch_chance} %`, 'ail');
  const st = statText(g);
  if (st && cat !== 'swagger' && !SPECIAL[id]) { lines.push(st); for (const c of g.stat_changes) chip(`${c.stat.toUpperCase()} ${sgn(c.stages)} ${w}${g.stat_chance && g.stat_chance < 100 ? ' ' + g.stat_chance + ' %' : ''}`, c.stages > 0 ? 'up' : 'down'); }
  if (g.healing) lines.push(`Heals the user by ${g.healing >= 100 ? 'all' : g.healing + ' % of'} its max HP.`), chip(`heal ${g.healing} %`, 'heal');
  if (g.field && FIELD[g.field]) lines.push(FIELD[g.field]), chip(g.field.replace('weather-', 'weather: '), 'field');
  if (cat === 'force-switch') lines.push('Forces the target to switch out (or ends a wild battle).'), chip('forces switch', 'ail');
  if (g.min_turns && !dmg && ['sleep', 'confusion', 'trap'].includes(g.ailment)) lines.push(`Lasts ${g.min_turns === g.max_turns ? plural(g.min_turns) : g.min_turns + '–' + g.max_turns + ' turns'}.`);
  const sp = SPECIAL[id]; if (sp) lines.push(sp), chip('special effect', 'field');
  if (g.accuracy == null && dmg) lines.push('Never misses.'), chip('never misses', 'hit');
  if (p) lines.push(`Priority ${sgn(p)}: moves ${p > 0 ? 'before' : 'after'} normal-priority moves.`), chip(`priority ${sgn(p)}`, 'prio');
  if (dmg && g.flags && !g.flags.includes('protect')) lines.push('Not stopped by Protect.'), chip('ignores Protect', 'hit');
  if (g.flags?.includes('contact')) chip('contact', 'dim');
  if (g.flags?.includes('sound')) chip('sound', 'dim'); if (g.flags?.includes('punch')) chip('punch', 'dim'); if (g.flags?.includes('bite')) chip('bite', 'dim'); if (g.flags?.includes('pulse')) chip('pulse', 'dim'); if (g.flags?.includes('powder')) chip('powder', 'dim');
  if (g.flags?.includes('reflectable') && !dmg) chip('bounced by Magic Coat', 'dim');
  if (g.target !== 10 && g.target !== 7 && TARGET[g.target]) chip(TARGET_SHORT[g.target], 'tgt');
  if (!lines.length) lines.push(dmg ? 'Plain damage, no extra effect.' : 'No structured effect in the data (see the move name / Gen V reference).');
  const secondary = dmg && !!(g.ailment_chance || g.flinch_chance || (g.stat_changes?.length && cat !== 'net-good-stats') || g.drain || g.recoil || g.max_hits > 1 || cat === 'ohko'), status = !dmg;
  const head = `${cap(g.category)} · target: ${TARGET[g.target] || '?'} · priority ${sgn(p).replace('+0', '0').replace('−0', '0')}`;
  return { chips, lines, head, secondary, status, short: lines.join(' ') };
}
export const fieldSentences = FIELD;
export { SPECIAL, TARGET as TARGET_TEXT, TARGET_SHORT };

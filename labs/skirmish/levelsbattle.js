// LEVELS MODE (beta) of the Skirmish battle (slice E2). Design choice, not ROM: level stats, physical / special, 4 moves per unit.
// Nothing here is a rule: damage, legal actions, AI and results come from core (rules.levels). This file only (1) loads the design data into the pack, (2) describes moves for the UI.
// Classic battles never import or call this (every use is behind `game.levels` / the request's `levels`).

import { setTipTexts, abilityStageNotes } from '../shared/tipover.js';
import { resolveMoveFx, setPending } from './fxcompose.js';
import { effectLines, ENGINE_LINES } from '../shared/movefx.js';   // ONE effect-text formatter for every surface
import { describe as fxDescribe, SPECIAL as FX_SPECIAL } from '../design/effects_text.js';
import { buildHint } from '../shared/devhost.js';
import { levelsMoveData } from '../shared/movetable.js';

const j = async u => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ': HTTP ' + r.status); return r.json(); };

/** Load the design data once and add it to the pack's GameData (`design` per Skirmish species id, `moveKeys`); fills `pack.levels` = { learnsets, shapes (design shape id -> cells), designMoves (ROM move name -> design row) }.
 *  Skirmish species ids are positions in index.pokemon; the design tables are keyed by the Pokemon.dat record (= index - 1), so they are re-keyed here. Throws a readable error without the data. */
export async function loadLevelsPack(core, pack, pokemon, base = '../../') {
  if (pack.levels) return pack.levels;
  try {
    const [sp, mv, ls, sh, fxt, g5] = await Promise.all([j(base + '_out/design/species.json'), j(base + '_out/design/moves.json'), j(base + '_out/design/learnsets.json').catch(() => ({ data: [] })), j(base + 'data/design/shapes.json').catch(() => ({ data: [] })), j(base + 'data/design/move_effects.json').catch(() => ({ data: [] })), j(base + 'data/design/gen5_moves.json').catch(() => ({ data: [] }))]);
    const byRecord = core.parseDesignSpecies(sp), design = {};
    pokemon.forEach((p, pos) => { const d = byRecord[p.index - 1]; if (d) design[pos] = { ...d, index: pos }; });
    const romCount = pack.data.moves.length;
    pack.data = levelsMoveData(core, { ...pack.data, design }, mv, sh);   // T3 (+ authored shapes, 9.21): the early (slug) moves get MoveDefs after the ROM moves (new GameData; makeSetup reads pack.data)
    await loadWarriorDesign(core, pack, base);
    const rows = mv.data ?? mv, designMoves = {}, byName = {}; for (const m of rows) { if (m.rom_move) designMoves[m.rom_move] = m; byName[m.name] = m; }
    const template = Object.fromEntries((fxt.data ?? fxt).map(r => [r.move, r.template]));
    const compose = Object.fromEntries((fxt.data ?? fxt).filter(r => resolveMoveFx(r).mode === 'compose').map(r => [r.move, r.compose]));   // design-only moves with composed effects   // early move slug -> ROM move index whose effect scene it plays (move_effects.json)
    pack.levels = { gen5: Object.fromEntries((g5.data ?? g5).map(g => [g.id, g])), learnsets: core.parseLearnsets(ls), shapes: Object.fromEntries((sh.data ?? sh).map(s => [s.id, s.cells])), designMoves, byName, template, compose, romCount, cfg: core.resolveLevelsConfig() };
    return pack.levels;
  } catch (e) { throw new Error('Levels (beta) data is missing: ' + e.message + '.' + ' ' + buildHint()); }
}

/** Warrior design data under the levels rules (S4): data/design/warrior_passives.json -> GameData.passives (core parseWarriorPassives: warrior record id -> passive id; the battle hooks read it)
 *  and data/design/warrior_skills.json -> pack.skillText (skill id -> the reworked display text, rows without `text` keep the ROM description). Without either file the passives stay off / the ROM text shows. */
export async function loadWarriorDesign(core, pack, base = '../../') {
  const [pj, sj] = await Promise.all([j(base + 'data/design/warrior_passives.json').catch(() => null), j(base + 'data/design/warrior_skills.json').catch(() => null)]);
  const wl = (pack.warlordRows || []).map((w, i) => ({ id: w.index ?? i, group: w.group }));   // Warlord.json rows (the core's WarlordDef has no group)
  if (pj && wl.length) pack.data = { ...pack.data, passives: core.parseWarriorPassives(pj, wl) };
  pack.skillText = new Map(((sj?.data) || []).filter(r => r.rework && r.text).map(r => [r.skill, r.text]));
  setTipTexts('abilityNote', abilityStageNotes(pack.data?.tokusei));   // levels: ability Attack / Defense kinds are stages on both stats
  setTipTexts('skill', pack.skillText); setTipTexts('passive', new Map(Object.entries(core.PASSIVES).map(([id, p]) => [id, p.text])));   // the shared Tip (Info page, plate chips) shows the reworked skill text and the passive texts
}

/** Skirmish (no run) levels units: level n, moves = the species' own move + the latest learned ones (core initialMoves, same rule as a run's fresh unit). */
export function skirmishLevelFields(core, pack, species, level, id = 0) {
  const rate = pack.data.design?.[species]?.genderRate ?? 4, gender = rate < 0 ? 'genderless' : (Math.imul(id + 1, 0x9E3779B1) >>> 7) % 8 < rate ? 'female' : 'male';   // Gen V ratio, a fixed hash of the unit id (no run to roll from): skill 41 / skill 51 read it
  const own = pack.data.species[species]?.move ?? null, dex = pack.data.design?.[species]?.dex;
  return { level, gender, moves: core.initialMoves(own, dex !== undefined ? pack.levels?.learnsets?.[dex] : undefined, level) };
}

export const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
const SHAPE_NAMES = { 1: 'Front cell' };

/** What the UI shows of one move (a MoveDef id of the battle's GameData): { id, name, type, power, acc, cat ('physical' | 'special' | 'status'), mask (ROM range mask or null), effects[], drawback, desc }.
 *  Category = core moveClassOf (the same one the damage formula uses). Effects / drawbacks: the ROM effect names of Waza.json (`wz`, tipWaza()) plus the design row's own lists. */
export function describeMove(core, pack, S, id, wz = null) {
  const mv = S.data.moves[id]; if (!mv) return null;
  const se = mv.stageEffect, early = !!pack.levels && id >= pack.levels.romCount;
  const cfg = pack.levels?.cfg ?? core.resolveLevelsConfig(S.rules.levelsConfig), dm = pack.levels?.designMoves?.[mv.name] ?? pack.levels?.byName?.[mv.name];
  const eff = [], bad = [];
  if (id === S.data.struggleId) return { id, name: mv.name, type: mv.type, power: mv.power, acc: 100, cat: 'physical', shape: mv.shape, effects: ['Never misses', 'Typeless: no type or same-type bonus', "The user takes recoil damage equal to 1/4 of its max HP"], notImpl: '', drawbacks: [], self: false, stage: null, early: true, desc: 'Used when the Pokemon has no usable move. Hits the four cells around the user, allies too.' };   // Struggle (core 9.73): a virtual move, in no table of the pack
  for (const e of wz?.[id]?.effect || []) if (e.name) eff.push(e.name + (e.chance ? ' ' + e.chance + '%' : ''));   // ROM effect names: Waza.json (the Tip's source)
  const fxl = early && dm ? effectLines(dm, pack.levels?.gen5?.[dm.id], { describe: fxDescribe, special: FX_SPECIAL }) : [];   // authored effect sentences + the dim 'Effect not implemented yet' line (labs/shared/movefx.js)
  for (const l of fxl) if (!l.dim) eff.push(l.text.replace(/\.$/, ''));
  if (!early && ENGINE_LINES[dm?.id]) { eff.length = 0; eff.push(ENGINE_LINES[dm.id].replace(/\.$/, '')); }   // a ROM move whose effect the engine codes (Teleport): the ROM effect names of Waza.json are not what it does here
  if (se && !fxl.some(l => !l.dim)) eff.push(stageEffectText(se));   // the authored sentences already cover a stage effect of an early move
  for (const e of dm?.effects ?? []) { const t = typeof e === 'string' ? e : e.name ?? e.text ?? e.id; if (t && !eff.includes(t)) eff.push(String(t)); }
  for (const e of dm?.drawbacks ?? []) bad.push(String(typeof e === 'string' ? e : e.name ?? e.text ?? e.id));
  return { id, name: mv.name, type: mv.type, power: mv.power > 0 ? core.effectivePower(cfg, mv) : 0, acc: mv.acc ?? mv.accuracy ?? 100, cat: core.moveClassOf(cfg, mv), shape: mv.shape, effects: eff, notImpl: fxl.find(l => l.dim)?.text ?? '', drawbacks: bad, self: se?.target === 'user' || !!core.moveNeedsNoTarget?.(S, mv), stage: se ?? null, early, desc: dm?.desc ?? '' };
}

/** (`self` also covers guard / self moves via core moveNeedsNoTarget: Substitute, Protect... have nothing to aim.) */
/** Cells of a move's range shape as [dx, dy] offsets facing north (for the card's range grid): EVERY cell the engine uses (core shapeOffsets: the mask cells of the 30-cell ROM table, or the explicit cells of an authored shape),
 *  so the card can never understate the reach (it used to keep only the 14 plate cells: Pin Missile's 4-cell line showed 3). The user's own cell is not a range cell for a ROM shape; an authored shape may list it. */
export function shapeCells(S, mv) {
  const sh = S.data.shapes?.[mv.shape], offs = S.data.range?.offsets; if (!sh || !offs) return [];
  const out = [];
  if (sh.cells) { for (const c of sh.cells) out.push([c.dx, c.dy]); return out; }
  for (let t = 0; t < offs.length; t++) if (((sh.mask >>> t) & 1) && (t > 0 || sh.custom)) out.push([offs[t].dx, offs[t].dy]);
  return out;
}

/** Per slot state for the unit's four slots: { slot, id, info, ok, reason, attacks } from core.moveOptions (the legal-action API: which facings have a target from the unit's CURRENT cell). Empty slots: id null. */
export function slotStates(core, pack, S, u, wz = null) {
  const opts = new Map(core.moveOptions(S, u.id, pack.levels?.cfg ?? core.resolveLevelsConfig(S.rules.levelsConfig)).map(o => [o.slot, o]));
  const ids = (u.moves ?? []).map((id, slot) => id ?? opts.get(slot)?.moveId ?? null);   // Struggle (core locks.ts struggleSlot): the virtual entry fills the first empty slot, or is one extra entry past the list
  for (const [slot, o] of opts) if (slot >= ids.length) ids[slot] = o.moveId;
  return ids.map((id, slot) => {
    if (id == null) return { slot, id: null, ok: false, reason: '' };
    const o = opts.get(slot), info = unitMoveInfo(core, S, u, id, describeMove(core, pack, S, id, wz)), n = info.self ? (core.validate(S, { type: 'attack', unit: u.id, dir: u.dir, moveSlot: slot }).ok ? 1 : 0) : (o ? o.attacks.length : 0);   // a self stat move needs no target: valid anywhere
    const lock = o?.locked ?? null;   // DESIGN locks / priority { last } (core locks.ts moveLockReason via moveOptions): greyed with the reason
    return { slot, id, info, lock, ok: n > 0 && !u.hasActed && !lock, reason: u.hasActed ? (u.afterMove && !u.hasMoved ? 'Already attacked: move or Wait' : 'Already acted') : lock ? lockReason(lock) : n ? '' : 'No target in range', attacks: o?.attacks ?? [] };
  });
}

/** DESIGN locks (core locks.ts): why a move is greyed, by the code moveOptions returns (`locked`). */
export const LOCK_REASON = { taunt: 'Taunted: no non-damaging moves', encore: 'Encore: must repeat its last move', disable: 'Disabled', torment: "Tormented: can't repeat a move", heal_block: 'Heal Block: no healing moves', imprison: 'Imprisoned: an enemy knows it too', moved: 'Only before moving this turn', last_resort: 'Only after every other move has been used', last: 'Only after the rest of your army has acted' };
export const lockReason = code => LOCK_REASON[code] ?? 'Locked';
export const LOCK_NAME = { taunt: 'Taunt', encore: 'Encore', disable: 'Disable', torment: 'Torment', imprison: 'Imprison', heal_block: 'Heal Block', embargo: 'Embargo' };
/** The unit's active locks as chips { lock, name, turns } (plate / Info page; turns = its own phases left). */
export const lockChips = u => (u.locks ?? []).map(l => ({ lock: l.lock, name: LOCK_NAME[l.lock] ?? l.lock, turns: l.turns }));
/** Plain-text battle messages (ROM font window) of the lock / reposition events; `name` / `other` = the Pokemon names. */
export function lockMessage(name, e) { return `${name}${{ taunt: ' fell for the taunt!', encore: ' must repeat its move!', disable: "'s move was disabled!", torment: ' was subjected to torment!', imprison: ' sealed the moves the enemy shares!', heal_block: ' was prevented from healing!', embargo: ' can no longer use its item!' }[e.lock] ?? ' was locked!'}`; }
export const lockEndMessage = (name, e) => `${name}'s ${LOCK_NAME[e.lock] ?? e.lock} ${e.reason === 'cured' ? 'was cured' : 'wore off'}!`;
export const scatterMessage = name => `${name} was scattered!`;
export const swapMessage = (a, b) => `${a} swapped places with ${b}!`;

/** Hidden Power / Natural Gift (core 9.60): the type chip is the type the move really has for THIS unit (its species' primary type decides). */
export function unitMoveInfo(core, S, u, id, info) {
  const hv = S.data.moves[id]?.fx?.hiddenType, types = S.data.species[u.species]?.types;
  if (info && hv && types) info.type = hv === 'primary' ? types[0] : core.hiddenPowerType(types);
  return info;
}
/** The four slot infos of a unit by CORE slot (null = empty); no legal-action data (any unit, also enemies, for the info panel and the Info screen). */
export function slotInfos(core, pack, S, u, wz = null) {
  const infos = (u.moves ?? []).map(id => (id == null ? null : unitMoveInfo(core, S, u, id, describeMove(core, pack, S, id, wz))));
  const st = core.struggleSlot?.(S, u);   // Struggle (core 9.73): the virtual entry, in the first empty slot or one past the list
  if (st !== undefined) infos[st] = describeMove(core, pack, S, S.data.struggleId, wz);
  return infos;
}
/** Display order of the four panel positions. The panels (plate, command panel, move stack) hold four slots: Struggle as an EXTRA entry (core slot 4, every real slot is sealed) takes the last display position,
 *  as nothing else is usable then; Struggle in an empty slot (0..3) needs nothing (it is just a slot). */
export const shownPerm = (perm, extra) => (extra ? [...perm.slice(0, 3), 4] : perm);

// ---- T3: stat stages (core stages.ts) ----
export const STAT_NAME = { atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', sdf: 'Sp. Def', spe: 'Speed', acc: 'accuracy', eva: 'evasiveness' };
const STAGE_WORD = n => (Math.abs(n) >= 2 ? ' sharply' : '');
/** Plain-words effect line of a stat-stage move (our wording): "Lowers the target's Defense by 1 stage." */
export function stageEffectText(se) {
  const n = Math.abs(se.stages), who = se.target === 'user' ? "the user's" : "the target's", pct = se.chance < 100 ? ` (${se.chance}% chance)` : '';
  return `${se.stages > 0 ? 'Raises' : 'Lowers'} ${who} ${STAT_NAME[se.stat]} by ${n} stage${n === 1 ? '' : 's'}.${pct}`;
}
/** Battle message of a core `statChange` event: "<name>'s Defense fell!" / "rose sharply!" / "won't go any lower!". */
export function statMessage(name, e) {
  const st = STAT_NAME[e.stat];
  if (e.atLimit) return `${name}'s ${st} won't go any ${e.direction === 'rose' ? 'higher' : 'lower'}!`;
  return `${name}'s ${st} ${e.direction}${STAGE_WORD(e.stages)}!`;
}
/** Non-zero stat stages of a unit as [{stat, n}] in the fixed order (chips). */
export const stageChips = u => ['atk', 'def', 'spa', 'sdf', 'spe', 'acc', 'eva'].filter(k => u.stg?.[k]).map(k => ({ stat: k, n: u.stg[k] }));
/** DESIGN Focus Energy (core/src/fxmore.ts crit_boost, Unit.critBoost; design choice, not ROM): the unit's crit stage bonus as a chip entry, or null at 0. Shown with the stat chips (docks.js stageChips). */
export const critChip = u => (u.critBoost ?? 0) > 0 ? { n: u.critBoost } : null;
export const CRIT_COL = '#ff6a5a';
export const STAT_COL = { atk: '#ff8a3c', def: '#5aa0ff', spa: '#ff6ad0', sdf: '#6ae0a0', spe: '#ffe040', acc: '#c8c8ff', eva: '#80ffd0' };
/** ROM move index whose effect scene a move plays: a ROM move itself, an early move through move_effects.json (null = none). */
export const fxMoveIndex = (pack, S, id) => {
  setPending(null); const m = S.data.moves[id]; if (!m) return null; if (id < (pack.levels?.romCount ?? 0)) return m.id;   // ROM moves: untouched
  const slug = pack.levels?.byName?.[m.name]?.id; if (slug == null) return null;
  setPending(pack.levels.compose?.[slug] ?? null, shapeCells(S, m).map(([dx, dy]) => [-dy, dx]));   // + the shape's cells as [forward, lateral] for the 'cells' pattern   // game.js calls this right before st.lunge: MoveFx.attack takes the pending compose (fxcompose.js) and plays it instead of the template's keys
  return pack.levels.template[slug] ?? null;
};

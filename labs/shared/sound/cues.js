// Cue ids of the original game's sound-effect table and the mapping from game events / UI actions to them.
// Pure data + functions (no WebAudio, no DOM). Role names here are the port's own labels; the numbers are the game's cue ids.
// Role tags: [C] the original game uses this cue for this role, [L] likely: the cue's bank and usage fit the role but the exact event is unconfirmed,
// [G] the port's own choice (no counterpart in the original, or not matched).
export const CUE = {
  // menus: the UI feedback set
  DECIDE: 1,        // [C]
  CANCEL: 2,        // [C]
  CURSOR: 3,        // [C] the cursor / focus tick (very short)
  PAGE: 4,          // [C] page turn
  GOOD: 5,          // [C], success chime
  BAD: 6,           // [C] (right after the success chime's branch): failure chime
  MONEY: 7,         // [C] shop / gold sites: coins
  WARN: 8,          // [C] "not allowed" buzz
  COUNT: 9,         // [C]: counting tick (a looped note: the game stops it) [not looped by this engine, plays once]
  DECIDE_MAIN: 10,  // [C] the main confirm (title / big buttons)
  GOOD_RESULT: 27,  // [C] success fanfare of the strategy screens
  BAD_RESULT: 28,   // [C] failure fanfare
  // battle
  APPEAR: 34,       // [G] unit appears
  FALL: 35,         // [L] unit falls (KO)
  RECOVER: 36,      // [L] heal
  REFRESH: 37,      // [L] cure
  PARALYZE: 38,     // [L] literal: electric status hit
  SLEEP: 39,        // [L]
  CONFUSE: 43,      // [L]
  ABILITY: 44,      // [L] ability triggered
  POWER_UP: 45,     // [C] chooses 45 / 46 by direction (stat rose / fell)
  POWER_DOWN: 46,   // [C]
  LUCKY: 47,        // [C], next to the treasure-box drop code
  JUMP: 49,         // [L]
  HIT_S: 52, HIT_M: 53, HIT_L: 54,   // [G] placeholders for the per-move impact sound (the original plays 0x22 + the effect's sound byte: step 4)
  TELEPORT: 110,    // [L]
  CUTIN: 142,       // [C]: warlord cut-in
  MISS: 145,        // [C]
  TURN_CHANGE: 147, // [C]
  LEVEL_UP: 27,     // [G] design choice: levels do not exist in the ROM; the success fanfare is reused
  GYM_CLEARED: 27,  // [G] design choice (user Q6, 2026-11-29): the short sting of the cleared card (a Gym or the League) reuses the success fanfare of the strategy screens
};
export const CUE_COUNT = 179;
export const FX_CUE_BASE = 0x22;      // [C] every effect spawn plays cue 0x22 + the effect's sound byte at full volume; 0xFF = no sound

/** WazaEffect sound byte of an effect id (the first of the 255 table entries whose effect id (u16 & 0x1FF) equals it, byte 2 of the entry; 0xFF = none). `we` = effects.json `wazaEffect`, [effect id, sound] per key. */
export function effectSoundByte(we, effectId) {
  if (!we) return 0xFF;
  let m = we._soundByEffect; if (!m) { m = new Map(); for (let k = 0; k < we.length; k++) if (we[k] && !m.has(we[k][0])) m.set(we[k][0], we[k][1]); try { Object.defineProperty(we, '_soundByEffect', { value: m }); } catch { /* frozen */ } }
  return m.get(effectId) ?? 0xFF;
}
/** Cue of a sound byte (-1 = none or out of the 179-entry table). */
export const fxCue = (b) => b == null || b === 0xFF || b < 0 || b + FX_CUE_BASE >= CUE_COUNT ? -1 : b + FX_CUE_BASE;
/**
 * Impact sound for a move that has no ROM scene of its own (design-only move with the typed placeholder effect): the most common key3 (else key1) sound among the ROM moves of that type [design choice, derived from the ROM tables at run time].
 * `wz` = decoded Waza records ({ type, anim_key1..4, dummy }), `we` as above. Returns a cue or -1.
 */
export function typeFxCue(type, wz, we) {
  if (!wz || !we) return -1;
  const memo = (wz._typeFx ||= new Map()); if (memo.has(type)) return memo.get(type);
  const n = new Map();
  for (const w of wz) {
    if (w.dummy || w.type !== type) continue;
    for (const k of [w.anim_key3, w.anim_key1]) { const r = k < 255 && we[k]; const b = r ? r[1] : 0xFF; if (fxCue(b) >= 0) { n.set(b, (n.get(b) || 0) + 1); break; } }
  }
  let best = -1, bn = 0; for (const [b, c] of n) if (c > bn || (c === bn && b < best)) { best = b; bn = c; }
  const cue = best < 0 ? -1 : fxCue(best); try { memo.set(type, cue); } catch { /* ignore */ } return cue;
}
/**
 * Pokemon voices of one BattleEvent: [{ unit }] (the caller maps the unit to its species record). [C] PlayVoice is called from the faint code (the cry comes first, then the smoke puff), the battle evolution,
 * the cut-in (the warlord's Pokemon), the strategy evolution and the lists; [L] (right after the 4-tick pan to the unit) and are the attacker's / defender's cries
 * of the move scene (their callers were not matched to events): the port plays the attacker's voice on `attacked` (not repeated within `st.voiceGap` ms) and the faint voice on `ko`.
 */
export function battleVoices(e, st = {}) {
  switch (e.type) {
    case 'ko': return [{ unit: e.unit, why: 'faint' }];
    case 'attacked': return [{ unit: e.unit, why: 'attack' }];
    case 'skillUsed': return [{ unit: e.unit, why: 'cutin' }];   // [C] the cut-in plays the voice
    default: return [];
  }
}

/** RUN EVENTS (not battle events): id -> { cue, kind }. kind 'fanfare' = a short typed sting; a missing cue or a pack without sound stays SILENT (SoundEngine.fire ignores it), never an error. No new ROM text. */
export const EVENT_CUES = { GYM_CLEARED: { cue: CUE.GYM_CLEARED, kind: 'fanfare' } };
export const eventCue = (id) => EVENT_CUES[id]?.cue ?? -1;

/** UI action name -> cue (SoundEngine.ui(name), the DOM binder, the settings screens). */
export const UI_CUES = {
  cursor: CUE.CURSOR, decide: CUE.DECIDE, main: CUE.DECIDE_MAIN, cancel: CUE.CANCEL, page: CUE.PAGE, good: CUE.GOOD, bad: CUE.BAD, warn: CUE.WARN, money: CUE.MONEY,
  count: CUE.COUNT, turn: CUE.TURN_CHANGE, levelUp: CUE.LEVEL_UP, evolve: CUE.GOOD_RESULT, buy: CUE.MONEY, victory: CUE.GOOD_RESULT, defeat: CUE.BAD_RESULT, gymCleared: CUE.GYM_CLEARED,
};

// status ids (labs/skirmish/status.js): 1 paralysis, 2 sleep, 3 poison, 4 bad poison, 5 burn, 6 confusion, 7 freeze
const STATUS_CUE = { 1: CUE.PARALYZE, 2: CUE.SLEEP, 6: CUE.CONFUSE };

/**
 * Cues for one BattleEvent (core/src/types.ts). `st` is a small per-battle object the caller keeps (`{}`); the function reads / writes `st.move` (the move of the last `attacked` event).
 * Returns an array of cue ids (usually 0 or 1), in play order.
 */
export function battleCues(e, st = {}) {
  switch (e.type) {
    case 'attacked': st.move = e.move; return [];
    case 'damaged':
      if (!e.hit || e.blocked) return [CUE.MISS];
      if (e.effectiveness === 0 || st.recentFx) return [];   // the move scene's own impact sound (effect key 3, ROM 0x22 + sound byte) already played: the placeholder only stands in for scenes without one
      return [e.crit || e.effectiveness > 100 ? CUE.HIT_L : e.effectiveness < 100 ? CUE.HIT_S : CUE.HIT_M];
    case 'statMissed': return [CUE.MISS];
    case 'ko': return [CUE.FALL];
    case 'turnStart': return [CUE.TURN_CHANGE];
    case 'statChange': return e.atLimit ? [] : [e.direction === 'rose' ? CUE.POWER_UP : CUE.POWER_DOWN];
    case 'healed': case 'drained': return e.amount > 0 ? [CUE.RECOVER] : [];
    case 'graceHeal': return [CUE.RECOVER];
    case 'itemUsed': return [e.effect === 'cure' ? CUE.REFRESH : CUE.RECOVER];
    case 'statusInflicted': return [STATUS_CUE[e.status] ?? CUE.BAD];
    case 'statusCured': return [CUE.REFRESH];
    case 'ability': return [CUE.ABILITY];
    case 'skillUsed': return [CUE.CUTIN];
    case 'teleported': return [CUE.TELEPORT];
    case 'objectCreated': return e.reason === 'drop' ? [CUE.LUCKY] : [];
    case 'confusionHop': return [CUE.JUMP];
    default: return [];
  }
}

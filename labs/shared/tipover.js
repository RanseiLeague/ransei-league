// Design-choice Tip texts that replace / add to the ROM descriptions (levels rules): the reworked Warrior Skill text ('skill') and the warrior passive texts ('passive').
// No DOM here so tests and tools can import it; skirmish/tip.js reads it, skirmish/levelsbattle.js fills it.
export const over = { skill: new Map(), passive: new Map(), abilityNote: new Map() };
/** Texts that replace the ROM description for `kind`: Map id -> text. Pass null / an empty Map to clear. */
export function setTipTexts(kind, map) { over[kind] = map || new Map(); }

/**
 * LEVELS (user 2026-12-21, design choice, not ROM): an ability whose stage kinds raise or lower Attack / Defense is an ordinary stat stage on BOTH stats (core abilities.ts levelChannelStages), so the Tip adds this port line
 * after the original description (which names Attack or Defense alone and stays as it is for Classic rules). `tokusei` = the decoded ability stage table rows ({id, param, kinds: [k0, k1]}); kinds 1 / 7 = Attack up / down, 2 / 8 = Defense up / down.
 * Returns Map ability id -> note text (only abilities with such a kind).
 */
export function abilityStageNotes(tokusei) {
  const out = new Map(), SIGN = { 1: ['atk', 1], 7: ['atk', -1], 2: ['def', 1], 8: ['def', -1] };
  for (const t of tokusei || []) {
    if (!t || !Array.isArray(t.kinds)) continue;
    const d = { atk: 0, def: 0 };
    for (const k of t.kinds) { const s = SIGN[k]; if (s) d[s[0]] += s[1] * (t.param || 0); }
    const part = (n, both) => (n === 0 ? '' : `${both} ${n > 0 ? '+' : '-'}${Math.abs(n)}`);
    const bits = [part(d.atk, 'Attack and Sp. Atk'), part(d.def, 'Defense and Sp. Def')].filter(Boolean);
    if (bits.length) out.set(t.id, `In Levels runs this is an ordinary stat stage on both stats (${bits.join(', ')}), added to move and skill stages, replacing the original Attack / Defense wording above.`);
  }
  return out;
}

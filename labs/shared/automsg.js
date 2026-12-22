// Battle messages: optional automatic advance of the message window (MODERN OPTION, NOT ROM: the ROM waits for A after every line; the port keeps that as the default, 'manual').
// Pure rules, no DOM (tested in automsg.test.mjs). The hold starts when the text has finished typing, so an attack's own animation / sound (which the game awaits before it opens the
// next message) is never cut short, and a tap / click / Enter / Z still advances early. Delay = base + per-character, clamped to [min, max]; the numbers are [design choice].
export const AUTOMSG_MODES = { fast: { base: 250, perChar: 12, min: 450, max: 3000 }, normal: { base: 500, perChar: 25, min: 800, max: 5000 }, slow: { base: 800, perChar: 40, min: 1300, max: 8000 } };
/** Milliseconds a finished message stays up in `mode` ('manual' / unknown = null: wait for the player). chars = visible characters of the whole message. */
export function autoHoldMs(chars, mode) {
  const m = AUTOMSG_MODES[mode]; if (!m) return null;
  return Math.min(m.max, Math.max(m.min, Math.round(m.base + m.perChar * Math.max(0, chars | 0))));
}
/** Only the plain log / attack message flow may advance by itself: never a window held open for a question or choice (persist), and never a tutorial / help box (opts.manual). */
export const canAutoAdvance = (opts = {}) => !opts.persist && !opts.manual;

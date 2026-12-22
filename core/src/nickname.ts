// NICKNAMES (design choice, not ROM: the ROM has no nicknames). Pure helpers, no ROM data.
// A player Pokemon may carry one nickname, asked ONCE when it joins the team (RunState.namePending queue, setNickname); it replaces the species name in every run screen
// (displayName). Dex / Movedex keep species names. Enemies are never nicknamed.

/** Longest nickname, in characters (the mainline cap). */
export const NICK_MAX = 10;
/** The ROM font's glyphs a nickname may use: printable ASCII 0x20..0x7E plus the accented Latin letters and a few marks of font.json `unicode`. Symbols that read as
 *  marks (TM / copyright / card suits) are left out on purpose. */
export const NICK_ACCENTED = 'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÑÒÓÔÕÖŒØÙÚÛÜßàáâãäåæçèéêëìíîïñòóôõöœøùúûüýĀĪŪĒŌāīūēō';
export const NICK_MARKS = '¡¿·–—…‘’“”°★♥♪♂♀';
const EXTRA = new Set([...NICK_ACCENTED, ...NICK_MARKS]);
/** True when `ch` (one code point) is in the nickname charset. */
export const nickCharOk = (ch: string): boolean => (ch.length === 1 && ch >= ' ' && ch <= '~') || EXTRA.has(ch);

/** Validate a typed nickname: a string of 1..NICK_MAX allowed characters with no leading / trailing space. Returns the nickname, or null for 'no nickname' (empty, only spaces).
 *  Strict mode (`lenient` false) returns undefined for an invalid string (the input UI rejects characters as typed, so this only fires on a stray value); lenient mode (load / import) cleans it:
 *  drops disallowed characters, trims, cuts to NICK_MAX, and collapses to null when nothing is left. */
export function cleanNickname(raw: unknown, lenient = false): string | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return lenient ? null : undefined;
  const chars = [...raw];
  if (lenient) { const o = [...chars.filter(nickCharOk).join('').trim()].slice(0, NICK_MAX).join('').trim(); return o === '' ? null : o; }
  if (raw === '') return null;
  if (chars.length > NICK_MAX || chars.some(c => !nickCharOk(c)) || raw !== raw.trim()) return undefined;
  return raw;
}
/** What a unit is called on screen: its nickname when it has one, else the species name (`speciesName`). Pure; works for a RunUnit, a UnitSpec, a battle unit record. */
export const displayName = (u: { nickname?: string | null } | null | undefined, speciesName: string): string => (u?.nickname ? u.nickname : speciesName);
/** Does the unit have a nickname (so a species line under the name is worth showing)? */
export const hasNickname = (u: { nickname?: string | null } | null | undefined): boolean => !!u?.nickname;

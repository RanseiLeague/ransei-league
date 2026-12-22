// GENDER SIGN (design choice, not ROM: Gen V genders). The glyphs are the ROM font's own male / female signs (font.json 'unicode' map, codes 172 / 173 of both fonts), coloured blue / pink; genderless shows nothing.
// Shared by the single-player DOM screens (singleplayer/main.js genderMark) and the canvas battle UI (skirmish docks / infoscreen / tip) so every screen draws the same sign.
export const GENDER_FILL = { male: '#6ab4ff', female: '#ff7aa8' };
export const GENDER_FILL_DARK = { male: '#2a5fc8', female: '#c42a5c' };   // for light paper / plates (dark ink text)
/** The sign character for 'male' | 'female', '' for genderless / unknown. */
export const genderChar = g => g === 'male' ? '♂' : g === 'female' ? '♀' : '';
/** drawText runs for `name` followed by its gender sign ([[name, fill], [sign, colour]]); the name is cut (never the sign) so the pair fits `maxDs` DS px of `font`. */
export function nameRuns(font, name, g, { fill = '#ffffff', maxDs = Infinity, dark = false } = {}) {
  const sign = genderChar(g); if (!sign) return [[name, fill]];
  let n = String(name); while (n.length > 1 && font.width(n) + font.width(sign) + 2 > maxDs) n = n.slice(0, -1);
  return [[n, fill], [sign, (dark ? GENDER_FILL_DARK : GENDER_FILL)[g]]];
}

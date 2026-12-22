// ROM-sourced character lines: resolves 'ROM MSG <block>:<id>' (lines.json `source`) from the built text (_out/text/msg_NN.txt, read in the player's browser, never committed).
// Pure functions (no fetch, no DOM) so tools/test_sp_lines.mjs can run them. Format: (per-warlord variants `{02}Ê%N`).
export const ROM_SRC = /^ROM MSG (\d+):(\d+)$/;
/** 'msg_22.txt' content -> Map(entry id -> raw entry). */
export function parseBlock(txt) {
  const m = new Map();
  for (const l of String(txt).split('\n')) { const x = /^(\d{4}): (.*)$/.exec(l); if (x) m.set(+x[1], x[2]); }
  return m;
}
/** The raw entry's variant for `warlord` (BaseBushou id; N = id is [G], the selector escape is not traced); an entry with no variants is returned whole.
 *  A warlord without a record of its own uses %0 [G fallback, shown]. */
export function variantOf(raw, warlord) {
  if (!raw.includes('{02}Ê%')) return raw;
  const seg = n => { const i = raw.indexOf(`{02}Ê%${n}{`); return i < 0 ? null : raw.slice(i + `{02}Ê%${n}`.length).split('{05}')[0]; };
  return seg(warlord) ?? seg(0) ?? '';
}
/** Raw MSG text -> plain display string. vars.unit fills {02}F* (the unit's Pokémon); any other variable makes the line unusable (returns ''). 'army' shows as 'team' (user decision 2026-11-15). */
export function plainText(raw, vars = {}) {
  let s = raw.replace(/\{ESC\}k.\{ESC\}H/g, 'é').replace(/\{ESC\}[sfc]\d/g, '').replace(/\{ESC\}@\d+/g, '').replace(/\{0A\}/g, ' ');
  let bad = false;
  s = s.replace(/\{02\}(.)./g, (_, k) => { if (k === 'F' && vars.unit) return vars.unit; bad = true; return ''; });
  if (bad) return '';
  s = s.replace(/\{01\}"?/g, '').replace(/\{05\}/g, '').replace(/�\\/g, ' - ').replace(/\bArmy\b/g, 'Team').replace(/\barmy\b/g, 'team').replace(/\barmies\b/g, 'teams');
  return /[{}]/.test(s) ? '' : s.trim();
}
/** One line: the user's `text` wins; else the ROM entry named by `source`; else ''. blocks = Map(block -> Map(id -> raw)). */
export function resolveLine(entry, blocks, ctx = {}) {
  if (!entry) return '';
  if (entry.text) return entry.text;
  const m = ROM_SRC.exec(entry.source || ''); if (!m) return '';
  const raw = blocks.get(+m[1])?.get(+m[2]); if (raw == null) return '';
  return plainText(variantOf(raw, ctx.warlord ?? 0), ctx);
}

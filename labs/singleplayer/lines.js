// CHARACTER LINES: the ONE place screens read dialogue / flavour text from (lines.json: id -> {speaker, context, text, source}).
// Only the user edits lines.json. `text` (user's own wording) wins; an empty `text` with source 'ROM MSG <block>:<id>' is read from the player's built ROM text (_out/text, never committed)
// through romline.js; a blank line ('blank (write your own)') shows '(line: <id>)' in debug mode (?debug=1) and nothing otherwise.
import { msgUrl } from '../shared/msgurl.js';
import { debugOn } from '../shared/debugmode.js';
import { ROM_SRC, parseBlock, resolveLine } from './romline.js';
let LINES = {};
const BLOCKS = new Map();
try { LINES = await (await fetch(new URL('./lines.json', import.meta.url), { cache: 'no-cache' })).json(); } catch (e) { console.warn('lines.json not loaded', e); }
{
  const need = new Set(Object.values(LINES).filter(v => !v.text).map(v => ROM_SRC.exec(v.source || '')?.[1]).filter(Boolean).map(Number));
  await Promise.all([...need].map(async n => {
    try { const r = await fetch(new URL(msgUrl('../../_out/text/', n), import.meta.url), { cache: 'no-store' }); if (r.ok) BLOCKS.set(n, parseBlock(await r.text())); } catch { /* no ROM text: those lines stay empty */ }
  }));
}
const debug = debugOn;
/** line(id, ctx): ctx = { warlord, unit } for per-warlord ROM lines (speaker's BaseBushou id; unit = the Pokémon name the line mentions). */
export const line = (id, ctx) => { const t = resolveLine(LINES[id], BLOCKS, ctx); return t ? t : debug() ? `(line: ${id})` : ''; };

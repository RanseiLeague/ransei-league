// Warlords for the labs (Skirmish + Team Draft). Everything is read at runtime from the player's own decoded data (nothing from the ROM is committed):
//   _out/data/decoded/Warlord.json   one row per BaseBushou rank record: stats, Warrior Skill, rank, max Link per species
//   _out/viewer/stills/stills.json   mapping.busho_wu: warlord portrait record per (portrait id, expression),
//   _out/text/msg_03.txt             Warrior Skill descriptions (text block read at runtime)
// "Portrait" is the word for warlord art (stl_busho_wu, 176x168, expression 0); the roster badge uses the head icon stl_busho_s (same portrait id).
//
// DEFAULT WARLORD OF A UNIT (lab rule, NOT the game's: the game's units come from the player's roster; section Warlords):
//   1. candidates = every rank record whose max Link with the species (BaseBushouMaxSyncTable, `max_sync`) is 100 (perfect Link);
//      every warlord counts, including the player character and story-only warlords (user decision, 2026-10-25);
//   2. none left (or none at all) -> the records with the highest max Link for that species (> 0), next-best tier after tier;
//   3. one warlord character (BaseBushou `group`, any rank) leads one Pokemon: characters already used are skipped, then the next tier;
//   4. uniform random among the candidates of the first non-empty tier, drawn from a seeded RNG of its own (never the core's battle stream).
const SALT = 0x57415221;                      // 'WAR!': the warlord draw stream, derived from the battle / draft seed
function rngOf(seed) {                        // mulberry32
  let a = (seed >>> 0);
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ROMAN = ['', 'I', 'II', 'III', 'IV'];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function tryJson(url) { try { const r = await fetch(url, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } }
async function tryText(url) { try { const r = await fetch(url, { cache: 'no-store' }); return r.ok ? await r.text() : null; } catch { return null; } }

/** MSG block text of one line: control codes removed, the game's e-acute escape restored. */
function cleanMsg(t) {
  return t.replace(/\{ESC\}k.\{ESC\}H/g, 'é').replace(/\{[^}]*\}/g, '').replace(/^"/, '').replace(/\s+/g, ' ').trim();
}

export class WarlordBook {
  /** @param rows Warlord.json (array, position = BaseBushou id)  @param o {root, mapping (stills.json mapping), skillText: Map saihai id -> description} */
  constructor(rows, { root = '../../_out/viewer/', mapping = null, skillText = new Map() } = {}) {
    this.rows = rows; this.root = root; this.skillText = skillText;
    const chain = new Map();                                 // group -> number of ranks
    for (const w of rows) chain.set(w.group, (chain.get(w.group) || 0) + 1);
    this.ranksOf = chain;
    // portrait id -> busho_wu record of expression 0 (the neutral face); event NPCs (portrait >= 100) are in the same mapping
    this.wuRecord = new Map();
    for (const [rec, list] of Object.entries(mapping?.busho_wu || {})) for (const e of list) if ((e.expr === 0 || e.expr === 'any') && !this.wuRecord.has(e.portrait)) this.wuRecord.set(e.portrait, +rec);   // 'any' = event NPCs (portrait >= 100): one record (p + 0xe1)
  }
  /** Exported record (file NNN.png) of the head / bust / cut-in sets (`stl_busho_b/ci/m/s`) for portrait id `p`. ROM [C]: the still loader reads the
   *  Info table with the (size, offset) pairs at file offset 4+8*i, takes offset(p) as the image (word at +8) and tests the NEXT slot's size (word at +0xc = size(p+1)),
   *  an off-by-one in the ROM; a zero there falls back to record 0. Slots 80..99 are empty (size(81..100) = 0 -> record 0), but slot 100 tests size(101) = 2688, so
   *  portrait 100 (warlords 123, 147, 160, 163, 169, 193, 214) loads the image at offset(100) = 212352, the old general the exporter files as record 079 (confirmed
   *  against a reference image of warlord 169, pixel match [O]). Slot 79 itself tests size(80) = 0 -> record 0 (unused by any warlord). */
  static bustRecord(p) { return p === 100 ? 79 : (p >= 79 && p < 100 ? 0 : p); }
  get(id) { return id >= 0 ? this.rows[id] : undefined; }
  /** LEVEL RULES wardrobe forms (design choice, not ROM): a warrior is the rank-1 record, its FORM (rank 2 / 3 at holder level 40 / 60) is art only. `forms` = rank-1 record id -> rank
   *  (a warrior is unique in a run, so the record id names it); every art lookup goes through artId(). Unknown rank / no such record: the record itself. */
  setForms(m) { this.forms = new Map(m instanceof Map ? m : Object.entries(m || {}).map(([k, v]) => [+k, +v])); }
  /** Record whose ART (portrait / head / bust / cut-in / label) stands for warrior record `id` in its current form. */
  artId(id) { const r = this.forms?.get(id), w = this.get(id); if (!(r > 1) || !w) return id; const f = this.rows.find(x => x.group === w.group && x.rank === r); return f ? f.index : id; }
  /** "<name> II"; single-rank characters have no numeral; the player character is told apart by gender. */
  label(id) {
    const w = this.get(id); if (!w) return '';
    const base = w.index < 6 ? `Player (${w.female ? 'female' : 'male'})` : w.name;
    return this.ranksOf.get(w.group) > 1 ? `${base} ${ROMAN[w.rank] || w.rank}` : base;
  }
  maxLink(id, rec) { const w = this.get(id); return w ? (w.max_sync[rec] ?? 0) : 100; }       // 100 without a warlord
  skill(id) { const w = this.get(id); return w && w.skill ? { name: w.skill, id: w.saihai, desc: this.skillText.get(w.saihai) || '' } : null; }

  /** Rank records that may lead species record `rec`, best tier first: [[maxLink, [ids]]...] (tiers of equal max Link, descending, > 0), characters in `used` left out. */
  tiers(rec, used = new Set()) {
    const by = new Map();
    for (const w of this.rows) {
      const m = w.max_sync[rec]; if (!(m > 0) || used.has(w.group)) continue;
      if (!by.has(m)) by.set(m, []); by.get(m).push(w.index);
    }
    return [...by.entries()].sort((a, b) => b[0] - a[0]);
  }
  /** One draw: the first non-empty tier of tiers(rec, used) and a uniform pick (`r` in [0,1)). -1 when the species cannot link to anyone left. */
  draw(rec, used, r) {
    const t = this.tiers(rec, used)[0]; if (!t) return -1;
    return t[1][Math.min(t[1].length - 1, Math.floor(r * t[1].length))];
  }
  /** The draw of one Team Draft pick: pick number `n` (0-based) of the draft seeded `seed`, species record `rec`, characters `used` so far. Same seed + same picks = same warlords. */
  pickFor(seed, n, rec, used) { return this.draw(rec, used, rngOf((seed ^ SALT ^ Math.imul(n + 1, 0x9E3779B1)) >>> 0)()); }
  /** Eligible set for a species with nobody used: { perfect: bool, max, ids } (perfect = max Link 100; otherwise the fallback tier). */
  eligible(rec) { const t = this.tiers(rec)[0]; return t ? { perfect: t[0] === 100, max: t[0], ids: t[1] } : { perfect: false, max: 0, ids: [] }; }
  /** How many of `count` species records have no perfect-Link warlord at all (take the fallback). */
  fallbackCount(count = 200) { let n = 0; for (let r = 0; r < count; r++) if (!this.eligible(r).perfect) n++; return n; }

  /**
   * Default warlords for a list of units given as species records in the fixed assignment order. `fixed[i]` (optional) = an explicit warlord id for entry i:
   * those characters are reserved first (and not drawn for anybody else); the other entries are drawn in order, one RNG value each (so a clash never shifts
   * later draws). Returns the warlord id per entry (-1 = none available).
   */
  assign(recs, seed, fixed = []) {
    const rnd = rngOf((seed ^ SALT) >>> 0), used = new Set(), out = new Array(recs.length).fill(-1);
    recs.forEach((rec, i) => {
      const id = fixed[i], w = this.get(id);
      if (w && w.max_sync[rec] > 0 && !used.has(w.group)) { out[i] = id; used.add(w.group); }
    });
    recs.forEach((rec, i) => {
      const r = rnd(); if (out[i] >= 0) return;
      const id = this.draw(rec, used, r); out[i] = id; if (id >= 0) used.add(this.rows[id].group);
    });
    return out;
  }

  // ---- art ----
  /** URL of the warlord portrait (stl_busho_wu, expression 0), or null when the mapping does not know the portrait. */
  portraitUrl(id) {
    const w = this.get(this.artId(id)); if (!w) return null;
    const rec = this.wuRecord.get(w.portrait); if (rec == null) return null;
    return `${this.root}stills/stl_busho_wu/${String(rec).padStart(3, '0')}.png`;
  }
  /** Head icon (stl_busho_s, 32x32, same portrait id). */
  headUrl(id) { const w = this.get(this.artId(id)); return w ? `${this.root}stills/stl_busho_s/${String(WarlordBook.bustRecord(w.portrait)).padStart(3, '0')}.png` : null; }
  /** HTML box w x h showing the portrait, scaled to fit (pixelated at integer factors); empty box without art. */
  portrait(id, w, h, cls = '') {
    const u = this.portraitUrl(id); if (!u) return `<i class="wlportrait ${cls}" style="display:block;width:${w}px;height:${h}px"></i>`;
    const fit = Math.min(w / 176, h / 168), k = fit >= 1 && !cls.includes('frac') ? Math.floor(fit) : fit,   // class 'frac' = a fractional scale on purpose (map hero)
      bw = 176 * k, bh = 168 * k;
    return `<i class="wlportrait ${cls}" role="img" aria-label="${esc(this.label(id))}" style="display:block;width:${w}px;height:${h}px;background:url(${u}) ${((w - bw) / 2).toFixed(1)}px ${(h - bh).toFixed(1)}px / ${bw.toFixed(1)}px ${bh.toFixed(1)}px no-repeat;image-rendering:${k >= 1 ? 'pixelated' : 'auto'}"></i>`;
  }
  /** Small round-cornered head badge (stl_busho_s) of size px. */
  badge(id, px = 24, cls = '') {
    const u = this.headUrl(id); if (!u) return '';
    return `<i class="wlbadge ${cls}" role="img" aria-label="${esc(this.label(id))}" style="display:block;width:${px}px;height:${px}px;background:url(${u}) 0 0 / ${px}px ${px}px no-repeat;image-rendering:${px >= 32 && px % 32 === 0 ? 'pixelated' : 'auto'}"></i>`;
  }
}

/** Load the book from the decoded rows (already fetched by the data pack, or fetched here). Null when Warlord.json is missing. */
export async function loadWarlordBook({ root = '../../_out/viewer/', decoded = '../../_out/data/decoded/', text = '../../_out/text/msg_03.txt', rows = null } = {}) {
  rows = rows || await tryJson(decoded + 'Warlord.json');
  if (!Array.isArray(rows) || !rows.length) return null;
  const [stills, msg] = await Promise.all([tryJson(root + 'stills/stills.json'), tryText(text)]);
  const skillText = new Map();
  if (msg) for (const line of msg.split('\n')) {
    const m = /^(\d{4}): (.*)$/.exec(line); if (!m) continue;
    const n = +m[1] - 155; if (n >= 0 && n < 73) skillText.set(n, cleanMsg(m[2]));
  }
  if (!stills) console.info('[warlords] stills.json not found: warlord portraits stay blank (run tools/build_viewer_data.py)');
  return new WarlordBook(rows, { root, mapping: stills?.mapping || null, skillText });
}

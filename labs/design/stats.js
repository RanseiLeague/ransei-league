// Level stats for the Design Review Lab. SAME AS core/src/levels.ts (levelStat / levelStats) and tools/design_stats.py (derive): keep in sync;
// tools/test_design_lab.mjs compares this file with core/src/levels.ts and with _out/design/species.json for all 200 species.
export const OFF_OTHER_PCT = { '-2': 45, '-1': 70, '0': 100, '1': 130, '2': 160 };   // tools/design_stats.py
export const DEF_PCT = { '-2': 140, '-1': 120, '0': 100, '1': 80, '2': 60 };
const pct = (b, p) => Math.floor((b * p + 50) / 100);

/** One stat at a level: HP = floor((2B + bonus) * lv / 100) + lv + 10, others + 5. */
export function levelStat(kind, base, level, bonus = 0) {
  const core = Math.floor(((2 * base + bonus) * level) / 100);
  return kind === 'hp' ? core + level + 10 : core + 5;
}
/** base {hp, atk, spa, def, spd(sp.def), spe} -> the six stats at `level` with the run bonus (one value for all, default 15). */
export function statsAt(base, level, bonus = 15) {
  return { hp: levelStat('hp', base.hp, level, bonus), atk: levelStat('atk', base.atk, level, bonus), def: levelStat('def', base.def, level, bonus),
           spa: levelStat('spa', base.spa, level, bonus), spd: levelStat('sdf', base.spd, level, bonus), spe: levelStat('spe', base.spe, level, bonus) };
}
/** ROM-derived base values {hp, off, def, spe} + the authored tiers -> the six base values (tools/design_stats.py `build`). */
export function deriveBase(rom, main, ot, dt) {
  const other = pct(rom.off, OFF_OTHER_PCT[ot]);
  return { hp: rom.hp, atk: main === 'atk' ? rom.off : other, spa: main === 'spa' ? rom.off : other, def: pct(rom.def, DEF_PCT[dt]), spd: pct(rom.def, 200 - DEF_PCT[dt]), spe: rom.spe };
}

// Map nicknames of the viewer index: the kingdom name comes from the player's ROM (Kuni.dat), the short
// descriptions are this project's own wording from each map's objects and terrain. The first two digits of a map id are the battlefield group:
// 00..16 = the 17 kingdoms in Kuni.dat order, 30..38 = small themed arenas in three sizes.
const MAP_THEMES: Record<string, string> = {
 "00_00": "rice fields & logs",
 "00_01": "rice fields, no logs",
 "01_00": "volcano & fire pillars",
 "01_01": "small, no lava",
 "02_00": "flood gates",
 "03_00": "electric floors",
 "03_01": "electric floors (alt)",
 "04_00": "traps & vines",
 "05_00": "ice & icicles",
 "05_01": "ice, no icicles",
 "06_00": "fight ring",
 "07_00": "secret passages",
 "08_00": "desert lifts",
 "08_01": "desert lifts (smaller)",
 "09_00": "jump ramps & rope bridges",
 "10_00": "warps & floating cubes",
 "10_01": "rocky (alt)",
 "11_00": "Pokemari",
 "11_01": "Pokemari (alt)",
 "12_00": "boulders & stone doors",
 "13_00": "statues & fireballs",
 "14_00": "elemental nodes",
 "15_00": "roulette & treasure",
 "15_01": "treasure (alt)",
 "16_00": "cogs & crane"
};
const ARENA_THEMES: Record<string, string> = {"30": "mixed", "31": "fire", "32": "meadow & ponds", "33": "rocky lava", "34": "warps", "35": "traps & logs", "36": "jump ramps", "37": "snow", "38": "mixed"};

export function mapName(mid: string, W: number, H: number, kingdoms: string[]): string {
  const [group, variant] = mid.split('_');
  const g = Number(group), v = Number(variant);
  if (g < kingdoms.length) return kingdoms[g] + ' \u00b7 ' + (MAP_THEMES[mid] ?? (v ? 'alt ' + v : 'battlefield'));
  if (g < 17) return 'Kingdom ' + g + ' \u00b7 ' + (MAP_THEMES[mid] ?? 'battlefield');
  if (group in ARENA_THEMES) {
    const m = Math.min(W, H);
    const size = ({ 11: 'large', 10: 'medium', 9: 'small' } as Record<number, string>)[m] ?? W + 'x' + H;
    return 'Arena \u00b7 ' + ARENA_THEMES[group] + ' \u00b7 ' + size;
  }
  return 'Special ' + mid;
}

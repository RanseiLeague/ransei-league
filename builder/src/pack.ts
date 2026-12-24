// buildPack: ROM bytes -> data pack files + manifest. Pure and deterministic (no clocks, no randomness).
import { fileBytes, listFiles } from './nitrofs.ts';
import { sha256Hex } from './hash.ts';
import { jsonBytes, strBytes } from './json.ts';
import { identifyRom, canonicalSha1, EXPECTED_GAME_CODE } from './rom.ts';
import { STEPS } from './steps.ts';
import { maybeYield } from './tick.ts';
import type { BuildContext, OnProgress, PackFile, SectionInfo } from './types.ts';

/** Layout/semantics version of the pack. Bump when any path, schema or binary format changes. */
export const PACK_VERSION = 93;   // 93: design/leaders.json balance nudge (Ice power 0.82 -> 0.72, Ground 0.9 -> 0.98; testers rebuild, tiny); 92: ability flag key renamed (E7 key -> ability2_any; testers rebuild, tiny). 91: design/leaders.json no longer has stab / cover / signature (leader signature moves removed, commit ca3f804d; testers rebuild, tiny). 90: Pursuit stance, Spite (lock disable 2), Grudge (seal on KO) rows in design/moves.json (Five moves; testers rebuild, tiny). 89: Block / Mean Look / Spider Web are `root` channel locks, normal accuracy (design/moves.json Rooted; testers rebuild, tiny). 88: variant prop palettes bound per BTP0 key (port of febd36e: warp portals no longer flash; props/OBJnnn_vv.png sheets; testers rebuild, tiny). 87: viewer/castletown/castletown.json (castle-town building spots,; testers rebuild, tiny). 86: mapbuilder/ tile library (library.json, per-map tiles, tex, edgesigs, tex_colours, originals_rows) built by the maplibrary step for generated arenas (design choice, not ROM; testers rebuild, +about 10 MB). 85: route_rules.json without the rest slot / rest lane weight (rest spots removed from single-player runs, design choice not ROM; testers rebuild, tiny). 84: Gen V weather accuracy (weather_acc: Thunder / Hurricane never miss in rain, 50 % in sun; Blizzard never misses in hail; rom_move_fx.json + moves.json; core damage.ts; testers rebuild, tiny). 83: never_miss also on Curse / Yawn (accuracy 100) and the ROM moves Aura Sphere / Faint Attack (rom_move_fx.json never_miss; testers rebuild, tiny). 82: never_miss row flag (21 Gen V never-miss moves) + the Levels hit chance uses the ratio Speed term clamp(25 x (sA / sD - 1), -15, +10) instead of the ROM stat difference / 3 (design/moves.json, core damage.ts; testers rebuild, tiny). 81: Fling lite item throw (design/moves.json power_by item_rank 30..100 + item throw; testers rebuild, tiny). 80: Block / Mean Look / Spider Web are real roots (trap fraction [0, 1] = cannot move, no chip, accuracy 100; design/moves.json; testers rebuild, tiny). 79: type B charge-in-place area audit (Solar Beam 90 blast-r1-at3, Sky Attack 90 blast-r1-at2, Freeze Shock 90 cross-r2, Ice Burn 90 self-burst-r1; testers rebuild, tiny). 78: two-turn stage 2: new rows Bounce, Shadow Force, Sky Attack, Skull Bash, Freeze Shock, Ice Burn; Solar Beam line4-pierce 105; Razor Wind cone3; charge.stage (design/moves.json; testers rebuild, tiny). 77: type-A two-turn moves leave the arena (side_effects kind away: Fly, Dig, Dive, Sky Drop; charge has no hide; Earthquake / Surf / Gust / Twister lose the x2 vs hidden; testers rebuild, tiny). 76: Rock Wrecker + Roar of Time recharge (rom_move_fx.json), accuracies Focus Blast 70 / Power Gem 100 / Psywave 80 / Whirlwind 100 / Mean Look 100 / Rage Powder 100 (Gen V, user 2026-12-05; testers rebuild, tiny). 75: Razor Wind 100 -> 80, Fly 105 -> 90, Focus Punch 130 charge -> 150 unmoved-only one-turn move, Last Resort 130 charge -> 140 after-every-other-move (Unit.usedMoves) (Gen V, user decisions 2026-12-05; design/moves.json, core fx unmovedOnly; testers rebuild, tiny). 74: move wave H (design/moves.json: Me First interrupt, Trick Room Move reversal; testers rebuild, tiny). 73: move wave G (design/moves.json: After You / Rage Powder Provoked, Snatch shield, Copycat; testers rebuild, tiny). 72: move wave F (design/moves.json: Magic Room, Tailwind, Gastro Acid ability suppression; testers rebuild, tiny). 71: move wave E (design/moves.json: Hidden Power coverage type, Natural Gift item power + user type, Metronome, Sleep Talk; testers rebuild, tiny). 70: move wave D (design/moves.json: Revenge, Fusion Bolt / Flare power rules; testers rebuild, tiny). 69: move wave C2 (design/moves.json: Stockpile / Swallow / Spit Up stack rules, Bide store and release; testers rebuild, tiny). 68: move wave C (design/moves.json: Mist stat-drop screen, Lucky Chant crit screen, Defog evasion drop; testers rebuild, tiny). 67: move wave B (design/moves.json: Leech Seed, Nightmare, Curse, Destiny Bond lingering effects, Thrash / Rollout rampage lock, Echoed Voice / Rollout chain power, Magnet Rise / Telekinesis levitate, Smack Down grounds; testers rebuild, tiny). 66: move wave A (design/moves.json: False Swipe cannot KO, Chip-Away ignores stages, Payback / Acrobatics / Earthquake / Surf / Gust / Twister power rules, Pain Split, Focus Energy crit boost, Tri Attack one random ailment, Work Up Atk + Sp. Atk; testers rebuild, tiny). 65: battle-only item moves (design/moves.json: Thief, Covet, Knock Off, Trick, Switcheroo, Fling; testers rebuild, tiny). 64: priority family + copy / ally moves (design/moves.json, rom_move_fx.json: Quick Attack / Shadow Sneak / Bullet Punch / Dragon Tail priority, Sucker Punch, Quash, Helping Hand, Mimic, Role Play, Entrainment, Simple Beam / 9.51; testers rebuild, tiny). 63: run events (data/design/route_rules.json `events`: item gift / stone find weights, legendary list). 62: design data cheap wins: Whirlpool trap, Levels items off, crit rows, Dive / Dig / Sky Drop charge, weather heals (design/moves.json, rom_move_fx.json, items.json; testers rebuild, tiny). 61: uiart/ gets the 18 world-map pictures (bg_ransemap_01_lo 544 x 448, bg_castlemap_00..16_lo 272 x 208; WORLD_MAP_BGS, browser-built pack only, +0.85 MB; testers rebuild). 60: Gen V power rules for Heat Crash / Low Kick / Gyro Ball / Electro Ball / Dragon Rage (rom_move_fx.json), Levels damage spread 85..100 %, Gen V cure prices (core only, but the design moves.json changed). 59: bundle blobs are named _bundles/<build id>-NNNN.bin and _bundles.json carries the id (a service worker holding an older build's index can no longer read wrong bytes; file contents unchanged, testers rebuild); 58: stored layout: small files live in 2 MB bundle blobs (_bundles/NNNN.bin + _bundles.json) because iOS WebKit OPFS / IndexedDB fail after thousands of small creates (file contents unchanged, testers rebuild); 57: design/moves.json Fake Out = priority + first-attack-only + 100 % flinch (DQ Fake Out rework; testers rebuild, tiny); 56: design/moves.json ROM rows get Gen V recoil / drain / multi-hit side_effects (data/design/rom_move_fx.json: Volt Tackle, Brave Bird 1/3 recoil; Absorb, Mega Drain, Dream Eater 1/2 drain; DoubleSlap, Fury Swipes, Tail Slap, Rock Blast 2-5 hits, Twineedle 2 hits) and Leech Life drain 3/4 -> 1/2 (DQ-G10; testers rebuild, tiny); 55: design/moves.json 59 moves rebalanced / re-themed by the move review 2 (batches review2-balance / utility / fun / variety; testers rebuild, tiny); 54: sound/voices.json + the 200 Pokemon voice SSAR / bank / wave archive files (testers rebuild, +about 1.4 MB); 53: design/items_rom.json + design/warriors_rom.json (Dex Items / Warriors tabs; ROM names, descriptions, prices from the player's ROM; testers rebuild); 52: design/moves_rom.json (ROM range table: the Dex move shapes; testers rebuild, tiny); 51: design/leaders.json per-type tuning (power / core_share / signature), Normal and Dragon leaders each a named warlord (testers rebuild, tiny); 50: design/moves.json Roar scatter radius 5, Whirlwind 6; 49: design/leaders.json (type leaders: the Gym / Elite leaders are drawn per run seed; save version 7; testers rebuild, tiny); 48: engine cell effects (effect kinds cell_effect / cell_clear) and 10 re-authored moves (Spikes, Toxic Spikes, Stealth Rock, Defog, Rapid Spin, Mud Sport, Water Sport, Gravity, Sunny Day, Rain Dance: design/moves.json); 47: engine action locks (taunt / encore / disable / torment / imprison / heal block / embargo), priority (strike first then move, or moves last), scatter and swap places (design moves) and 18 gap moves re-authored with them (design/moves.json, batch gap-locks); 46: engine wave-1 effect kinds (multi-stat `changes`, stat_random, stage_op, cure, self_ailment, regen, heal allies, fixed_damage, power_by, self_ko, perish, yawn, attract; MOVE_DESIGN_GUIDE 5.8) and 46 gap moves re-authored with them (design/moves.json); 45: design/route_rules.json carries `branching` (fork-and-merge route graph; save version 5; testers rebuild, tiny); 44: engine wave-1 effect kinds (multi-stat `changes`, stat_random, stage_op, cure, self_ailment, regen, fixed_damage, power_by, self_ko, perish, yawn, attract / MOVE_DESIGN_GUIDE 5.8) and 46 gap moves re-authored with them (design/moves.json); 43: engine guard family (effect kinds protect / substitute / counter / screen) and 12 re-authored guard moves (Protect, Detect, Endure, Quick / Wide Guard, Substitute, Counter, Mirror Coat, Metal Burst, Reflect, Light Screen, Safeguard); 42: 289 more design moves redesigned (every type: shapes, effects, power, compose); 41: design moves may carry `aoe_mode` split / random (no data change, testers rebuild to be safe); 40: engine effect kinds charge (two-turn, semi-invulnerable, sun skip) and recharge (no data change); 39: engine effect kind zone (weather; no data change); 38: engine effect kind power_by_hp (HP-scaled power; no data change); 37: engine effect kind trap (design/moves.json side_effects; no data change, testers rebuild to be safe); 36: engine effect kinds push / pull and dash (design/moves.json side_effects; no data change, testers rebuild to be safe); 35: 33 Fire / Water / Electric design moves redesigned (shapes, effects, power, move_effects compose); 34: design/evolutions.json: kind item_cable removed (Onix / Rhydon / Scyther / Dusclops lines are `item` rows, the item alone); 33: sound/bgm.json + raw/seq SSEQ files + their banks / wave archives (BGM pack; testers rebuild, +about 14.4 MB); 32: design/tutor_pools.json (move tutor pools resolved to this build's move keys + Gen 1-5 tutor learner lists; testers rebuild, tiny); 31: design/route_rules.json (authored route-map rules; testers rebuild, tiny); 30: design/items.json (authored item rules: items switched off in the Items Review Lab; testers rebuild, tiny); 29: sound/ (SFX pack: engine.json + SSAR / SBNK / SWAR of the 179 PlaySE cues; testers rebuild, +about 2.5 MB); 28: design/warrior_passives.json (warriors redesign: run-owned skill items + one passive each; core levels runs need it, testers rebuild); 27: 68 more Gen V moves are real moves with ailment / flinch / recoil / drain / heal / multi-hit / crit / ohko effects (design/moves.json, MoveDef.fx); 26: TM / HM moves with an expressible stat effect (Focus Blast, Rock Smash, Acid Armor, Captivate, Cotton Guard) are real moves with effect / side_effects instead of plain-hit placeholders; 25: Gen V BASE STATS for the 200 species in design/species.json (data/design/stats_gen5.json); 24: Gen V type / power / accuracy / stat-stage effects for the ROM moves (design/moves.json `side_effects`); 23: full TM / HM store data (101 machines in design/learnsets.json tms, Gen V-only learners, 13 more machine moves in design/moves.json); 22: Flash as a real accuracy move (TM only); 21: secondary stat-stage effects of damaging moves (design/moves.json `side_effects`, 24 Gen V moves become real early moves); 20: accuracy / evasion stat-stage moves (Sand Attack, Double Team ...) in design/moves.json + learnsets.json, 5 moves left out; 19: design/species.json gender_rate + design/evolutions.json enemy_level; 18: Gen V evolution kinds in design/evolutions.json (happiness, cable, item_cable, gender_stone, string-id stones; no level fallback); 17: 9.11 out-of-pool move placeholders (279 plain-hit rows in design/moves.json, learnsets keep them); 16: M1 early moves + real Gen V level-up learnsets in design/moves.json + learnsets.json (BUMPED: players rebuild the pack)
/** Version of this builder code. Informational; not part of contentHash. */
export const BUILDER_VERSION = '0.1.0';
export const PACK_FORMAT = 'conquest-datapack';
export const MANIFEST_PATH = 'manifest.json';
export const INDEX_PATH = 'index.json';

export interface ManifestFile { path: string; size: number; sha256: string }
export interface Manifest {
  format: typeof PACK_FORMAT;
  packVersion: number;
  builderVersion: string;
  rom: { gameCode: string; revision: number; sha1: string; title: string };
  contentHash: string;
  counts: Record<string, number>;
  sections: Record<string, SectionInfo>;
  files: ManifestFile[];
}

export interface BuildOptions {
  /** Skip ROM identification (tests with synthetic input only). The SHA-1 recorded is then the canonical one. */
  skipValidation?: boolean;
  /** Result of identifyRom / identifyRomSource when the input is a compact image (lazyrom.ts) that cannot be hashed again. */
  info?: RomInfo;
  /** Restrict to these step ids (testing/partial builds). Index/manifest are still produced. */
  only?: string[];
}

/** SHA-256 over a canonical listing; changes iff any file's path, size or content changes (or packVersion). */
export async function computeContentHash(packVersion: number, files: ManifestFile[]): Promise<string> {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const lines = [PACK_FORMAT + ' v' + packVersion];
  for (const f of sorted) lines.push(`${f.path}\0${f.size}\0${f.sha256}`);
  return sha256Hex(strBytes(lines.join('\n') + '\n'));
}

/**
 * Build the pack. Yields every file as it is produced, ending with `manifest.json`; the generator's return
 * value is the parsed manifest. Memory stays bounded to one file at a time plus caches.
 */
export async function* buildPack(
  rom: Uint8Array,
  onProgress?: OnProgress,
  opts: BuildOptions = {},
): AsyncGenerator<PackFile, Manifest, void> {
  const steps = STEPS.filter((s) => !opts.only || opts.only.includes(s.id));
  // virtual steps: validate (first), index+manifest (last)
  const stepCount = steps.length + 2;
  let stepIndex = 0;
  let stepLabel = '';
  let stepId = '';
  let done = 0, total = 0;
  const emit = (): void => {
    if (!onProgress) return;
    const inner = total > 0 ? Math.min(1, done / total) : 0;
    onProgress({ step: stepId, label: stepLabel, stepIndex, stepCount, done, total, fraction: (stepIndex + inner) / stepCount });
  };
  const begin = (id: string, label: string): void => { stepId = id; stepLabel = label; done = 0; total = 0; emit(); };

  begin('validate', 'Checking your ROM');
  await maybeYield(0);
  let info: RomInfo | null = opts.info ?? null;
  if (!opts.skipValidation && !info) info = await identifyRom(rom);
  const fs = listFiles(rom);
  const ctx: BuildContext = {
    rom, info, fs,
    get(path) {
      const f = fs.get(path);
      if (!f) throw new Error('ROM file not found: ' + path);
      return fileBytes(rom, f);
    },
    has: (path) => fs.has(path),
    report(d, t) { done = d; total = t; emit(); },
    sections: {}, index: {}, counts: {}, shared: {},
  };

  const manifestFiles: ManifestFile[] = [];
  const seen = new Set<string>();
  const record = async (f: PackFile): Promise<void> => {
    if (seen.has(f.path)) throw new Error('duplicate pack path ' + f.path);
    if (f.path.startsWith('/') || f.path.includes('..') || f.path === MANIFEST_PATH) throw new Error('bad pack path ' + f.path);
    seen.add(f.path);
    manifestFiles.push({ path: f.path, size: f.bytes.length, sha256: await sha256Hex(f.bytes) });
  };

  for (const s of steps) {
    stepIndex++;
    begin(s.id, s.label);
    for await (const f of s.run(ctx)) {
      await record(f);
      yield f;
      await maybeYield();
    }
  }

  stepIndex++;
  begin('finish', 'Writing index and manifest');
  const index = {
    format: PACK_FORMAT, packVersion: PACK_VERSION,
    maps: [], skippedMaps: [], pokemon: [], ...ctx.index,
  };
  const idx: PackFile = { path: INDEX_PATH, bytes: jsonBytes(index) };
  await record(idx);
  yield idx;

  manifestFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const contentHash = await computeContentHash(PACK_VERSION, manifestFiles);
  const counts = { ...ctx.counts, files: manifestFiles.length + 1, bytes: manifestFiles.reduce((a, f) => a + f.size, 0) };
  const revision = info?.revision ?? rom[0x1e];
  const manifest: Manifest = {
    format: PACK_FORMAT,
    packVersion: PACK_VERSION,
    builderVersion: BUILDER_VERSION,
    rom: { gameCode: EXPECTED_GAME_CODE, revision, sha1: canonicalSha1(revision), title: info?.title ?? 'PSL_E' },
    contentHash,
    counts,
    sections: ctx.sections,
    files: manifestFiles,
  };
  yield { path: MANIFEST_PATH, bytes: jsonBytes(manifest) };
  stepIndex = stepCount;
  done = total = 1;
  emit();
  return manifest;
}

/** Convenience: run buildPack to completion and collect everything in memory. */
export async function buildPackAll(
  rom: Uint8Array,
  onProgress?: OnProgress,
  opts?: BuildOptions,
): Promise<{ files: PackFile[]; manifest: Manifest }> {
  const files: PackFile[] = [];
  const gen = buildPack(rom, onProgress, opts);
  for (;;) {
    const r = await gen.next();
    if (r.done) return { files, manifest: r.value };
    files.push(r.value);
  }
}

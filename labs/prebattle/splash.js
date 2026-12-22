// Pre-battle splash: pure logic (no DOM). DESIGN CHOICE, NOT ROM. Timeline, load stages / progress and the hand-off gate of the splash that replaces the
// single-player pre-battle menu. The drawing is in prebattle.js; the real loader is labs/singleplayer/arenaload.js (prepareArena), which this lab only STUBS.
export const FPS = 60;
export const SLIDE = 16;        // frames: sides slide in / out (scenes.js vsIntro uses the same [G] value)
export const MIN_FRAMES = 150;  // the splash plays at least this long (scenes.js INTRO_FRAMES [G]): ~2.5 s, so a fast load never flashes the screen
export const OFFSET = 140;      // DS px the plates start off-screen

/** Encounter kinds (core BattleRequest.kind + a wild encounter) -> what the splash may say. Only the role; a leader's name is a warlord name (ROM data). Never a theme or map name. */
export const ROLE = { wild: 'Wild Pokémon', trainer: 'Trainer', rival: 'Rival', gym: 'Gym Leader', elite: 'Elite Four', champion: 'Champion' };
export function encounterOf(kind, leaderName = '') {
  const role = ROLE[kind] ?? ROLE.trainer, named = ['rival', 'gym', 'elite', 'champion'].includes(kind) && !!leaderName;
  return { kind, role, plate: named ? leaderName : role, sub: named ? role : '' };   // plate = name plate text, sub = the line under the plates
}

/** The load stages the splash line follows. They map 1:1 to what arenaload.prepareArena does (onStage, wired): resolve = first svc.resolve(wait 400); wait = the while (r.loading) loop;
 *  enter = provider.enter + building the payload; load = prepareArena returned, the battle page is loading; ready = the battle page is ready (the splash hands off). `w` = share of the bar when the stage ends. Lines never name a theme / map. */
export const STAGES = [
  { id: 'resolve', line: 'Choosing the battleground...', w: 0.15 },
  { id: 'wait', line: 'Preparing the battleground...', w: 0.85 },
  { id: 'enter', line: 'Placing the sides...', w: 0.93 },
  { id: 'load', line: 'Loading the battle...', w: 0.99 },   // run wiring: the arena is chosen, the battle page loads (units, board) under the splash; the lab stub passes it too
  { id: 'ready', line: 'Ready', w: 1 },
];
const idx = id => STAGES.findIndex(s => s.id === id);
export const lineOf = id => STAGES[idx(id)]?.line ?? '';
/** Bar fill 0..1: the finished stages' shares, plus a creeping share of the running stage (the generator reports no percentage: creep = 1 - exp(-ms / tau), never reaching the stage end). */
export function progressOf(id, msInStage = 0, tau = 6000) {
  const i = idx(id); if (i < 0) return 0; const start = i ? STAGES[i - 1].w : 0, end = STAGES[i].w;
  if (id === 'ready') return 1;
  return start + (end - start) * (1 - Math.exp(-Math.max(0, msInStage) / tau)) * 0.98;
}

/** Splash clock. step(dFrames, loadDone) advances; the slide-out starts only when BOTH the minimum animation length has played and the load is done; done when the slide-out ended.
 *  skip() ends the animation's minimum (a tap / key) but never the load wait. */
export class Splash {
  constructor({ min = MIN_FRAMES, slide = SLIDE } = {}) { this.min = min; this.slide = slide; this.t = 0; this.outAt = null; this.skipped = false; }
  get holdEnd() { return this.skipped ? Math.min(this.min - this.slide, this.t) : this.min - this.slide; }
  step(d, loadDone) { this.t += d; if (this.outAt === null && loadDone && this.t >= this.holdEnd) this.outAt = this.t; return this; }
  skip() { this.skipped = true; }   // lab / test helper only: the game never calls it (decision 2026-12-11: always the full animation, no skip)
  /** 0..1 slide-in progress, 0..1 slide-out progress */
  get inP() { return Math.min(1, this.t / this.slide); }
  get outP() { return this.outAt === null ? 0 : Math.min(1, Math.max(0, (this.t - this.outAt) / this.slide)); }
  get done() { return this.outAt !== null && this.outP >= 1; }
  get waiting() { return this.outAt === null && this.t >= this.holdEnd; }   // animation finished its minimum, still waiting for the load
  /** plate offset in DS px (0 = in place) */
  offset(ease = x => 1 - (1 - x) * (1 - x)) { return Math.round(OFFSET * (1 - ease(this.inP) + ease(this.outP))); }
  /** mon tile i of n enters with a stagger (frames) after the plates: 0..1 */
  tileP(i, stagger = 5) { return Math.min(1, Math.max(0, (this.t - this.slide - i * stagger) / 10)) * (1 - this.outP); }
}

/** Hand-off: resolves when the splash is done (animation + load). `fail` = the loader gave up (arenaload returns the planned request; nothing to show): the splash still ends. */
export function handoff({ animDone, loadDone }) { return animDone && loadDone; }

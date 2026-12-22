// Frame schedule of a battle map's texture / joint animation (BTA0 / BCA0), pure (no three.js) so node can test it.
// ROM: the map tick (map, step) is called once per 30 Hz scene update (
// the same scene tick that runs the particle manager) with step 2. It does `time += step` and sets time = 0 once time > numFrames
// (a compare-and-reset against numFrames); the evaluator clamps the sampled frame to numFrames - 1.
// So the animation shows only EVEN frames 0, 2, 4 ... and one cycle is floor(N / 2) + 1 ticks = 2 * (floor(N / 2) + 1) display frames at 60 Hz.
// MAP03_00 (place 3) material 13a: N = 11, so frames 0..10 -> 6 ticks = 0.2 s per cycle, 5 distinct texture offsets (frame 10 = 1.0 = frame 0).

export const TICK_HZ = 30;          // scene updates per second (one tick = 2 display frames at 60 Hz)
export const TICK_STEP = 2;         // frames added per tick

/** Ticks in one cycle of an animation of `n` frames. */
export const cycleTicks = n => Math.floor(n / TICK_STEP) + 1;

/** Frame number sampled after `tick` scene updates (tick may be fractional-floored by the caller). `loop` false holds the last frame. */
export function frameAtTick(tick, n, loop = true) {
  if (!(n > 0)) return 0;
  const period = cycleTicks(n), t = loop ? ((tick % period) + period) % period : Math.min(tick, period - 1);
  return Math.min(t * TICK_STEP, n - 1);
}

/** Tick count for an elapsed time in ms at `speed` (1 = the ROM's 30 Hz; 0.5 = the 'Slow' floor-effects comfort option, design choice, not ROM). */
export const tickAt = (ms, speed = 1) => Math.floor(ms * TICK_HZ * speed / 1000);

/** Speed multiplier of the ambient floor / map animations: 'normal' = ROM, 'slow' = half (comfort option, design choice, not ROM). */
export const FLOOR_SPEEDS = { normal: 1, slow: 0.5 };

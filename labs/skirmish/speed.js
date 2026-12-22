// Battle speed (modern option, not in the ROM; default 1x = the ROM pace). ONE multiplier for every presentation time: the Game's sleeps / tweens (`game.speed` and
// `stage.timeScale` read it), the message window (typing and Auto advance), the scene banners. The core (rules, RNG, results) never sees it. Persisted with try / catch;
// labs/singleplayer runs the same Skirmish in an iframe on the same origin, so it shares the stored value ('storage' event keeps a live frame in step).
const KEY = 'skirmish.battlespeed', STEPS = [1, 2, 4], listeners = new Set();
const lsGet = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const lsSet = v => { try { localStorage.setItem(KEY, String(v)); } catch {} };
const norm = v => { v = +v; return v > 0 && isFinite(v) ? v : 1; };
export const Speed = {
  mult: STEPS.includes(+lsGet()) ? +lsGet() : 1,
  /** Set the multiplier. 1 / 2 / 4 persist; other values (test harness, the old 'Very fast' 12) apply for this session only. */
  set(v, save = true) { v = norm(v); if (v === this.mult) return; this.mult = v; if (save && STEPS.includes(v)) lsSet(v); listeners.forEach(f => f(v)); },
  cycle(dir = 1) { const i = Math.max(0, STEPS.indexOf(this.mult)); this.set(STEPS[(i + dir + STEPS.length) % STEPS.length]); },
  on(f) { listeners.add(f); return () => listeners.delete(f); },
  /** Presentation delay: ms at 1x, divided by the multiplier. */
  sleep(ms) { return new Promise(r => setTimeout(r, ms / this.mult)); },
  label() { return 'x' + this.mult; },
};
try { addEventListener('storage', e => { if (e.key === KEY && STEPS.includes(+e.newValue)) Speed.set(+e.newValue, false); }); } catch {}

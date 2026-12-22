import { BattleStrip, toggleLabel } from './battlestrip.js';
// AUTO BATTLE (modern option, not in the ROM): the enemy AI (core chooseActions, same rules, no cheating) plays the PLAYER's side too.
// Hook into game.js is tiny: isHuman() is false for the player's side while Auto is on, so runAI() (the enemy's turn loop) plays it with the same aiRng stream.
// Auto is MANUAL ONLY (user decision 2026-11-09, the mercy rule was removed): a battle starts with Auto off (a new AutoBattle per Game, nothing persisted),
// and `on` becomes true only in set(true) (chip / key U, a user action) or begin() with the explicit setting 'Always auto in battles' (battle START only).
// Nothing re-evaluates it per turn / action. `onChange` (tests) is called with a stack-bearing reason at every flag write.
const KEYS = { always: 'skirmish.autoalways' };
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };
export const Opts = {
  get always() { return lsGet(KEYS.always, '0') === '1'; },      // default OFF
  keys: KEYS,
};

export class AutoBattle {
  /** g: the Game (needs S, c, human, isHuman, busy, afterAction, select). opts: { always } override (tests). */
  constructor(g, opts = Opts) { this.g = g; this.o = opts; this._on = false; this.onChange = null; }
  get on() { return this._on; }
  _write(v, why) { this._on = v; this.onChange?.(v, why, new Error().stack); }
  get available() { return this.g.human.size === 1 && !this.g.S?.over; }       // one human side (not hot-seat, not AI vs AI)
  takesOver(side) { return this._on && this.g.human.has(side); }
  /** Player toggle (chip / key U / Esc). Takes effect after the current action; OFF returns control at the next unit. */
  set(on) {
    if (on === this._on || !this.available && on) return;
    this._write(on, 'user'); this.paint();
    if (on) this.g.select?.(null);
    if (!this.g.busy && !this.g.S.over) this.g.afterAction();
  }
  toggle() { this.set(!this._on); }
  /** Battle start only: Auto is OFF unless the explicit setting 'Always auto in battles' is on (then it stays on until the player turns it off). */
  begin() { this._write(this.available && !!this.o.always, 'start'); this.paint(); }
  /** Battle over (called when the result / victory screen is about to show): Auto goes visibly OFF (state + chip) in Skirmish and run mode alike. */
  endBattle() { if (this._on) this._write(false, 'end'); this.paint(); }
  paint() { BattleStrip.invalidate(); }
  bindUi() {
    BattleStrip.add({ id: 'auto', order: 2, label: () => toggleLabel('Auto', this._on), on: () => this._on, hidden: () => !this.available && !this._on, title: 'Auto battle: the AI plays your team (U / Esc)', click: () => this.toggle() });
  }
  destroy() { BattleStrip.remove('auto'); }
}

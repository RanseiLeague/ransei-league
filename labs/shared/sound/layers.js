// Dynamic layered music (design choice, not ROM; USER DECISION 2026-11-22): the tracks of a BGM sequence (SSEQ track index) are switched on and off over time
// instead of always playing the full arrangement. Pure logic, no WebAudio: the player (bgm.js) calls update(now) with the audio clock and applies the returned set with gain ramps.
// Randomness comes from an injected rng (default Math.random, never the game's seeded RNG: core/ stays deterministic).
//
// Schedule (times in seconds, ranges are uniform random):
//   build   : the foundation track alone, then one random new track every ADD_EVERY (6..12) until all tracks play
//   full    : all tracks for FULL_FOR (20..45)
//   shuffle : every SHUFFLE_EVERY (5..12) one random track toggles (on if off, off if on; both when the count is at a bound); the active count stays within [min, cap]
// Every change fades the track in or out over FADE (2..6 s, random per change; the player uses an equal-power curve); the director tracks the fades: a track is only dropped while no other track
// is still fading in and at least `min` tracks are fully on, so overlapping fades never leave fewer than 1 audible track (the foundation only drops out with 3+ settled tracks).
//   forced  : every FORCE_ALL_EVERY (150..300) after the last full arrangement, all tracks again for FULL_FOR (then shuffle resumes)
// Battle coupling (optional): setFraction(f) with f = (player Pokemon left + enemy Pokemon left) / (both sides at the start); cap = clamp(ceil(f * n), min(2, n), n) so a battle
// that is nearly over thins out to 2 tracks; setAll() (victory) raises the cap to n and brings all tracks back and keeps them.
export const LAYER_CFG = { addEvery: [6, 12], fullFor: [20, 45], shuffleEvery: [5, 12], forceAllEvery: [150, 300], minTracks: 2, minDense: 8, fade: [2, 6], quickFade: 1 };   // fade = seconds a track takes to come in / go out (random per change); quickFade = victory 'all tracks up'

/**
 * Foundation heuristic: the rhythm track = the drum-kit track with the most notes; else the track with the lowest mean pitch among the dense ones.
 * info = [{ id, notes, mean, drum }]. Tracks with fewer than minDense notes are not used at all (control-only / near-empty tracks).
 */
export function pickTracks(info, minDense = LAYER_CFG.minDense) {
  const live = info.filter((t) => t.notes >= minDense);
  if (!live.length) return { ids: info.map((t) => t.id).slice(0, 1), foundation: info[0]?.id ?? 0 };
  const drums = live.filter((t) => t.drum).sort((a, b) => b.notes - a.notes);
  const foundation = (drums[0] ?? [...live].sort((a, b) => a.mean - b.mean)[0]).id;
  return { ids: live.map((t) => t.id).sort((a, b) => a - b), foundation };
}

export class LayerDirector {
  /** tracks: ids that may play; foundation: the id that starts alone; rng: () => [0,1); cfg overrides LAYER_CFG. */
  constructor({ tracks, foundation, rng = Math.random, cfg = {}, now = 0 }) {
    this.cfg = { ...LAYER_CFG, ...cfg }; this.rng = rng;
    this.tracks = [...tracks]; this.foundation = tracks.includes(foundation) ? foundation : tracks[0];
    this.n = this.tracks.length; this.min = Math.min(this.cfg.minTracks, this.n); this.cap = this.n; this.frozenAll = false;
    this.active = new Set([this.foundation]); this.phase = 'build';
    this.log = [{ t: now, phase: 'build', active: [...this.active] }]; this.changes = []; this.fades = new Map(); this.clock = now;   // fades: id -> { to, start, end }
    this.next = now + this._r(this.cfg.addEvery); this.forceAt = Infinity; this.fullUntil = 0;
    if (this.n <= 1) this.phase = 'full';
  }
  _r([a, b]) { return a + (b - a) * this.rng(); }
  _pick(list) { return list[Math.min(list.length - 1, Math.floor(this.rng() * list.length))]; }
  get count() { return this.active.size; }
  /** Ids that are on (a copy, ascending). */
  get ids() { return [...this.active].sort((a, b) => a - b); }
  _setOn(id, on, t, dur) {
    if (on === this.active.has(id)) return;
    on ? this.active.add(id) : this.active.delete(id);
    const d = dur ?? this._r(this.cfg.fade);
    this.fades.set(id, { to: on ? 1 : 0, start: t, end: t + d }); this.changes.push({ id, to: on ? 1 : 0, dur: d, t });
  }
  /** Changes since the last call: [{ id, to (1 in, 0 out), dur (s), t }] for the player's gain ramps. */
  takeChanges() { const c = this.changes; this.changes = []; return c; }
  fadingIn(t) { for (const f of this.fades.values()) if (f.to === 1 && f.end > t) return true; return false; }
  /** Settled audible tracks at time t: on and finished fading in. */
  settled(t) { let n = 0; for (const id of this.active) { const f = this.fades.get(id); if (!f || f.end <= t) n++; } return n; }
  /** Gain of a track at time t (0..1, linear in time; the player maps it to its equal-power curve). */
  level(id, t) { const f = this.fades.get(id); if (!f) return this.active.has(id) ? 1 : 0; if (t >= f.end) return f.to; return f.to ? (t - f.start) / (f.end - f.start) : 1 - (t - f.start) / (f.end - f.start); }
  _log(t) { this.log.push({ t, phase: this.phase, active: this.ids }); if (this.log.length > 400) this.log.shift(); }
  _fill(t, count) { while (this.active.size < count) { const off = this.tracks.filter((x) => !this.active.has(x)); if (!off.length) break; this._setOn(this._pick(off), true, t); } this._log(t); }
  _trim(t) {   // above the cap: drop random non-foundation tracks
    while (this.active.size > this.cap) { const on = [...this.active].filter((x) => x !== this.foundation); if (!on.length) break; this._setOn(this._pick(on), false, t); }
  }
  _goFull(t) { this.phase = 'full'; this.fullUntil = t + this._r(this.cfg.fullFor); this.forceAt = this.fullUntil + this._r(this.cfg.forceAllEvery); this.next = this.fullUntil; this._fill(t, this.cap); }
  /** Battle coupling: f = fraction of Pokemon left (0..1). Returns true when the active set changed. */
  setFraction(f, t = 0) {
    if (this.frozenAll) return false;
    const before = this.active.size;
    this.cap = Math.max(this.min, Math.min(this.n, Math.ceil(Math.max(0, Math.min(1, f)) * this.n)));
    this._trim(t);
    if (this.phase === 'full') this._fill(t, this.cap);
    return this.active.size !== before;
  }
  /** Victory / a screen that wants the whole arrangement: every track on, and it stays that way. */
  setAll(t = 0) {
    this.frozenAll = true; this.cap = this.n; this.phase = 'full'; this.fullUntil = Infinity; this.forceAt = Infinity; this.next = Infinity;
    for (const x of this.tracks) this._setOn(x, true, t, this.cfg.quickFade);   // quick: the victory jingle is full about 1 s later
    for (const [id, f] of this.fades) if (f.to === 1 && f.end > t + this.cfg.quickFade) this.fades.set(id, { ...f, end: t + this.cfg.quickFade });
    this._log(t);
  }
  /** Advance the schedule to time t. Returns true when the set of active tracks changed. */
  update(t) {
    if (this.frozenAll) return false;
    const before = this.ids.join();
    let guard = 0;
    while (t >= this.next && guard++ < 50) {
      const at = this.next;
      if (this.phase === 'build') {
        if (this.active.size >= this.cap || this.active.size >= this.n) { if (this.active.size >= this.n || this.cap >= this.n) this._goFull(at); else this.next = at + this._r(this.cfg.addEvery); continue; }
        this._fill(at, this.active.size + 1);
        if (this.active.size >= this.n) this._goFull(at); else this.next = at + this._r(this.cfg.addEvery);
      } else if (this.phase === 'full') { this.phase = 'shuffle'; this.next = at + this._r(this.cfg.shuffleEvery); this._log(at); }
      else {   // shuffle
        if (at >= this.forceAt) { this._goFull(at); continue; }
        const on = [...this.active], off = this.tracks.filter((x) => !this.active.has(x)), settled = this.settled(at);
        let add = off.length > 0 && (on.length <= this.min || this.rng() < 0.5);
        if (on.length >= this.cap) add = false;
        const canDrop = !this.fadingIn(at) && settled > this.min;   // overlapping fades must leave audible tracks
        if (add) this._setOn(this._pick(off), true, at);
        else {
          const cand = on.filter((x) => x !== this.foundation || settled > this.min + 1);
          if (on.length > this.min && cand.length && canDrop) this._setOn(this._pick(cand), false, at);
          else if (off.length && on.length < this.cap) this._setOn(this._pick(off), true, at);
        }
        this._trim(at); this._log(at);
        this.next = at + this._r(this.cfg.shuffleEvery);
      }
    }
    return this.ids.join() !== before;
  }
}

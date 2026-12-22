// Quality runtime of the battle stage (labs/shared/quality.js has the tier table, the measurements): reads the 'Quality' setting (Auto / High / Medium / Low), applies the
// tier to the Look settings and the per-frame switches, runs the Auto controller on the frame intervals, draws the debug FPS counter and the one-line "Auto switched" message.
// Shared by Skirmish and the single-player battle iframe (same page): the setting is in localStorage, so a change in one frame reaches the other through the storage event.
import { byId, readSetting } from '../shared/settingsdef.js';
import { txt } from '../shared/text.js';
import { TIERS, tierFor, applyTier, AutoQuality, dropMessage, runThisFrame, dueFrame } from '../shared/quality.js';

const SETTING = byId('opt-quality'), FPS = byId('opt-fps');
export class QualityRuntime {
  constructor(stage) {
    this.st = stage; this.choice = readSetting(SETTING); this.auto = new AutoQuality({ onDrop: t => this.dropped(t) });
    this.tierId = tierFor(this.choice, this.auto.tier); this.t = TIERS[this.tierId]; this.n = 0; this.lastRender = 0; this.times = []; this.fpsOn = false;
    this.refresh(true);
  }
  /** Re-read the stored settings (Quality, FPS counter) and apply them. */
  refresh(first = false) {
    const choice = readSetting(SETTING), changed = choice !== this.choice || first; this.choice = choice;
    if (choice !== 'auto') this.auto.setTier('high'); else if (changed) this.auto.setTier('high');
    this.fpsOn = !!readSetting(FPS); this.showFps();
    this.setTier(tierFor(choice, this.auto.tier), changed);
  }
  setTier(id, force = false) {
    if (id === this.tierId && !force) return;
    this.tierId = id; this.t = TIERS[id];
    this.st.setLook?.(this.st.lookName);       // re-applies the Look preset with the tier on top (stage.lookSettings)
  }
  /** Look settings with the tier applied (stage.setLook). */
  settings(base) { return applyTier(base, this.tierId, window.devicePixelRatio || 1); }
  dropped(tier) { this.setTier(tier); this.toast(dropMessage(tier)); }
  toast(text) {
    const el = this.toastEl ||= Object.assign(document.createElement('div'), { className: 'quality-toast' });
    el.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:40;padding:6px 12px;background:rgba(20,23,31,.88);color:#fff;border-radius:6px;pointer-events:none';
    if (window.__dsFonts?.small) el.replaceChildren(txt(text, 'body', { nowrap: true })); else el.textContent = text; document.body.appendChild(el); clearTimeout(this._tt); this._tt = setTimeout(() => el.remove(), 6000);
  }
  /** Called once per animation frame with the interval since the previous frame (ms): Auto controller + frame stats. */
  frame(dt) {
    this.n++;
    if (this.choice === 'auto') this.auto.feed(dt);
    if (this.fpsOn && dt > 0 && dt < 500) { this.times.push(dt); if (this.times.length > 120) this.times.shift(); }
  }
  /** Skip this frame's render? (fps cap) */
  skipRender(now) { if (dueFrame(now - this.lastRender, this.t.fpsCap)) { this.lastRender = now; return false; } return true; }
  every(key) { return runThisFrame(this.n, this.t[key]); }
  showFps() {
    if (!this.fpsOn) { this.fpsEl?.remove(); this.fpsEl = null; return; }
    if (!this.fpsEl) { this.fpsEl = Object.assign(document.createElement('div'), { className: 'fps-counter' }); this.fpsEl.style.cssText = 'position:fixed;right:6px;top:6px;z-index:40;padding:3px 7px;background:rgba(0,0,0,.65);color:#9f9;font:12px ui-monospace,monospace;border-radius:4px;pointer-events:none;white-space:pre'; document.body.appendChild(this.fpsEl); }
  }
  /** Debug counter text, refreshed about once a second from stage.tick. */
  updateFps(now) {
    if (!this.fpsEl || now - (this._ft || 0) < 500) return; this._ft = now;
    const a = this.times; if (!a.length) return;
    const avg = a.reduce((x, y) => x + y, 0) / a.length, p95 = AutoQuality.p95(a), r = this.st.renderer.info.render;
    this.fpsEl.textContent = `${(1000 / avg).toFixed(0)} fps  p95 ${p95.toFixed(1)} ms\n${this.choice === 'auto' ? 'Auto > ' : ''}${this.t.label}  ${r.calls} calls  ${(r.triangles / 1000).toFixed(0)}k tris`;
  }
}

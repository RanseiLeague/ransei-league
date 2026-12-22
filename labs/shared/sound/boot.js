// Sound boot for the game pages (Skirmish, single player): one shared SoundEngine at `window.sfx`, unlocked by the first user gesture, with the UI sounds bound to the page's buttons.
// Import it once from a page's main script (side-effect import of this file, shared/sound/boot.js);   Game code then calls  sfx.battle(event)  per battle event and  sfx.ui('levelUp')  etc. (all no-ops when
// the pack has no sound, before the first gesture, or when muted). The pack files come from `_out/sound/` (the dev tree written by tools/sound.py, or the browser pack through the
// service worker: builder/src/serve.ts).
import { SoundEngine } from './engine.js';
import { battleCues, battleVoices } from './cues.js';

const ROOT = new URL('../../../_out/sound/', import.meta.url).href;
async function loader(path) {
  const r = await fetch(ROOT + path, { cache: path.endsWith('.json') ? 'no-store' : 'default', optional: true });   // optional: a missing sound file (older / partial pack) is handled by the engine (silence), never an error report
  if (!r.ok) throw new Error(path + ' ' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}

export function createSfx(opts = {}) {
  const sfx = new SoundEngine({ loader, ...opts }), st = {};
  /** One BattleEvent (core/src/types.ts) -> its cues. */
  sfx.battle = (e, S, humanWon) => {
    st.recentFx = Date.now() - (sfx.fxAt || 0) < 900;   // a move effect has just played its own sound (ROM: each effect spawn plays its WazaEffect sound): the generic hit cue would double it
    for (const c of battleCues(e, st)) sfx.fire(c);
    for (const v of battleVoices(e, st)) {   // Pokemon voices: faint / attack (cues.js battleVoices); the host maps unit species -> Pokemon.dat record with sfx.speciesRecord
      const now = Date.now(); if (v.why === 'attack' && now - (st.attackVoiceAt || 0) < (st.voiceGap ?? 700)) continue;
      const u = S?.units?.find?.((x) => x.id === v.unit), rec = u && sfx.speciesRecord ? sfx.speciesRecord(u.species) : -1;
      if (rec >= 0) { if (v.why === 'attack') st.attackVoiceAt = now; sfx.cry(rec); }
    }
    if (!S) return;
    if (!st.on) sfx.battleStart(S);   // fallback: a caller that never announced the battle (the Game state object changes every step, so it is not an identity key)
    if (e.type === 'ko' || e.type === 'turnStart') {   // layering follows the fraction of Pokemon left on both sides
      let alive = 0; for (const u of S.units) if (u.hp > 0) alive++;
      sfx.setBattleFraction(st.total ? alive / st.total : 1);
    }
    if (e.type === 'battleEnd') {   // win 37 / lose 38 (queued after a 5 frame fade); the battle theme then continues with every track (design choice: the ROM stays silent until the next scene)
      sfx.bgmVictory(); sfx.playJingle(e.winner >= 0 && humanWon ? 37 : 38, { resume: true }).catch(() => {});
    }
  };
  /** The battle begins (Skirmish main.js, once per battle): its theme from the Map.dat record fades in; the unit count seeds the layering. */
  sfx.battleStart = (S) => {
    st.on = true; st.total = 0; for (const u of S.units) st.total++;
    sfx.loadBgm().then(() => sfx.playBGM(sfx.battleBgmId(S.battleConfig), { fraction: 1 })).catch(() => {});
  };
  /** The battle page is left (back to the setup / the parent page): the music fades out and nothing restarts it. */
  sfx.battleEnd = (fade = 0.4) => { st.on = false; sfx.stopBGM({ fade }); };
  /** Back on a single-player screen after a battle: the last scene's music again (the battle page is a separate frame with its own engine, boot.js header). */
  sfx.resumeScene = () => { const l = sfx.lastScene; if (l) sfx.scene(l.name, l.arg); };
  /** Scene music for the single-player screens (design choice mapping onto the ROM's ids). */
  sfx.scene = (name, arg = {}) => {
    sfx.lastScene = { name, arg };
    const go = (id, o) => sfx.loadBgm().then(() => sfx.playBGM(id, o)).catch(() => {});
    if (name === 'title' || name === 'starter' || name === 'warrior' || name === 'summary') go(43);                   // the general-use system BGM
    else if (name === 'event') go({ good: 32, bad: 33, comical: 34, nobunaga: 35, sad: 36 }[arg.mood] ?? 31);        // BGM_EVENT_* (ids 31..36)
    else if (name === 'end') sfx.playJingle(37, { resume: false }).catch(() => {});
    else if (name === 'gameover') sfx.playJingle(41, { resume: false }).catch(() => {});
    else if (name === 'evoreveal' || name === 'evolution-jingle') sfx.playJingle(39, { resume: true }).catch(() => {});
    else if (name === 'quiet') sfx.stopBGM();
    else if (name === 'dex') { /* no music of its own: whatever plays continues */ }
    else go(arg.late ? 6 : 5);                                                                                      // strategy map A / B (ROM: B once 9 of 17 kingdoms are held)
  };
  sfx.load().then(() => sfx.loadBgm()).catch(() => {});
  return sfx;
}

const NO = new Set(['none', 'off']);
const CANCEL = /^(back|cancel|close|no|skip|abandon|leave|undo|not now|x|×|✕)\b/i, MAIN = /^(start|new run|continue|fight|battle|confirm|ok|yes|enter|go|search|rest|begin|play)\b/i;
const SEL = 'button, [role=button], .btn, a[href], select, summary';
/** Delegated cursor / decide / cancel sounds for every DOM button of the page (cell buttons of the DS UI included). `data-sfx` = 'none' | 'main' | 'cancel' | 'decide' overrides. */
export function bindUi(sfx, root = document) {
  let last = null, lastT = 0;
  root.addEventListener('pointerover', (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    const b = e.target.closest?.(SEL); if (!b || b === last || b.disabled || NO.has(b.dataset?.sfx)) return;
    last = b; const now = Date.now(); if (now - lastT < 40) return; lastT = now; sfx.ui('cursor');
  }, { passive: true, capture: true });
  root.addEventListener('pointerout', (e) => { if (!e.relatedTarget || !last?.contains?.(e.relatedTarget)) last = null; }, { passive: true, capture: true });
  root.addEventListener('click', (e) => {
    const b = e.target.closest?.(SEL); if (!b || b.disabled || b.closest?.('[data-nosfx]')) return;
    const o = b.dataset?.sfx; if (NO.has(o)) return;
    const label = (b.getAttribute('aria-label') || b.textContent || '').trim();
    sfx.ui(o === 'cancel' || (!o && CANCEL.test(label)) ? 'cancel' : o === 'main' || (!o && (MAIN.test(label) || b.classList.contains('go') || b.classList.contains('hero'))) ? 'main' : 'decide');
  }, { passive: true, capture: true });
}

/** Unlock the audio output on the first user gesture (and again after an interruption), pause with the tab. */
export function armGestures(sfx, target = document) {
  const h = () => { if (!sfx.running) sfx.unlock(); };
  // a page opened after a gesture elsewhere (the battle iframe of the run mode: the click happened in the PARENT page) may already be allowed to play: try at once, the gestures below still cover the rest
  try { if (navigator.userActivation?.hasBeenActive) sfx.unlock(); } catch { /* ignore */ }
  for (const t of ['pointerdown', 'keydown', 'touchend', 'click']) target.addEventListener(t, h, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => sfx.setHidden(document.hidden));
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.sfx) {
  window.sfx = createSfx();
  armGestures(window.sfx); bindUi(window.sfx);
  // other frames / tabs of the same origin change the volume / mute: pick it up (the SP page and its battle iframe each own an engine, they share the settings key only)
  window.addEventListener('storage', (e) => { if (e.key === window.sfx.storageKey || e.key === null) window.sfx.reloadSettings(); });
  window.__soundStatus = () => window.sfx.status();
}
export const sfx = typeof window !== 'undefined' ? window.sfx : null;

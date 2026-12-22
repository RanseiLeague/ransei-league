// CLEARED CARD (user decision Q6, 2026-11-29): after a Gym boss (or the League) a card shows "Gym n cleared", the badge row with the new badge STAMPED in with a short pop, the rewards and a Continue
// button, with a short sting (sound event GYM_CLEARED, labs/shared/sound/cues.js). Neutral UI labels only: no new ROM text, no dialogue. Reduce motion: the card appears without the stamp animation (the badge simply appears); the sting is
// sound, so it follows the sound settings, not the motion setting. Skippable: Enter / Esc / Space press Continue.
// `clearedModel` is PURE (Node tests); `mountClearedCard` builds the DOM through `deps` so the lab (kit.js) and the real game (its own ROM-font helpers) can share it.

/** The card's content. gymNo = 1..8 for a Gym, league = true after the Champion. rewards = display strings already formatted by the caller ('Gold 2 000'). */
export function clearedModel({ gymNo = 1, gyms = 8, league = false, rewards = [], reduceMotion = false } = {}) {
  const slots = league ? gyms + 1 : gyms, newSlot = league ? gyms : Math.max(0, Math.min(gyms - 1, gymNo - 1));
  return { title: league ? 'League cleared' : `Gym ${gymNo} cleared`, sub: league ? 'Run complete' : 'Badge earned', slots, earned: newSlot + 1, newSlot, rewards: [...rewards], stamp: !reduceMotion, sting: 'GYM_CLEARED', continueLabel: 'Continue' };
}

/** Stamp keyframes: a pop from large and transparent to its place, with a small overshoot. Never used when the model says stamp: false. */
export const STAMP_FRAMES = [{ transform: 'scale(2.6) rotate(-14deg)', opacity: 0 }, { transform: 'scale(.92) rotate(2deg)', opacity: 1, offset: .62 }, { transform: 'scale(1.08) rotate(0deg)', opacity: 1, offset: .82 }, { transform: 'scale(1) rotate(0deg)', opacity: 1 }];
export const STAMP_MS = 520;

/**
 * Mounts the card over `host` (position: relative) and returns { el, close }. deps:
 *   h(tag, cls, ...kids)  element helper; text(str, opts) -> element (the ROM-font text); slot(i, filled, isNew) -> element (the badge for slot i; a dark one when not filled);
 *   button(label, onClick) -> element (the DS Continue button); art?() -> element shown big above the title (the Gym's castle); sfx? = window.sfx (sfx.ui('gymCleared')); onDone() after Continue.
 * opts: { auto: ms } closes itself after that many ms (auto-play).
 */
export function mountClearedCard(host, model, deps, opts = {}) {
  const { h, text, slot, button, art, sfx, onDone } = deps; let closed = false, timer = 0;
  const el = h('div', 'clearedcard'); el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', model.title);
  el.style.cssText = 'position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:radial-gradient(#0a1030e8,#0a1030cc)';
  if (art) el.append(art());
  el.append(text(model.title, { k: 3, big: true }), text(model.sub, { k: 2, fill: '#ffd86a' }));
  const row = h('div', 'ccrow'); row.style.cssText = 'display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap';
  let stampEl = null;
  for (let i = 0; i < model.slots; i++) { const e = slot(i, i < model.earned, i === model.newSlot); if (i === model.newSlot) stampEl = e; row.append(e); }
  el.append(row);
  if (model.rewards.length) { const r = h('div', 'ccrew'); r.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;justify-content:center'; model.rewards.forEach(x => r.append(text(x, { k: 2 }))); el.append(r); }
  const btn = button(model.continueLabel, () => close()); el.append(btn);
  const onKey = e => { if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); close(); } };
  function close() { if (closed) return; closed = true; clearTimeout(timer); (host.ownerDocument || document).removeEventListener('keydown', onKey, true); el.remove(); onDone?.(); }
  (host.ownerDocument || document).addEventListener('keydown', onKey, true);
  host.append(el);
  if (model.stamp && stampEl?.animate) { stampEl.style.transformOrigin = '50% 50%'; stampEl.animate(STAMP_FRAMES, { duration: STAMP_MS, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }); }   // reduce motion: no animation, the badge is simply there
  try { sfx?.ui?.(model.sting === 'GYM_CLEARED' ? 'gymCleared' : model.sting); } catch { /* silent */ }
  if (opts.auto) timer = setTimeout(close, opts.auto);
  btn.focus?.();
  return { el, close };
}

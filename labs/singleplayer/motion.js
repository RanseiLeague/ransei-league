// MOTION (DOM side of anim.js; design choice, not ROM). One place that reads the Reduce screen motion setting (labs/shared/settingsdef.js reduceMotion(), read only) and does the crossfade between the world / area screens.
import { reduceMotion } from '../shared/settingsdef.js';
import { FADE_MS, CURTAIN_COLOR, CURTAIN_FROM } from './anim.js';
/** True when screen motion is reduced (the stored choice, 'auto' = the device's prefers-reduced-motion). Never throws. */
export const reduced = () => { try { return reduceMotion(); } catch { return false; } };
/** Crossfade in a newly shown screen when the previous one asked for it (`S.crossfade`, set by the code that leaves the old screen); reduce motion = a plain cut. */
export function crossfadeIn(S, root) {
  const mode = S.crossfade; if (!mode) return; S.crossfade = false;
  if (reduced() || !root?.animate) return;
  if (mode === 'dark') return fadeFromDark(root);
  root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
}
/** Fade in from the dark the zoom ended on (world -> area). The old screen is gone and the new one's backdrop is bright, so fading the new root in from opacity 0 showed that bare backdrop (and no UI) for a few frames: a flash.
 *  A full-cover dark curtain (colour = the zoomed world's #0b1026, opacity CURTAIN_FROM at the swap) fades out over the new screen instead. Design choice, not ROM. */
function fadeFromDark(root) {
  const c = document.createElement('div'); c.style.cssText = `position:fixed;inset:0;z-index:2147483000;pointer-events:none;background:${CURTAIN_COLOR}`; c.setAttribute('aria-hidden', 'true'); document.body.append(c);
  const a = c.animate([{ opacity: CURTAIN_FROM }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' }), end = () => c.remove(); a.onfinish = end; a.oncancel = end;
}

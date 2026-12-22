// UI PROFILE (design choice, not ROM). ONE switch decides whether the game uses its desktop presentation or its touch presentation.
//   desktop (default for mouse / large screens): everything exactly as before; the profile code adds nothing (no class, no CSS variable changed).
//   mobile   (touch + small screen, or forced): `html.ui-mobile`, `window.UI.mobile === true`; each screen may opt into a touch variant with `UI.mobile` / the CSS class. Faithful DS look is kept: only layout,
//            spacing, hit areas and whole-number sizes change, never art.
// Detection order: ?ui=mobile | ?ui=desktop (remembered in localStorage `ui.profile` so it survives navigation; ?ui=auto forgets it) > the stored debug choice (Settings > Debug > UI profile) > touch device
// with a short screen side of at most MOBILE_MAX_SHORT CSS px (phones; an iPad is a desktop-sized window with touch: --hit from fitscale.js already covers it).
// Pure part (Node-tested in uiprofile.test.mjs): pickProfile. Browser glue at the bottom; import this module as early as possible (fitscale.js does).
export const MOBILE_MAX_SHORT = 700;
/** The numbers the mobile profile changes. MIN_H: smallest layout height (CSS px) the phone layout viewport may have (same as fitscale.MIN_H = 600 today: 540 / 480 gave larger text but the starter and wild screens then overflow, and the Skirmish iframe cannot have its own scale, so it stays; user 2026-11-29: only battle menus for now, run screens are being redesigned); TARGET: minimum comfortable tap target in SCREEN CSS px (Apple HIG 44; Material 48); GAP: minimum space between neighbouring targets in screen px. */
export const MOBILE = { MIN_H: 600, TARGET: 48, GAP: 8 };
/** { profile: 'mobile' | 'desktop', forced } from the page's query string, the stored choice and the device. */
export function pickProfile({ search = '', stored = null, coarse = false, short = 1e9 } = {}) {
  const q = /[?&]ui=(mobile|desktop|auto)(?:&|$)/.exec(search)?.[1];
  if (q === 'mobile' || q === 'desktop') return { profile: q, forced: true };
  const s = q === 'auto' ? null : stored;
  if (s === 'mobile' || s === 'desktop') return { profile: s, forced: true };
  return { profile: coarse && short <= MOBILE_MAX_SHORT ? 'mobile' : 'desktop', forced: false };
}
export const STORE_KEY = 'ui.profile';

export const UI = { profile: 'desktop', mobile: false, forced: false };
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
  const coarse = matchMedia('(pointer:coarse)').matches || (navigator.maxTouchPoints > 0 && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent));
  const short = Math.min(screen.width, screen.height) || 1e9;
  const p = pickProfile({ search: location.search, stored: ls.get(STORE_KEY), coarse, short });
  const q = /[?&]ui=(mobile|desktop|auto)(?:&|$)/.exec(location.search)?.[1];
  if (q === 'auto') ls.set(STORE_KEY, null); else if (q) ls.set(STORE_KEY, q);
  Object.assign(UI, p, { mobile: p.profile === 'mobile' });
  document.documentElement.classList.toggle('ui-mobile', UI.mobile);
  window.UI = UI;
}

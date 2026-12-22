// EVOLUTION REVEAL (levels rules): after the player confirmed, the old Pokémon transforms into the new one and '<mon> evolved into <new>!' follows.
// The animation is the shared module labs/evolab/reveal.js (the Evolution Reveal Lab plays the very same code). Default variant V1 (mainline-style silhouette pulses);
// the player's choice (Settings 'Evolution animation') is not wired yet: localStorage key conquest.sp.evoVariant is honoured if set.
import { el, t, show, once, unitName } from './main.js';
import { next, header, bigImg, preload } from './flow.js';
import { lk } from './levels.js';
import { playEvolutionReveal as play, VARIANTS, DEFAULT_VARIANT } from '../evolab/reveal.js';
const variant = () => { try { const v = localStorage.getItem('conquest.sp.evoVariant'); return v in VARIANTS ? v : DEFAULT_VARIANT; } catch { return DEFAULT_VARIANT; } };
/** Animate the transform inside `host` (a tile-sized box). Kept for callers; resolves when finished, leaving `toSprite` in the host. */
export const playEvolutionReveal = (host, { fromSprite, toSprite }) => play(host, { fromSprite, toSprite, variant: variant() });
export default async function evoreveal(S) {
  const { D } = S, r = S.evoReveal, K = lk(); if (!r) return next();
  const nu = S.run.army.find(x => x.uid === r.uid), who = nu?.nickname ? nu.nickname : D.species[r.from].name;   // NICKNAMES: the nickname survives evolution; an un-nicknamed unit shows its species
  await preload([r.from, r.to]);
  const size = 64 * S.k, host = el('div'); host.style.cssText = `width:${size}px;height:${size}px;margin:${Math.round(size * .3)}px`;
  const [a, b] = await Promise.all([bigImg(r.from, size), bigImg(r.to, size)]);
  const msg = el('div', 'win', t(`${who} is evolving!`, { role: 'title' })), cont = el('button', 'go', 'Continue  >'); cont.hidden = true;
  cont.onclick = once(() => { S.evoReveal = null; next(); });
  host.append(a); show(header('Evolution'), msg, el('div', 'win', host), cont);
  window.__evoSound = (stage) => { const sp = stage === 'start' ? r.from : stage === 'done' ? r.to : null; if (sp != null) window.sfx?.cry(D.species[sp]); };   // voices: the old species as it starts, the new one at the end (ROM evolution calls PlayVoice:)
  await playEvolutionReveal(host, { fromSprite: a, toSprite: b });   // B / Escape is not bound here: the reveal cannot be cancelled
  msg.replaceChildren(t(`${who} evolved into ${D.species[r.to].name}!`, { role: 'title' })); cont.hidden = false;
}

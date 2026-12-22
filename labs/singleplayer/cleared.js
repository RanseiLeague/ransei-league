// CLEARED CARD, real game side: mounts clearedcard.js over the current screen on an OPAQUE dim layer (QA F6: the screen below, e.g. a deferred Evolution, must not show through) after a Gym boss or the Champion, with the badge row (the new badge stamped), the Gold total, the sting and Continue.
// Neutral labels only (clearedModel); reduce motion = no stamp; skippable with Enter / Esc / Space (the card's own keys) or the Continue button.
import { el, t } from './main.js';
import { clearedModel, mountClearedCard } from './clearedcard.js';
import { reduced } from './motion.js';
import { leaderOf, badgeOf } from './mapui.js';
import { dsHeroButton, buttonWidth, heroButtonWidth } from '../shared/dsui/domButton.js';
import { txtHeroButton } from '../shared/text.js';

/** c = { gymNo } | { league: true } (worldgate.clearedDue). onDone runs after Continue. */
export function showCleared(S0, c, onDone) {
  const run = S0.run, host = el('div'); host.style.cssText = 'position:fixed;inset:0;z-index:50;background:#0a1030'; document.body.append(host);
  const slotPx = innerWidth < 1400 || innerHeight < 800 ? 40 : 80, stage = c.league ? 12 : c.gymNo - 1;
  const model = clearedModel({ gymNo: c.gymNo, league: !!c.league, rewards: ['Gold ' + run.money], reduceMotion: reduced() });
  mountClearedCard(host, model, {
    h: (tag, cls, ...kids) => el(tag, cls, ...kids), text: (s, o = {}) => t(s, { role: o.big ? 'title' : 'body', ...(o.fill ? { fill: o.fill } : {}) }),
    art: () => { const im = el('img'); im.alt = ''; im.src = `${S0.DATA}castles/${String(S0.core.placeOfStage(run, stage)).padStart(2, '0')}.png`; im.style.cssText = 'image-rendering:pixelated;display:block'; im.onload = () => { const f = innerHeight < 660 ? 2 : 3; im.style.width = im.naturalWidth * f + 'px'; im.style.height = im.naturalHeight * f + 'px'; }; return im; },
    slot: (i, filled) => { const d = el('div'); d.style.cssText = `width:${slotPx}px;height:${slotPx}px;display:flex;align-items:center;justify-content:center`; if (filled) d.append(badgeOf(i < 8 ? i : 12, slotPx / 40)); else d.style.cssText += ';background:#10183c;border:2px solid #4a62b8;border-radius:50%;box-sizing:border-box'; return d; },
    button: (label, fn) => txtHeroButton(label, fn, { frameK: 2, w: Math.max(70, heroButtonWidth(label, 40)) }), sfx: window.sfx,
    onDone: () => { host.remove(); onDone(); },
  });
}

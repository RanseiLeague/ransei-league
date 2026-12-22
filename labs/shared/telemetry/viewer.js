// Telemetry UI: the first-launch question and the 'View what will be sent' window body. ROM font and the existing DS window pieces only.
// Pure of the page: every DS piece is injected (dsChoice from debugmode.js, el / ink / dsButton / buttonWidth from the single-player UI), so tests drive it with fakes.
import { viewLines } from './event.js';

export const PROMPT_TEXT = 'Help balance the game? After each run the game can send a small report: difficulty, how each battle went, and your team\'s levels and types, and which moves were used and how much damage they did. No names, no save, no ID tied to you. You can look at it first. Change this any time in Settings.';
export const PROMPT_OPTIONS = [
  { id: 'no', label: 'No', text: 'No thanks. Nothing is ever sent. This is the default.' },
  { id: 'yes', label: 'Yes', text: 'Yes, send reports. One small report at the end of each run.' },
];
export const EXAMPLE_BUTTON = { label: 'Example' };   // beside the choices, never one of them: opens the made-up sample, then the same question again (design choice, not ROM)
const WHAT = {
  pending: 'An unfinished run is waiting. This is sent once the next time the game starts, then deleted.',
  last: 'The report of the run that just ended. It is sent when a run ends, exactly like this.',
  sample: 'No run has ended yet. This is a made-up example. Real reports look the same.',
};

/** The first-launch question. No is preselected; Back / Esc count as No. Only Yes / No are choices; the 'Example' button beside them opens the viewer, then asks again with the same highlight. Always marks the question as answered. Returns 'yes' | 'no'. */
export async function askOptIn({ tele, dsChoice, showExample }) {
  let pick = null, cur = 'no';
  for (let guard = 0; guard < 10; guard++) {
    pick = await dsChoice(PROMPT_TEXT, PROMPT_OPTIONS, cur, EXAMPLE_BUTTON);
    if (!pick?.side) break;
    cur = pick.cur;   // the selection is unchanged when the question comes back
    try { await showExample(); } catch { /* the viewer failing must not block the question */ }
  }
  const yes = pick === 'yes';
  tele.setEnabled(yes); tele.markAsked();
  return yes ? 'yes' : 'no';
}

/** The same event in plain words, one line per battle (numbers only: a move is shown as 'move 12'). Nothing here is added to the report; it only explains the exact text below it. */
export function plainLines(e) {
  const out = [];
  if (e.v === 2) { const km = e.km || []; out.push(km.length ? `Moves known at the end: ${km.map((u, i) => `unit ${i + 1}: ${u.join(', ')}`).join('; ')}.` : 'Moves known at the end: none listed.'); }
  (e.battles || []).forEach((b, i) => {
    const mv = (b.mv || []).map(([id, u, h, d]) => `move ${id}: used ${u}, hit ${h}, damage ${d}`).join('; ');
    out.push(`Battle ${i + 1}: ${b.k} ${b.s}, ${b.r === 'win' ? 'won' : 'lost'} in ${b.t} turns, ${b.n} units${e.v === 2 ? (mv ? '. ' + mv + '.' : '. No move used.') : '.'}`);
  });
  return out;
}
const wrap = (lines, w = 40) => lines.flatMap(l => l.match(new RegExp(`.{1,${w}}(\\s|$)|\\S+`, 'g')) ?? [l]).map(l => l.trimEnd());

/** Body of the 'View what will be sent' window (openPanel body): a one-line explanation and the exact posted text, one ROM-font line per battle, in a scroll box. */
export function viewerBody({ tele, el, ink, k }) {
  const { event, kind } = tele.preview();
  const box = el('div', 'stack setbody'); box.style.cssText = 'max-height:min(60vh,420px);overflow:auto;align-items:flex-start;width:min(720px,calc(100vw - 72px));box-sizing:border-box';
  const lines = viewLines(event), plain = wrap(plainLines(event));
  box.append(ink('In plain words (moves are numbers; used = times used, hit = uses that hit, damage = total dealt)', { role: 'body', fill: '#9ab', maxLines: Infinity }), ...plain.map(l => ink(l, { role: 'body', fill: '#cfe', maxLines: Infinity })),
    ink('Exactly what is sent', { role: 'body', fill: '#9ab' }), ...lines.flatMap(l => l.match(/.{1,40}/g) ?? [l]).map(l => ink(l, { role: 'body', fill: '#cfe', maxLines: Infinity })));
  return el('div', 'stack', ink(tele.enabled() ? 'Reports are On.' : 'Reports are Off: nothing is sent.', { role: 'body' }), ink(WHAT[kind], { role: 'body', fill: '#9ab' }), box,
    ink('That is all of it: no names, no save, no ID tied to you.', { role: 'body', fill: '#9ab' }));
}

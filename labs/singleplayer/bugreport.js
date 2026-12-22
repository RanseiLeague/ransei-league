// "Report a bug" panel (public test 0.1; docs/LAUNCH_PLAN.md 2.6, BACKLOG L11). Gathers the facts, hands them to labs/shared/bugreport.js (pure: scrubs, builds the prefilled GitHub issue URL),
// copies the long report to the clipboard and opens the issue form. Players without a GitHub account: Copy report and the e-mail address. No screenshots, no ROM text (see bugreport.js).
// All text is ROM-font text of a role (docs/TEXT_STANDARD.md): title, body, button.
import { S, el } from './main.js';
import { txt, txtButton } from '../shared/text.js';
import { openPanel } from './mapui.js';
import { debugOn } from '../shared/debugmode.js';
import { issueUrl, mailtoUrl, buildReport, browserOf, recentActions, CONTACT_EMAIL } from '../shared/bugreport.js';

const SAVE_KEY = 'conquest.sp.save.v1';

/** Build number and pack version of this site (the same sources as telemetry.js loadMeta: version.json on the packaged site, the pack manifest on a dev checkout). */
async function siteMeta() {
  const get = async u => { try { const r = await fetch(u, { cache: 'no-store', optional: true }); return r.ok ? await r.json() : null; } catch { return null; } };
  const root = new URL('../../', location.href).href, v = await get(root + 'version.json'), m = v ? null : await get(root + '_out/manifest.json');   // on the packaged site version.json exists, so _out/manifest.json (dev checkout only) is never requested
  return { packaged: !!v, release: typeof v?.release === 'string' ? v.release : 'dev', stamp: v?.version ?? 'dev checkout', pack: Number.isInteger(m?.packVersion) ? m.packVersion : Number.isInteger(v?.pack) ? v.pack : null };
}
const saveVersion = () => { try { const o = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); return Number.isInteger(o?.v) ? o.v : null; } catch { return null; } };
/** Recent console / load errors from the debug log ring (debuglog.js keeps it always; only the Copy button is debug-only). FAIL and error lines, newest last. */
const recentErrors = () => { try { return (window.__debuglog?.buf ?? []).filter(l => /^\S+ (FAIL|error|HTTP|FETCHFAIL)\b/.test(l)).slice(-12); } catch { return []; } };

/** The facts of this moment (async: version.json). Exported for tests. */
export async function gatherFacts() {
  const meta = await siteMeta(), run = S.run, n = S.core?.currentNode && run ? (() => { try { return S.core.currentNode(run)?.kind; } catch { return undefined; } })() : undefined;
  return {
    time: new Date().toISOString(), ...meta, saveVersion: saveVersion(), browser: browserOf(navigator.userAgent, `${innerWidth}x${innerHeight}`), mode: debugOn() ? 'debug mode on' : '',
    seed: run?.seed, run: run ? { difficulty: run.difficulty ?? 'normal', stage: run.stage, node: n } : null, actions: recentActions(), errors: recentErrors(), extraLog: (window.__debuglog?.buf ?? []).slice(-120),
  };
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
  const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0'; document.body.appendChild(ta);
  let ok = false; try { ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange(0, text.length); ok = !!document.execCommand('copy'); } catch { /* ignore */ } ta.remove(); return ok;
}

/** Open the panel. ctx: { k } (frame scale). */
export function openBugReport(ctx) {
  const k = ctx.k, status = el('div', 'stack');
  const say = (s, fill) => status.replaceChildren(txt(s, 'body', { fill: fill ?? '#ffd24a', align: 'left' }));
  let facts = null;
  const load = async () => (facts ??= await gatherFacts());
  const longText = async () => buildReport(await load()).long;
  const open = async () => {
    const f = await load(), { url, trimmed } = issueUrl(f), copied = await copy(buildReport(f).long);
    window.open(url, '_blank', 'noopener');
    say(copied ? `The GitHub form opened with the short report filled in. The full log is copied: paste it into the form.${trimmed ? ' (Older actions were left out of the form.)' : ''}` : 'The GitHub form opened. Copying the full log failed: press Copy report, then paste it into the form.');
  };
  const copyBtn = async () => say((await copy(await longText())) ? 'Report copied. Paste it into a GitHub issue, Discord or an e-mail.' : 'Copying was blocked by the browser. Open the GitHub form instead.', '#ffb0a0');
  const mail = async () => { location.href = mailtoUrl(await load()); say(`Your mail app should open. Or write to ${CONTACT_EMAIL}.`); };
  const box = (...kids) => { const b = el('div', 'stack', ...kids); b.style.cssText = 'width:min(640px,calc(100vw - 72px));max-width:100%;box-sizing:border-box'; return b; };   // a definite width: the body text WRAPS inside it (as the Settings panel does)
  return openPanel({ k }, 'Report a bug', c => box(
    txt('Found a bug or something odd? This sends no data by itself: it opens a GitHub form with the version, seed, recent actions and errors filled in, and copies the full log for you to paste.', 'body', { align: 'left' }),
    txt('Please do not attach ROM files, game art or other people\'s saves. Screenshots are your own choice.', 'body', { align: 'left', fill: '#ffd86a' }),
    el('div', 'line', txtButton('Open GitHub form', open, { frameK: c.k }), txtButton('Copy report', copyBtn, { frameK: c.k }), txtButton('E-mail us', mail, { frameK: c.k })),
    txt(`No GitHub account? Copy the report and send it to ${CONTACT_EMAIL}.`, 'body', { align: 'left', fill: '#9ab' }), status));
}

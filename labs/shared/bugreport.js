// Bug report builder (public test 0.1, BACKLOG L11 level 2, docs/LAUNCH_PLAN.md 2.6). PURE: no DOM, no storage, no network. The UI (labs/singleplayer/bugreport.js) gathers the facts,
// this module scrubs them and builds (a) the short fields for the prefilled GitHub issue form, (b) the full log for the clipboard, (c) the new-issue URL (kept under MAX_URL), (d) a mailto link.
// NOTHING from the ROM goes in: only ids, numbers, screen names, error text with URLs reduced to their path and anything that looks like a ROM file name removed. No screenshots, ever.
// ISSUE_REPO is the ONE constant for the repository name (RanseiLeague/ransei-league).
export const ISSUE_ORG = 'RanseiLeague';
export const ISSUE_REPO = 'ransei-league';                 // decided by the owner; the one place to change it
export const ISSUE_URL = `https://github.com/${ISSUE_ORG}/${ISSUE_REPO}/issues/new`;
export const CONTACT_EMAIL = 'contact@ranseileague.com';
export const FORM_TEMPLATE = 'bug.yml';                    // .github/ISSUE_TEMPLATE/bug.yml: its field ids are the keys of FIELD_IDS
export const FIELD_IDS = ['version', 'environment', 'seed', 'actions', 'errors'];
export const MAX_URL = 7800;                               // GitHub refuses long URLs at about 8,000 characters; stay under with room for the encoding of the title
export const MAX_ACTIONS = 25, MAX_ERRORS = 8;

// ---- recent actions: a ring of short ids (screen names, 'battle won'...). Fed by the game (singleplayer/main.js go), never by free text from the player. ----
const ring = [];
const t0 = typeof Date !== 'undefined' ? Date.now() : 0;
export function note(action) { ring.push(`${Math.round((Date.now() - t0) / 1000)}s ${scrub(String(action), 80)}`); if (ring.length > 60) ring.shift(); }
export const recentActions = (n = MAX_ACTIONS) => ring.slice(-n);
export const _resetActions = () => { ring.length = 0; };

/** Remove what must not leave the page: query strings and origins of URLs, anything that looks like a ROM file or the ROM folder, control characters. Caps the length. */
export function scrub(s, max = 300) {
  let t = String(s ?? '')
    .replace(/https?:\/\/[^\s)'"]+/gi, u => { try { return new URL(u).pathname; } catch { return '[url]'; } })
    .replace(/[\w .()\-\/\\]*\.(nds|srl|dsi|sav|dsv)\b/gi, '[file]')
    .replace(/(^|[\s/\\])_(rom|out|ref|emu)\b[\w/\\.\-]*/gi, '$1[local path]')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ');
  if (t.length > max) t = t.slice(0, max - 1) + '…';
  return t;
}

/** "Chrome 131 on macOS" style summary, nothing more (no full user-agent string, no screen size beyond the window). */
export function browserOf(ua = '', win = '') {
  const m = (re, name) => { const r = re.exec(ua); return r ? `${name} ${r[1].split('.')[0]}` : null; };
  const b = m(/Edg\/([\d.]+)/, 'Edge') || m(/OPR\/([\d.]+)/, 'Opera') || m(/Firefox\/([\d.]+)/, 'Firefox') || m(/(?:Chrome|CriOS)\/([\d.]+)/, 'Chrome') || m(/Version\/([\d.]+).*Safari/, 'Safari') || 'unknown browser';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'unknown OS';
  return `${b} on ${os}${win ? ', window ' + win : ''}`;
}

/** Facts -> report. `facts`: { time, release, stamp, pack, packNeeded?, save, saveVersion?, browser, seed, run?: { difficulty, stage, node }, actions: [], errors: [], mode }.
 *  Returns { fields: {version, environment, seed, actions, errors}, long, title }. Every string is scrubbed here, so a caller cannot leak by accident. */
export function buildReport(f, { maxActions = MAX_ACTIONS, maxErrors = MAX_ERRORS } = {}) {
  const v = x => (x === undefined || x === null || x === '' ? 'unknown' : scrub(String(x), 80));
  const actions = (f.actions ?? []).slice(-maxActions).map(a => scrub(a, 100));
  const errors = (f.errors ?? []).slice(-maxErrors).map(e => scrub(e, 240));
  const run = f.run ? `difficulty ${v(f.run.difficulty)}, stage ${v(f.run.stage)}, node ${v(f.run.node)}` : 'no run in progress';
  const fields = {
    version: `${v(f.release)} (build ${v(f.stamp)}), pack ${v(f.pack)}, save format ${v(f.saveVersion)}`,
    environment: v(f.browser) + (f.mode ? `, ${v(f.mode)}` : ''),
    seed: f.seed === undefined || f.seed === null ? 'no run in progress' : `${v(f.seed)} (${run})`,
    actions: actions.join('\n') || 'none recorded',
    errors: errors.join('\n') || 'none recorded',
  };
  const long = ['RANSEI LEAGUE BUG REPORT', 'time: ' + v(f.time), ...Object.entries(fields).map(([k, x]) => `${k}: ${x.includes('\n') ? '\n' + x : x}`), '', ...(f.extraLog ? ['--- full log ---', ...f.extraLog.map(l => scrub(l, 400))] : [])].join('\n');
  return { fields, long, title: '' };
}

const enc = encodeURIComponent;
/** The new-issue URL for the bug form: the fields are trimmed (oldest actions first, then errors, then the long strings) until it fits `maxUrl`. Returns { url, trimmed }. */
export function issueUrl(f, { base = ISSUE_URL, template = FORM_TEMPLATE, maxUrl = MAX_URL } = {}) {
  let na = MAX_ACTIONS, ne = MAX_ERRORS, trimmed = false;
  for (;;) {
    const r = buildReport(f, { maxActions: na, maxErrors: ne });
    const url = `${base}?template=${enc(template)}&labels=${enc('bug')}&` + FIELD_IDS.map(k => `${k}=${enc(r.fields[k])}`).join('&');
    if (url.length <= maxUrl) return { url, trimmed };
    trimmed = true;
    if (na > 3) na = Math.max(3, Math.floor(na * 0.6));
    else if (ne > 1) ne = Math.max(1, Math.floor(ne * 0.6));
    else {   // last resort: cut every field's text
      const cut = Object.fromEntries(FIELD_IDS.map(k => [k, r.fields[k].slice(0, 120)]));
      return { url: `${base}?template=${enc(template)}&` + FIELD_IDS.map(k => `${k}=${enc(cut[k])}`).join('&'), trimmed: true };
    }
  }
}

/** mailto link with the SHORT report (mail clients drop long links); the full log is the clipboard's job. */
export function mailtoUrl(f, to = CONTACT_EMAIL) {
  const r = buildReport(f, { maxActions: 10, maxErrors: 3 });
  const body = ('What happened (please describe):\n\n\n--- report ---\n' + r.long).slice(0, 1200);   // cut BEFORE encoding (never mid %XX)
  return `mailto:${to}?subject=${enc('Ransei League bug report ' + scrub(f.release ?? '', 20))}&body=${enc(body)}`;
}

// Debug log: ring buffer of console / errors / failed loads + state summary. The Copy button and the error toast show ONLY while debug mode is on (shared/debugmode.js: localStorage 'conquest.debug' or ?debug=1); auto-POSTs to /__log (tools/serve.py -> _out/logs/latest.txt).
(() => {
  if (window.__debuglog) return;
  const dbg = () => { try { return q.has('debug') || localStorage.getItem('conquest.debug') === '1'; } catch { return q.has('debug'); } };
  const MAX = 500, buf = [], t0 = Date.now(), q = new URLSearchParams(location.search);
  const fmt = a => { try { return typeof a === 'string' ? a : a instanceof Error ? (a.stack || a.message) : JSON.stringify(a); } catch { return String(a); } };
  const add = (lvl, ...a) => { buf.push(`${((Date.now() - t0) / 1000).toFixed(2)} ${lvl} ${a.map(fmt).join(' ')}`.slice(0, 2000)); if (buf.length > MAX) buf.shift(); };
  for (const l of ['log', 'warn', 'error']) { const o = console[l].bind(console); console[l] = (...a) => { add(l, ...a); o(...a); }; }
  const state = () => {
    const s = { url: location.href, lab: location.pathname.split('/').slice(-2, -1)[0], ua: navigator.userAgent, size: `${innerWidth}x${innerHeight}` };
    try { s.spBattle = (sessionStorage.getItem('sp.battle') || '').slice(0, 300); } catch {}
    try { const a = window.__dsAudit?.(); if (a) s.textAudit = a.length ? a.slice(0, 20) : 'clean'; } catch (e) { s.textAudit = String(e); }
    try { const x = window.debugState?.(); if (x) s.app = x; } catch (e) { s.app = String(e); }
    return s;
  };
  const report = () => `DEBUG REPORT ${new Date().toISOString()}\n${JSON.stringify(state(), null, 1)}\n--- log (last ${buf.length}) ---\n${buf.join('\n')}\n`;
  let timer = 0, btn = null, toast = null;
  // FONT RULE: labels are drawn with the ROM small font once the lab registered it (dsFonts -> window.__dsFonts); before that (an error while the page is still loading, or a page without the ROM font) a plain text label is the documented exception (data-ds-font-ok).
  const label = (el, text) => { const f = window.__dsFonts?.small; if (!f) { el.textContent = text; el.dataset.dsFontOk = 'debug report label shown before / without the ROM font'; return; }
    delete el.dataset.dsFontOk; const c = f.draw(text, '#ffffff', '#303030'), o = document.createElement('canvas'); o.width = c.width; o.height = c.height; o.getContext('2d').drawImage(c, 0, 0); o.style.cssText = `display:block;image-rendering:pixelated;width:${c.width * 2}px;height:${c.height * 2}px`; el.replaceChildren(o); el.setAttribute('aria-label', text); };
  const post = () => { if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return; /* /__log exists only on the dev server: never POST it from the published site */ clearTimeout(timer); timer = setTimeout(() => { try { fetch('/__log', { method: 'POST', body: report() }).catch(() => {}); } catch {} }, 800); };
  const ui = () => { if (btn || !document.body || !dbg()) return; btn = document.createElement('button'); label(btn, 'Copy debug report');
    btn.style.cssText = 'position:fixed;right:6px;bottom:6px;z-index:99999;opacity:.55;padding:3px 7px;cursor:pointer;background:#10204e;border:2px solid #4a6ab8;border-radius:4px;line-height:0';
    btn.onclick = async () => { try { await navigator.clipboard.writeText(report()); label(btn, 'Copied'); } catch { console.warn('clipboard blocked', report().length); label(btn, 'Clipboard blocked'); } setTimeout(() => label(btn, 'Copy debug report'), 1500); };
    document.body.appendChild(btn); };
  // Analytics / tag scripts are not part of the game: a content blocker or privacy setting makes them fail on purpose. Logged as WARN (still visible in the report), never a FAIL, never the toast. Same list as errorbox.js ignoreUrl.
  const thirdParty = u => /google-analytics|googletagmanager|doubleclick\.net/i.test(String(u || ''));
  const fail = msg => { if (thirdParty(msg)) { add('WARN', msg); return; } add('FAIL', msg); ui(); post(); const stale = /export named|dynamically imported module|Failed to fetch dynamically/i.test(msg);
    if (!toast && document.body && dbg()) { toast = document.createElement('div'); label(toast, 'Something failed: use Copy debug report (bottom right)' + (stale ? ' - Stale cache? Hard reload (Cmd+Shift+R)' : ''));
      toast.style.cssText = 'position:fixed;right:6px;bottom:34px;z-index:99999;background:#400;padding:5px 9px;border-radius:4px;line-height:0'; document.body.appendChild(toast); setTimeout(() => { toast.remove(); toast = null; }, 6000); } };
  window.addEventListener('error', e => {
    const t = e.target;
    if (/ResizeObserver loop/.test(e.message || '')) return;   // benign browser notice (fires on window resize), not a failure
    if (t && t !== window && (t.src || t.href)) fail(`resource failed: ${t.src || t.href}`); else fail(`error: ${e.message} @ ${e.filename}:${e.lineno}`);
  }, true);
  window.addEventListener('unhandledrejection', e => fail(`unhandledrejection: ${fmt(e.reason)}`));
  const of = window.fetch.bind(window);
  window.fetch = async (...a) => { try { const r = await of(...a); if (!r.ok && !(a[1] && a[1].optional)) add('HTTP', r.status, String(a[0]?.url || a[0])); return r; } catch (e) { add('FETCHFAIL', String(a[0]?.url || a[0]), e.message); throw e; } };
  window.addEventListener('ds-fonts', () => { if (btn) label(btn, 'Copy debug report'); });
  window.addEventListener('conquest-debug', () => { if (dbg()) ui(); else { btn?.remove(); btn = null; toast?.remove(); toast = null; } });
  window.__debuglog = { report, add, fail, thirdParty, buf };
  if (dbg()) { addEventListener('DOMContentLoaded', ui); if (document.readyState !== 'loading') ui(); }
})();

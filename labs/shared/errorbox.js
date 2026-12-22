// On-screen error reporter for the player-facing pages (all hosts, incl. phones where there is no console): shows window errors, unhandled promise rejections and failed
// fetches of pack / code files in a box at the top with message, source file:line and the failing URL, plus a Copy button. Quiet for harmless things (favicon, aborted requests,
// ResizeObserver notices). Independent of debuglog.js (which stays dev-only for POSTing); title text uses the ROM font once registered (window.__dsFonts), plain monospace otherwise.
(() => {
  if (window.__errorbox) return;
  const of = window.fetch.bind(window);
  const seen = new Set(), lines = []; let box = null, body = null, head = null;
  const harmless = m => /ResizeObserver loop|^Script error\.?$|AbortError|The operation was aborted|The user aborted|Load failed$/i.test(m) && !/\.(js|json)/.test(m);
  const urlOf = a => { try { return String(a?.url || a); } catch { return ''; } };
  const ignoreUrl = u => /favicon|apple-touch-icon|\/__log|google-analytics|googletagmanager|\/\.well-known\//i.test(u);
  const fmt = r => { try { return r instanceof Error || (r && typeof r.message === 'string' && r.stack !== undefined) ? (r.name + ': ' + r.message + (r.stack ? '\n' + r.stack.split('\n').slice(0, 4).join('\n') : '')) : typeof r === 'string' ? r : JSON.stringify(r); } catch { return String(r); } };
  // Report text: ONE plain block with the build stamp, pack version, browser / device facts and the errors. Nothing personal (no ROM name, no query string, no file contents).
  // `format` is pure (tested in tools/test_errorbox.mjs); `ctx` is filled in the background (version.json, manifest, storage estimate, service worker) and may still be partial.
  const mbs = n => Math.round(n / 1048576) + ' MB';
  const format = (c, errs) => {
    const L = ['RANSEI LEAGUE ERROR REPORT', 'time: ' + c.time, 'build stamp: ' + (c.stamp || 'unknown'), 'pack version stored: ' + (c.packStored == null ? 'none or unknown' : c.packStored) + (c.packNeeded != null ? ', this code needs ' + c.packNeeded : '') + (c.packState ? ', state ' + c.packState : '') + (c.reloads ? ', update reloads ' + c.reloads : ''),
      'page: ' + (c.page || 'unknown'), 'user agent: ' + (c.userAgent || 'unknown'),
      'device: ' + ['platform ' + (c.platform || 'unknown'), c.deviceMemory ? 'memory ' + c.deviceMemory + ' GB' : '', c.hardwareConcurrency ? c.hardwareConcurrency + ' cores' : '', c.maxTouchPoints !== undefined ? 'touch ' + c.maxTouchPoints : ''].filter(Boolean).join(', '),
      'storage: ' + (c.quota ? 'free ' + mbs(c.quota - (c.usage || 0)) + ' of ' + mbs(c.quota) + ' (usage ' + mbs(c.usage || 0) + ')' : 'estimate unavailable'),
      'service worker: ' + (c.swSupported === false ? 'not supported' : (c.swControlled ? 'controls this page' : 'does not control this page') + (c.swScript ? ', script ' + c.swScript : '') + (c.swState ? ', ' + c.swState : '')),
      'display mode: ' + (c.displayMode || 'unknown') + (c.secure === false ? ', INSECURE context' : '')];
    return L.join('\n') + '\n\n' + errs.join('\n\n');
  };
  const ctx = {};

  // Shared by the error box and the version-skew screen: copy the report text (clipboard, else a selected textarea for iOS Safari), else select it in `sel` for a manual copy.
  const doCopy = async (btn, label, sel, flash) => {
    const t = text(); let ok = false;
    try { await navigator.clipboard.writeText(t); ok = true; } catch {
      const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;font-size:16px'; document.body.appendChild(ta);
      try { ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange(0, t.length); ok = !!document.execCommand('copy'); } catch {}
      ta.remove();
    }
    if (ok) flash(btn, label, 'Copied'); else { const r = document.createRange(); r.selectNodeContents(sel); const s = getSelection(); s.removeAllRanges(); s.addRange(r); flash(btn, label, 'Selected: use Copy'); }
  };
  const flashBtn = (b, label, t) => { b.textContent = t; setTimeout(() => { b.textContent = label; }, 2500); };

  // ---- code / data version skew ---------------------------------------------------------------------------------------
  // The service worker answers a pack request with 409 and X-Cq-Pack-State: code-stale (the stored pack is NEWER than this code: old cached code, update + reload once),
  // pack-old / incomplete (rebuild on the start page). A worker too old to send the header is recognised by its text 'pack vA, this site needs vB'. These are expected
  // states: they get ONE full-screen prompt, never a burst of error reports. Mirrors builder/src/skew.ts (classifyPack, reloadGuard), both unit tested.
  const GUARD_KEY = 'conquest.skewReloads', GUARD_MAX = 2, GUARD_WINDOW = 120000;
  const guard = (kv, now) => {   // 'reload' (and count it) or 'stop' when this tab already reloaded GUARD_MAX times within GUARD_WINDOW
    let a = []; try { a = JSON.parse(kv.getItem(GUARD_KEY) || '[]').filter(t => now - t < GUARD_WINDOW); } catch {}
    if (a.length >= GUARD_MAX) return { action: 'stop', count: a.length };
    a.push(now); try { kv.setItem(GUARD_KEY, JSON.stringify(a)); } catch { return { action: 'stop', count: a.length }; }
    return { action: 'reload', count: a.length };
  };
  const classify = (stored, needed, missing) => stored == null ? 'none' : stored > needed ? 'code-stale' : stored < needed ? 'pack-old' : missing ? 'incomplete' : 'ok';
  const isDev = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname || '');   // dev wording (launchers, npm run build) only here, never on the packaged site
  let skewShown = false;
  const showSkew = (info, sel) => {
    if (skewShown || !document.body) return; skewShown = true;
    const stale = info.state === 'code-stale', plain = info.state === 'load-failed';
    const wrap = document.createElement('div'); wrap.dataset.dsFontOk = 'version mismatch screen';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483001;background:#10204e;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:20px;box-sizing:border-box;font:16px/1.4 ui-monospace,Menlo,monospace;overflow:auto;text-align:center';
    const h = document.createElement('b'); h.style.fontSize = '20px'; h.textContent = stale ? 'This page is out of date' : plain ? 'The game data could not be loaded' : 'Your game data needs a rebuild';
    const p = document.createElement('div'); p.style.maxWidth = '34em';
    p.textContent = stale ? 'A newer version of the game was installed on this device than the code this page is running. Open the start page: it updates the code, then Launch works again. Your data is fine, no rebuild needed.'
      : plain ? 'The game data could not be loaded. Open the start page and rebuild it from your ROM (about a minute).'
      : 'The data stored in this browser was built by a different version of the game. Open the start page and rebuild it from your ROM (about a minute).';
    const mk = (l, f, primary) => { const b = document.createElement('button'); b.textContent = l; b.style.cssText = 'font:16px ui-monospace,Menlo,monospace;min-height:max(48px,var(--hit,0px));min-width:max(48px,var(--hit,0px));padding:10px 18px;color:#fff;border:2px solid #8fb0ff;border-radius:4px;touch-action:manipulation;background:' + (primary ? '#2a7a3a' : '#2a4a9a'); b.onclick = f; return b; };
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:max(10px,calc(var(--hit,0px) * .2));flex-wrap:wrap;justify-content:center';
    const pre = document.createElement('pre'); pre.style.cssText = 'margin:0;max-width:100%;text-align:left;white-space:pre-wrap;word-break:break-all;font-size:12px;-webkit-user-select:text;user-select:text;background:#0a1536;padding:8px;border-radius:4px'; pre.textContent = text();
    const copy = mk('Copy report', () => doCopy(copy, 'Copy report', pre, flashBtn));
    row.append(mk(stale ? 'Open the start page and update' : 'Open the start page', () => { location.href = (base0 || '') + 'start.html' + (stale ? '?update=1' : ''); }, true), mk('Try again', () => { try { sessionStorage.removeItem(GUARD_KEY); } catch {} location.reload(); }), copy);
    wrap.append(h, p, row, pre); document.body.appendChild(wrap);
  };
  const onSkew = async info => {   // info: { state, stored, needed }
    Object.assign(ctx, { packStored: info.stored, packNeeded: info.needed, packState: info.state });
    skewSeen = true;
    const go = async () => {
      if (info.state === 'code-stale') {
        let g; try { g = guard(sessionStorage, Date.now()); } catch { g = { action: 'stop', count: 0 }; }
        ctx.reloads = g.count;
        if (g.action === 'reload') {
          try { const sw = navigator.serviceWorker, r = sw && await sw.getRegistration(); if (r) { await r.update(); const w = r.installing || r.waiting; if (w && w.state !== 'activated') await new Promise(res => { w.addEventListener('statechange', () => { if (w.state === 'activated' || w.state === 'redundant') res(); }); setTimeout(res, 4000); }); } } catch {}
          location.reload(); return;
        }
      }
      showSkew(info);
    };
    if (document.body) go(); else addEventListener('DOMContentLoaded', go);
  };
  let skewSeen = false;
  // For the data loaders of the game pages (singleplayer, skirmish, Dex): call from their catch. On the packaged site it shows the update / rebuild prompt (skew already
  // handled by the fetch wrapper counts) and returns true: the caller must NOT print its own text. On localhost it returns false: the caller keeps its dev wording.
  const loadFailed = async e => {
    if (isDev) return false;
    if (!skewSeen) {   // (a 409 the fetch wrapper saw has already set skewSeen and started onSkew)
      lines.push('data load failed: ' + fmt(e)); onSkew({ state: 'load-failed', stored: ctx.packStored ?? null, needed: null }); }
    return true;
  };
  const skewOf = async r => {   // the skew state of a 409 pack response, or null for any other failure
    if (r.status !== 409) return null;
    const h = r.headers && r.headers.get && r.headers.get('X-Cq-Pack-State');
    if (h) { const n = (r.headers.get('X-Cq-Pack') || '').match(/stored=(\d+);needed=(\d+)/); return { state: h, stored: n ? +n[1] : null, needed: n ? +n[2] : null }; }
    let b = ''; try { b = await r.clone().text(); } catch {}
    const m = b.match(/pack v(\d+), this site needs v(\d+)/);
    if (m) return { state: classify(+m[1], +m[2], 0), stored: +m[1], needed: +m[2] };
    return /rebuild needed|update needed/.test(b) ? { state: 'incomplete', stored: null, needed: null } : null;
  };
  const base0 = (() => { try { return document.currentScript && document.currentScript.src ? new URL('../../', document.currentScript.src).href : ''; } catch { return ''; } })();   // read now: currentScript is null after the first await
  const collect = async () => {
    const n = navigator; Object.assign(ctx, { userAgent: n.userAgent, platform: (n.userAgentData && n.userAgentData.platform) || n.platform, deviceMemory: n.deviceMemory, hardwareConcurrency: n.hardwareConcurrency, maxTouchPoints: n.maxTouchPoints, secure: window.isSecureContext, swSupported: !!n.serviceWorker });
    try { const m = window.matchMedia; ctx.displayMode = n.standalone === true || (m && m('(display-mode: standalone)').matches) ? 'standalone (home screen app)' : 'browser tab'; } catch {}
    try { ctx.page = location.origin + location.pathname; } catch {}
    try { const sw = n.serviceWorker; if (sw) { ctx.swControlled = !!sw.controller; const w = sw.controller || (sw.getRegistration && (await sw.getRegistration() || {}).active); if (w) { ctx.swScript = String(w.scriptURL || '').replace(/[?#].*$/, ''); ctx.swState = w.state; } } } catch {}
    try { const e = await n.storage.estimate(); ctx.quota = e.quota; ctx.usage = e.usage; } catch {}
    const base = base0;
    if (base) {
      let packaged = false;
      try { const r = await of(base + 'version.json', { cache: 'no-store' }); if (r.ok && r.status === 200) { ctx.stamp = (await r.json()).version; packaged = true; } } catch {}
      // _out/manifest.json only exists on a dev checkout; the packaged site (version.json present) does not serve it, so do not request it there (a 404 in the console).
      if (!packaged) try { const r = await of(base + '_out/manifest.json'); if (r.ok && r.status === 200) ctx.packStored = (await r.json()).packVersion; } catch {}
    }
  };
  const text = () => format(Object.assign({ time: new Date().toISOString() }, ctx), lines);
  const build = () => {
    if (box || !document.body) return;
    box = document.createElement('div'); box.dataset.dsFontOk = 'error reporter: shown when the page itself may have failed to load';
    box.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:2147483000;max-height:55vh;overflow:auto;background:#10204e;color:#fff;border-bottom:3px solid #c04040;padding:8px 10px;font:12px/1.35 ui-monospace,Menlo,monospace;-webkit-user-select:text;user-select:text;box-sizing:border-box';
    head = document.createElement('div'); head.style.cssText = 'display:flex;flex-wrap:wrap;gap:max(8px,calc(var(--hit,0px) * .2));align-items:center;margin-bottom:6px';
    const title = document.createElement('b'); title.textContent = 'Something failed. Tap Copy report and send it.'; title.dataset.dsFontOk = 'error reporter title'; title.style.flex = '1';
    const mk = (l, f) => { const b = document.createElement('button'); b.textContent = l; b.dataset.dsFontOk = 'error reporter button'; b.style.cssText = 'font:14px ui-monospace,Menlo,monospace;min-height:max(44px,var(--hit,0px));min-width:max(44px,var(--hit,0px));padding:8px 14px;background:#2a4a9a;color:#fff;border:2px solid #8fb0ff;border-radius:4px;touch-action:manipulation'; b.onclick = f; return b; };
    const flash = (b, label, t) => { b.textContent = t; setTimeout(() => { b.textContent = label; }, 2500); };
    const copy = mk('Copy report', () => doCopy(copy, 'Copy report', body, flash));
    const share = navigator.share ? mk('Share', async () => { try { await navigator.share({ title: 'Ransei League error report', text: text() }); } catch (e) { if (e && e.name !== 'AbortError') flash(share, 'Share', 'Could not share'); } }) : null;
    head.append(title, copy, ...(share ? [share] : []), mk('Close', () => { box.remove(); box = null; seen.clear(); lines.length = 0; }));
    body = document.createElement('pre'); body.style.cssText = 'margin:0;white-space:pre-wrap;word-break:break-all'; box.append(head, body); document.body.appendChild(box);
    const f = window.__dsFonts && window.__dsFonts.small;
    if (f) { try { const c = f.draw('Something failed. Tap Copy report and send it.', '#ffffff', '#303030'), o = document.createElement('canvas'); o.width = c.width; o.height = c.height; o.getContext('2d').drawImage(c, 0, 0); o.style.cssText = 'display:block;image-rendering:pixelated;width:' + c.width * 2 + 'px;height:' + c.height * 2 + 'px'; title.textContent = ''; delete title.dataset.dsFontOk; title.append(o); } catch {} }
  };
  const report = msg => {
    if (!msg || harmless(msg)) return; const key = msg.slice(0, 200); if (seen.has(key)) return; seen.add(key); if (lines.length < 12) lines.push(msg);
    const go = () => { build(); if (body) body.textContent = lines.join('\n\n'); }; if (document.body) go(); else addEventListener('DOMContentLoaded', go);
  };
  addEventListener('error', e => {
    const t = e.target;
    if (t && t !== window && (t.src || t.href)) { const u = t.src || t.href; if (!ignoreUrl(u)) report('resource failed to load: ' + u); return; }
    report('error: ' + e.message + '\n  at ' + (e.filename || '?') + ':' + (e.lineno || 0) + ':' + (e.colno || 0) + (e.error && e.error.stack ? '\n' + String(e.error.stack).split('\n').slice(0, 4).join('\n') : ''));
  }, true);
  addEventListener('unhandledrejection', e => { const m = fmt(e.reason); if (/AbortError/.test(m) || (skewSeen && /HTTP 409/.test(m))) return; report('unhandled rejection: ' + m); });
  window.fetch = async (...a) => {
    const u = urlOf(a[0]), optional = !!(a[1] && a[1].optional);   // init.optional: the caller handles a missing file itself (404 / network error is not reported)
    try {
      const r = await of(...a);
      if (r.status === 409) { const k = await skewOf(r); if (k) { onSkew(k); return r; } }   // expected: one prompt, no error report
      if (!r.ok && !optional && !ignoreUrl(u)) { let b = ''; try { b = (await r.clone().text()).slice(0, 160); } catch {} report('fetch failed: HTTP ' + r.status + '\n  url: ' + u + (b && !/^\s*</.test(b) ? '\n  ' + b : '')); }
      return r;
    } catch (e) { if (!(e && e.name === 'AbortError') && !optional && !ignoreUrl(u)) report('fetch failed: ' + (e && e.message || e) + '\n  url: ' + u); throw e; }
  };
  collect();
  window.__errorbox = { report, text, format, ctx, guard, classify, skewOf, onSkew, loadFailed };
  if (typeof module !== 'undefined' && module.exports) module.exports = { format, guard, classify };
})();

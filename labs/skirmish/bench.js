// Battle Benchmark: `await __bench(opts)` or the page's button. Hosts labs/skirmish/index.html in a frame of a given CSS size, starts a heavy battle (largest map, 6 v 6, particle
// effects, cell layers + weather fields, orbiting camera) and records frames per configuration (window size x pixel ratio x Quality tier).
// Numbers per run: frame interval p50 / p95 / max and FPS of the RENDERED frames (the Stage's own loop, rAF-aligned), render CPU ms per frame (the JS time of Look.render: draw submission, not
// GPU time; with gpuSync on, gl.finish() is timed too, which shows GPU-bound runs but lowers FPS a little), draw calls and triangles of the whole frame (all passes), canvas / HUD canvas sizes,
// three.js texture / geometry counts and an estimate of texture + render target memory. The pixel ratio is emulated by overriding devicePixelRatio of the frame (the GPU work is real).
const $ = id => document.getElementById(id), sleep = ms => new Promise(r => setTimeout(r, ms));
$('dev').textContent = (window.devicePixelRatio || 1).toFixed(2);
const pct = (a, p) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.max(0, Math.ceil(b.length * p) - 1))]; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const r1 = x => Math.round(x * 10) / 10;

/** Frame with the battle; resolves with { win, lab, frame }. */
async function loadBattle(w, h, mapId) {
  $('stage').innerHTML = '';
  const fr = document.createElement('iframe'); fr.style.width = w + 'px'; fr.style.height = h + 'px';
  const sc = Math.min(1, 640 / w); fr.style.transform = `scale(${sc})`; $('stage').style.height = Math.round(h * sc) + 'px';
  fr.src = 'index.html' + (mapId ? '?map=' + encodeURIComponent(mapId) + '&seed=1' : '?seed=1'); $('stage').appendChild(fr);
  const t0 = performance.now();
  while (!(fr.contentWindow?.__lab?.stage && fr.contentDocument?.getElementById('s-start'))) { if (performance.now() - t0 > 90000) throw new Error('the Skirmish page did not start (is the lab data built?)'); await sleep(200); }
  const win = fr.contentWindow, doc = fr.contentDocument;
  const sel = doc.getElementById('s-map');
  if (!mapId) {   // the largest map by area (option text: "Name  (id, WxH, N sides)")
    let best = null; for (const o of sel.options) { const m = /\((\S+), (\d+)x(\d+), (\d+) sides\)/.exec(o.text); if (m && +m[4] >= 2) { const a = +m[2] * +m[3]; if (!best || a > best.a) best = { a, id: o.value }; } }
    if (best) { sel.value = best.id; sel.dispatchEvent(new Event('change')); }
  }
  const size = doc.getElementById('s-size'); if (size) { size.value = '6'; size.dispatchEvent(new Event('change')); }
  doc.getElementById('s-start').click();
  while (!(win.__lab.game?.S && win.__lab.stage.views.size >= 8)) { if (performance.now() - t0 > 120000) throw new Error('the battle did not start'); await sleep(250); }
  await sleep(800);
  return { win, lab: win.__lab, frame: fr, map: sel.value };
}

/** Make the battle heavy: looping particle effects on the units, weather / hazard layers on a third of the cells, a slowly orbiting camera. Returns a stop function. */
function loadScene(lab) {
  const st = lab.stage, P = st.fx?.particles, stops = [];
  try {
    const eff = P?.data?.effects ? Object.entries(P.data.effects).map(([id, list]) => [+id, list.reduce((s, e) => s + (e.count || 0) * (e.loop ? 3 : 1), 0)]).sort((a, b) => b[1] - a[1]).slice(0, 8).map(a => a[0]) : [];
    const views = [...st.views.values()];
    const tm = setInterval(() => {
      if (!eff.length || !P.active || P.active.length > 24) return;
      const v = views[Math.floor(Math.random() * views.length)]; if (!v || v.dead) return;
      P.play(eff[Math.floor(Math.random() * eff.length)], () => v.group.position.clone().setY(v.group.position.y + st.model.S * 0.5)).catch?.(() => {});
    }, 300); stops.push(() => clearInterval(tm));
  } catch (e) { console.warn('[bench] effects', e); }
  try {
    const kinds = ['rain_field', 'sand_field', 'hail_field', 'fire_pool', 'electric_terrain', 'spikes', 'grassy_terrain'], m = st.model; let id = 1;
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if ((x * 7 + y * 13) % 3 === 0) st.cellfx.view?.setCell(x, y, [{ id: id++, kind: kinds[(x + y) % kinds.length], side: 0, level: 1, turnsLeft: 3 }], {});
  } catch (e) { console.warn('[bench] cell layers', e); }
  st.controls.autoRotate = true; st.controls.autoRotateSpeed = 3; stops.push(() => { st.controls.autoRotate = false; });
  return () => stops.forEach(f => f());
}

function memoryEstimate(st) {
  const seen = new Set(); let tex = 0;
  const add = t => { if (!t || seen.has(t.source || t) || !t.image) return; seen.add(t.source || t); const w = t.image.width || t.image.videoWidth || 0, h = t.image.height || t.image.videoHeight || 0; tex += w * h * 4 * (t.generateMipmaps ? 1.33 : 1); };
  st.scene.traverse(o => { for (const m of [].concat(o.material || [])) { for (const k in m) if (m[k]?.isTexture) add(m[k]); if (m.uniforms) for (const k in m.uniforms) if (m.uniforms[k]?.value?.isTexture) add(m.uniforms[k].value); } });
  let rt = 0; const addRT = t => { if (t) rt += t.width * t.height * ((t.texture?.type === 1016 ? 8 : 4) + (t.depthTexture ? 4 : 0)); };
  const c = st.look.post?.composer; addRT(c?.renderTarget1); addRT(c?.renderTarget2); addRT(st.look.dsTarget); addRT(st.look.post?.scenePass?.sceneRT); addRT(st.look.post?.scenePass?.maskTarget);
  return { texMB: r1(tex / 1048576), rtMB: r1(rt / 1048576) };
}

async function measure(lab, win, frame, cfg, seconds, gpuSync) {
  const st = lab.stage, doc = frame.contentDocument;
  frame.style.width = cfg.w + 'px'; frame.style.height = cfg.h + 'px'; const sc = Math.min(1, 640 / cfg.w); frame.style.transform = `scale(${sc})`; $('stage').style.height = Math.round(cfg.h * sc) + 'px';
  Object.defineProperty(win, 'devicePixelRatio', { get: () => cfg.dpr, configurable: true });
  win.localStorage.setItem('skirmish.opt-quality', cfg.tier); st.quality.refresh(); st.setLook(st.lookName); st.resize();
  await sleep(1500);                                   // settle: resize, shadow map, render targets
  const gl = st.renderer.getContext(), iv = [], js = [], calls = [], tris = [], gpu = []; let last = 0, n = 0;
  st.benchOn = true;
  st.onFrame = (now, jsMs) => {
    if (last) iv.push(now - last); last = now; js.push(jsMs); calls.push(st.renderer.info.render.calls); tris.push(st.renderer.info.render.triangles); n++;
    if (gpuSync) { const t = performance.now(); gl.finish(); gpu.push(performance.now() - t); }
  };
  const t0 = performance.now(); await sleep(seconds * 1000); st.onFrame = null; st.benchOn = false;
  const el = (performance.now() - t0) / 1000, cv = st.renderer.domElement, hud = doc.querySelector('#hud canvas'), info = st.renderer.info;
  const out = { size: `${cfg.w}x${cfg.h}`, dpr: cfg.dpr, tier: cfg.tier, fps: r1(n / el), p50: r1(pct(iv, 0.5)), p95: r1(pct(iv, 0.95)), max: r1(Math.max(0, ...iv)), jsMean: r1(mean(js)), jsP95: r1(pct(js, 0.95)),
    calls: Math.round(mean(calls)), tris: Math.round(mean(tris)), canvas: `${cv.width}x${cv.height}`, hudCanvas: hud ? `${hud.width}x${hud.height}` : '-', textures: info.memory.textures, geometries: info.memory.geometries, ...memoryEstimate(st), frames: n };
  if (gpuSync && gpu.length) { out.gpuWaitMean = r1(mean(gpu)); out.gpuWaitP95 = r1(pct(gpu, 0.95)); }
  const pm = win.performance?.memory; if (pm) out.jsHeapMB = r1(pm.usedJSHeapSize / 1048576);
  return out;
}

export async function bench(o = {}) {
  const sizes = o.sizes || [[1280, 720]], dprs = o.dprs || [1], tiers = o.tiers || ['high', 'medium', 'low'], seconds = o.seconds || 6, rows = [];
  const keepQ = (() => { try { return localStorage.getItem('skirmish.opt-quality'); } catch { return null; } })();
  const meta = { when: new Date().toISOString(), ua: navigator.userAgent, deviceDpr: window.devicePixelRatio, cores: navigator.hardwareConcurrency, mem: navigator.deviceMemory };
  let cur = null;
  try {
    for (const [w, h] of sizes) {
      const b = await loadBattle(w, h, o.map); const stop = loadScene(b.lab); meta.map = b.map; meta.units = b.lab.stage.views.size; cur = b;
      try {
        let gl; try { const g = b.lab.stage.renderer.getContext(), e = g.getExtension('WEBGL_debug_renderer_info'); gl = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a'; } catch { gl = 'n/a'; } meta.gpu = gl;
        for (const dpr of dprs) for (const tier of tiers) {
          const d = dpr === 'device' ? window.devicePixelRatio || 1 : +dpr;
          $('msg').textContent = `running ${w}x${h} dpr ${d} ${tier} ...`;
          const row = await measure(b.lab, b.win, b.frame, { w, h, dpr: d, tier }, seconds, !!o.gpuSync); rows.push(row); render(rows);
        }
      } finally { stop(); }
    }
  } finally { try { if (keepQ === null) localStorage.removeItem('skirmish.opt-quality'); else localStorage.setItem('skirmish.opt-quality', keepQ); } catch {} $('msg').textContent = 'done'; if (cur) { try { Object.defineProperty(cur.win, 'devicePixelRatio', { value: window.devicePixelRatio, configurable: true }); } catch {} } }
  const res = { meta, rows }; $('json').value = JSON.stringify(res, null, 1); $('copy').disabled = false; return res;
}
function render(rows) {
  const cols = Object.keys(rows[0]);
  $('out').innerHTML = '<table><tr>' + cols.map(c => `<th>${c}</th>`).join('') + '</tr>' + rows.map(r => '<tr>' + cols.map(c => `<td>${r[c] ?? ''}</td>`).join('') + '</tr>').join('') + '</table>';
}
window.__bench = bench;
const checked = n => [...document.querySelectorAll(`input[name=${n}]:checked`)].map(e => e.value);
$('run').onclick = async () => {
  $('run').disabled = true;
  try { await bench({ sizes: checked('size').map(s => s.split('x').map(Number)), dprs: checked('dpr').map(v => v === 'device' ? v : +v), tiers: checked('tier'), seconds: +$('secs').value || 6 }); }
  catch (e) { $('msg').textContent = 'failed: ' + e.message; console.error(e); } finally { $('run').disabled = false; }
};
$('copy').onclick = () => navigator.clipboard?.writeText($('json').value);

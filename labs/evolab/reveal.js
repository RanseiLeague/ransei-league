// EVOLUTION REVEAL engine (design choice, not ROM: the Conquest ROM has no evolution; this is the mainline-style reveal for the single-player levels rules).
// Shared by the Evolution Lab (labs/evolab) and the game screen (labs/singleplayer/evoreveal.js), so the lab previews exactly what the game plays.
// Only transforms, colour fills and the sprite pixels themselves: a sprite is rasterised unchanged, a "silhouette" is the same alpha mask filled with ONE solid colour
// (source-in), never any edit of the sprite pixel data. No new art: sparkles / rays are drawn from plain pixel squares in the DS palette.
// Sound hook: window.__evoSound?.(stage) with stage = 'start' | 'pulse' | 'burst' | 'done' (the sound session wires cues later).
export const VARIANTS = {
  v1: 'Mainline: white silhouette pulses, then bursts',
  v2: 'Light rays + silhouette morph',
  v3: 'Pixel dissolve crossfade',
  v4: 'Shimmer + sparkle ring',
};
export const DEFAULT_VARIANT = 'v1';
export const DEFAULTS = { duration: 5200, flash: 1, pulses: 7, easing: 'accel', tint: '#ffffff', sparkles: true };
export const EASINGS = { linear: t => t, accel: t => t * t, 'ease-in-out': t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2, decel: t => 1 - (1 - t) * (1 - t) };
const SPARK = ['#ffffff', '#fff3a8', '#a8d8ff', '#ffd24a'];   // DS palette: white, pale yellow, light blue, gold (the HUD gold)
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const sstep = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const reduced = () => (typeof window !== 'undefined' && window.__evoReducedMotion === true) || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);   // __evoReducedMotion: lab toggle
const sound = stage => { try { window.__evoSound?.(stage); } catch { /* a cue must never break the reveal */ } };

const loadImg = url => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
/** Rasterise a bigImg()/bigArt() tile (an element holding the `<i class=bigart>` with the ROM still as its background) into a w x h canvas, pixel-exact (no smoothing when scaled up). */
export async function rasterize(tile) {
  const i = tile.matches?.('i.bigart') ? tile : tile.querySelector('i.bigart'), st = i.style, w = parseFloat(st.width), h = parseFloat(st.height);
  const url = /url\(["']?([^"')]+)["']?\)/.exec(st.backgroundImage)?.[1], [px, py] = st.backgroundPosition.split(/\s+/).map(parseFloat), [sw, sh] = st.backgroundSize.split(/\s+/).map(parseFloat);
  const c = document.createElement('canvas'); c.width = w; c.height = h; const cx = c.getContext('2d'), img = url && await loadImg(url);
  if (img) { cx.imageSmoothingEnabled = !/pixelated/.test(st.imageRendering); cx.drawImage(img, px, py, sw, sh); }
  return c;
}
/** The same alpha mask filled with one solid colour (masking to a silhouette; the sprite's colours are never altered). */
export function silhouette(src, color) {
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height; const cx = c.getContext('2d');
  cx.drawImage(src, 0, 0); cx.globalCompositeOperation = 'source-in'; cx.fillStyle = color; cx.fillRect(0, 0, c.width, c.height); return c;
}
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/** Pixel plus-shaped sparkle of arm length `r` (px, integer squares) centred on x, y. */
function sparkle(cx, x, y, r, color, a) {
  cx.globalAlpha = a; cx.fillStyle = color; x = Math.round(x); y = Math.round(y); r = Math.max(1, Math.round(r));
  cx.fillRect(x - r, y, 2 * r + 1, 1); cx.fillRect(x, y - r, 1, 2 * r + 1); if (r > 2) { cx.fillRect(x - 1, y - 1, 3, 3); }
  cx.globalAlpha = 1;
}
const rng = seed => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

/**
 * Play the reveal on `host` (a w x h box holding no children; a canvas is added and removed). Sprites: `fromSprite` / `toSprite` are bigImg() tiles of the same size.
 * opts: variant 'v1'..'v4', duration (ms), flash 0..1.5, pulses, easing, tint (silhouette colour), sparkles, scale (display scale of the pad around the tile, default 1.6), signal (AbortSignal: stops early, drawing the final form).
 * Resolves when finished (the host then shows the NEW sprite as a plain element, so the screen around it carries on unchanged). Reduced motion: the V3 crossfade, short.
 */
export async function playEvolutionReveal(host, { fromSprite, toSprite, variant = DEFAULT_VARIANT, onStage, signal, ...o } = {}) {
  o = { ...DEFAULTS, ...o }; const w = parseFloat(fromSprite.style.width) || 128, h = parseFloat(fromSprite.style.height) || 128;
  const [A, B] = await Promise.all([rasterize(fromSprite), rasterize(toSprite)]);
  const PAD = Math.round(Math.max(w, h) * 0.6), W = w + 2 * PAD, H = h + 2 * PAD;
  host.style.position = 'relative'; host.style.width = w + 'px'; host.style.height = h + 'px'; host.replaceChildren();
  const cv = mk(W, H); cv.style.cssText = `position:absolute;left:${-PAD}px;top:${-PAD}px;width:${W}px;height:${H}px;image-rendering:pixelated;pointer-events:none`; host.append(cv);
  const cx = cv.getContext('2d'); cx.imageSmoothingEnabled = false;
  const rm = reduced(); if (rm) variant = 'v3';
  const D = rm ? 900 : o.duration, ease = EASINGS[o.easing] ?? EASINGS.accel, tint = o.tint || '#ffffff', fl = o.flash;
  const SA = silhouette(A, tint), SB = silhouette(B, tint), rand = rng(1234);
  const stage = s => { sound(s); onStage?.(s); };
  const cxm = W / 2, cym = H / 2;
  // scratch layers
  const tmp = mk(W, H), tx = tmp.getContext('2d'); tx.imageSmoothingEnabled = false;
  const BLK = Math.max(2, Math.round(w / 40)), bw = Math.ceil(w / BLK), bh = Math.ceil(h / BLK), thr = Float32Array.from({ length: bw * bh }, () => rand());
  const parts = [];   // burst particles
  const burst = (n, speed) => { for (let i = 0; i < n; i++) { const a = rand() * 6.2832, v = (0.4 + rand()) * speed; parts.push({ x: cxm, y: cym, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 + rand() * 0.6, r: 1 + Math.floor(rand() * 3), c: SPARK[Math.floor(rand() * SPARK.length)] }); } };
  const spr = (img, x = 0, y = 0, s = 1, a = 1) => { cx.globalAlpha = a; const dw = Math.round(w * s), dh = Math.round(h * s); cx.drawImage(img, Math.round(cxm - dw / 2 + x), Math.round(cym - dh / 2 + y), dw, dh); cx.globalAlpha = 1; };
  const glow = (r, a) => { if (a <= 0) return; const g = cx.createRadialGradient(cxm, cym, 0, cxm, cym, r); g.addColorStop(0, `rgba(255,255,255,${clamp(a)})`); g.addColorStop(1, 'rgba(255,255,255,0)'); cx.fillStyle = g; cx.fillRect(0, 0, W, H); };
  const rays = (t, a, n = 14) => {
    cx.save(); cx.globalCompositeOperation = 'lighter'; cx.translate(cxm, cym); cx.rotate(t * 2.2);
    for (let i = 0; i < n; i++) { cx.rotate(6.2832 / n); const wd = 0.09 + 0.05 * Math.sin(t * 9 + i * 2), L = Math.hypot(W, H) * 0.6; cx.fillStyle = `rgba(255,248,200,${clamp(a) * 0.55})`; cx.beginPath(); cx.moveTo(0, 0); cx.lineTo(L, -L * wd); cx.lineTo(L, L * wd); cx.closePath(); cx.fill(); }
    cx.restore();
  };
  const ring = (t, a, rad, n = 12) => { for (let i = 0; i < n; i++) { const an = i / n * 6.2832 + t * 3, tw = 0.5 + 0.5 * Math.sin(t * 14 + i * 1.7); sparkle(cx, cxm + Math.cos(an) * rad, cym + Math.sin(an) * rad * 0.9, 2 + tw * 3, SPARK[i % SPARK.length], clamp(a * (0.4 + tw * 0.6))); } };
  const dissolve = (t, from, to) => {   // block-wise pixel dissolve of two same-size canvases into the main layer, centred
    tx.clearRect(0, 0, W, H); tx.fillStyle = '#000';
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) if (thr[by * bw + bx] <= t) tx.fillRect(PAD + bx * BLK, PAD + by * BLK, BLK, BLK);
    const a = mk(W, H), ax = a.getContext('2d'); ax.drawImage(to, PAD, PAD); ax.globalCompositeOperation = 'destination-in'; ax.drawImage(tmp, 0, 0);
    const b = mk(W, H), bx2 = b.getContext('2d'); bx2.drawImage(from, PAD, PAD); bx2.globalCompositeOperation = 'destination-out'; bx2.drawImage(tmp, 0, 0);
    cx.drawImage(b, 0, 0); cx.drawImage(a, 0, 0);
  };
  const flashScreen = a => { if (a <= 0) return; cx.fillStyle = `rgba(255,255,255,${clamp(a * fl, 0, 1)})`; cx.fillRect(0, 0, W, H); };

  let pulseIdx = 0, burstDone = false, startedAt = 0, lastT = 0;
  const frame = t => {   // t 0..1 of the whole reveal
    cx.clearRect(0, 0, W, H);
    if (variant === 'v1') {
      const T1 = 0.16, T2 = 0.8, T3 = 0.9;   // to-silhouette | pulsing | burst | settle
      if (t < T1) { const k = sstep(t / T1); spr(A); spr(SA, 0, 0, 1, k); glow(w * (0.5 + k * 0.4), k * 0.25 * fl); }
      else if (t < T2) {
        const u = ease((t - T1) / (T2 - T1)), ph = u * o.pulses, idx = Math.floor(ph), f = ph - idx, m = 0.5 - 0.5 * Math.cos(Math.PI * ph), sc = 1 + 0.07 * Math.sin(6.2832 * ph);   // m: old -> new -> old ...; an odd pulse count ends on the new silhouette
        while (pulseIdx < idx + 1) { stage('pulse'); pulseIdx++; }
        spr(SA, 0, 0, sc, 1 - m); spr(SB, 0, 0, sc, m); glow(w * (0.6 + u * 0.6), (0.15 + u * 0.4) * fl * (0.6 + 0.4 * f));
        if (o.sparkles) ring(t, 0.4 + u * 0.6, w * (0.75 - u * 0.25), 8);
      } else if (t < T3) {
        if (!burstDone) { burstDone = true; stage('burst'); burst(46, W * 0.9); }
        const k = (t - T2) / (T3 - T2); spr(SB, 0, 0, 1 + 0.12 * (1 - k), 1); glow(W * 0.6, (1 - k * 0.5) * fl); flashScreen((1 - k) * 0.9);
      } else { const k = sstep((t - T3) / (1 - T3)); spr(B); spr(SB, 0, 0, 1, 1 - k); glow(W * 0.4, (1 - k) * 0.5 * fl); }
    } else if (variant === 'v2') {
      const T1 = 0.7, T2 = 0.82;
      if (t < T1) {
        const u = ease(t / T1), m = sstep(clamp((u - 0.15) / 0.7)), s = sstep(clamp(u / 0.3));
        if (u < 0.3) spr(A); spr(SA, 0, 0, 1 + 0.04 * Math.sin(u * o.pulses * 6.2832), s); spr(SB, 0, 0, 1, m);
        rays(t * 4, u * fl); glow(w * 0.9, u * 0.45 * fl);
        while (pulseIdx < Math.floor(u * o.pulses)) { stage('pulse'); pulseIdx++; }
        if (o.sparkles) ring(t, u, w * (0.9 - u * 0.5), 10);
      } else if (t < T2) {
        if (!burstDone) { burstDone = true; stage('burst'); burst(40, W * 0.8); }
        const k = (t - T1) / (T2 - T1); spr(SB); rays(t * 4, (1 - k) * 1.2 * fl); flashScreen((1 - k) * 0.8); glow(W * 0.6, (1 - k) * fl);
      } else { const k = sstep((t - T2) / (1 - T2)); spr(SB, 0, 0, 1, 1 - k); spr(B, 0, 0, 1, k); rays(t * 4, (1 - k) * 0.5 * fl); }
    } else if (variant === 'v3') {
      const u = ease(t), fm = Math.sin(clamp(t) * Math.PI);
      dissolve(sstep(u), A, B); if (!burstDone && t > 0.5) { burstDone = true; stage('burst'); }
      flashScreen(fm * 0.35);
    } else {   // v4 shimmer
      const T1 = 0.72;
      if (t < T1) {
        const u = ease(t / T1), m = sstep(clamp((u - 0.35) / 0.45));
        spr(A, 0, 0, 1, 1 - m); spr(B, 0, 0, 1, m);
        // diagonal highlight band masked to the silhouette (alpha of the sprite): the sprite's pixels are only overlaid, never edited
        const bandN = Math.max(1, Math.round(o.pulses / 2)), ph = (u * bandN) % 1, bx = -0.3 + ph * 1.6, wd = 0.16;
        tx.clearRect(0, 0, W, H); const gx = PAD + (bx - wd) * w, g = tx.createLinearGradient(gx, PAD, gx + 2 * wd * w, PAD + h * 0.4);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${0.9 * fl})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        tx.globalCompositeOperation = 'source-over'; tx.fillStyle = g; tx.fillRect(0, 0, W, H); tx.globalCompositeOperation = 'destination-in'; tx.drawImage(m < 0.5 ? SA : SB, PAD, PAD); tx.globalCompositeOperation = 'source-over';
        cx.drawImage(tmp, 0, 0); glow(w * 0.8, u * 0.3 * fl);
        while (pulseIdx < Math.floor(u * bandN)) { stage('pulse'); pulseIdx++; }
        if (o.sparkles) { ring(t * 0.8, 0.4 + u * 0.6, w * (0.85 - 0.25 * u), 14); ring(-t * 0.6 + 1, 0.3 + u * 0.5, w * (0.6 + 0.2 * u), 8); }
      } else {
        if (!burstDone) { burstDone = true; stage('burst'); burst(36, W * 0.7); }
        const k = (t - T1) / (1 - T1); spr(B); glow(w * 0.9, (1 - k) * 0.7 * fl); if (o.sparkles) ring(t * 0.8, 1 - k, w * (0.6 + k * 0.5), 14);
      }
    }
    // burst particles (shared)
    if (parts.length) { const dt = Math.max(0, t - lastT) * D / 1000; for (const p of parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += W * 0.25 * dt; p.life -= dt; if (p.life > 0) sparkle(cx, p.x, p.y, p.r, p.c, clamp(p.life * 2)); } for (let i = parts.length - 1; i >= 0; i--) if (parts[i].life <= 0) parts.splice(i, 1); }
    lastT = t;
  };
  return new Promise(done => {
    let raf = 0, finished = false;
    const end = () => { if (finished) return; finished = true; cancelAnimationFrame(raf); signal?.removeEventListener('abort', end); host.replaceChildren(toSprite); stage('done'); done(); };
    if (signal?.aborted) return end();
    signal?.addEventListener('abort', end);
    stage('start');
    const tick = now => { if (finished) return; startedAt ||= now; const t = clamp((now - startedAt) / D); frame(t); if (t >= 1) return end(); raf = requestAnimationFrame(tick); };
    host.__evoSeek = t => { cancelAnimationFrame(raf); frame(clamp(t)); };   // lab scrubbing
    raf = requestAnimationFrame(tick);
  });
}

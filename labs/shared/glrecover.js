// WebGL context loss: survive it and stop the 'object does not belong to this context' flood. Design choice, not ROM.
// A lost context comes back as the SAME gl object, but every buffer / VAO / texture made before the loss is dead. three.js re-creates its own state on restore, yet the 'dispose' listeners it put on old
// geometries / textures still point at the pre-loss bookkeeping, so a later dispose() calls gl.deleteVertexArray(oldVAO) on the new context: one console warning per object (40 in a real run).
// guardStaleDeletes tags every GL object with the generation it was created in (a generation = one context loss) and turns deletes of an older generation into no-ops.
const KINDS = ['Buffer', 'Framebuffer', 'Program', 'Query', 'Renderbuffer', 'Sampler', 'Shader', 'Texture', 'TransformFeedback', 'VertexArray'];

/** Wrap gl.createX / gl.deleteX. Returns { bump(), gen(), skipped() }: bump() on every context loss. Idempotent per gl (a second call returns the first guard). */
export function guardStaleDeletes(gl) {
  if (!gl) return null; if (gl.__staleGuard) return gl.__staleGuard;
  let gen = 0, skipped = 0; const born = new WeakMap();
  for (const k of KINDS) {
    const make = gl['create' + k], del = gl['delete' + k]; if (typeof make !== 'function' || typeof del !== 'function') continue;
    gl['create' + k] = function (...a) { const o = make.apply(this, a); if (o && typeof o === 'object') born.set(o, gen); return o; };
    gl['delete' + k] = function (o, ...a) { if (o && typeof o === 'object' && (born.get(o) ?? 0) !== gen) { skipped++; return; } return del.call(this, o, ...a); };
  }
  return gl.__staleGuard = { bump: () => { gen++; }, gen: () => gen, skipped: () => skipped };
}

/** Listen for loss / restore on a WebGL canvas. Loss: preventDefault (the browser may then restore), stop callbacks 'lost'. Restore: 'restored' once, after three.js' own listener. Returns { count(), lost(), off() }. */
export function watchContext(canvas, gl, { onLost, onRestored, log = () => {} } = {}) {
  const guard = guardStaleDeletes(gl); let lost = false, n = 0;
  const l = e => { e.preventDefault(); lost = true; n++; guard?.bump(); log('[gl] context lost (#' + n + ')'); try { onLost?.(n); } catch (er) { log('[gl] onLost failed: ' + er); } };
  const r = () => { lost = false; log('[gl] context restored (#' + n + ')'); try { onRestored?.(n); } catch (er) { log('[gl] onRestored failed: ' + er); } };
  canvas.addEventListener('webglcontextlost', l, false); canvas.addEventListener('webglcontextrestored', r, false);
  return { count: () => n, lost: () => lost, guard, off() { canvas.removeEventListener('webglcontextlost', l, false); canvas.removeEventListener('webglcontextrestored', r, false); } };
}

/** Release a renderer for good, once: stop it, then give the context back at once instead of waiting for the garbage collector (the browser keeps about 16 live contexts and drops the oldest). Safe to call twice. */
export function releaseRenderer(renderer) {
  if (!renderer || renderer.__released) return false; renderer.__released = true;
  try { renderer.dispose(); } catch { /* ignore */ }
  try { renderer.forceContextLoss(); } catch { /* ignore */ }
  try { renderer.domElement?.remove(); } catch { /* ignore */ }
  return true;
}

/** Mark every texture reachable from a scene as needing an upload again (CanvasTexture atlases, HUD number textures, the sky): belt and braces after a restore. */
export function markTexturesDirty(scene) {
  let n = 0; const seen = new Set();
  scene?.traverse?.(o => { for (const m of [].concat(o.material || [])) for (const v of Object.values(m || {})) if (v && v.isTexture && !seen.has(v)) { seen.add(v); v.needsUpdate = true; n++; } });
  return n;
}

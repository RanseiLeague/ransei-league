// Attack previews computed with the core's own damage functions (no formula is reimplemented here).
// The spread is enumerated by feeding calcDamage a scripted RNG: every (rand(21), rand(10)) pair, with the hit roll skipped.

const u32For = (v, n) => Math.ceil(v * 4294967296 / n);          // inverse of the core's randInt: floor(u32 * n / 2^32) === v

/** {min, max} damage over the whole random spread (hit assumed). */
export function damageRange(core, attacker, target, move, ctx) {
  let min = Infinity, max = 0, trace;
  const c = { ...ctx, autoHit: true };
  for (let r = 0; r < 21; r++) {
    for (let e = 0; e < 10; e++) {
      const q = [u32For(r, 21), u32For(e, 10)]; let i = 0;
      const res = core.calcDamage(attacker, target, move, c, { u32: () => q[i++ % 2] }), d = res.damage; trace ||= res.trace;
      if (d < min) min = d; if (d > max) max = d;
    }
  }
  return { min, max, trace };
}

/** One entry per target the option would hit, in the order the core resolves them. */
export function previewOption(core, S, attacker, opt, moveId) {   // moveId: LEVELS (slice E2) the chosen slot's move; omitted = the species' ROM move
  const sp = S.data.species[attacker.species], mv = S.data.moves[moveId ?? sp.move];
  const from = { ...attacker, dir: opt.dir };            // the attack turns the attacker to opt.dir before it resolves
  const aoe = core.aoeModeOf ? core.aoeModeOf({ ...S, rules: S.rules }, from) : 'all', n = opt.targets.length;   // DESIGN aoe_mode (9.34)
  return opt.targets.map(tid => S.units.find(x => x.id === tid)).filter(Boolean).map(t => {
    const tsp = S.data.species[t.species];
    const ctx = core.buildDamageCtx(S, from, t, mv, from.x, from.y, opt.dir);
    let { min, max, trace } = damageRange(core, from, t, mv, ctx);
    const flank = ctx.flank || 0, f38 = trace ? trace.f38 : 1, f3c = trace ? trace.f3c : 1, f34 = trace ? trace.f34 : 1;   // positional factors of the ROM chain (flank f38, height f3c), shown as the bonus tab
    let mid = core.estimateDamage(from, t, mv, ctx);
    if (aoe === 'split' && n > 1) { min = core.splitDamage(min, n); max = core.splitDamage(max, n); mid = core.splitDamage(mid, n); }   // split: each unit takes its damage / N
    const eff = core.typeEffectiveness(S.data, mv.type, tsp.types);
    const hit = core.hitChance(from, t, mv, ctx).pct;
    // DESIGN Substitute (core/src/guard.ts, mirrored exactly): an enemy's decoy takes a landed hit that deals damage (the excess does not carry over, the unit loses nothing and no effect reaches it);
    // a move with no damage only has its effect stopped. Accuracy still rolls first (a miss leaves the decoy alone).
    const sub = t.sub > 0 && t.side !== attacker.side ? t.sub : 0;
    let decoy = null;
    if (sub) {
      if (mv.power > 0 && max > 0) decoy = { hp: sub, absorbs: true, min: Math.min(min, sub), max: Math.min(max, sub), mid: Math.min(mid, sub), breaks: min >= sub, mayBreak: max >= sub };
      else decoy = { hp: sub, absorbs: false, blocks: true };
      if (decoy.absorbs) { min = max = mid = 0; }
    }
    return { decoy, t, aoe: n > 1 ? aoe : 'all', aoeN: n, min, max, mid, eff, hit, maxHp: t.maxHp, flank, f38, f3c, f34,
      pctMin: Math.round(100 * min / t.maxHp), pctMax: Math.round(100 * max / t.maxHp),
      koSure: min >= t.hp && !!min, koPossible: max >= t.hp && !!max };
  });
}

export function effLabel(eff) {
  if (eff === 0) return { text: 'No effect', cls: 'none' };
  if (eff >= 400) return { text: 'Extremely effective', cls: 'up' };
  if (eff > 100) return { text: 'Super effective', cls: 'up' };
  if (eff <= 25) return { text: 'Barely effective', cls: 'down' };
  if (eff < 100) return { text: 'Not very effective', cls: 'down' };
  return { text: 'Neutral', cls: '' };
}

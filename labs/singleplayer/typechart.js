// RunData.typeEff for the rival's starter choice (core rival.ts, tiers by type effectiveness): the ROM type chart from _out/data/rules.json (same maths as the battle core).
export async function ensureTypeEff(S) {
  if (S.D.typeEff) return;
  try { const r = await fetch('../../_out/data/rules.json'); if (r.ok) S.D.typeEff = S.core.typeEffFromRules((await r.json()).typeChart); } catch { /* no chart: the rival picks at random */ }
}

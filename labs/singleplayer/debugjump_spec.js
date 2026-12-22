// DEBUG RUN SETUP, the pure part (no DOM): the form of the Debug panel -> a core DebugJumpSpec, and the option lists. Node-testable (tools/sp_e2e.mjs).
// Reached only from Settings > Debug / the map menu while debug mode is on (Konami code); never shown to normal players.
export const stageLabel = s => s < 8 ? 'Gym ' + (s + 1) : s < 12 ? 'Elite ' + (s - 7) : 'Champion';
/** Stage choices: Home (the run start) then Gym 1..8, Elite 1..4, Champion. value = engine stage 0..12, `home` = the starter / opening rival at stage 0. */
export const STAGE_OPTIONS = [{ value: 'home', label: 'Home' }, ...Array.from({ length: 13 }, (_, s) => ({ value: s, label: stageLabel(s) }))];
/** Stop choices inside a stage (the League stages only have their boss). */
export const STOP_OPTIONS = [['boss', 'Boss'], ['entry', 'Entry'], ['battle', 'Trainer'], ['rival', 'Rival'], ['wild', 'Wild'], ['shop', 'Shop'], ['event', 'Event'], ['gift', 'Item gift'], ['stone', 'Stone find'],
  ['legend', 'Legendary'], ['camp', 'Warrior camp'], ['gamecorner', 'Game Corner'], ['tutor', 'Tutor'], ['relearner', 'Relearner']].map(([value, label]) => ({ value, label }));
export const stopsFor = stage => stage === 'home' ? [STOP_OPTIONS[1]] : stage >= 8 ? [STOP_OPTIONS[0], STOP_OPTIONS[1]] : STOP_OPTIONS;
const num = v => { const n = Number(v); return v === '' || v === null || v === undefined || !Number.isFinite(n) ? undefined : n; };
/**
 * form = { stage: 'home' | 0..12, stop, team: 'auto' | 'custom', size?, level?, warriors?, bench?, bag: 'standard' | 'none', money?, units?: [{ species: name, level, moves?: 'a, b' }] }
 * ctx = { species: [{ id, name, valid }], moveKey: text -> move key | undefined }. Returns { spec } or { error }.
 */
export function specFromForm(form, ctx) {
  const home = form.stage === 'home', stage = home ? 0 : Number(form.stage), stop = home ? 'entry' : form.stop ?? 'boss';
  const where = stop === 'boss' || stop === 'entry' ? stop : { kind: stop };
  const spec = { stage, where, bag: form.bag ?? 'standard' }, money = num(form.money); if (money !== undefined) spec.money = money;
  const team = { mode: form.team === 'custom' ? 'custom' : 'auto' };
  const w = num(form.warriors), b = num(form.bench); if (w !== undefined) team.warriors = w; if (b !== undefined) team.bench = b;
  if (team.mode === 'auto') { const n = num(form.size), l = num(form.level); if (n !== undefined) team.size = n; if (l !== undefined) team.level = l; }
  else {
    const byName = new Map(ctx.species.filter(s => s.valid).map(s => [s.name.toLowerCase(), s.id])); team.units = [];
    for (const [i, u] of (form.units ?? []).entries()) {
      if (!String(u.species ?? '').trim()) continue;
      const id = byName.get(String(u.species).trim().toLowerCase()); if (id === undefined) return { error: `Row ${i + 1}: unknown Pokemon "${u.species}"` };
      const level = num(u.level); if (level === undefined) return { error: `Row ${i + 1}: no level` };
      const unit = { species: id, level };
      if (String(u.moves ?? '').trim()) { const mv = String(u.moves).split(',').map(x => x.trim()).filter(Boolean).map(x => ctx.moveKey(x)); if (mv.some(m => m === undefined)) return { error: `Row ${i + 1}: unknown move` }; unit.moves = mv; }
      team.units.push(unit);
    }
    if (!team.units.length) return { error: 'Add at least one Pokemon.' };
  }
  spec.team = team; return { spec };
}

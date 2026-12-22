// Battle-map material groups the game shows, hides and fades with gimmick states, drawn through Look.setMaterialAlpha.
//
//  * Only map variant 00 of maps 2, 7 and 15 have them: matches the battle's Map.dat map number against the table = {2, 7, 15, 4, 9}
//    (variant 0 only); 4 and 9 have no material code. Material numbers are NNS indices = the key order of the map's mesh.ds.json (tools/models.py material_attrs).
//  * kingdom 2 02_00 (kind 0): the water of gate A (type 32) and B (34). Battle start; every gate toggle fades to the new state.
//  * kingdom 7 07_00 (kind 1): the roofs over the hidden rooms and the black walls (hide_material00..03) stay until a Screen of their type is struck
//    (attack kind 9); hidden from the start when the map has no Screen of that type.
//  * 15_00 (kind 2): hide_material00 with type 110 (start; fade-out, called from gimmick 108's vault landing [C]; the skirmish lab calls `struck(110)` on the 'vault' terrainChanged).
//  * A fade runs 60 frames (with 0x3C), alpha linear 31 -> 0 or 0 -> 31, set per frame on every material of the group.

const SETS = {
  '02_00': { kind: 0, groups: [[4, 8, 14], [5, 9, 11, 15]] },          // the `_m02` / `_m03` water materials
  '07_00': { kind: 1, groups: [[0, 3], [1, 2]], types: [66, 67] },
  '15_00': { kind: 2, groups: [[0]], types: [110] },
};
const FADE_MS = 1000;                                                 // 0x3C frames at 60 fps

/** Which groups are drawn for the objects `objs` ([{ type, state }], the battle's instance pool). */
export function groupsShown(mapId, objs) {
  const set = SETS[mapId]; if (!set) return null;
  const has = (type, st) => objs.some(o => o.type === type && st(o.state ?? 0));
  if (set.kind === 0) {                                                // gate A open (state 1) shows A; B also needs gate B open
    const a = has(32, s => s === 1), b = has(34, s => s === 1);
    return [a, a && b];
  }
  if (set.kind === 1) return set.types.map(t => has(t, () => true));   // any Screen of the type (no state test)
  return [has(110, s => s !== 1)];                                     // a type-110 instance not in state 1
}

export class MapGroups {
  constructor(look) { this.look = look; this.set = null; this.mapId = null; this.names = []; this.fades = []; this.cur = []; }
  /** A new map: `meshRoot.userData.ds` lists its materials in NNS index order. */
  setMap(mapId, meshRoot) {
    this.mapId = mapId; this.set = SETS[mapId] || null; this.fades = []; this.cur = [];
    this.names = Object.keys(meshRoot?.userData?.ds || {});
  }
  /** Battle start: each group drawn or not at once. */
  init(objs) { groupsShown(this.mapId, objs)?.forEach((on, g) => this._alpha(g, on ? 1 : 0)); }
  /** Object states changed (a gate toggled): kind-0 groups fade to the new state. */
  sync(objs, now = performance.now()) {
    if (this.set?.kind !== 0) return;
    groupsShown(this.mapId, objs).forEach((on, g) => this._fadeTo(g, on ? 1 : 0, now));
  }
  /** A Screen of `type` was struck: its group fades out. The Skirmish lab calls it on every objectDestroyed (no-op for other types). */
  struck(type, now = performance.now()) { const g = this.set?.types?.indexOf(type) ?? -1; if (g >= 0) this._fadeTo(g, 0, now); }
  update(now) {
    this.fades = this.fades.filter(f => {
      const t = Math.min(1, (now - f.t0) / FADE_MS);
      this._alpha(f.g, Math.round(31 * (f.from + (f.to - f.from) * t)) / 31);   // the DS steps the 5-bit alpha
      return t < 1;
    });
  }
  _fadeTo(g, to, now) {
    const cur = this.cur[g] ?? 1; if (cur === to && !this.fades.some(f => f.g === g)) return;
    this.fades = this.fades.filter(f => f.g !== g);
    this.fades.push({ g, from: cur, to, t0: now });
  }
  _alpha(g, a) {
    this.cur[g] = a;
    for (const i of this.set?.groups[g] || []) if (this.names[i]) this.look.setMaterialAlpha(this.names[i], a);
  }
}

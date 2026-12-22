import type { BattleState } from './types.ts';
import { hashObjects } from './gimmicks.ts';
import { CELL_KIND_IDS } from './cellkinds.ts';

// Stable fingerprint of the dynamic battle state, for desync detection.
// Feeds a canonical sequence of integers into two independent 32-bit FNV-style lanes.
// (GameData/map are static and excluded; compare them once at battle start if desired.)

export function hashState(s: BattleState): string {
  let h1 = 0x811c9dc5 | 0;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  const put = (v: number): void => {
    v = v | 0;
    for (let i = 0; i < 4; i++) {
      const byte = (v >>> (i * 8)) & 0xff;
      h1 = Math.imul(h1 ^ byte, 0x01000193);
      h2 = Math.imul((h2 + byte + 1) | 0, 0x85ebca6b) ^ (h2 >>> 13);
    }
  };
  put(s.turn); put(s.phase); put(s.orderIdx); put(s.side); put(s.over ? 1 : 0); put(s.winner);
  put(s.rngState.length);
  for (let i = 0; i < s.rngState.length; i++) put(s.rngState[i]);
  put(s.units.length);
  if (s.away) { put(0x6177); put(s.away.length); for (const a of s.away) { put(a.unit.id); put(a.unit.hp); put(a.move); put(a.target); put(a.origin.x); put(a.origin.y); put(a.dir); put(a.carried ? a.carried.id + 1 : 0); } }   // DESIGN away (away.ts): hashed only when set
  if (s.moveCut2 !== undefined) { put(0x6d63); put(s.moveCut2); put(s.moveCut4 ?? 0); if (s.moveRev) put(0x6d72); }
  for (let i = 0; i < s.units.length; i++) {
    const u = s.units[i];
    put(u.id); put(u.side); put(u.species); put(u.warlord);
    put(u.x); put(u.y); put(u.dir); put(u.hp);
    put(u.maxHp); put(u.link); put(u.grade); put(u.item);
    put(u.bonus[0]); put(u.bonus[1]); put(u.bonus[2]); put(u.bonus[3]); put(u.stages[0]); put(u.stages[1]); put(u.stages[2]);
    put(u.hasMoved ? 1 : 0); put(u.hasActed ? 1 : 0); put(u.status);
    // ability state: defaults hash as 0 (accStage as its offset from neutral 4)
    put(u.ability === undefined ? -1 : u.ability);
    put(u.cellsMoved || 0); put(u.critLevel || 0); put((u.accStage === undefined ? 4 : u.accStage) - 4); put(u.moveMod || 0); if (u.moveBase !== undefined) { put(0x6d62); put(u.moveBase); put(u.moveSpd ?? 0); if (u.movePend) { put(0x6d70); put(u.movePend.to); put(u.movePend.by); } }
    put(u.counter || 0); put(u.usedOneShot ? 1 : 0);
    // status rules: counter, cannot-act flag, flinch, survive-status hook, protection item
    put(u.statusCount || 0); put(u.cantAct ? 1 : 0); put(u.flinch || 0); put(u.noStatusKill ? 1 : 0); put(u.blockKind || 0); put(u.blockTimer || 0);
    const rel = u.relations || [];
    put(rel.length);
    for (let j = 0; j < rel.length; j++) { put(rel[j].from); put(rel[j].kind); put(rel[j].value); put(rel[j].effect === undefined ? -1 : (rel[j].effect as number)); }
    // Warrior Skills: used flag, second-action flag, per-source counters
    put(u.skillUsed ? 1 : 0); put(u.secondAction ? 1 : 0);
    const sc = u.skillCounters || [];
    put(sc.length);
    for (let j = 0; j < sc.length; j++) { put(sc[j].from); put(sc[j].skill); put(sc[j].turns); }
    if (u.regen) { put(0x7267); put(u.regen.fraction[0]); put(u.regen.fraction[1]); put(u.regen.turns); put(u.regen.delay); put(u.regen.by); put(u.regen.move); }   // DESIGN wave 1 (fxmore.ts): hashed only when present
    if (u.perish !== undefined) { put(0x7065); put(u.perish); }
    if (u.bide) { put(0x6264); put(u.bide.n); put(u.bide.dmg); }
    if (u.meFirst) { put(0x6d66); put(u.meFirst.target); }
    if (u.snatch) { put(0x736e); }
    if (u.provoked) { put(0x7076); }
    if (u.hurt) { put(0x6875); }
    if (u.stock) { put(0x7374); put(u.stock); }
    if (u.critBoost) { put(0x6362); put(u.critBoost); }
    if (u.seed) { put(0x7365); put(u.seed.by); put(u.seed.fraction[0]); put(u.seed.fraction[1]); }
    if (u.nightmare) put(0x6e6d);
    if (u.cursed) { put(0x6375); put(u.cursed.by); put(u.cursed.fraction[0]); put(u.cursed.fraction[1]); }
    if (u.bond) put(0x6264);
    if (u.pursuit) { put(0x7075); put(u.pursuit.move); put(u.pursuit.x); put(u.pursuit.y); }   // DESIGN Pursuit stance: hashed only when set
    if (u.grudge !== undefined) { put(0x6772); put(u.grudge); }   // DESIGN Grudge: hashed only when set
    if (u.lev) { put(0x6c76); put(u.lev); put(u.tk ? 1 : 0); }
    if (u.grounded) put(0x6772);
    if (u.chain) { put(0x6368 + 1); put(u.chain); }
    if (u.yawn) { put(0x7977); put(u.yawn.turns); put(u.yawn.by); put(u.yawn.move); }
    if (u.locks) for (const l of u.locks) { put(0x6c6b); put(['taunt', 'encore', 'disable', 'torment', 'imprison', 'heal_block', 'embargo'].indexOf(l.lock)); put(l.turns); put(l.by); put(l.move); put(l.arg ?? -1); if (l.perm) put(0x7065); }   // DESIGN locks (locks.ts): hashed only when present
    if (u.locks && u.lastMove !== undefined) { put(0x6c6d); put(u.lastMove); }
    if (u.afterMove) { put(0x616d); put(u.afterMove); }
    if (u.helped) { put(0x6870); put(u.helped[0]); put(u.helped[1]); }   // DESIGN Helping Hand / Mimic: hashed only when set
    if (u.mimic) { put(0x6d6d); put(u.mimic.slot); put(u.mimic.move); }
    if (u.quashed) put(0x7175);   // DESIGN Quash: hashed only when set
    if (u.usedMoves) { put(0x756d); put(u.usedMoves.length); for (const m of u.usedMoves) put(m); }   // DESIGN Last Resort: hashed only when set
    if (u.attacked) put(0x6661);   // DESIGN first-attack flag (Fake Out): hashed only once set
    if (u.attract) { put(0x6174); put(u.attract.by); put(u.attract.move); }
    if (u.trap) { put(0x7261); put(u.trap.by); put(u.trap.move); put(u.trap.turns); put(u.trap.fraction[0]); put(u.trap.fraction[1]); }   // DESIGN effect state: hashed only when present (flag-off hashes unchanged)
    if (u.rootCd) { put(0x7263); put(u.rootCd); }
    if (u.roots) for (const r of u.roots) { put(0x726f); put(r.by); put(r.move); put(r.ax); put(r.ay); put(r.tx); put(r.ty); put(r.fraction ? r.fraction[0] : 0); put(r.fraction ? r.fraction[1] : 0); }   // DESIGN `root`: hashed only when present
    if (u.prot) { put(0x7072); put(u.prot.move); put(u.prot.variant === 'endure' ? 1 : 0); put(['all', 'melee', 'ranged', 'spread'].indexOf(u.prot.blocks)); put(u.prot.only === 'damage' ? 1 : 0); put(u.prot.punish ? u.prot.punish[1] : 0); }   // DESIGN guard family: hashed only when present
    if (u.guard) { put(0x6775); put(u.guard.move); put(['physical', 'special', 'any'].indexOf(u.guard.against)); put(u.guard.mult[0]); put(u.guard.mult[1]); }
    if (u.sub) { put(0x7375); put(u.sub); }
    if (u.protStreak) { put(0x7073); put(u.protStreak); }
    if (u.fxCell !== undefined && s.cellFx) { put(0x6663); put(u.fxCell); }   // DESIGN cell effects: only while layers exist
    if (u.charging) { put(0x6368); put(u.charging.move); put(u.charging.dir); }
    const gs = u.gimmickSlots || [];
    put(gs.length);
    for (let j = 0; j < gs.length; j++) { put(gs[j].obj); put(gs[j].value); }
  }
  if (s.trickRoom) { put(0x7472); put(s.trickRoom.turns); }
  if (s.magicRoom) { put(0x6d72); put(s.magicRoom.turns); }
  if (s.sideBuffs) for (const b of s.sideBuffs) { put(0x7462); put(b.side); put(b.turns); for (const x of b.units) { put(x.id); put(x.d); } }
  if (s.lastUsed !== undefined) { put(0x6c75); put(s.lastUsed); }
  if (s.fusion) { put(0x6675); put(s.fusion.bolt ?? 0); put(s.fusion.flare ?? 0); }
  if (s.zone) { put(0x7a6f); put(['sun', 'rain', 'sand', 'hail'].indexOf(s.zone.kind)); put(s.zone.turns); put(s.zone.by); put(s.zone.move); }   // DESIGN weather zone: hashed only when present
  if (s.screens) for (const sc of s.screens) { put(0x7363); put(sc.side); put(['physical', 'special', 'both', 'status'].indexOf(sc.kind)); put(sc.turns); put(sc.by); put(sc.move); put(sc.reduction[0]); put(sc.reduction[1]); }   // DESIGN screens: hashed only when present
  if (s.cellFx) for (const key of Object.keys(s.cellFx).map(Number).sort((a, b) => a - b)) for (const l of s.cellFx[key]) { put(0x636c); put(key); put(l.id); put(CELL_KIND_IDS.indexOf(l.kind)); put(l.side); put(l.turns); put(l.level); }   // DESIGN cell effects: hashed only when present
  hashObjects(s, put);      // gimmick objects and the cells they changed (no-op without live objects)
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

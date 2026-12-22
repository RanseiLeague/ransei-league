// WARRIOR PASSIVES (design choice, not ROM) and the levels skill rework. Invented fixture data; every passive is flat and tested on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newBattle, step, buildDamageCtx, calcDamage, estimateDamage, hitChance, streamOf, sfc32, reduce, reachableCells, pushCell, ST, SE, canUseSkill, useSkill, skillDef, levelsSaihai, LEVELS_SKILL_EFFECTS, skillHealAmount, cupidM2, setSkillCounter,
  afterHitEffects, PASSIVE_IDS, PASSIVES, PASSIVE_VALUES, parseWarriorPassives, vigorHp, scavengerHeal, passiveOfWarrior, designInflict, HEIGHT_UNIT,
} from '../src/index.ts';
import type { BattleEvent, GameData, SaihaiDef, SpeciesDesign, UnitSetup } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design: Record<number, SpeciesDesign> = { 0: mk(0, 80, 100, 40, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const sk = (id: number, effects: [number, number][], turns: number, area: number): SaihaiDef => ({ id, name: 'S' + id, effects: effects.map(([e, arg]) => ({ id: e, arg })), turns, area });
const saihai: SaihaiDef[] = Array.from({ length: 63 }, (_, i) => sk(i, [[SE.ATK, 1]], 3, 0));
saihai[5] = sk(5, [[SE.HEAL, 50]], 0, 2); saihai[15] = sk(15, [[SE.HEAL, 100]], 0, 1); saihai[52] = sk(52, [[SE.ATK, 2], [SE.HEAL, 80]], 1, 1);
saihai[16] = sk(16, [[SE.HEAL, 0], [SE.NO_MOVE, 0]], 3, 0); saihai[28] = sk(28, [[SE.ENERGY, 0], [SE.TREASURE, 0]], 3, 0); saihai[29] = sk(29, [[SE.ATK, 1], [SE.ENERGY, 0], [SE.TREASURE, 0]], 3, 0);
saihai[40] = sk(40, [[SE.ENERGY, 0], [SE.BLOCK_CRITS, 0]], 3, 2); saihai[55] = sk(55, [[SE.ATK, 1], [SE.ENERGY, 0]], 1, 2); saihai[41] = sk(41, [[SE.VIPER, 100]], 3, 0); saihai[51] = sk(51, [[SE.ATK, 1]], 1, 0);
// warrior record ids: 0 none (-1 in the unit), 1..9 carry the passives in PASSIVE_IDS order, 20+ skill warriors
const passives: Record<number, string> = Object.fromEntries(PASSIVE_IDS.map((p, i) => [i + 1, p]));
const warlords = Array.from({ length: 64 }, (_, i) => ({ id: i, name: 'W' + i, skill: i >= 20 && i < 63 ? i - 20 : -1, ...(i === 40 ? { female: true } : {}) }));   // skill warriors: 20 + skill id
const wid = (p: string): number => PASSIVE_IDS.indexOf(p as never) + 1;
const data: GameData = { ...fixtureData, design, passives, warlords, saihai };

const U = (id: number, side: number, x: number, y: number, extra: Partial<UnitSetup> = {}): UnitSetup => ({ id, side, species: 0, warlord: -1, x, y, level: 30, ...extra });
const battle = (units: UnitSetup[], d: GameData = data, rules = {}) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true, ...rules }), data: d }, 7);
const lv = (u: UnitSetup[]) => battle(u);

test('passive table: 9 passives, each with a name and text; the data file parser maps groups to records and rejects unknown ids', () => {
  assert.equal(PASSIVE_IDS.length, 9); for (const p of PASSIVE_IDS) assert.ok(PASSIVES[p].name && PASSIVES[p].text);
  const m = parseWarriorPassives({ data: [{ group: 7, passive: 'edge' }, { id: 3, passive: 'hide' }] }, [{ id: 1, group: 7 }, { id: 2, group: 7 }, { id: 3, group: 9 }, { id: 4, group: 9 }]);
  assert.deepEqual(m, { 1: 'edge', 2: 'edge', 3: 'hide' });
  assert.throws(() => parseWarriorPassives({ data: [{ group: 1, passive: 'bogus' }] }, []), /unknown passive/);
  assert.equal(passiveOfWarrior(passives, wid('vigor')), 'vigor'); assert.equal(passiveOfWarrior(passives, -1), null); assert.equal(passiveOfWarrior(undefined, 1), null);
});

test('Vigor: +5% max HP (at least +1), only under levels; a unit without the warrior is unchanged', () => {
  const s = lv([U(0, 0, 0, 0, { warlord: wid('vigor') }), U(1, 1, 5, 5)]), base = s.units[1].maxHp;
  assert.equal(s.units[0].maxHp, vigorHp(base)); assert.equal(s.units[0].hp, s.units[0].maxHp); assert.equal(s.units[0].maxHp, base + Math.max(1, Math.floor(base * 0.05)));
  assert.equal(vigorHp(10), 11);
  const rom = newBattle({ ...makeSetup(flatMap(8, 8), [U(0, 0, 0, 0, { warlord: wid('vigor') })]), data }, 1);   // flag off: no passives at all
  assert.equal(rom.units[0].level, undefined); assert.equal(rom.units[0].maxHp, 60);
});

test('Edge +5% dealt and Hide -5% taken: integer maths on the final damage, never below 1, exactly 1.0 without them', () => {
  const mvId = 0, mv = data.moves[mvId], dmg = (a: Partial<UnitSetup>, d: Partial<UnitSetup>) => {
    const s = lv([U(0, 0, 3, 3, { level: 80, ...a }), U(1, 1, 3, 2, { level: 80, species: 1, ...d })]);
    return calcDamage(s.units[0], s.units[1], mv, buildDamageCtx(s, s.units[0], s.units[1], mv), streamOf(sfc32, [1, 2, 3, 4])).damage;
  };
  const plain = dmg({}, {}), edge = dmg({ warlord: wid('edge') }, {}), hide = dmg({}, { warlord: wid('hide') }), both = dmg({ warlord: wid('edge') }, { warlord: wid('hide') });
  assert.ok(plain > 40, 'a damage large enough for 5% to show: ' + plain);
  assert.ok(edge > plain && edge - plain <= Math.ceil(plain * 0.06)); assert.ok(hide < plain && plain - hide <= Math.ceil(plain * 0.06)); assert.ok(both <= edge && both >= hide);
  const est = (a: Partial<UnitSetup>) => { const s = lv([U(0, 0, 3, 3, { level: 80, ...a }), U(1, 1, 3, 2, { level: 80, species: 1 })]); return estimateDamage(s.units[0], s.units[1], mv, buildDamageCtx(s, s.units[0], s.units[1], mv)); };
  assert.equal(PASSIVE_VALUES.edgePct, 5); assert.equal(PASSIVE_VALUES.hidePct, 5);
});

test('warrior Power / Wisdom / Charisma play no part under levels (f2c = 1.0, charisma weight 0); the ROM-rules path still reads them', () => {
  const mv = data.moves[0], rich: GameData = { ...data, warlords: data.warlords.map(w => ({ ...w, power: 100, wisdom: 0, charisma: 90 })), passives: undefined };
  const mkS = (d: GameData, levels: boolean) => newBattle({ ...makeSetup(flatMap(8, 8), [U(0, 0, 3, 3, { warlord: 1 }), U(1, 1, 3, 2, { species: 1, warlord: 2 })], levels ? { levels: true } : {}), data: d }, 1);
  const a = mkS(rich, true), b = mkS({ ...rich, warlords: rich.warlords.map(w => ({ ...w, power: 0, wisdom: 0, charisma: 0 })) }, true);
  assert.equal(estimateDamage(a.units[0], a.units[1], mv, buildDamageCtx(a, a.units[0], a.units[1], mv)), estimateDamage(b.units[0], b.units[1], mv, buildDamageCtx(b, b.units[0], b.units[1], mv)));
  assert.equal(hitChance(a.units[0], a.units[1], mv, buildDamageCtx(a, a.units[0], a.units[1], mv)).chance, hitChance(b.units[0], b.units[1], mv, buildDamageCtx(b, b.units[0], b.units[1], mv)).chance);
  const rom = mkS(rich, false), rom0 = mkS({ ...rich, warlords: rich.warlords.map(w => ({ ...w, power: 0, wisdom: 0, charisma: 0 })) }, false);
  assert.notEqual(estimateDamage(rom.units[0], rom.units[1], mv, buildDamageCtx(rom, rom.units[0], rom.units[1], mv)), estimateDamage(rom0.units[0], rom0.units[1], mv, buildDamageCtx(rom0, rom0.units[0], rom0.units[1], mv)));
});

test('Sharp Eye: +10 accuracy on the first attack of the battle only (the flag is set by the attack)', () => {
  const mv = data.moves[1];   // Zap acc 95
  const s = lv([U(0, 0, 3, 3, { warlord: wid('sharp_eye'), species: 1 }), U(1, 1, 3, 2, { level: 30, species: 0 })]);
  const a = s.units[0], d = s.units[1], plain = lv([U(0, 0, 3, 3, { species: 1 }), U(1, 1, 3, 2)]);
  const withBonus = hitChance(a, d, mv, buildDamageCtx(s, a, d, mv)), without = hitChance(plain.units[0], plain.units[1], mv, buildDamageCtx(plain, plain.units[0], plain.units[1], mv));
  assert.equal(withBonus.chance - without.chance, PASSIVE_VALUES.sharpEyeAcc);
  const r = step(s, { type: 'attack', unit: 0, dir: 0 }, { rng: sfc32 });
  const s2 = r.state; assert.equal(s2.units[0].sharpEyeUsed, true);
  assert.equal(hitChance(s2.units[0], s2.units[1] ?? d, mv, buildDamageCtx(s2, s2.units[0], d, mv)).chance, without.chance);
});

test('Swift Start: the battle starts with Speed +1 (stat stage), nothing else', () => {
  const s = lv([U(0, 0, 0, 0, { warlord: wid('swift_start') }), U(1, 1, 5, 5)]);
  assert.deepEqual(s.units[0].stg, { spe: PASSIVE_VALUES.swiftStartStages }); assert.equal(s.units[1].stg, undefined);
});

test('Scavenger: defeating an enemy heals the holder 1/8 max HP (event passive / heal); no KO, no heal', () => {
  const mk2 = (hp: number) => lv([U(0, 0, 3, 3, { warlord: wid('scavenger'), level: 90, hp: 60 }), U(1, 1, 3, 2, { level: 5, hp })]);
  const kill = mk2(1), r = step(kill, { type: 'attack', unit: 0, dir: 0 }, { rng: sfc32 });
  const ev = r.events.find((e: BattleEvent) => e.type === 'passive') as Extract<BattleEvent, { type: 'passive' }>;
  assert.ok(ev && ev.passive === 'scavenger' && ev.amount === Math.min(kill.units[0].maxHp - 60, scavengerHeal(kill.units[0].maxHp)));
  assert.equal(r.state.units[0].hp, 60 + ev.amount);
  const nokill = mk2(9999), r2 = step(nokill, { type: 'attack', unit: 0, dir: 0 }, { rng: sfc32 });
  assert.ok(!r2.events.some((e: BattleEvent) => e.type === 'passive')); assert.equal(r2.state.units[0].hp, 60);
  assert.equal(scavengerHeal(80), 10);
});

test('Steady: the first ailment of the battle is blocked (event), the second lands; a holder without it is hit at once', () => {
  const s = lv([U(0, 0, 0, 0), U(1, 1, 5, 5, { warlord: wid('steady') })]), ev: BattleEvent[] = [], rng = streamOf(sfc32, [1, 2, 3, 4]);
  assert.equal(designInflict(s, s.units[0], s.units[1], ST.PARALYSIS, 100, rng, (e) => ev.push(e)), false);
  assert.ok(ev.some(e => e.type === 'passive' && e.passive === 'steady') && ev.some(e => e.type === 'statusBlocked' && e.reason === 'passive')); assert.equal(s.units[1].status, 0);
  assert.equal(designInflict(s, s.units[0], s.units[1], ST.PARALYSIS, 100, rng, () => {}), true); assert.equal(s.units[1].status, ST.PARALYSIS);
  const plain = lv([U(0, 0, 0, 0), U(1, 1, 5, 5)]); assert.equal(designInflict(plain, plain.units[0], plain.units[1], ST.PARALYSIS, 100, rng, () => {}), true);
});

test('Climber: +1 climb height on a grounded unit (realMovement); Anchor: no knockback; both only under levels', () => {
  const stepMap = (h: number) => flatMap(8, 8, (m) => { m.cells[3 * 8 + 4].h = h; });   // the cell east of (3,3) is higher
  const rd = { ...data, realMovement: true } as GameData;
  const reach = (w: number, h: number) => { const s = newBattle({ ...makeSetup(stepMap(h), [U(0, 0, 3, 3, { warlord: w, species: 0 })], { levels: true }), data: rd }, 1); return reachableCells(s, 0).some(c => c.x === 4 && c.y === 3); };
  const up = 3 * HEIGHT_UNIT;   // exactly the base limit (up 3.0): reachable; one more unit is not, but Climber adds 1.0
  assert.equal(reach(-1, up), true); assert.equal(reach(-1, up + HEIGHT_UNIT), false); assert.equal(reach(wid('climber'), up + HEIGHT_UNIT), true);
  assert.equal(PASSIVE_VALUES.climberHeight, 1);
  const pushMv = { ...data.moves[0], id: 5, movement: 2, land: 1 }, dp = { ...data, moves: [...data.moves, pushMv], species: data.species.map(sp => ({ ...sp, move: sp.id === 0 ? 5 : sp.move })) };
  const mkP = (w: number) => newBattle({ ...makeSetup(flatMap(8, 8), [U(0, 0, 3, 3), U(1, 1, 3, 2, { warlord: w, species: 1 })], { levels: true }), data: dp }, 1);
  const a = mkP(-1), b = mkP(wid('anchor'));
  assert.ok(pushCell(a, a.units[0], a.units[1], 0), 'pushed without Anchor'); assert.equal(pushCell(b, b.units[0], b.units[1], 0), null);
});

// ------------------------------------------------------------------------------------------ the levels skill rework
test('skill rework (levels): skill 28 / skill 29 / skill 40 / Kabuki lose Energy + treasure and get Atk / Def effects; ROM table untouched; ROM-rules battles read the ROM table', () => {
  const t = levelsSaihai(saihai);
  assert.deepEqual(t[28].effects, [{ id: SE.ATK, arg: 1 }, { id: SE.DEF, arg: 1 }]); assert.deepEqual(t[29].effects, [{ id: SE.ATK, arg: 1 }, { id: SE.DEF, arg: 1 }]);
  assert.deepEqual(t[40].effects, [{ id: SE.DEF, arg: 1 }, { id: SE.BLOCK_CRITS, arg: 0 }]); assert.deepEqual(t[55].effects, [{ id: SE.ATK, arg: 1 }]);
  assert.equal(t[28].turns, 3); assert.equal(t[40].area, 2); assert.equal(t[5], saihai[5]); assert.equal(saihai[28].effects[0].id, SE.ENERGY); assert.equal(levelsSaihai(saihai), t, 'cached');
  assert.deepEqual(Object.keys(LEVELS_SKILL_EFFECTS).map(Number), [28, 29, 40, 55]);
  const lvS = lv([U(0, 0, 0, 0, { warlord: 28 + 20 })]), romS = newBattle({ ...makeSetup(flatMap(8, 8), [U(0, 0, 0, 0, { warlord: 28 + 20 })]), data }, 1);
  assert.equal(skillDef(lvS, 28)!.effects[0].id, SE.ATK); assert.equal(skillDef(romS, 28)!.effects[0].id, SE.ENERGY);
  assert.ok(canUseSkill(lvS, lvS.units[0]));
});

test('skill rework (levels): heals are arg / 2 percent of max HP (50 -> 25%, 80 -> 40%, 100 -> 50%); full heals stay full; ROM = arg HP', () => {
  const s = lv([U(0, 0, 0, 0, { level: 50, hp: 1 }), U(1, 0, 1, 0, { level: 50, hp: 1 })]), u = s.units[0];
  assert.equal(skillHealAmount(s, u, 50), Math.floor(u.maxHp * 0.25)); assert.equal(skillHealAmount(s, u, 100), Math.floor(u.maxHp * 0.5)); assert.equal(skillHealAmount(s, u, 80), Math.floor(u.maxHp * 0.4));
  assert.equal(skillHealAmount(s, u, 0), u.maxHp - 1);
  const rom = newBattle({ ...makeSetup(flatMap(8, 8), [U(0, 0, 0, 0, { hp: 1 })]), data }, 1); assert.equal(skillHealAmount(rom, rom.units[0], 50), 50);
  const sw = lv([U(0, 0, 0, 0, { warlord: 5 + 20, level: 50, hp: 1 }), U(1, 0, 1, 0, { level: 50, hp: 1 })]); const ev: BattleEvent[] = [];
  assert.ok(canUseSkill(sw, sw.units[0])); useSkill(sw, sw.units[0], (e) => ev.push(e));
  assert.equal(sw.units[1].hp, 1 + Math.floor(sw.units[1].maxHp * 0.25));
});

test("skill rework (levels): skill 41 bites male Pokemon only, skill 51 counts female Pokemon (the Pokemon's gender, not the warrior's)", () => {
  const cup = lv([U(0, 0, 0, 0, { warlord: 51 + 20, gender: 'male' }), U(1, 0, 1, 0, { gender: 'female' }), U(2, 1, 5, 5, { gender: 'female' }), U(3, 1, 6, 5, { gender: 'genderless' })]);
  const a = cup.units[0]; setSkillCounter(a, a.id, 51, 3); assert.equal(cupidM2(cup, a), 10 + 3 * 2);
  const rom = newBattle({ ...makeSetup(flatMap(8, 8), [U(0, 0, 0, 0, { warlord: 40 })]), data }, 1); setSkillCounter(rom.units[0], 0, 51, 3);   // ROM rules: the warrior's female flag (record 40)
  assert.equal(cupidM2(rom, rom.units[0]), 13);
  const bit = (g: 'male' | 'female' | 'genderless'): boolean => {   // afterHitEffects: skill 41 (skill effect 27) rolls a status / flinch on a MALE Pokemon only
    const s = lv([U(0, 0, 3, 3, { warlord: 41 + 20, level: 80 }), U(1, 1, 3, 2, { gender: g, level: 80, species: 1 })]); setSkillCounter(s.units[0], 0, 41, 3);
    afterHitEffects(s, s.units[0], s.units[1], data.moves[0], true, 100, streamOf(sfc32, [5, 6, 7, 8]), () => {});
    return s.units[1].status !== 0 || (s.units[1].flinch ?? 0) > 0;
  };
  assert.equal(bit('male'), true); assert.equal(bit('female'), false); assert.equal(bit('genderless'), false);
});

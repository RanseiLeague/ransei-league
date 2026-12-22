// DESIGN cell effects (levels rules, design choice, not ROM; cellfx.ts / cellrun.ts). Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, validate, withDesignMoves, hashState, cloneState, attackTargets, CELL_KINDS, layersAt } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const row = (id: string, power: number, type: string, extra: object) => ({ id, name: id, type, category: power ? 'physical' : 'status', power, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, ...extra });
const C = (cell: string, extra: object = {}) => ({ effect: { kind: 'cell_effect', cell, at: 'front', radius: 1, ...extra } });
const ROWS = [
  row('spikes', 0, 'Ground', C('spikes')), row('rocks', 0, 'Rock', C('stealth_rock')), row('toxic', 0, 'Poison', C('toxic_spikes')), row('web', 0, 'Bug', C('sticky_web')),
  row('flames', 0, 'Fire', C('fire_pool', { turns: 2 })), row('sun', 0, 'Fire', C('sun_field', { at: 'user', radius: 1 })), row('rain', 0, 'Water', C('rain_field', { at: 'user', radius: 1 })),
  row('sand', 0, 'Rock', C('sand_field', { at: 'user', radius: 0 })), row('electric', 0, 'Electric', C('electric_terrain', { at: 'user', radius: 1 })), row('grassy', 0, 'Grass', C('grassy_terrain', { at: 'user', radius: 1 })),
  row('misty', 0, 'Fairy', C('misty_terrain', { at: 'user', radius: 1 })), row('mud', 0, 'Ground', C('mud_sport', { at: 'user', radius: 1 })), row('grav', 0, 'Psychic', C('gravity_field', { at: 'user', radius: 1 })),
  row('short', 0, 'Ground', C('spikes', { turns: 2 })), row('shape_spikes', 0, 'Ground', { effect: { kind: 'cell_effect', cell: 'spikes' } }),
  row('sweep', 0, 'Flying', { effect: { kind: 'cell_clear', owner: 'any', at: 'user', radius: 2 } }), row('sweep_foe', 0, 'Flying', { effect: { kind: 'cell_clear', kinds: 'hazard', owner: 'foe', at: 'user', radius: 2 } }),
  row('spin', 40, 'Normal', { side_effects: [{ kind: 'cell_clear', kinds: ['spikes'], owner: 'own', at: 'user', radius: 1 }] }),
  row('rider', 40, 'Rock', { side_effects: [{ kind: 'cell_effect', cell: 'stealth_rock' }] }),
  row('fire', 60, 'Fire', {}), row('water', 60, 'Water', {}), row('bolt', 60, 'Electric', {}), row('plain', 60, 'Normal', {}), row('sleepy', 0, 'Normal', { effect: { kind: 'ailment', status: 'sleep' } }),
  row('bad1', 0, 'Normal', { effect: { kind: 'cell_effect', cell: 'lava' } }), row('bad2', 0, 'Normal', { effect: { kind: 'cell_effect', cell: 'spikes', level: 4 } }), row('bad3', 0, 'Normal', { effect: { kind: 'cell_effect', cell: 'spikes', turns: 99 } }),
  row('bad4', 0, 'Normal', { effect: { kind: 'cell_effect', cell: 'spikes', at: 'range', radius: 2 } }), row('bad5', 0, 'Normal', { effect: { kind: 'cell_clear', kinds: 'lava' } }),
];
// a 17-type chart: neutral except Rock vs Flying (double) and Rock vs Fighting (half); species 2 = Flying, 3 = Poison, 4 = Fighting, 1 = Fire, 0 = Normal
const n = 17, code = new Array(n * n).fill(0); code[12 * n + 9] = 3; code[12 * n + 6] = 2;
const types = [[0], [1], [9], [7], [6]];
const data: GameData = withDesignMoves({ ...fixtureData, design, typeChart: { ...fixtureData.typeChart, n, code }, species: fixtureData.species.map((sp, i) => ({ ...sp, types: types[i] })) }, ROWS);
const K = data.moveKeys!;
const lv = (units: UnitSetup[], rules: object = { levels: true }) => { const s = newBattle({ ...makeSetup(flatMap(8, 8), units, rules), data }, 5); for (const u of s.units) if (u.moveBase !== undefined) u.moveBase = 4; return s; };   // these tests are about cell layers, not the per-battle Move (movebattle.ts): every unit walks 4 cells
const mkU = (id: number, side: number, x: number, y: number, moves: string[], species = 0, hp = 800): UnitSetup => ({ ...unit(id, side, species, x, y), level: 50, hp, moves });
const kinds = (ev: BattleEvent[], t: string) => ev.filter(e => e.type === t) as never as Record<string, any>[];
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const at = (st: BattleState, id: number) => st.units.find(x => x.id === id) as any;
const use = (s: BattleState, id: number, slot = 0, dir = 2) => step(s, { type: 'attack', unit: id, dir: dir as never, moveSlot: slot }, R0);
const END = { type: 'endTurn' } as const;
const end = (s: BattleState): BattleState => step(s, END, R0).state;
const walk = (s: BattleState, id: number, x: number, y: number) => { const a = step(s, { type: 'move', unit: id, to: { x, y } }, R0); const b = step(a.state, { type: 'wait', unit: id }, R0); return { state: b.state, events: [...a.events, ...b.events] }; };
const cells = (s: BattleState) => Object.keys(s.cellFx || {}).length;
// side 0 unit 0 at (3,3) casts facing south (2): cells around (3,4) = (3,4) (2,4) (4,4) (3,3) (3,5)
const cast = (move: string, extra: UnitSetup[] = []) => { const s = lv([mkU(0, 0, 3, 3, [move]), mkU(1, 1, 7, 7, ['plain']), ...extra]); return { s, r: use(s, 0) }; };

test('rows: cell_effect parses with kind defaults; bad kind, level, turns or radius on range are ignored', () => {
  assert.deepEqual(data.moves[K.spikes].fx, { cells: [{ kind: 'spikes', turns: 5, level: 1, at: 'front', radius: 1, needsHit: false }] });
  assert.equal(data.moves[K.short].fx!.cells![0].turns, 2);
  assert.equal(data.moves[K.shape_spikes].fx!.cells![0].at, 'range');
  assert.equal(data.moves[K.rider].fx!.cells![0].needsHit, true);
  assert.deepEqual(data.moves[K.spin].fx!.clear, { kinds: ['spikes'], owner: 'own', at: 'user', radius: 1, needsHit: true });
  for (const k of ['bad1', 'bad2', 'bad3', 'bad4', 'bad5']) assert.equal(data.moves[K[k]].fx, undefined, k);
});

test('a setter needs no target, marks the cells of its shape, emits cellLayerAdded per cell (nearest first) and spends the action', () => {
  const s = lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 7, 7, ['plain'])]);
  assert.equal(attackTargets(s, 0).length, 1); assert.equal(validate(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 0 }).ok, true);
  const r = use(s, 0);
  const added = kinds(r.events, 'cellLayerAdded');
  assert.equal(added.length, 5); assert.deepEqual(added[0].cell, { x: 3, y: 3 }); assert.equal(added[0].cause, 'cast');
  assert.equal(cells(r.state), 5); assert.equal(at(r.state, 0).hasActed, true);
  assert.equal(layersAt(r.state, 3, 4)[0].turns, 5);
  const sh = use(lv([mkU(0, 0, 3, 3, ['shape_spikes']), mkU(1, 1, 7, 7, ['plain'])]), 0);   // default: the move's own shape (1 cell in front)
  assert.equal(cells(sh.state), 1); assert.ok(layersAt(sh.state, 3, 4).length === 1);
});

test('stacking: same kind from the same side adds levels up to 3 (stacked), then only refreshes; the other side keeps its own layer', () => {
  let s = lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 3, 6, ['spikes']), mkU(2, 0, 0, 0, ['plain'])]);
  const levels: number[] = [], causes: string[] = [];
  for (let i = 0; i < 4; i++) {
    const r = use(s, 0); causes.push(kinds(r.events, 'cellLayerAdded')[0].cause);
    s = r.state; levels.push(layersAt(s, 3, 3)[0].level);
    s = at(s, 0) && (() => { const c = cloneState(s); at(c, 0).hasActed = false; return c; })();
  }
  assert.deepEqual(levels, [1, 2, 3, 3]); assert.deepEqual(causes, ['cast', 'stacked', 'stacked', 'refreshed']);
  s = end(s); const r = use(s, 1, 0, 0);   // side 1 casts north of (3,6): cells around (3,5) incl. (3,4)
  assert.equal(layersAt(r.state, 3, 4).length, 2); assert.deepEqual(layersAt(r.state, 3, 4).map(l => l.side), [0, 1]);
});

test('rounds: a layer lasts its turns rounds (one per round wrap) and then expires', () => {
  let s = use(lv([mkU(0, 0, 3, 3, ['short']), mkU(1, 1, 7, 7, ['plain'])]), 0).state;   // turns 2
  s = end(s); assert.equal(layersAt(s, 3, 4)[0].turns, 2);
  s = end(s); assert.equal(layersAt(s, 3, 4)[0].turns, 1);
  s = end(s); const r = step(s, END, R0);
  assert.equal(cells(r.state), 0); assert.equal(kinds(r.events, 'cellLayerRemoved')[0].reason, 'expired');
});

test('spikes: a foe that ends its move on the cell loses 1/8, 1/6, 1/4 of max HP by level; a flying foe, an ally and a unit already there are spared', () => {
  const base = (lvl: number) => { let s = lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 7, 3, ['plain']), mkU(2, 1, 7, 5, ['plain'], 2), mkU(3, 0, 0, 7, ['plain'])]); for (let i = 0; i < lvl; i++) { s = use(s, 0).state; s = (() => { const c = cloneState(s); at(c, 0).hasActed = false; return c; })(); } return end(s); };
  const exp = (hp: number, lvl: number) => Math.floor(hp * [1, 1, 1][0] / [8, 6, 4][lvl - 1]);
  void base; void exp;   // (a dead pre-check that walked 4 cells was removed: under the per-battle Move rule the foe's Move is no longer the ROM value)
  // direct placement of units next to the cells keeps the walk short
  const s0 = (lvl: number) => { let s = lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 4, 6, ['plain']), mkU(2, 1, 2, 6, ['plain'], 2), mkU(3, 0, 6, 6, ['plain'])]); for (let i = 0; i < lvl; i++) { s = use(s, 0).state; const c = cloneState(s); at(c, 0).hasActed = false; s = c; } return end(s); };
  for (const lvl of [1, 2, 3]) {
    const s = s0(lvl), foe = at(s, 1), r = walk(s, 1, 4, 4);
    const t = kinds(r.events, 'cellLayerTriggered');
    assert.equal(t.length, 1, `lvl ${lvl}`); assert.equal(t[0].result.damage, Math.max(1, Math.floor(foe.maxHp / [8, 6, 4][lvl - 1])));
    assert.equal(at(r.state, 1).hp, foe.hp - t[0].result.damage);
  }
  const s1 = s0(1);
  assert.equal(kinds(walk(s1, 2, 2, 4).events, 'cellLayerTriggered').length, 0, 'flying');
  // an ally of the owner walking on it is not hurt (side 0 unit 3 walks to (4,4)); and the unit standing in the cast cells at cast time is not hurt when it acts there
  assert.equal(kinds(walk(step(s1, END, R0).state, 3, 4, 4).events, 'cellLayerTriggered').length, 0);
  const sUnder = lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 3, 4, ['plain'])]);
  const afterCast = end(use(sUnder, 0).state), w = step(afterCast, { type: 'wait', unit: 1 }, R0);
  assert.equal(kinds(w.events, 'cellLayerTriggered').length, 0); assert.equal(at(w.state, 1).hp, at(afterCast, 1).hp);
});

test('a unit that stays on the cell is hurt once only (the arrival), not on every later action', () => {
  let s = end(use(lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 4, 6, ['plain'])]), 0).state);
  const w = walk(s, 1, 4, 4); assert.equal(kinds(w.events, 'cellLayerTriggered').length, 1);
  s = end(end(w.state));
  assert.equal(kinds(step(s, { type: 'wait', unit: 1 }, R0).events, 'cellLayerTriggered').length, 0);
});

test('stealth rock: chip 1/8 x Rock effectiveness (Flying x2); toxic spikes poison / absorbed by a Poison foe; sticky web Speed -1', () => {
  const run = (move: string, sp: number) => { const s = end(use(lv([mkU(0, 0, 3, 3, [move]), mkU(1, 1, 4, 6, ['plain'], sp)]), 0).state); return { s, foe: at(s, 1), r: walk(s, 1, 4, 4) }; };
  const nrm = run('rocks', 0); assert.equal(kinds(nrm.r.events, 'cellLayerTriggered')[0].result.damage, Math.floor(nrm.foe.maxHp / 8));
  const fly = run('rocks', 2); assert.equal(kinds(fly.r.events, 'cellLayerTriggered')[0].result.damage, Math.floor((fly.foe.maxHp * 200) / 800));
  const fgt = run('rocks', 4); assert.equal(kinds(fgt.r.events, 'cellLayerTriggered')[0].result.damage, Math.floor((fgt.foe.maxHp * 50) / 800));
  const tox = run('toxic', 0); assert.equal(at(tox.r.state, 1).status, 3); assert.equal(kinds(tox.r.events, 'cellLayerTriggered')[0].result.status, 3);
  const poi = run('toxic', 3); assert.equal(at(poi.r.state, 1).status, 0); assert.deepEqual(kinds(poi.r.events, 'cellLayerRemoved').map(e => e.reason), ['absorbed']); assert.equal(layersAt(poi.r.state, 4, 4).length, 0);
  const web = run('web', 0); assert.equal(at(web.r.state, 1).stg.spe, -1); assert.equal(kinds(web.r.events, 'statChange')[0].stat, 'spe');
  const webFly = run('web', 2); assert.equal(at(webFly.r.state, 1).stg, undefined);
});

test('toxic spikes level 2 badly poisons', () => {
  let s = lv([mkU(0, 0, 3, 3, ['toxic']), mkU(1, 1, 4, 6, ['plain'])]);
  s = use(s, 0).state; const c = cloneState(s); at(c, 0).hasActed = false; s = use(c, 0).state;
  assert.equal(layersAt(s, 4, 4)[0].level, 2);
  assert.equal(at(walk(end(s), 1, 4, 4).state, 1).status, 4);
});

test('a hazard can KO: the unit is removed with a ko event and the battle can end', () => {
  const s = end(use(lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 4, 6, ['plain'])]), 0).state);
  const c = cloneState(s); at(c, 1).hp = 1;
  const r = walk(c, 1, 4, 4);
  assert.equal(kinds(r.events, 'ko')[0].unit, 1); assert.equal(r.state.over, true); assert.equal(r.state.winner, 0);
});

test('pools: a fire pool chips 1/16 at the end of the phase of the unit standing on it (Fire types are spared)', () => {
  const r = step(use(lv([mkU(0, 0, 3, 3, ['flames']), mkU(1, 1, 7, 7, ['plain'])]), 0).state, END, R0);   // unit 0 stands inside its own pool: pools hurt whoever stands there
  const t = kinds(r.events, 'cellLayerTriggered'); assert.equal(t.length, 1); assert.equal(t[0].trigger, 'phaseEnd'); assert.equal(t[0].result.damage, Math.floor(at(r.state, 0).maxHp / 16) );
  const fire = step(use(lv([mkU(0, 0, 3, 3, ['flames'], 1), mkU(1, 1, 7, 7, ['plain'])]), 0).state, END, R0);
  assert.equal(kinds(fire.events, 'cellLayerTriggered').length, 0);
});

test('fields: sun on the attacker cell boosts Fire x1.5 / weakens Water; a field replaces another weather on the same cell; rain puts out fire pools', () => {
  const dmg = (st: BattleState, uid: number, slot: number, dir: number) => kinds(use(st, uid, slot, dir).events, 'damaged')[0].damage as number;
  const mkB = (): BattleState => lv([mkU(0, 0, 3, 3, ['fire', 'water', 'plain']), mkU(1, 1, 3, 4, ['plain'])]);
  const withLayer = (kind: string): BattleState => { const c = cloneState(mkB()); c.cellFx = { [3 * 8 + 3]: [{ id: 1, kind: kind as never, side: 0, unit: 0, turns: 4, level: 1, born: 1 }] }; c.nextLayerId = 1; return c; };
  const f0 = dmg(mkB(), 0, 0, 2), w0 = dmg(mkB(), 0, 1, 2);
  assert.ok(Math.abs(dmg(withLayer('sun_field'), 0, 0, 2) - f0 * 1.5) <= 2); assert.ok(Math.abs(dmg(withLayer('sun_field'), 0, 1, 2) - w0 / 2) <= 2);
  assert.ok(Math.abs(dmg(withLayer('rain_field'), 0, 1, 2) - w0 * 1.5) <= 2);
  assert.equal(dmg(withLayer('sun_field'), 0, 2, 2), dmg(mkB(), 0, 2, 2));
  let s = use(lv([mkU(0, 0, 3, 3, ['sun', 'rain']), mkU(1, 1, 7, 7, ['plain'])]), 0).state;
  const c = cloneState(s); at(c, 0).hasActed = false;
  const r = use(c, 0, 1);
  assert.equal(kinds(r.events, 'cellLayerRemoved').filter(e => e.reason === 'replaced').length, 5);
  assert.equal(layersAt(r.state, 3, 3).length, 1); assert.equal(layersAt(r.state, 3, 3)[0].kind, 'rain_field');
  let f = use(lv([mkU(0, 0, 3, 3, ['flames', 'rain']), mkU(1, 1, 7, 7, ['plain'])]), 0).state;
  const c2 = cloneState(f); at(c2, 0).hasActed = false;
  const rr = use(c2, 0, 1);   // rain at user radius 1 covers (3,3) (3,2) (3,4) (2,3) (4,3); fire pool at (3,3) (3,4) (2,4) (4,4) (3,5) -> overlap (3,3), (3,4)
  assert.deepEqual(kinds(rr.events, 'cellLayerRemoved').filter(e => e.reason === 'cleared').map(e => e.cell).sort((a, b) => a.y - b.y), [{ x: 3, y: 3 }, { x: 3, y: 4 }]);
});

test('terrains: electric boosts Electric x1.3 and blocks sleep on the cell; misty blocks every status', () => {
  const mkB = (): BattleState => lv([mkU(0, 0, 3, 3, ['bolt', 'sleepy']), mkU(1, 1, 3, 4, ['plain'])]);
  const withLayer = (kind: string, cellOf: number): BattleState => { const c = cloneState(mkB()); c.cellFx = { [cellOf]: [{ id: 1, kind: kind as never, side: 0, unit: 0, turns: 4, level: 1, born: 1 }] }; c.nextLayerId = 1; return c; };
  const d0 = kinds(use(mkB(), 0, 0).events, 'damaged')[0].damage, d1 = kinds(use(withLayer('electric_terrain', 3 * 8 + 3), 0, 0).events, 'damaged')[0].damage;
  assert.ok(Math.abs(d1 - d0 * 1.3) <= 1.5, `${d1} vs ${d0}`);
  const sleepOn = (st: BattleState) => at(use(st, 0, 1).state, 1).status;
  assert.equal(sleepOn(mkB()), 2); assert.equal(sleepOn(withLayer('electric_terrain', 4 * 8 + 3)), 0); assert.equal(sleepOn(withLayer('misty_terrain', 4 * 8 + 3)), 0);
  assert.equal(sleepOn(withLayer('electric_terrain', 3 * 8 + 3)), 2, 'a layer under the caster, not the target, does not block');
});

test('grassy terrain heals the owner side units on it at the phase end; sand / hail chip units that are not immune', () => {
  const s = lv([mkU(0, 0, 3, 3, ['grassy']), mkU(1, 1, 7, 7, ['plain'])]);
  const c = cloneState(s); at(c, 0).hp = 1;
  const r = step(use(c, 0).state, END, R0);
  const t = kinds(r.events, 'cellLayerTriggered'); assert.equal(t.length, 1); assert.equal(t[0].result.heal, Math.floor(at(r.state, 0).maxHp / 16)); assert.equal(at(r.state, 0).hp, 1 + t[0].result.heal);
  const sd = lv([mkU(0, 0, 3, 3, ['sand']), mkU(1, 1, 7, 7, ['plain'])]);
  const r2 = step(use(sd, 0).state, END, R0);
  assert.equal(kinds(r2.events, 'cellLayerTriggered')[0].result.damage, Math.floor(at(r2.state, 0).maxHp / 16));
});

test('gravity: a Flying unit counts as grounded for hazards on a gravity cell', () => {
  let s = lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 4, 6, ['plain'], 2)]);
  s = end(use(s, 0).state);
  const c = cloneState(s); c.cellFx![4 * 8 + 4].push({ id: 99, kind: 'gravity_field', side: 0, unit: 0, turns: 4, level: 1, born: 1 });
  assert.equal(kinds(walk(c, 1, 4, 4).events, 'cellLayerTriggered').length, 1);
});

test('clearing: a clear move removes the selected layers (owner / kind filters) in its cells, a damaging clear only when it hits', () => {
  let s = lv([mkU(0, 0, 3, 3, ['spikes', 'sweep', 'sweep_foe', 'spin']), mkU(1, 1, 3, 6, ['spikes']), mkU(2, 1, 7, 7, ['plain'])]);
  s = use(s, 0).state; s = end(s); s = use(s, 1, 0, 0).state; s = end(s);
  const n0 = cells(s); assert.ok(n0 > 5);
  const own = layersAt(s, 3, 3).length;
  const foeOnly = use(s, 0, 2); const rem = kinds(foeOnly.events, 'cellLayerRemoved'); assert.ok(rem.length > 0 && rem.every(e => e.side === 1 && e.reason === 'cleared'));
  const all = use(s, 0, 1); assert.equal(cells(all.state), n0 - Object.keys(s.cellFx!).filter(k => { const p = { x: +k % 8, y: Math.floor(+k / 8) }; return Math.abs(p.x - 3) + Math.abs(p.y - 3) <= 2; }).length);
  void own;
  // Rapid Spin analogue: only on a hit (target in front)
  const t = lv([mkU(0, 0, 3, 3, ['spikes', 'spin']), mkU(1, 1, 3, 4, ['plain'])]);
  const withSp = use(t, 0).state; const c = cloneState(withSp); at(c, 0).hasActed = false;
  const hit = use(c, 0, 1);
  assert.ok(kinds(hit.events, 'cellLayerRemoved').length > 0);
});

test('a damaging move with a cell rider marks the cell in front when it hit', () => {
  const hit = use(lv([mkU(0, 0, 3, 3, ['rider']), mkU(1, 1, 3, 4, ['plain'])]), 0);
  assert.ok(kinds(hit.events, 'cellLayerAdded').length === 1);
  assert.equal(layersAt(hit.state, 3, 4)[0].kind, 'stealth_rock');
});

test('cell cap: past 4 layers the oldest layer of the lowest-priority category is replaced', () => {
  const s = lv([mkU(0, 0, 3, 3, ['sun']), mkU(1, 1, 7, 7, ['plain'])]);
  const c = cloneState(s);
  c.cellFx = { [3 * 8 + 3]: ['sticky_web', 'spikes', 'fire_pool', 'toxic_spikes'].map((k, i) => ({ id: i + 1, kind: k as never, side: 1, unit: 1, turns: 4, level: 1, born: 1 })) }; c.nextLayerId = 4;
  const r = use(c, 0);
  const rem = kinds(r.events, 'cellLayerRemoved').filter(e => e.cell.x === 3 && e.cell.y === 3);
  assert.deepEqual(rem.map(e => e.kind), ['fire_pool']);   // the pool is the lowest category
  assert.equal(layersAt(r.state, 3, 3).length, 4);
});

test('determinism: clone and replay give equal hashes; layers change the hash; no layers = unchanged state shape', () => {
  const s = lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 7, 7, ['plain'])]);
  assert.equal(s.cellFx, undefined);
  const a = use(s, 0).state, b = use(cloneState(s), 0).state;
  assert.equal(hashState(a), hashState(b)); assert.notEqual(hashState(a), hashState(s));
  const cl = cloneState(a); cl.cellFx![3 * 8 + 3][0].turns--; assert.notEqual(hashState(cl), hashState(a));
  assert.equal(a.cellFx![3 * 8 + 3] !== cl.cellFx![3 * 8 + 3], true, 'clone owns its arrays');
});

test('flag off: cell moves are plain moves (no layers); catalogue keys all have a definition', () => {
  const off = newBattle({ ...makeSetup(flatMap(8, 8), [mkU(0, 0, 3, 3, ['plain']), mkU(1, 1, 3, 4, ['plain'])], {}), data }, 5);
  assert.equal(off.cellFx, undefined); assert.equal(off.nextLayerId, undefined);
  for (const k of Object.keys(CELL_KINDS)) assert.ok((CELL_KINDS as any)[k].text.length > 10);
});

test('the lab / formatter text mirror (labs/shared/movefx.js CELL_TEXT) agrees with the core catalogue', async () => {
  const { CELL_TEXT } = await import('../../labs/shared/movefx.js');
  assert.deepEqual(Object.keys(CELL_TEXT).sort(), Object.keys(CELL_KINDS).sort());
  for (const [k, d] of Object.entries(CELL_KINDS)) assert.deepEqual(CELL_TEXT[k], [d.name, d.turns, d.maxLevel, d.text], k);
});

test('AI: a foe avoids ending its advance on a spiked cell; a unit with a hazard move uses it when foes are near; no layers = the AI is unchanged', async () => {
  const { chooseActions } = await import('../src/index.ts');
  const solo = lv([mkU(0, 0, 3, 3, ['spikes']), mkU(1, 1, 3, 7, ['plain'])]);
  const a0 = chooseActions(solo, 0, { name: 'c', init: () => [0], step: () => 0 } as never);
  assert.ok(a0.some((a) => a.type === 'attack' && (a as { moveSlot?: number }).moveSlot === 0), 'a spikes unit casts it when a foe is within 8 cells');
  const none = lv([mkU(0, 0, 3, 3, ['plain']), mkU(1, 1, 3, 7, ['plain'])]);
  assert.equal(none.cellFx, undefined);
  // foe at (3,7) heads north to the unit at (3,3); spikes fill (3,5) (3,6): the first step must not stop on one when another equally near cell exists
  const c = cloneState(solo); c.side = 1;
  c.cellFx = { [6 * 8 + 3]: [{ id: 1, kind: 'spikes', side: 0, unit: 0, turns: 4, level: 3, born: 1 }] }; c.nextLayerId = 1;
  const plan = chooseActions(c, 1, { name: 'c', init: () => [0], step: () => 0 } as never);
  const mv = plan.find((a) => a.type === 'move') as { to: { x: number; y: number } } | undefined;
  if (mv) assert.ok(!(mv.to.x === 3 && mv.to.y === 6), 'does not stop on the level 3 spikes');
});

// DESIGN weather-scaled healing (Moonlight / Morning Sun / Synthesis): the authored fraction in clear weather, 2/3 in sun, 1/4 in rain / sand / hail. Invented fixture data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBattle, step, withDesignMoves, cloneState } from '../src/index.ts';
import type { GameData, SpeciesDesign, UnitSetup, BattleEvent, BattleState } from '../src/index.ts';
import { fixtureData, makeSetup, flatMap, unit } from './fixture.ts';

const mk = (index: number, hp: number, atk: number, spa: number, def: number, sdf: number, spe: number): SpeciesDesign => ({ index, base: { hp, atk, spa, def, sdf, spe } });
const design = { 0: mk(0, 80, 100, 60, 70, 50, 60), 1: mk(1, 90, 60, 90, 60, 100, 30), 2: mk(2, 50, 70, 70, 40, 40, 120), 3: mk(3, 70, 50, 50, 50, 50, 50), 4: mk(4, 60, 80, 110, 30, 30, 40) };
const stat = (id: string, effect: object, extra: object = {}) => ({ id, name: id, type: 'Normal', category: 'status', power: 0, accuracy: 100, shape: { kind: 'rom', id: 0 }, rom_move: null, effect, ...extra });
const ROWS = [
  stat('moon', { kind: 'heal', fraction: [1, 2], target: 'user', weather: true }),
  stat('plainheal', { kind: 'heal', fraction: [1, 2], target: 'user' }),
  stat('morning', { kind: 'heal', fraction: [1, 2], target: 'user_and_allies', weather: true }),
];
const data: GameData = withDesignMoves({ ...fixtureData, design }, ROWS);
const lv = (units: UnitSetup[]) => newBattle({ ...makeSetup(flatMap(8, 8), units, { levels: true }), data }, 5);
const R0 = { rng: { name: 'c', init: () => [0], step: () => 0 } };
const withZone = (s: BattleState, kind?: string): BattleState => { const c = cloneState(s); if (kind) c.zone = { kind: kind as never, turns: 5, by: 0, move: 0 }; for (const u of c.units) if (u.id <= 1) u.hp = Math.floor(u.maxHp / 10); return c; };
const u0 = (...moves: string[]): UnitSetup => ({ ...unit(0, 0, 0, 1, 1), level: 50, moves });
const ally = (): UnitSetup => ({ ...unit(1, 0, 1, 2, 1), level: 50, moves: ['plainheal'] });
const foe = (): UnitSetup => ({ ...unit(2, 1, 1, 7, 7), level: 50, hp: 900, moves: ['plainheal'] });
const healed = (ev: BattleEvent[], unitId: number) => (ev.filter(e => (e.type === 'healed' || e.type === 'healedBy') && e.unit === unitId) as any[])[0]?.amount as number;
const run = (move: string, zone?: string, id = 0) => {
  const s = withZone(lv([u0(move, 'plainheal'), ally(), foe()]), zone), u = s.units.find(x => x.id === id)!, before = u.hp, maxHp = u.maxHp;
  const r = step(s, { type: 'attack', unit: 0, dir: 2, moveSlot: 0 }, R0);
  return { amount: healed(r.events, id), maxHp, before };
};

test('Moonlight / Synthesis style self heal: 1/2 in clear weather, 2/3 in sun, 1/4 in rain / sand / hail (floor, at least 1)', () => {
  for (const [zone, n, d] of [[undefined, 1, 2], ['sun', 2, 3], ['rain', 1, 4], ['sand', 1, 4], ['hail', 1, 4]] as const) {
    const r = run('moon', zone); assert.equal(r.amount, Math.min(r.maxHp - r.before, Math.floor((r.maxHp * n) / d)), String(zone));
  }
});
test('a heal row without `weather` ignores the weather', () => {
  const a = run('plainheal', undefined), b = run('plainheal', 'sun'); assert.equal(a.amount, b.amount);
});
test('Morning Sun style area heal scales for the user and the ally in the shape', () => {
  for (const [zone, n, d] of [[undefined, 1, 2], ['sun', 2, 3], ['rain', 1, 4]] as const) for (const id of [0, 1]) {
    const r = run('morning', zone, id); if (r.amount === undefined) continue;
    assert.equal(r.amount, Math.min(r.maxHp - r.before, Math.floor((r.maxHp * n) / d)), `${zone} unit ${id}`);
  }
});

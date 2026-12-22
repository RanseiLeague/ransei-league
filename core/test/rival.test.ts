import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRun, pickStarter, pickWarrior, battleRequest, applyBattleResult, currentNode, serializeRun, parseRun, runJumpTo, placeAt, evolveCheck, RIVAL_MEETINGS, RIVAL, markRivalNodes, generateNodes, STAGES, MAX_ARMY } from '../src/index.ts';
import type { RunData, RunSpecies, RunWarlord, RunState } from '../src/index.ts';

function fixture(): RunData {
  const species: RunSpecies[] = [];
  const add = (name: string, types: number[], base: number, evo: number[], catchRate = 100, evoT: { to: number; conds: { t: 'link'; q: number }[] }[] = []) =>
    species.push({ id: species.length, name, hp: base, atk: base, def: base, spd: base, types, catchRate, legend: false, evolvesTo: evo, evo: evoT, valid: true });
  for (let l = 0; l < 12; l++) { const id = species.length, t = [l % 8]; const base = 90 + (l % 4) * 5;
    add('S1_' + l, t, base, [id + 1], 100, [{ to: id + 1, conds: [{ t: 'link', q: 60 }] }]); add('S2_' + l, t, base + 20, [id + 2], 100, [{ to: id + 2, conds: [{ t: 'link', q: 80 }] }]); add('S3_' + l, t, base + 40, []); }
  for (let k = 0; k < 8; k++) add('Wild' + k, [k], 80 + k * 10, [], 255 - k * 30);
  const warlords: RunWarlord[] = [];
  for (let w = 0; w < 60; w++) warlords.push({ id: w, name: 'W' + w, group: w + 2, female: false, rank: 1, types: [w % 8], capacity: 5, skill: -1, nextRank: -1, maxSync: species.map((s, i) => 60 + ((w * 13 + i * 17) % 41)) });
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'I' + i, buy: (1 + (i % 10)) * 100 + i, purchase: i < 30, valid: true, effect: 10 }));
  return { species, warlords, items };
}
const data = fixture();
const started = (seed: number): RunState => { const r = newRun(data, seed); pickStarter(r, data, 0); pickWarrior(r, data, 0); return r; };
const rivalNode = (r: RunState, m: number): [number, number] => { for (let s = 0; s < STAGES; s++) { const k = r.nodes[s].findIndex(n => n.rival === m); if (k >= 0) return [s, k]; } throw new Error('no meeting ' + m); };
const goto = (r: RunState, m: number) => { const [st, nd] = rivalNode(r, m); placeAt(r, st, nd); };

test('the first node is the rival; meetings sit where configured', () => {
  const r = started(7);
  assert.deepEqual(rivalNode(r, 0), [0, 0]); assert.equal(currentNode(r).type, 'trainer');
  assert.equal(r.nodes.flat().filter(n => n.rival !== undefined).length, RIVAL_MEETINGS.length);
  assert.deepEqual(RIVAL_MEETINGS.map((_, i) => rivalNode(r, i)[0]), [0, 1, 2, 4, 6, 7]);
  assert.equal(r.nodes[7].find(n => n.rival === 5)?.type, 'trainer'); assert.equal(r.nodes[8].some(n => n.rival !== undefined), false);   // the sixth meeting is in the Gym 8 segment; Elite holds boss Routes only
  const q = markRivalNodes(generateNodes(7), 7, [{ stage: 3 }]); assert.equal(q[3].filter(n => n.rival === 0).length, 1);
});
test('deterministic, and never the player\'s starter or warrior', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const a = started(seed), b = started(seed);
    assert.equal(serializeRun(a), serializeRun(b));
    assert.notEqual(a.rival!.starter, a.start.starter); assert.ok(a.start.triple.includes(a.rival!.starter));
    assert.notEqual(a.rival!.warlord, a.army[0].warlord); assert.match(a.rival!.name, /^Rival W/);
    const q = battleRequest(a, data); assert.equal(q.rival, 0); assert.equal(q.enemy.length, 1); assert.equal(q.enemy[0].species, a.rival!.starter);
  }
});
test('the team grows between meetings and the starter evolves; one new Pokemon at set meetings', () => {
  const r = started(3); const first = battleRequest(r, data).enemy[0].link; const sp0 = r.rival!.team[0].species;
  const size: number[] = [], strength: number[] = [];
  for (let m = 0; m < RIVAL_MEETINGS.length; m++) {
    goto(r, m); const q = battleRequest(r, data); size.push(r.rival!.team.length); strength.push(q.enemy[0].link);
    assert.ok(q.enemy.length >= 1 && q.enemy.length <= MAX_ARMY);
  }
  assert.deepEqual(size, [1, 2, 3, 4, 5, 6]); assert.ok(strength[5] >= first);
  assert.notEqual(r.rival!.team[0].species, sp0);        // evolved by the ROM conditions (fixture: Link / stats thresholds)
  assert.equal(data.species[r.rival!.team[0].species].name.split('_')[1], data.species[sp0].name.split('_')[1]);   // same line
  assert.equal(r.rival!.team[0].warlord, r.rival!.warlord);
  const again = JSON.stringify(r.rival); goto(r, 5); battleRequest(r, data); assert.equal(JSON.stringify(r.rival), again);   // idempotent
});
test('result: win pays extra and logs, loss ends the run; serialisation round-trips', () => {
  const r = started(5), money = r.money; battleRequest(r, data);
  applyBattleResult(r, data, { won: true });
  assert.ok(r.money > money); assert.deepEqual(r.rival!.log, [{ meeting: 0, stage: 0, won: true }]);
  const back = parseRun(serializeRun(r)); assert.deepEqual(back.rival, r.rival); assert.equal(back.nodes[0][0].rival, 0);
  const l = started(5); battleRequest(l, data); applyBattleResult(l, data, { won: false }); assert.equal(l.status, 'lost'); assert.equal(l.rival!.log[0].won, false);
  const j = runJumpTo(data, 9, { gym: 4, node: 0 }); assert.ok(j.rival); goto(j, 3); assert.equal(battleRequest(j, data).rival, 3);
});

test('tutorial rival: meeting 0 is weaker than the curve by RIVAL.meetingScale, later meetings are not', () => {
  assert.ok(RIVAL.meetingScale[0] < 1 && RIVAL.meetingScale[0] > 0); assert.equal(RIVAL.meetingScale[1] ?? 1, 1);
});

test('tutorial rival kit (9.14): a kit with no non-damaging move gets the earliest Gen V status move; kits that have one are untouched', async () => {
  const { tutorialStatusMove } = await import('../src/index.ts');
  const rl = { design: { 7: { dex: 70 } }, learnsets: { 70: { dex: 70, level: [{ lv: 1, move: 1 }, { lv: 1, move: 2 }, { lv: 3, move: 9 }, { lv: 6, move: 8 }, { lv: 30, move: 7 }] } }, damagingMoves: new Set([1, 2, 7]) } as never;
  const a: (number | null)[] = [1, 2, null, null]; tutorialStatusMove(rl, 7, 5, a); assert.deepEqual(a, [1, 2, 9, null]);   // earliest non-damaging move fills the empty slot
  const full: (number | null)[] = [1, 2, 1, 2]; tutorialStatusMove(rl, 7, 5, full); assert.deepEqual(full, [1, 2, 1, 9]);   // a full kit loses its last slot
  const has: (number | null)[] = [1, 9, null, null]; tutorialStatusMove(rl, 7, 5, has); assert.deepEqual(has, [1, 9, null, null]);
});

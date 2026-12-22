// node --test labs/singleplayer/splashplan.test.mjs : what the run's pre-battle splash shows (splashplan.js) and the onStage hook of arenaload.js.
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { splashApplies, sideOf, speciesOf, mineOf } from './splashplan.js';

const unit = (species, extra = {}) => ({ species, level: 20, moves: [1, 2, 3, 4], ...extra });
test('trainer, gym, elite, champion and rival fights get the splash; wild and empty requests do not', () => {
  for (const kind of ['trainer', 'gym', 'elite', 'champion']) assert.equal(splashApplies({ kind, enemy: [unit(1)] }), true, kind);
  assert.equal(splashApplies({ kind: 'trainer', rival: 2, enemy: [unit(1)] }), true);
  assert.equal(splashApplies({ kind: 'wild', enemy: [unit(1)] }), false);
  assert.equal(splashApplies({ kind: 'gym', enemy: [] }), false); assert.equal(splashApplies(null), false);
});
test('leaders: gym / elite / champion show their warlord, rival the rival, a plain trainer no portrait', () => {
  const name = id => 'W' + id;
  assert.deepEqual(sideOf({ kind: 'gym', leader: 7 }, {}, name), { kind: 'gym', leader: 7, enc: { kind: 'gym', role: 'Gym Leader', plate: 'W7', sub: 'Gym Leader' } });
  assert.equal(sideOf({ kind: 'elite', leader: 30 }, {}, name).enc.sub, 'Elite Four'); assert.equal(sideOf({ kind: 'champion', leader: 40 }, {}, name).enc.sub, 'Champion');
  const r = sideOf({ kind: 'trainer', rival: 1, leader: 99 }, { rival: { warlord: 12 } }, name); assert.equal(r.kind, 'rival'); assert.equal(r.leader, 12); assert.equal(r.enc.plate, 'W12');
  const t = sideOf({ kind: 'trainer', leader: 55 }, {}, name); assert.equal(t.leader, null); assert.equal(t.enc.plate, 'Trainer');
  const u = sideOf({ kind: 'trainer', leader: -1, enemy: [{ species: 1, warlord: 115 }, { species: 2, warlord: 3 }] }, {}, name); assert.equal(u.leader, 115); assert.equal(u.enc.plate, 'Trainer');   // first unit's warrior, not named
});
test('only species leave the request: no level, move, stat or count text in the splash data', () => {
  const rq = { kind: 'gym', leader: 7, enemy: [unit(5), unit(9)], player: [unit(1)] };
  assert.deepEqual(speciesOf(rq.enemy), [5, 9]);
  const side = sideOf(rq, {}, id => 'W' + id); assert.doesNotMatch(JSON.stringify(side), /\d+ v \d+|Lv|level|Pokémon,/i);
});
test('the own team is the whole army (levels run), at most six', () => {
  const army = Array.from({ length: 8 }, (_, i) => unit(i + 1));
  assert.deepEqual(mineOf({ player: [unit(99)] }, { levels: true, army }), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(mineOf({ player: [unit(99)] }, { levels: false, army: [] }), [99]);
});
test('prepareArena reports resolve, wait, enter, ready through onStage and drops the dim box when it is set (source check)', () => {
  const src = readFileSync(new URL('./arenaload.js', import.meta.url), 'utf8');
  const at = id => src.indexOf(`stage('${id}')`);
  assert.ok(at('resolve') > 0 && at('resolve') < at('wait') && at('wait') < at('enter'), 'stage order');
  assert.match(src, /onStage\?\.\('ready'\)/); assert.match(src, /if \(!onStage\) \{ if \(!box\)/);
});
test('pre-battle panels no longer carry the enemy: no enemy count / level / team / leader name on the route card or the rival screen (source check)', () => {
  const area = readFileSync(new URL('./areamap.js', import.meta.url), 'utf8'), rival = readFileSync(new URL('./rival.js', import.meta.url), 'utf8');
  assert.doesNotMatch(area, /Enemy: \$\{/); assert.doesNotMatch(area, /Leader: '/); assert.doesNotMatch(area, /teamPreview\(q\.enemy/);
  assert.doesNotMatch(rival, /teamRow|rq\.enemy\.length\} v/);
});

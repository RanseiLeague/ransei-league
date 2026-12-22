// Node checks for the dynamic layering (layers.js), no ROM needed: node labs/shared/sound/layers_test.mjs
import { LayerDirector, pickTracks, LAYER_CFG } from './layers.js';
let bad = 0; const fail = (m) => { bad++; console.log('FAIL', m); };
const lcg = (s) => () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
const tracks = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
// 1. foundation heuristic
const info = [{ id: 0, notes: 100, mean: 70, drum: false }, { id: 1, notes: 3, mean: 20, drum: false }, { id: 2, notes: 200, mean: 40, drum: true }, { id: 3, notes: 150, mean: 30, drum: false }];
const pk = pickTracks(info); if (pk.foundation !== 2 || pk.ids.includes(1)) fail('foundation / dense: ' + JSON.stringify(pk));
const pk2 = pickTracks(info.map((t) => ({ ...t, drum: false }))); if (pk2.foundation !== 3) fail('lowest register foundation ' + pk2.foundation);
// 2. build / full / shuffle timeline over 30 simulated minutes, many seeds
for (let seed = 1; seed <= 40; seed++) {
  const d = new LayerDirector({ tracks, foundation: 2, rng: lcg(seed) });
  if (d.count !== 1 || !d.active.has(2)) fail('starts with the foundation alone');
  let firstFull = null, lastFull = -1, maxGap = 0, minSeen = 99, counts = new Set(), prev = 1, buildAdds = [], silent = 0;
  for (let t = 0; t <= 1800; t += 0.25) {
    const ch = d.update(t);
    if (d.count < 1) silent++;
    if (d.phase === 'shuffle' || d.phase === 'full') minSeen = Math.min(minSeen, d.count);
    counts.add(d.count);
    if (d.phase === 'build' && d.count > prev) buildAdds.push(t);
    prev = d.count;
    if (d.count === tracks.length) { if (firstFull === null) firstFull = t; if (lastFull >= 0) maxGap = Math.max(maxGap, t - lastFull); lastFull = t; }
    if (t < 6 && d.count !== 1) fail('second track before 6 s (seed ' + seed + ')');
  }
  if (silent) fail('never fewer than 1');
  if (firstFull === null || firstFull < 5 * 6 || firstFull > 11 * 12 + 1) fail(`all tracks first at ${firstFull} s (seed ${seed})`);
  if (minSeen < LAYER_CFG.minTracks) fail('fewer than min tracks after the build ' + minSeen);
  if (maxGap > 330 + 45 + 12) fail(`returns to all tracks only every ${maxGap} s (seed ${seed})`);
  if (!counts.has(3) && !counts.has(4)) fail('no intermediate counts in shuffle');
  const gaps = buildAdds.slice(1).map((x, i) => x - buildAdds[i]); if (gaps.some((g) => g < 5.9 || g > 12.3)) fail('add interval ' + gaps.join(','));
}
// 2b. fades: every change takes 2..6 s; overlapping fades never leave the music (nearly) silent
for (let seed = 1; seed <= 30; seed++) {
  const d = new LayerDirector({ tracks, foundation: 2, rng: lcg(seed + 100) });
  let minMax = 9, minPow = 9; const durs = [];
  for (let t = 0; t <= 1200; t += 0.1) {
    d.update(t); for (const c of d.takeChanges()) durs.push(c.dur);
    let mx = 0, pw = 0; for (const id of tracks) { const l = d.level(id, t); mx = Math.max(mx, l); pw += l * l; }
    minMax = Math.min(minMax, mx); minPow = Math.min(minPow, pw);
  }
  if (durs.some((x) => x < 2 || x > 6)) fail('fade out of 2..6 s: ' + durs.filter((x) => x < 2 || x > 6)[0]);
  if (minMax < 0.4 || minPow < 0.4) fail(`overlapping fades dip: max ${minMax.toFixed(2)} power ${minPow.toFixed(2)} (seed ${seed})`);
  if (durs.length < 20) fail('few changes ' + durs.length);
}
{ const d = new LayerDirector({ tracks, foundation: 2, rng: lcg(5) }); d.update(10); d.takeChanges(); d.setAll(50); const ch = d.takeChanges(); if (!ch.length || ch.some((c) => c.dur !== 1)) fail('victory fades are 1 s'); if (Math.min(...tracks.map((i) => d.level(i, 51))) < 1) fail('all tracks up after 1 s'); }
// 3. battle coupling: fewer Pokemon left = fewer tracks; victory = all
{
  const d = new LayerDirector({ tracks, foundation: 2, rng: lcg(7) });
  for (let t = 0; t <= 200; t += 0.5) d.update(t);
  if (d.count !== 12 && d.phase !== 'shuffle') fail('all tracks reached');
  d.setFraction(0.25, 200); if (d.count > 3 || d.count < 2) fail('cap at 25 %: ' + d.count);
  let mx = 0; for (let t = 200; t <= 700; t += 0.5) { d.update(t); mx = Math.max(mx, d.count); if (d.count < 2) fail('below min'); }
  if (mx > 3) fail('cap respected in shuffle ' + mx);
  d.setFraction(1, 700); for (let t = 700; t <= 1500; t += 0.5) { d.update(t); mx = Math.max(mx, d.count); } if (mx < 8) fail('cap lifted: ' + mx);
  d.setAll(1500); if (d.count !== 12) fail('victory = all'); d.update(5000); if (d.count !== 12) fail('victory stays all');
  const e = new LayerDirector({ tracks: [5], foundation: 5, rng: lcg(1) }); e.update(1000); if (e.count !== 1) fail('single track');
}
console.log(bad ? bad + ' FAILED' : 'ALL OK'); process.exit(bad ? 1 : 0);

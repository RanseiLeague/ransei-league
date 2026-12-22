// Generated-map props (labs/mapbuilder/objects.js): deterministic, never on zones / reserved cells, never break the invariants (connected, 0 dead cells, reach ratio, path length).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// @ts-ignore plain JS lab modules
import { placeProps, walkGraph, stats } from '../../labs/mapbuilder/objects.js';
const P = JSON.parse(fs.readFileSync(new URL('../../data/design/map_props.json', import.meta.url), 'utf8'));
const board = (W: number, H: number, wall: (x: number, y: number) => boolean = () => false) => ({ W, H, cells: Array.from({ length: W * H }, (_, i) => { const x = i % W, y = (i - x) / W; return { play: true, t: wall(x, y) ? 26 : 27, h9: Array(9).fill(0), prop: false }; }) });
const zonesOf = (W: number, H: number) => [[1 * W + 1, 1 * W + 2, 2 * W + 1, 2 * W + 2], [(H - 3) * W + W - 3, (H - 3) * W + W - 2, (H - 2) * W + W - 3, (H - 2) * W + W - 2]];
test('placeProps: deterministic, kinds of the board theme, never on a zone or a reserved cell, invariants hold', () => {
  const b = board(13, 13), zones = zonesOf(13, 13), reserved = new Set([6 * 13 + 6, 6 * 13 + 7]);
  const a = placeProps({ ...b, zones, reserved, seed: 5, themes: ['37'] }, P), a2 = placeProps({ ...b, zones, reserved, seed: 5, themes: ['37'] }, P), c = placeProps({ ...b, zones, reserved, seed: 6, themes: ['37'] }, P);
  assert.deepEqual(a.objects, a2.objects); assert.notDeepEqual(a.objects.map((o: any) => [o.x, o.y]), c.objects.map((o: any) => [o.x, o.y]));
  assert.ok(a.objects.length > 0); const frost = new Set([16, 18, 55, 6]); assert.ok(a.objects.every((o: any) => frost.has(o.type)), 'only Frostland kinds');
  for (const o of a.objects) { const i = o.y * 13 + o.x; assert.ok(!reserved.has(i)); assert.ok(zones.every((z: number[]) => z.every((q: number) => Math.max(Math.abs(q % 13 - o.x), Math.abs(Math.floor(q / 13) - o.y)) > 2))); }
  assert.ok(a.report.final.connected && a.report.final.dead === 0 && a.report.final.ratio >= a.report.base.ratio - 0.05 - 1e-9 && a.report.final.path <= a.report.base.path + 3);
});
test('placeProps: a blocker never closes the only path (one-wide corridor)', () => {
  const W = 13, H = 7, b = board(W, H, (x, y) => y !== 3 && x > 2 && x < 10), zones = [[3 * W + 0, 3 * W + 1], [3 * W + 11, 3 * W + 12]];
  for (let seed = 1; seed <= 40; seed++) { const r = placeProps({ ...b, zones, seed, themes: ['33', '35'] }, P); const g = walkGraph(W, H, b.cells), blocked = new Set(r.objects.filter((o: any) => P.kinds[o.kind].blocks).map((o: any) => o.y * W + o.x)); const s = stats(g, W * H, zones, blocked); assert.ok(s.connected && s.dead === 0, `seed ${seed}`); assert.ok(!blocked.has(3 * W + 5), 'corridor cell stays free'); }
});
test('placeProps: a theme without kinds places nothing; the Oasis never blocks', () => {
  const b = board(11, 11), zones = zonesOf(11, 11); assert.equal(placeProps({ ...b, zones, seed: 1, themes: ['gym-electric'] }, P).objects.length, 0);
  const d = placeProps({ ...b, zones, seed: 2, themes: ['gym-desert'] }, P); assert.ok(d.objects.filter((o: any) => o.kind === 'oasis').length <= 1);
});
test('placeProps: a Log / Boulder never has a rest cell that cuts the board (push check; design choice, not ROM)', () => {
  // two one-wide corridors (x 7..8 and 12..13, row 4) around an open hub (x 9..11): a rolling object in the hub or at a mouth could be pushed into a corridor and shut it
  const W = 21, H = 9, inCorr = (x: number, y: number) => y !== 4 && ((x > 6 && x < 9) || (x > 11 && x < 14));
  const b = board(W, H, (x, y) => inCorr(x, y)), zones = [[4 * W + 0, 4 * W + 1], [4 * W + 19, 4 * W + 20]];
  const PP = JSON.parse(JSON.stringify(P)); PP.themes.x = { kinds: [{ kind: 'boulder', per100: 30, max: 8 }, { kind: 'log', per100: 30, max: 8 }] };
  const g = walkGraph(W, H, b.cells); let kept = 0, rejected = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = placeProps({ ...b, zones, seed, themes: ['x'] }, PP); rejected += r.report.rejected.push;
    const blocked = new Set(r.objects.filter((o: any) => PP.kinds[o.kind].blocks).map((o: any) => o.y * W + o.x)), base = stats(g, W * H, zones, new Set());
    for (const o of r.objects.filter((q: any) => q.kind === 'boulder' || q.kind === 'log')) { kept++;
      for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) for (let k = 1, x = o.x, y = o.y; k <= 3; k++) { x += dx; y += dy; const i = y * W + x; if (x < 0 || y < 0 || x >= W || y >= H || !g.walk(i) || blocked.has(i)) break;
        const b2 = new Set(blocked); b2.delete(o.y * W + o.x); b2.add(i); const t = stats(g, W * H, zones, b2); assert.ok(t.connected && t.dead <= base.dead, `seed ${seed}: ${o.kind} at ${o.x},${o.y} can rest on ${x},${y}`); } } }
  assert.ok(kept > 0 && rejected > 0, 'the check ran: kept ' + kept + ', push-rejected ' + rejected);
});

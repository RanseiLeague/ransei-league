// node --test labs/skirmish/figurespot.test.mjs : dry-land rule of the warlord figure spot (figurespot.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { chooseSpot, isHazard } from './figurespot.js';

const grid = (w, h, f) => { const m = new Map(); for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) m.set(x + ',' + y, { x, y, top: 10, terrain: 27, cls: 0, obj: null, ...f(x, y) }); return m; };
const run = (m, o = {}) => chooseSpot({ ux: 5, uy: 5, cell: (x, y) => m.get(x + ',' + y) || null, occ: new Set(['5,5']), bad: new Set(), wall: 5, screenY: (x, y) => x + y, near: () => 99, ...o });
const wet = (c) => isHazard(c);

test('classification', () => {
  for (const t of [1, 2, 3, 7, 20, 21, 23, 24, 26]) assert.ok(isHazard({ terrain: t, cls: 0 }), 'terrain ' + t);
  for (const t of [0, 4, 5, 12, 17, 18, 19, 22, 27]) assert.ok(!isHazard({ terrain: t, cls: 0 }), 'terrain ' + t);
  assert.ok(isHazard({ terrain: 27, cls: 1 })); assert.ok(isHazard({ terrain: 27, cls: 0, obj: 9 })); assert.ok(!isHazard({ terrain: 27, cls: 0, obj: 17 }));
});
test('water ring around the unit: picks a dry cell beyond it', () => {
  const m = grid(12, 12, (x, y) => ((x !== 5 || y !== 5) && Math.abs(x - 5) + Math.abs(y - 5) <= 2 ? { terrain: 2, cls: 3, top: 8 } : {}));
  const s = run(m); assert.ok(s && !wet(m.get(s.x + ',' + s.y)), JSON.stringify(s)); assert.equal(Math.abs(s.x - 5) + Math.abs(s.y - 5), 3);
});
test('dry cell only at radius 5-6: the radius extends to 6', () => {
  const m = grid(14, 14, (x, y) => (Math.abs(x - 5) + Math.abs(y - 5) <= 4 ? { terrain: 7, cls: 3 } : {}));
  const s = run(m); assert.ok(s && !wet(m.get(s.x + ',' + s.y))); assert.equal(Math.abs(s.x - 5) + Math.abs(s.y - 5), 5);
});
test('everything liquid: falls back to a liquid cell (not null), nothing at all: null', () => {
  const m = grid(12, 12, () => ({ terrain: 2, cls: 3 })); const s = run(m); assert.ok(s && wet(m.get(s.x + ',' + s.y)));
  assert.equal(run(new Map([['5,5', { x: 5, y: 5, top: 10, terrain: 27 }]])), null);
});
test('a much lower dry cell (hovering) is skipped when a level one exists; occupied / avoided cells never chosen', () => {
  const m = grid(12, 12, (x, y) => (x === 5 && y === 4 ? { top: 0 } : {}));
  const s = run(m, { bad: new Set(['4,5', '6,5']), occ: new Set(['5,5', '5,6']) }); assert.ok(s); assert.notDeepEqual(s, { x: 5, y: 4 });
  assert.ok(!['4,5', '6,5', '5,6'].includes(s.x + ',' + s.y));
});
// real maps (needs the built viewer data): never a hazard cell when a dry candidate exists within radius 6
const root = new URL('../../_out/viewer/maps/', import.meta.url).pathname;
test('real maps: no liquid / hazard choice while dry cells exist', { skip: !existsSync(root) }, () => {
  let checked = 0, hazardMaps = 0;
  for (const id of readdirSync(root)) {
    let g; try { g = JSON.parse(readFileSync(root + id + '/grid.json')); } catch { continue; }
    const m = new Map(g.cells.map(c => [c.x + ',' + c.y, c])); if (![...m.values()].some(isHazard)) continue; hazardMaps++;
    for (const u of g.cells) {
      if (isHazard(u)) continue;
      const o = { ux: u.x, uy: u.y, cell: (x, y) => m.get(x + ',' + y) || null, occ: new Set([u.x + ',' + u.y]), bad: new Set(), wall: 0.5 * g.transform.cell_size / g.transform.height_scale, screenY: (x, y) => x + y, near: () => 99 };
      const s = chooseSpot(o); checked++;
      if (s) { const c = m.get(s.x + ',' + s.y); const dry = (() => { for (let dx = -6; dx <= 6; dx++) for (let dy = -6; dy <= 6; dy++) { const d = Math.abs(dx) + Math.abs(dy); if (!d || d > 6) continue; const c2 = m.get((u.x + dx) + ',' + (u.y + dy)); if (c2 && !isHazard(c2) && c2.top - u.top < o.wall && u.top - c2.top < o.wall) return true; } return false; })();
        if (dry) assert.ok(!isHazard(c), `${id} unit ${u.x},${u.y} -> ${s.x},${s.y} terrain ${c.terrain} cls ${c.cls} obj ${c.obj}`); }
    }
  }
  console.log(`real maps: ${hazardMaps} maps with hazards, ${checked} unit cells checked`);
});

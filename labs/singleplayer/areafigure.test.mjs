import assert from 'node:assert/strict';
import { figureNode, roadCurve, roadPoints, figureAnchor, walkPath } from './areafigure.js';
import { polylineLength, pointAlong } from './anim.js';
assert.equal(figureNode({ visited: [0, 2], current: 3 }), 2); assert.equal(figureNode({ visited: [], current: 0 }), 0);
const a = [0, 100], b = [200, 50], pts = roadPoints(a, b);
assert.deepEqual(pts[0], a); assert.deepEqual(pts.at(-1), b); assert.equal(pts.length, 25);
assert.deepEqual(roadCurve(a, b)[1], [100, 88]); assert.deepEqual(roadCurve(a, b)[2], [100, 62]);
assert.ok(polylineLength(pts) >= Math.hypot(200, 50) - 1e-9);
const G = { edges: [[0, 1], [0, 2], [1, 3], [2, 3]] }, pos = [[0, 0], [100, -40], [100, 40], [200, 0]];
assert.deepEqual(walkPath(G, pos, 0, 0), []); assert.deepEqual(walkPath(G, pos, 3, 0), []);
const w = walkPath(G, pos, 0, 3); assert.deepEqual(w[0], [0, 0]); assert.deepEqual(w.at(-1), [200, 0]); assert.equal(w.length, 49);   // two roads, shared joint once
assert.deepEqual(pointAlong(walkPath(G, pos, 0, 1), 1), [100, -40]);
assert.deepEqual(figureAnchor([10, 100], 64, 800), [30, 132]); assert.deepEqual(figureAnchor([400, 100], 64, 800), [400 - 35.2, 132]); assert.equal(figureAnchor([790, 0], 64, 800)[0] <= 770, true);
console.log('areafigure: ok');

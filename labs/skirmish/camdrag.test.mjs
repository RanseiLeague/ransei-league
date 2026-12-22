import test from 'node:test';
import assert from 'node:assert/strict';
import { dragMode, pointerDragMode, touchMode, panClamp, blendAngles, cancelBoardDefault } from './camdrag.js';

test('plain left drag pans, orbits when the toggle is on', () => {
  assert.equal(dragMode({ button: 0 }), 'pan');
  assert.equal(dragMode({ button: 0, orbitOn: true }), 'orbit');
});
test('right drag and modifier drags orbit regardless of the toggle', () => {
  for (const orbitOn of [false, true]) {
    assert.equal(dragMode({ button: 2, orbitOn }), 'orbit');
    for (const m of ['shift', 'ctrl', 'meta']) assert.equal(dragMode({ button: 0, [m]: true, orbitOn }), 'orbit');
  }
});
test('middle drag pans, unknown buttons do nothing', () => {
  assert.equal(dragMode({ button: 1, orbitOn: true }), 'pan');
  assert.equal(dragMode({ button: 3 }), null);
});
test('pointerDragMode: touch always pans with one finger; mouse and pen follow buttons', () => {
  assert.equal(pointerDragMode({ pointerType: 'touch', button: 0 }, true), 'pan');
  assert.equal(pointerDragMode({ pointerType: 'mouse', button: 0 }, true), 'orbit');
  assert.equal(pointerDragMode({ pointerType: 'pen', button: 0, shiftKey: true }, false), 'orbit');
  assert.equal(pointerDragMode({ pointerType: 'mouse', button: 2 }, false), 'orbit');
});
test('touchMode: two fingers orbit only while Orbit is on', () => {
  assert.deepEqual(touchMode(false), { one: 'pan', two: 'dolly-pan' });
  assert.deepEqual(touchMode(true), { one: 'pan', two: 'dolly-rotate' });
});
test('panClamp shifts the target back into the arena box', () => {
  const box = { minX: 0, maxX: 10, minZ: -5, maxZ: 5 };
  assert.deepEqual(panClamp(4, 0, box), { dx: 0, dz: 0 });
  assert.deepEqual(panClamp(14, 0, box), { dx: -4, dz: 0 });
  assert.deepEqual(panClamp(-3, 9, box), { dx: 3, dz: -4 });
  assert.deepEqual(panClamp(99, 99, null), { dx: 0, dz: 0 });
});
test('blendAngles takes the short way round', () => {
  const home = { theta: Math.PI / 4, phi: 1 };
  const a = blendAngles({ theta: -Math.PI + 0.1, phi: 0.5 }, { theta: Math.PI - 0.1, phi: 1 }, 0.5);
  assert.ok(Math.abs(Math.abs(a.theta) - Math.PI) < 1e-9);
  const b = blendAngles({ theta: 0, phi: 0.5 }, home, 1); assert.ok(Math.abs(b.theta - home.theta) < 1e-9 && b.phi === 1);
  assert.equal(blendAngles({ theta: 1, phi: 2 }, home, 0).theta, 1);
});

test('mouse / pen: right = orbit and middle = pan whatever the toggle or modifiers say; left keeps the toggle; shift-left orbits; touch ignores buttons', () => {
  for (const pointerType of ['mouse', 'pen']) for (const orbitOn of [false, true]) {
    for (const mods of [{}, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }]) { assert.equal(pointerDragMode({ pointerType, button: 2, ...mods }, orbitOn), 'orbit'); assert.equal(pointerDragMode({ pointerType, button: 1, ...mods }, orbitOn), 'pan'); }
    assert.equal(pointerDragMode({ pointerType, button: 0 }, orbitOn), orbitOn ? 'orbit' : 'pan'); assert.equal(pointerDragMode({ pointerType, button: 0, shiftKey: true }, orbitOn), 'orbit');
  }
  for (const b of [0, 1, 2]) for (const orbitOn of [false, true]) assert.equal(pointerDragMode({ pointerType: 'touch', button: b, shiftKey: true }, orbitOn), 'pan');
});
test('board defaults cancelled: context menu and the middle button (mousedown / auxclick) only', () => {
  assert.equal(cancelBoardDefault('contextmenu', 2), true); assert.equal(cancelBoardDefault('mousedown', 1), true); assert.equal(cancelBoardDefault('auxclick', 1), true);
  assert.equal(cancelBoardDefault('mousedown', 0), false); assert.equal(cancelBoardDefault('mousedown', 2), false); assert.equal(cancelBoardDefault('click', 0), false);
});

// node --test labs/shared/battlesky.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { bgr555Hex, romSky, skyStops } from './battlesky.js';

const recs = [{ map: 1, variant: 0, skyTop: 12 | 26 << 5 | 31 << 10, skyMid: 0x7FFF, skyBottom: 0x0421 }, { map: 30, variant: 1, skyTop: 0, skyMid: 0, skyBottom: 0 }];

test('stops: top -> mid over the upper half, mid -> bottom over the lower half, DS 2c+1 colours', () => {
  const st = skyStops(romSky(recs, '01_00'));
  assert.deepEqual(st.map(s => s.at), [0, 0.5, 1]);
  assert.deepEqual(st.map(s => s.color), ['#65d7ff', '#ffffff', bgr555Hex(0x0421)]);
  assert.equal(bgr555Hex(0x0421), '#0c0c0c');
});
test('no record or an all-zero record: no ROM sky, the Clarity sky stays', () => {
  assert.equal(skyStops(romSky(recs, '30_01')), null);   // all zero record
  assert.equal(skyStops(romSky(recs, '99_00')), null);   // no record
  assert.equal(skyStops(romSky(undefined, '01_00')), null);   // Map.json absent from the pack
  assert.equal(skyStops(null), null);
});
test('a variant Map.dat lacks takes its map number\'s variant 0', () => assert.equal(romSky(recs, '01_02').top, '#65d7ff'));

// Node test for labs/shared/uiprofile.js pickProfile. Run: node labs/shared/uiprofile.test.mjs
import assert from 'node:assert/strict';
import { pickProfile, MOBILE_MAX_SHORT } from './uiprofile.js';
const P = o => pickProfile(o);
assert.deepEqual(P({}), { profile: 'desktop', forced: false }, 'no input = desktop');
assert.deepEqual(P({ coarse: true, short: 390 }), { profile: 'mobile', forced: false }, 'phone');
assert.deepEqual(P({ coarse: true, short: MOBILE_MAX_SHORT }), { profile: 'mobile', forced: false }, 'limit is inclusive');
assert.equal(P({ coarse: true, short: 820 }).profile, 'desktop', 'iPad-sized touch screen stays desktop');
assert.equal(P({ coarse: false, short: 390 }).profile, 'desktop', 'a small window with a mouse stays desktop');
assert.deepEqual(P({ search: '?ui=mobile' }), { profile: 'mobile', forced: true }, 'query forces mobile on a desktop');
assert.deepEqual(P({ search: '?x=1&ui=desktop', coarse: true, short: 390 }), { profile: 'desktop', forced: true }, 'query forces desktop on a phone');
assert.deepEqual(P({ stored: 'mobile' }), { profile: 'mobile', forced: true }, 'stored debug choice');
assert.equal(P({ search: '?ui=auto', stored: 'mobile' }).profile, 'desktop', '?ui=auto ignores the stored choice');
assert.equal(P({ search: '?ui=mobile', stored: 'desktop' }).profile, 'mobile', 'query beats the stored choice');
assert.equal(P({ search: '?ui=bogus', stored: 'bogus' }).profile, 'desktop', 'unknown values are ignored');
console.log('uiprofile: ok');

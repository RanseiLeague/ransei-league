// Golden test: the TypeScript castletown step is byte-identical to the local reference output (_out/viewer/castletown/castletown.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackAll } from '../src/index.ts';
import { ROOT, findRom } from './helpers.ts';

const romPath = findRom(), ref = path.join(ROOT, '_out', 'viewer', 'castletown', 'castletown.json');
if (!romPath || !fs.existsSync(ref)) test('castletown golden', { skip: 'no ROM or no _out/viewer/castletown' }, () => {});
else test('castletown.json byte-identical to the Python reference', async () => {
  const { files } = await buildPackAll(new Uint8Array(fs.readFileSync(romPath)), undefined, { only: ['castletown'] });
  const f = files.find((x) => x.path === 'castletown/castletown.json');
  assert.ok(f, 'not produced');
  assert.equal(Buffer.compare(Buffer.from(f.bytes), fs.readFileSync(ref)), 0, 'bytes differ');
});

// the regression of the live 404 (build 20261206.1520): the service worker's URL mapping must route the file to the pack path the step writes
import { packPathFor } from '../src/serve.ts';
test('serve.ts maps _out/viewer/castletown/castletown.json to the pack file', () => assert.equal(packPathFor('viewer/castletown/castletown.json'), 'castletown/castletown.json'));

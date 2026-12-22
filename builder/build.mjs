// Bundles src/index.ts -> dist/builder.js (ESM) for the browser build page. Needs network once for npx.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
execFileSync(
  'npx',
  ['--yes', 'esbuild@0.24.0', 'src/index.ts', '--bundle', '--format=esm', '--target=es2020',
   '--outfile=dist/builder.js'],
  { cwd: here, stdio: 'inherit' },
);

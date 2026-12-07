import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { disposableDirectory, removeDisposable } from '../browser-fixture.mjs';

const require = createRequire(import.meta.url);
const project = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const temporary = await disposableDirectory();
try {
  const bundle = path.join(temporary, 'adaptive-runtime.cjs');
  await build({ entryPoints: [fileURLToPath(new URL('electron-smoke.ts', import.meta.url))], outfile: bundle,
    external: ['electron'], bundle: true, platform: 'node', format: 'cjs' });
  const child = spawn(require('electron'), [bundle, temporary, project], { stdio: 'inherit' });
  const timeout = setTimeout(() => child.kill(), 110_000);
  try {
    const [code, signal] = await once(child, 'exit');
    assert.equal(code, 0, `Standalone adaptive runtime exited with ${code ?? signal}`);
  } finally { clearTimeout(timeout); }
} finally {
  await removeDisposable(temporary);
}

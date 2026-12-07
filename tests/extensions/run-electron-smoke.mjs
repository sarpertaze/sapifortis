import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../..', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'sapifortis-privacy-extension-'));

function launch(entry, phase) {
  return new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [entry, temporary, root, phase], {
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Electron ${phase} smoke timed out`));
    }, 35_000);
    child.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      try {
        assert.equal(code, 0, `Electron ${phase} finished with ${code ?? signal}`);
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  });
}

try {
  const entry = join(temporary, 'smoke.cjs');
  await mkdir(join(temporary, 'user-data'));
  await build({
    entryPoints: [join(root, 'tests', 'extensions', 'electron-smoke.ts')],
    outfile: entry,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
  });
  await launch(entry, 'install');
  await launch(entry, 'restart');
} finally {
  await rm(temporary, { recursive: true, force: true, maxRetries: 8 });
}

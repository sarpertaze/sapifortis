import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const entry = fileURLToPath(new URL('electron-smoke.ts', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'sapifortis-productivity-'));

try {
  await mkdir(join(temporary, 'profile'));
  const executable = join(temporary, 'smoke.cjs');
  await build({ entryPoints: [entry], outfile: executable, bundle: true, platform: 'node', format: 'cjs', external: ['electron'] });
  await new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [executable, temporary], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Electron productivity smoke timed out.'));
    }, 25_000);
    child.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      try {
        assert.equal(code, 0, `Electron productivity smoke exited with ${code ?? signal}`);
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  });
} finally {
  await rm(temporary, { recursive: true, force: true, maxRetries: 8 });
}

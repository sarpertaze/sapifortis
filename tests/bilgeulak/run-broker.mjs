import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';

const lock = JSON.parse(await readFile('engine-lock.json','utf8'));
const exe = resolve('.cache','electron',lock.electron,'electron.exe');
const parent = await realpath(tmpdir());
const folder = await mkdtemp(join(parent,'sapifortis-bilgeulak-broker-'));
const bundle = join(folder,'broker.cjs');
try {
  await mkdir(join(folder,'Chromium'));
  await build({ entryPoints: ['tests/bilgeulak/broker.electron.ts'], outfile: bundle, bundle: true,
    platform: 'node', target: 'node24', format: 'cjs', external: ['electron'] });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(exe, [bundle], { env, stdio: 'inherit', windowsHide: true });
  const timer = setTimeout(() => child.kill(), 40_000);
  try {
    const [code] = await once(child, 'exit');
    assert.equal(code, 0, 'native broker tests failed');
  } finally { clearTimeout(timer); }
} finally {
  const path = await realpath(folder);
  if (path === folder && dirname(path) === parent && /^sapifortis-bilgeulak-broker-/u.test(basename(path))) {
    await rm(path, { recursive: true, force: true, maxRetries: 4 });
  }
}

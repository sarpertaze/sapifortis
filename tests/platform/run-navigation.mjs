import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';

const engine = JSON.parse(await readFile('engine-lock.json', 'utf8'));
const executable = resolve('.cache', 'electron', engine.electron, 'electron.exe');
const parent = await realpath(tmpdir());
const root = await mkdtemp(join(parent, 'sapifortis-navigation-'));
const scenario = process.argv.includes('--page-zoom') ? 'page-zoom' :
  process.argv.includes('--page-menu') ? 'page-menu' :
  process.argv.includes('--app-dialog') ? 'app-dialog' :
  process.argv.includes('--meeting-mini') ? 'meeting-mini' :
  process.argv.includes('--meeting-screen') ? 'meeting-screen' :
  process.argv.includes('--media-access') ? 'media-access' : process.argv.includes('--performance') ? 'performance' :
  process.argv.includes('--recovery-restart') ? 'recovery-restart' : 'navigation';
try {
  const bundle = join(root, scenario + '.cjs');
  await mkdir(join(root, 'Chromium'));
  await writeFile(join(root, 'preload.cjs'), '');
  if (scenario === 'meeting-screen' || scenario === 'media-access' || scenario === 'meeting-mini') await build({entryPoints:['src/preload/credential-events.ts'], bundle:true,
    platform:'node',target:'node24',external:['electron'],outfile:join(root,'meeting.cjs')});
  await build({ entryPoints: ['tests/platform/' + scenario + '.electron.ts'], bundle: true,
    platform: 'node', target: 'node24', external: ['electron'], outfile: bundle });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const phase of scenario === 'page-zoom' ? ['save', 'read', 'reset'] :
    scenario === 'recovery-restart' ? ['interrupted', 'restart', 'clean', 'external'] : ['']) {
    const child = spawn(executable, phase ? [bundle, phase] : [bundle], { stdio: 'inherit', env, windowsHide: true });
    const timer = setTimeout(() => child.kill(), 45000);
    try {
      const [code] = await once(child, 'exit');
      assert.equal(code, 0, 'Hidden ' + scenario + ' checks ' + phase);
    } finally {
      clearTimeout(timer);
    }
  }
} finally {
  const target = await realpath(root);
  assert.equal(dirname(target), parent);
  assert.match(basename(target), /^sapifortis-navigation-/u);
  await rm(target, { recursive: true, force: true, maxRetries: 3 });
}

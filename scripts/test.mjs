import { build } from 'esbuild';
import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = (await readdir(path.join(root, 'tests'), { recursive: true }))
  .filter(file => /\.(?:test|spec)\.(?:ts|mjs)$/.test(file))
  .map(file => path.join(root, 'tests', file));
if (files.length === 0) throw new Error('No test files were found');
const compiled = await build({
  entryPoints: files.filter(file => !file.endsWith('.mjs')),
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron'],
  outbase: path.join(root, 'tests'),
  outdir: path.join(root, '.cache', 'test-bundles'),
  outExtension: { '.js': '.cjs' },
  write: true,
  metafile: true,
});
const outputs = Object.entries(compiled.metafile.outputs)
  .filter(([, detail]) => detail.entryPoint)
  .map(([file]) => path.resolve(file));
const child = spawn(process.execPath, ['--test', ...outputs, ...files.filter(file => file.endsWith('.mjs'))], { stdio: 'inherit', cwd: root });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });

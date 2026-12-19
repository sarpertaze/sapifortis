import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const engine = JSON.parse(await readFile(path.join(root, 'engine-lock.json'), 'utf8'));
const runtime = path.join(root, '.cache', 'electron', engine.electron, 'electron.exe');
const args = process.argv.slice(2);
const child = spawn(runtime, [root, '--temporary-profile', ...args],
  { cwd: root, stdio: 'inherit' });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });

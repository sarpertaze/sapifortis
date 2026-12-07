import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = 'x86_64-pc-windows-msvc';
const targetDirectory = join(root, 'crates', 'sapifortis-core', 'target');
const manifest = join(root, 'crates', 'sapifortis-core', 'Cargo.toml');

const build = spawnSync('cargo', [
  'build', '--locked', '--release', '--manifest-path', manifest,
  '--target', target, '--target-dir', targetDirectory,
], { cwd: root, stdio: 'inherit', windowsHide: true });

if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const output = join(root, 'native');
mkdirSync(output, { recursive: true });
copyFileSync(
  join(targetDirectory, target, 'release', 'sapifortis_core.dll'),
  join(output, 'sapifortis-core.node'),
);

import { spawn } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const targetDir = path.join(root, '.cache', 'rust-target');
const manifest = path.join(root, 'crates', 'privacy-shield', 'Cargo.toml');
const target = 'x86_64-pc-windows-msvc';
const cmd = spawn('cargo.exe', ['build', '--release', '--locked', '--target', target, '--manifest-path', manifest, '--target-dir', targetDir], {
  cwd: root, stdio: 'inherit', windowsHide: true,
});
const code = await new Promise((resolve, reject) => { cmd.once('error', reject); cmd.once('exit', resolve); });
if (code !== 0) throw new Error(`Privacy Shield native build returned ${code}`);
const destination = path.join(root, '.cache', 'native', 'privacy');
await mkdir(destination, { recursive: true });
await copyFile(path.join(targetDir, target, 'release', 'sapifortis_privacy_shield.dll'), path.join(destination, 'privacy-shield.node'));
console.log(`Staged x64 Node-API Privacy Shield in ${destination}`);

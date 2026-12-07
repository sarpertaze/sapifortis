import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const source = fileURLToPath(new URL('../crates/installer-orbit', import.meta.url));

export function buildInstallerOrbit(output) {
  const findCmake = spawnSync('cmake', ['--version'], { windowsHide: true });
  const tools = spawnSync(path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
  ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'],
  { encoding: 'utf8', windowsHide: true });
  const installation = tools.stdout?.trim();
  const cmake = findCmake.status === 0 ? 'cmake' : installation && path.join(installation,
    'Common7', 'IDE', 'CommonExtensions', 'Microsoft', 'CMake', 'CMake', 'bin', 'cmake.exe');
  if (!cmake) throw new Error('CMake and the Visual Studio x86 C++ Build Tools are required for the installer animation.');
  const buildDirectory = path.resolve(output);
  for (const args of [['-S', source, '-B', buildDirectory, '-A', 'Win32'], ['--build', buildDirectory, '--config', 'Release']]) {
    const result = spawnSync(cmake, args, { stdio: 'inherit', windowsHide: true });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Could not build the installer animation (CMake exit ${result.status}).`);
  }
  return path.join(buildDirectory, 'Release');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error('Pass a local build directory.');
  console.log(buildInstallerOrbit(process.argv[2]));
}

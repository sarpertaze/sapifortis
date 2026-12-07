import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const output = 'release-notices';
mkdirSync(output, { recursive: true });
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const bundled = new Set(['react', 'react-dom', 'scheduler', 'pdfjs-dist', 'semver']);
const index = [];

function exportLicenses(directory, family, name, version, declared) {
  const target = path.join(output, family, `${name.replace(/[^\w.-]/g, '_')}-${version}`);
  mkdirSync(target, { recursive: true });
  const names = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^(licen[cs]e|notice|copying|copyright|third.party)/i.test(entry.name))
    .map((entry) => entry.name);
  for (const filename of names) copyFileSync(path.join(directory, filename), path.join(target, filename));
  index.push(`${family}\t${name}\t${version}\t${declared ?? 'See package'}\t${names.join(', ')}`);
}

for (const [directory, dependency] of Object.entries(lock.packages)) {
  if (!directory) continue;
  const name = directory.split('node_modules/').at(-1);
  if (dependency.dev && !bundled.has(name)) continue;
  exportLicenses(directory, 'javascript', name, dependency.version, dependency.license);
}

const cargo = spawnSync('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', 'x86_64-pc-windows-msvc',
  '--manifest-path', 'crates/sapifortis-core/Cargo.toml'], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
if (cargo.error) throw cargo.error;
if (cargo.status !== 0) throw new Error(`Cargo metadata failed (exit ${cargo.status}).`);
const crates = JSON.parse(cargo.stdout).packages;
for (const crate of crates) {
  if (!crate.source) continue;
  exportLicenses(path.dirname(crate.manifest_path), 'rust', crate.name, crate.version, crate.license);
}

copyFileSync('assets/filters/sapifortis-network.txt', path.join(output, 'shipped-network-rules.txt'));
copyFileSync('docs/THIRD-PARTY-NOTICES.md', path.join(output, 'THIRD-PARTY-NOTICES.md'));
writeFileSync(path.join(output, 'components.tsv'), ['Ecosystem\tName\tVersion\tDeclared license\tLicense files', ...index.sort()].join('\n') + '\n');

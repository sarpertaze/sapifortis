import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog } from '../src/shared/agent-catalog.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = path.join(root, 'integration/plugin');
const output = path.join(root, '.cache/agent');
const marketplace = path.join(output, 'marketplace');
const product = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(source, 'plugin.json'), 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(manifest.name, 'sapifortis-browser');
assert.equal(manifest.version, product.version);
assert.equal(manifest.extensions['com.openai'].interface.displayName, product.productName);
assert.ok(manifest.extensions['com.openai'].interface.shortDescription.trim().length > 0 &&
  manifest.extensions['com.openai'].interface.shortDescription.length <= 30);

const folder = 'plugins/' + manifest.name + '/';
const entries = new Map();
for (const file of ['plugin.json', 'mcp.json', 'skills/sapifortis-browser/SKILL.md']) {
  entries.set(folder + file, await readFile(path.join(source, file)));
}
for (const [size, digest] of [
  [128, 'ed343e9b7addec8a1d5d471157e7811fd136884c960ea79d72f22eefc301d137'],
  [512, '980ac4f0a40204f5d12016b607944dba5017a52b2442ac489e159a66214fa9f9']
]) {
  const file = 'sapifortis-icon-' + size + '.png';
  const icon = await readFile(path.join(root, 'assets/branding', file));
  assert.equal(hash(icon), digest, 'Review branding change for ' + file);
  entries.set(folder + 'assets/' + file, icon);
}
const helper = await readFile(path.join(output, 'SapifortisMCP.exe'));
const receipt = JSON.parse(await readFile(path.join(output, 'helper.json'), 'utf8'));
assert.equal(hash(helper), receipt.sha256, 'Helper differs from build receipt. Rebuild before packaging.');
const resource = await readFile(path.join(output, 'tools.json'));
assert.ok(receipt.inputs.includes(hash(resource)), 'The helper was built against a different tool catalog.');
const tools = catalog.flatMap(row => row.tool ? [row.tool] : []);
assert.equal(tools.length, 53, 'Review plugin compatibility for the changed tool count.');
assert.deepEqual(JSON.parse(resource), tools, 'Regenerate tools.json from the current browser catalog.');
const pe = helper.readUInt32LE(60);
assert.equal(helper.readUInt16LE(), 0x5a4d);
assert.equal(helper.readUInt32LE(pe), 0x4550);
assert.equal(helper.readUInt16LE(pe + 4), 0x8664, 'Expected Windows x64 Sapifortis MCP');
entries.set(folder + 'bin/SapifortisMCP.exe', helper);
entries.set('.agents/plugins/marketplace.json', await readFile(path.join(source, 'marketplace.json')));
for (const [relative, bytes] of entries) {
  const file = path.join(marketplace, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
}

// Use only explicit entries. A local marketplace is separate from the portable plugin ZIP.
const checksums = [];
const artifacts = new Map();
for (const [name, prefix] of [[manifest.name, folder], ['sapifortis-local', ''], ['sapifortis-codex-plugin', '']]) {
  const filename = name + '-' + manifest.version + '-win-x64.zip';
  const archive = path.join(output, filename);
  const files = [...entries.keys()].filter(file => file.startsWith(prefix) &&
    (name !== 'sapifortis-codex-plugin' || !file.endsWith('.exe'))).map(file => file.slice(prefix.length));
  execFileSync('python', ['-I', '-c', `
from pathlib import Path
from sys import argv
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
with ZipFile(argv[1], 'w') as z:
    for file in argv[2:]:
        z.writestr(ZipInfo(file), Path(file).read_bytes(), compress_type=ZIP_DEFLATED)
with ZipFile(argv[1]) as z:
    if z.namelist() != argv[2:] or any(z.read(f) != Path(f).read_bytes() for f in z.namelist()):
        raise ValueError("Archive readback differs")
`, archive, ...files], { cwd: path.join(marketplace, prefix), windowsHide: true });
  const bytes = await readFile(archive);
  artifacts.set(filename, bytes);
  checksums.push(hash(bytes) + '  ' + filename);
}
artifacts.set('SapifortisMCP.exe', helper);
checksums.push(hash(helper) + '  SapifortisMCP.exe');
const inventory = checksums.join('\n') + '\n';
await writeFile(path.join(output, 'plugin-SHA256SUMS.txt'), inventory);
console.log(checksums.join('\n'));

// A clean csc build can change the peer digest even when the version is identical.
export async function stagePlugin(destination) {
  await mkdir(destination, { recursive: true });
  const files = [...artifacts, ['plugin-SHA256SUMS.txt', Buffer.from(inventory)]];
  for (const [name, bytes] of files) {
    const file = path.join(destination, name);
    await writeFile(file, bytes, { flag: 'wx' });
    assert.ok(bytes.equals(await readFile(file)), 'Readback mismatch for ' + name);
  }
  return files.map(([name]) => name);
}

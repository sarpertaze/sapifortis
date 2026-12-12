import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

if (!process.argv[2]) throw new Error('Provide the exact local distribution directory');
const root = path.resolve(process.argv[2]);
const manifest = JSON.parse(await readFile(path.join(root, 'distribution.json'), 'utf8'));
const items = new Set();
for (const row of manifest.files) {
  assert.match(row.file, /^[\w/.-]+$/);
  assert.ok(!row.file.startsWith('/') && !row.file.split('/').includes('..') && !items.has(row.file));
  assert.match(row.sha256, /^[a-f0-9]{64}$/);
  items.add(row.file);
  const file = path.join(root, row.file);
  assert.equal((await stat(file)).size, row.bytes, row.file);
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  assert.equal(digest.digest('hex'), row.sha256, row.file);
}

if (manifest.bilgeulak) {
  const worker='win-unpacked/resources/bilgeulak/bilgeulak-worker.exe';
  assert.equal(manifest.bilgeulak.version,'1.0');
  assert.equal(manifest.bilgeulak.productionModel,false);
  assert.equal(manifest.files.find(r=>r.file===worker)?.sha256,manifest.bilgeulak.worker.sha256);
  assert.deepEqual(await readdir(path.dirname(path.join(root,worker))),['bilgeulak-worker.exe']);
}
const full = manifest.variant === 'full';
const setup = `Sapifortis-${full ? 'Full-' : ''}Setup-${manifest.version}-x64.exe`;
assert.ok(items.has(setup), 'Missing expected installer');
for (const file of [setup, 'win-unpacked/Sapifortis.exe']) {
  const handle = await open(path.join(root, file), 'r');
  try {
    const header = Buffer.alloc(64);
    await handle.read(header, 0, header.length, 0);
    assert.equal(header.toString('latin1', 0, 2), 'MZ', file);
    const pe = Buffer.alloc(6);
    await handle.read(pe, 0, pe.length, header.readUInt32LE(60));
    assert.equal(pe.readUInt32LE(0), 0x00004550, file);
    const machine = pe.readUInt16LE(4);
    if (file === 'win-unpacked/Sapifortis.exe') assert.equal(machine, 0x8664, file);
    else assert.ok(machine === 0x8664 || machine === 0x014c, 'Windows NSIS may use an x86 bootstrap to install the verified x64 application');
  } finally { await handle.close(); }
}

const baked = await getCurrentFuseWire(path.join(root, 'win-unpacked', 'Sapifortis.exe'));
const expectations = {
  RunAsNode: false, EnableCookieEncryption: true, EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false, EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true, GrantFileProtocolExtraPrivileges: false,
};
for (const [option, enabled] of Object.entries(expectations)) {
  assert.equal(baked[FuseV1Options[option]], enabled ? FuseState.ENABLE : FuseState.DISABLE, option);
}

const asar = path.join(root, 'win-unpacked', 'resources', 'app.asar');
const members = listPackage(asar).map(file => file.replaceAll('\\', '/').replace(/^\//, ''));
for (const entry of ['dist/main.cjs', 'dist/preload.cjs', 'dist/credential-events.cjs', 'dist/extension-context-menu.cjs', 'dist/translation-worker.cjs', 'engine-lock.json', 'assets/languages/core/en-US.json', 'assets/languages/core/tr.json', 'assets/languages/core/sv.json']) {
  assert.ok(members.includes(entry), `Missing ASAR entry: ${entry}`);
}
assert.ok(!members.some(file => /(^assets\/languages\/optional\/|\.gguf$|\.civ5save$|\.key$)/i.test(file)));
const localeCatalog = JSON.parse(extractFile(asar, 'dist/locale-catalog.json').toString('utf8'));
const localeFolder = full ? 'win-unpacked/resources/locale-packs' : 'languages';
assert.equal(Object.keys(localeCatalog.packs).length, 7);
for (const [locale, spec] of Object.entries(localeCatalog.packs)) {
  const file = `${localeFolder}/${locale}.json`;
  const pinned = manifest.files.find(row => row.file === file);
  assert.equal(pinned?.bytes, spec.bytes, file);
  assert.equal(pinned?.sha256, spec.sha256, file);
}
const verified = { passed: true, installer: setup, verifiedFiles: items.size, peApplication: 'x64', fuses: expectations, asarMembers: members.length,
  optionalDisplayLanguagesBundled: full, optionalDisplayLanguages: Object.keys(localeCatalog.packs),
  generativeWeightsBundled: false, source: manifest.source ?? null };
await writeFile(path.join(root, 'package-verification.json'), JSON.stringify(verified, null, 2) + '\n');
console.log(`PASS ${items.size} artifact hashes, x64 PE, hardened fuses, and ASAR inventory`);

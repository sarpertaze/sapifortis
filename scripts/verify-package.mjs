import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { corePairs, inventory, json, metadata, notices, pairFiles, project, registry, registryPath, testPairs, translationFiles, workerPin } from './package-bilgeulak-assets.mjs';

const local = process.argv[3] === '--local-integrated';
if (!process.argv[2] || process.argv[2].startsWith('--') || process.argv.length !== (local ? 4 : 3))
  throw new Error('Provide the exact local distribution directory followed optionally by --local-integrated');
const root = path.resolve(process.argv[2]);
const manifest = JSON.parse(await readFile(path.join(root, 'distribution.json'), 'utf8'));
const full = manifest.variant === 'full';
if (local) {
  assert.ok(full && manifest.bilgeulak?.localIntegrated === true, 'Expected local integrated Full package');
  assert.equal(manifest.version, (await json('package.json')).version);
} else {
  assert.ok(!manifest.bilgeulak?.localIntegrated && !manifest.bilgeulak?.trust, 'Local model requires --local-integrated');
}
const items = new Set();
for (const row of manifest.files) {
  assert.match(row.file, /^[\w/.-]+$/);
  assert.ok(row.file.split('/').every(part => part && part !== '.' && part !== '..') && !items.has(row.file));
  assert.match(row.sha256, /^[a-f0-9]{64}$/);
  items.add(row.file);
  const file = path.join(root, row.file);
  assert.equal((await stat(file)).size, row.bytes, row.file);
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  assert.equal(digest.digest('hex'), row.sha256, row.file);
}

if (full || manifest.bilgeulak) {
  assert.ok(manifest.bilgeulak, 'Missing Bilgeulak manifest');
  const resources = path.join(root, 'win-unpacked/resources');
  const worker='win-unpacked/resources/bilgeulak/bilgeulak-worker.exe';
  assert.equal(manifest.bilgeulak.version,'1.0');
  assert.equal(manifest.bilgeulak.productionModel,false);
  assert.equal(manifest.bilgeulak.worker.sha256, workerPin.sha256);
  assert.equal(manifest.files.find(r=>r.file===worker)?.sha256,manifest.bilgeulak.worker.sha256);
  assert.deepEqual(await readdir(path.dirname(path.join(root,worker))),['bilgeulak-worker.exe']);
  assert.deepEqual(await inventory(path.join(resources, 'translation')), Object.keys(translationFiles).sort());
  const required = Object.entries(translationFiles).map(([name, spec]) => ['translation/' + name, spec]);
  for (const name of notices) required.push([name, await metadata(path.join(project, 'docs', name))]);
  for (const [name, spec] of required) {
    assert.equal(manifest.files.find(row => row.file === 'win-unpacked/resources/' + name)?.sha256, spec.sha256, name);
  }
}
const localPrefix = 'win-unpacked/resources/bilgeulak-local/';
const allowed = new Set();
async function verifyLocalModel() {
  const folder = path.join(root, localPrefix);
  const modelDir = 'bilgeulak-v1/';
  const names = await inventory(folder);
  const pointer = JSON.parse(await readFile(path.join(folder, modelDir, 'active.json'), 'utf8'));
  assert.deepEqual(Object.keys(pointer), ['active']);
  assert.match(pointer.active, /^model-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  const slot = modelDir + pointer.active + '/';
  const model = slot + 'sapifortis-bilgeulak-v1.gguf';
  const selected = await json('training/bilgeulak/product-selection.json');
  const expected = new Map([[modelDir+'active.json'], [slot+'manifest.json'], [slot+'manifest.sig'], [model,selected]]);
  for (const [name,pin] of Object.entries(pairFiles(testPairs))) expected.set('Translation/'+name,pin);
  assert.deepEqual(names, [...expected.keys()].sort());
  for (const [name,pin] of expected) {
    const file = localPrefix + name;
    const row = manifest.files.find(r=>r.file===file);
    assert.ok(row, file);
    if (pin) {
      assert.equal(row.sha256, pin.sha256, file);
      if (pin.bytes !== undefined) assert.equal(row.bytes, pin.bytes, file);
    }
    allowed.add(file);
  }
  const raw = await readFile(path.join(folder, slot, 'manifest.json'));
  const signature = await readFile(path.join(folder, slot, 'manifest.sig'));
  assert.ok(raw.length <= 4096 && signature.length === 64);
  const digest = createHash('sha256').update(raw).digest('hex');
  const {publicKeyPem} = manifest.bilgeulak.trust;
  const key = createPublicKey(publicKeyPem);
  assert.equal(key.asymmetricKeyType, 'ed25519');
  assert.equal(publicKeyPem, key.export({type:'spki',format:'pem'}));
  assert.deepEqual(manifest.bilgeulak.trust, {publicKeyPem, manifestSha256:[digest]});
  assert.ok(verify(null,raw,key,signature), 'Invalid local package signature');
  const {revision,license,chatFormatSha256,...identity} = JSON.parse(raw);
  assert.deepEqual(identity, selected);
  assert.ok(Number.isSafeInteger(revision) && revision > 0 && typeof license==='string' && license.trim() && license.length<=256);
  assert.match(chatFormatSha256,/^[a-f0-9]{64}$/);
  return {digest, publicKeyBody:publicKeyPem.split('\n')[1]};
}
const pins = local && await verifyLocalModel();
const optionalPairs = new Set(Object.keys(registry.pairs).filter(pair => !corePairs.includes(pair)));
function checkStandardFile(file) {
  assert.doesNotMatch(file, /(?:\.(?:gguf|safetensors|pt|ckpt)$|(?:^|\/)(?:bilgeulak-languages|bilgeulak-training|bilgeulak-product|bilgeulak-local(?:-v1-[^/]+)?)(?:\/|$))/i);
  assert.ok(!file.toLowerCase().split('/').some(segment=>optionalPairs.has(segment)),file);
}
for (const file of items) if (!allowed.has(file)) checkStandardFile(file);
for (const file of await inventory(path.join(root, 'win-unpacked')))
  if (!allowed.has('win-unpacked/'+file)) checkStandardFile(file);
const executable = 'Sapifortis.exe';
const setup = `Sapifortis-${full ? 'Full-' : ''}Setup-${manifest.version}-x64.exe`;
assert.ok(items.has(setup), 'Missing expected installer');
assert.ok(items.has('win-unpacked/'+executable));
for (const file of [setup, 'win-unpacked/'+executable]) {
  const handle = await open(path.join(root, file), 'r');
  try {
    const header = Buffer.alloc(64);
    await handle.read(header, 0, header.length, 0);
    assert.equal(header.toString('latin1', 0, 2), 'MZ', file);
    const pe = Buffer.alloc(6);
    await handle.read(pe, 0, pe.length, header.readUInt32LE(60));
    assert.equal(pe.readUInt32LE(0), 0x00004550, file);
    const machine = pe.readUInt16LE(4);
    if (file === 'win-unpacked/'+executable) assert.equal(machine, 0x8664, file);
    else assert.ok(machine === 0x8664 || machine === 0x014c, 'Windows NSIS may use an x86 bootstrap to install the verified x64 application');
  } finally { await handle.close(); }
}

const baked = await getCurrentFuseWire(path.join(root, 'win-unpacked', executable));
const expectations = {
  RunAsNode: false, EnableCookieEncryption: true, EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false, EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true, GrantFileProtocolExtraPrivileges: false,
};
for (const [option, enabled] of Object.entries(expectations)) {
  assert.equal(baked[FuseV1Options[option]], enabled ? FuseState.ENABLE : FuseState.DISABLE, option);
}

const asar = path.join(root, 'win-unpacked', 'resources', 'app.asar');
assert.ok(items.has('win-unpacked/resources/app.asar'));
if (full) {
  const pkg = JSON.parse(extractFile(asar,'package.json'));
  assert.equal(pkg.productName,'Sapifortis Browser');
  assert.equal(pkg.name,'sapifortis-browser');
  assert.equal(pkg.version,manifest.version);
  assert.equal(manifest.product,pkg.productName);
  const main = extractFile(asar,'dist/main.cjs').toString('utf8');
  assert.ok(main.includes('com.sapifortis.browser'));
  if (manifest.manualSync) {
    assert.equal(manifest.manualSync,'folder-v1');
    for (const needle of ['sync.status','sync.confirm','manual-sync.v1','folder-v1']) assert.ok(main.includes(needle),needle);
    if (manifest.webFile) {
      assert.equal(manifest.webFile,'SFW1');
      for (const needle of ['SFW1','googleWeb','microsoftWeb','sync.verify','sapisync','verificationUnavailable']) assert.ok(main.includes(needle),needle);
    }
    assert.doesNotMatch(main,/com\.sapifortis\.syncpilot|Sapifortis Sync Pilot/i);
  }
}
if (pins) {
  const main = extractFile(asar,'dist/main.cjs').toString('utf8');
  assert.ok(main.includes(pins.digest) && main.includes(pins.publicKeyBody), 'Local pins missing from main process');
}
if (full || manifest.bilgeulak) assert.deepEqual(JSON.parse(extractFile(asar, path.normalize(registryPath))), registry);
const members = listPackage(asar).map(file => file.replaceAll('\\', '/').replace(/^\//, ''));
for (const file of members) checkStandardFile(file);
for (const entry of ['dist/main.cjs', 'dist/preload.cjs', 'dist/html-drop.cjs', 'dist/credential-events.cjs', 'dist/extension-context-menu.cjs', 'dist/translation-worker.cjs', 'engine-lock.json', 'assets/languages/core/en-US.json', 'assets/languages/core/tr.json', 'assets/languages/core/sv.json']) {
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
  generativeWeightsBundled: local, ...(local ? {localIntegrated:true, localManifestSha256:pins.digest, translationPairs:testPairs} : {}),
  source: manifest.source ?? null };
const report = path.join(root, 'package-verification.json');
const output = JSON.stringify(verified, null, 2) + '\n';
const previous = await readFile(report,'utf8').catch(error=>{ if(error.code!=='ENOENT')throw error; });
if (output !== previous) await writeFile(report,output);
console.log(`PASS ${items.size} artifact hashes, x64 PE, hardened fuses, and ASAR inventory`);

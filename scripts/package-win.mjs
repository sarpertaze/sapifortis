import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const { build, Platform, Arch } = require('electron-builder');
const product = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const engine = JSON.parse(await readFile(path.join(root, 'engine-lock.json'), 'utf8'));
const localeRoot = path.join(root, 'assets', 'languages', 'optional');
const locales = JSON.parse(await readFile(path.join(localeRoot, 'inventory.json'), 'utf8')).packs;
const localeFiles = Object.keys(locales).map(locale => `${locale}.json`);
const translation = JSON.parse(await readFile(path.join(root, 'assets', 'languages', 'bergamot-artifacts.reference.json'), 'utf8'));
const corePairs = ['en-tr', 'tr-en', 'en-sv', 'sv-en'];
const runtimeRoot = path.join(root, '.cache', 'electron', engine.electron);
const runtimeZip = path.join(path.dirname(runtimeRoot), engine.filename);
const nativeRoot = path.join(root, '.cache', 'native');
const translationRoot = path.join(root, '.cache', 'translation');
const output = path.join(root, 'release', product.version, new Date().toISOString().replace(/[:.]/g, '-'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
const source = { commit: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain') === '' };

async function metadata(file) {
  const info = await stat(file);
  if (!info.isFile()) throw new Error(`Not a regular package input: ${file}`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { bytes: info.size, sha256: hash.digest('hex') };
}

async function verify(file, expected) {
  const found = await metadata(file);
  if (found.bytes !== expected.bytes || found.sha256 !== expected.sha256) throw new Error(`Pinned package input differs: ${file}`);
}

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This installer is built on Windows x64');
await verify(runtimeZip, { bytes: engine.size, sha256: engine.sha256 });
await access(path.join(runtimeRoot, 'electron.exe'));
const privacyModule = path.join(nativeRoot, 'privacy', 'privacy-shield.node');
await access(privacyModule);
if (typeof require(privacyModule).verifyWindowsConsent !== 'function') {
  throw new Error('Run npm run build:native to stage the Windows consent module');
}
const workerDir=path.join(root,'.cache','bilgeulak-training');
const worker='bilgeulak-worker.exe';
const workerInfo=await metadata(path.join(workerDir,worker));
const workerPin=JSON.parse(await readFile(path.join(root,'training/bilgeulak/worker.lock.json'),'utf8'));
if(workerInfo.sha256!==workerPin.sha256) throw Error('Build and verify the pinned Bilgeulak worker before packaging');
const nativeBundles = [];
for (const name of ['llama', 'llama-vulkan']) {
  const folder = path.join(nativeRoot, name);
  let manifest;
  try { manifest = JSON.parse(await readFile(path.join(folder, 'runtime.json'), 'utf8')); }
  catch (error) {
    if (name === 'llama-vulkan' && error.code === 'ENOENT') continue;
    throw error;
  }
  for (const file of manifest.files) {
    if (path.basename(file.name) !== file.name) throw new Error('Unexpected native runtime manifest path');
    await verify(path.join(folder, file.name), file);
  }
  nativeBundles.push({ from: folder, to: name, filter: ['**/*'] });
}
await verify(path.join(translationRoot, 'bergamot-translator.js'), translation.runtime.glue);
await verify(path.join(translationRoot, 'bergamot-translator.wasm'), translation.runtime.wasm);
for (const pair of corePairs) {
  for (const [role, spec] of Object.entries(translation.pairs[pair])) await verify(path.join(translationRoot, pair, `${role}.bin`), spec);
}
for (const [locale, spec] of Object.entries(locales)) await verify(path.join(localeRoot, `${locale}.json`), spec);

await import('./build.mjs');
await mkdir(output, { recursive: true });
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']) delete process.env[name];

const config = {
  appId: 'com.sapifortis.browser', productName: 'Sapifortis Browser', executableName: 'Sapifortis',
  electronVersion: engine.electron, electronDist: runtimeRoot, npmRebuild: false,
  forceCodeSigning: false, asar: true,
  directories: { output },
  files: [
    'dist/**', 'package.json', 'engine-lock.json', 'LICENSE',
    'assets/branding/**', 'assets/backgrounds/**', 'assets/icons/**', 'assets/languages/core/**',
    'assets/languages/bergamot-artifacts.reference.json', 'assets/reproducibility/sapifortis-network.reference.txt',
  ],
  extraResources: [
    { from: path.join(root, '.cache', 'agent'), to: 'agent', filter: ['SapifortisMCP.exe'] },
    { from: path.join(nativeRoot, 'privacy'), to: 'privacy', filter: ['privacy-shield.node'] },
    { from: workerDir, to: 'bilgeulak', filter: [worker] },
    ...nativeBundles,
    { from: translationRoot, to: 'translation', filter: ['bergamot-translator.js', 'bergamot-translator.wasm', 'LICENSE-MPL-2.0.txt', ...corePairs.map(pair => `${pair}/**`)] },
    { from: localeRoot, to: 'locale-packs', filter: localeFiles },
    { from: 'docs/THIRD_PARTY_NOTICES.md', to: 'THIRD_PARTY_NOTICES.md' },
  ],
  electronFuses: {
    runAsNode: false, enableCookieEncryption: true, enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true, grantFileProtocolExtraPrivileges: false,
  },
  win: { icon: 'assets/branding/sapifortis.ico', target: [{ target: 'nsis', arch: ['x64'] }] },
  nsis: require('../build/nsis-options.cjs'),
};
await build({ projectDir: root, targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), config, publish: 'never' });

const installers = (await readdir(output)).filter(name => /^Sapifortis-Full-Setup-.*-x64\.exe$/.test(name));
if (installers.length !== 1) throw new Error('Expected exactly one local Sapifortis installer');
const paths = [installers[0], 'win-unpacked/Sapifortis.exe', 'win-unpacked/resources/app.asar',
  'win-unpacked/resources/agent/SapifortisMCP.exe', 'win-unpacked/resources/bilgeulak/bilgeulak-worker.exe',
  'win-unpacked/resources/privacy/privacy-shield.node', 'win-unpacked/resources/translation/bergamot-translator.wasm',
  ...nativeBundles.map(bundle => `win-unpacked/resources/${bundle.to}/runtime.json`),
  ...localeFiles.map(name => `win-unpacked/resources/locale-packs/${name}`)];
const files = await Promise.all(paths.map(async file => ({ file, ...await metadata(path.join(output, file)) })));
await writeFile(path.join(output, 'SHA256SUMS.txt'), files.map(item => `${item.sha256}  ${item.file}`).join('\n') + '\n');
await writeFile(path.join(output, 'distribution.json'), JSON.stringify({
  product: product.productName, version: product.version, variant: 'full', source, engine, files,
  toolchain: { node: process.version, npmLock: await metadata(path.join(root, 'package-lock.json')), rustLock: await metadata(path.join(root, 'crates', 'privacy-shield', 'Cargo.lock')) },
  bilgeulak:{version:'1.0',stage:'command-and-help-pilot',worker:workerInfo,productionModel:false},
  acceptance: 'Unsigned pilot. Clean install and authenticated ChatGPT acceptance pending.',
}, null, 2) + '\n');
console.log(`Local unsigned Full installer with seven additional language packs staged at ${output}`);

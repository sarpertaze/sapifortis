import { metadata, verify, translationFiles, notices, workerPin } from './package-bilgeulak-assets.mjs';
import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const { build, Platform, Arch } = require('electron-builder');
const product = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const reviews = require('../src/main/bilgeulak/reviews.json');
if (!reviews.length || reviews.some(row => row.version !== product.version)) {
  throw new Error(`Verify Bilgeulak help sources and update reviews.json for ${product.version} before packaging`);
}
const engine = JSON.parse(await readFile(path.join(root, 'engine-lock.json'), 'utf8'));
const localeRoot = path.join(root, 'assets', 'languages', 'optional');
const locales = JSON.parse(await readFile(path.join(localeRoot, 'inventory.json'), 'utf8')).packs;
const localeFiles = Object.keys(locales).map(locale => `${locale}.json`);
const runtimeRoot = path.join(root, '.cache', 'electron', engine.electron);
const runtimeZip = path.join(path.dirname(runtimeRoot), engine.filename);
const nativeRoot = path.join(root, '.cache', 'native');
const translationRoot = path.join(root, '.cache', 'translation');
const output = path.join(root, 'release', product.version, new Date().toISOString().replace(/[:.]/g, '-'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
const source = { commit: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain') === '' };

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
    if (!/^[a-z0-9_.-]+$/i.test(file.name) || path.basename(file.name) !== file.name) throw new Error('Unexpected native runtime manifest path');
    await verify(path.join(folder, file.name), file);
  }
  nativeBundles.push({ from: folder, to: name, filter: ['runtime.json', ...manifest.files.map(file => file.name)] });
}
for (const [name, spec] of Object.entries(translationFiles)) await verify(path.join(translationRoot, name), spec);
for (const [locale, spec] of Object.entries(locales)) await verify(path.join(localeRoot, `${locale}.json`), spec);

const {integrated}=await import('./build.mjs');
const {stagePlugin}=await import('./package-plugin.mjs');
const bundledNotices=integrated?[...notices,'BILGEULAK-MIT-LICENSE.txt','BILGEULAK-TRANSLATION-CREDITS.md','BILGEULAK-MODEL-CARD.md']:notices;
await mkdir(output, { recursive: true });
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']) delete process.env[name];

const config = {
  appId: 'com.sapifortis.browser', productName: product.productName, executableName: 'Sapifortis',
  electronVersion: engine.electron, electronDist: runtimeRoot, npmRebuild: false,
  forceCodeSigning: false, asar: true,
  directories: { output },
  files: [
    'dist/**', 'package.json', 'engine-lock.json', 'LICENSE',
    'assets/branding/**', 'assets/backgrounds/**', 'assets/icons/**', 'assets/languages/core/**',
    'assets/languages/bergamot-artifacts.reference.json', 'assets/reproducibility/sapifortis-network.reference.txt',
  ],
  extraResources: [
    { from: path.join(nativeRoot, 'privacy'), to: 'privacy', filter: ['privacy-shield.node'] },
    { from: workerDir, to: 'bilgeulak', filter: [worker] },
    ...nativeBundles,
    { from: translationRoot, to: 'translation', filter: Object.keys(translationFiles) },
    { from: localeRoot, to: 'locale-packs', filter: localeFiles },
    ...bundledNotices.map(name => ({ from: `docs/${name}`, to: name })),
    ...(integrated?[{from:integrated.folder,to:'bilgeulak-local',filter:integrated.files}]:[]),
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

const installers = (await readdir(output)).filter(name => name === `Sapifortis-Full-Setup-${product.version}-x64.exe`);
if (installers.length !== 1) throw new Error('Expected exactly one local Sapifortis installer');
if ((await readdir(path.join(output, 'win-unpacked/resources'))).includes('agent')) {
  throw Error('Optional MCP must stay outside the browser installer');
}
const agentFiles = await stagePlugin(path.join(output, 'agent'));
const paths = [installers[0], 'win-unpacked/Sapifortis.exe', 'win-unpacked/resources/app.asar',
  ...agentFiles.map(name => 'agent/' + name),
  ...bundledNotices.map(name => `win-unpacked/resources/${name}`),
  ...(integrated?.files??[]).map(name=>`win-unpacked/resources/bilgeulak-local/${name}`),
  'win-unpacked/resources/bilgeulak/bilgeulak-worker.exe',
  'win-unpacked/resources/privacy/privacy-shield.node',
  ...Object.keys(translationFiles).map(name => `win-unpacked/resources/translation/${name}`),
  ...nativeBundles.map(bundle => `win-unpacked/resources/${bundle.to}/runtime.json`),
  ...localeFiles.map(name => `win-unpacked/resources/locale-packs/${name}`)];
const files = await Promise.all(paths.map(async file => ({ file, ...await metadata(path.join(output, file)) })));
await writeFile(path.join(output, 'SHA256SUMS.txt'), files.map(item => `${item.sha256}  ${item.file}`).join('\n') + '\n');
await writeFile(path.join(output, 'distribution.json'), JSON.stringify({
  product: product.productName, version: product.version, variant: 'full', manualSync: 'folder-v1', webFile: 'SFW1', source, engine, files,
  toolchain: { node: process.version, npmLock: await metadata(path.join(root, 'package-lock.json')), rustLock: await metadata(path.join(root, 'crates', 'privacy-shield', 'Cargo.lock')) },
  bilgeulak:{version:'1.0',stage:'command-and-help-pilot',worker:workerInfo,productionModel:false,
    ...(integrated?{localIntegrated:true,trust:integrated.trust}: {})},
  acceptance: 'Unsigned Full build. Clean install and authenticated ChatGPT acceptance pending.',
}, null, 2) + '\n');
console.log(`Local unsigned Full installer with seven additional language packs staged at ${output}`);

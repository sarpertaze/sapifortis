import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdtemp, readFile, readdir, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listPackage } from '@electron/asar';
import { buildInstallerOrbit } from './build-installer-orbit.mjs';
import { corePairs, stageTranslationCore, verifyTranslationCore } from './stage-translation-core.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('The Sapifortis installer target requires Windows x64.');
}

const { build, version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const inventory = JSON.parse(await readFile(new URL('../assets/languages/inventory.json', import.meta.url), 'utf8'));
const coreLocales = ['en-US', 'tr', 'sv'];
const optionalLocales = Object.keys(inventory.packs);
const distributionNames = { core: 'Core Standalone', smart: 'Smart Installer', full: 'Full Standalone' };
const args = process.argv.slice(2);
const packageProfile = args[0]?.match(/^--profile=(core|smart|full)$/)?.[1] ?? 'core';
if (args.length > 1 || (args.length === 1 && !/^--profile=(core|smart|full)$/.test(args[0]))) {
  throw new Error('Use --profile=core, --profile=smart, or --profile=full.');
}

const displayLocales = packageProfile === 'full' ? [...coreLocales, ...optionalLocales] : coreLocales;
// The packaged Electron locale filter intentionally includes its matching
// es-419 resource for the es language family. There is no extra shell locale.
const chromiumLocales = packageProfile === 'full' ? [...displayLocales, 'es-419'] : displayLocales;
const environment = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' };
for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']) delete environment[name];
const standardOutput = path.resolve(build.directories.output.replace('${version}', version));
const variantOutput = packageProfile === 'core' ? standardOutput
  : path.join(path.dirname(standardOutput), `${path.basename(standardOutput)}-${packageProfile}`);
const output = path.resolve(process.env.SAPIFORTIS_PACKAGE_OUTPUT || variantOutput);
const customElectron = process.env.SAPIFORTIS_ELECTRON_DIST;
const customDistribution = customElectron ? path.resolve(customElectron) : undefined;

async function statIfPresent(file) {
  try { return await lstat(file); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}

async function fingerprint(file) {
  const info = await lstat(file);
  if (!info.isFile()) throw new Error(`Unexpected package file type: ${file}`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { bytes: info.size, sha256: hash.digest('hex') };
}

if (customElectron != null && (!customDistribution || path.extname(customDistribution).toLowerCase() !== '.zip' ||
    !(await statIfPresent(customDistribution))?.isFile())) {
  throw new Error('SAPIFORTIS_ELECTRON_DIST must point to a regular local Electron dist.zip.');
}
if (customDistribution && (!process.env.SAPIFORTIS_PACKAGE_OUTPUT || await statIfPresent(output) ||
    output.toLowerCase() === standardOutput.toLowerCase())) {
  throw new Error('A custom Electron distribution requires a new SAPIFORTIS_PACKAGE_OUTPUT directory.');
}

assert.equal(inventory.productVersion, version);
if (packageProfile === 'full') {
  for (const locale of optionalLocales) {
    assert.deepEqual(await fingerprint(path.resolve('assets', 'languages', `${locale}.json`)), inventory.packs[locale], `pack ${locale}`);
  }
}

const label = packageProfile === 'core' ? 'Sapifortis-Setup' : packageProfile === 'smart' ? 'Sapifortis-Smart-Setup' : 'Sapifortis-Full-Setup';
const artifactName = `${label}-${version}-x64.exe`;
const translationCore = path.resolve('native', 'translation-core');
await stageTranslationCore(translationCore);
const profileManifest = {
  productVersion: version, profile: packageProfile, title: distributionNames[packageProfile], target: 'windows-x64',
  offlineInstall: true, displayLocales, chromiumLocales, bundledModels: [], optionalAcquisition: 'explicit-in-app',
  bundledTranslationPairs: corePairs,
  shellLocaleCoverage: packageProfile === 'full' ? 'core-complete; optional localization with English fallback' : 'core',
};
const temp = await mkdtemp(path.join(tmpdir(), 'sapifortis-package-'));
const configFile = path.join(temp, 'builder.json');
const profileFile = path.join(temp, 'distribution-profile.json');
const wizardRules = path.join(temp, 'sapifortis-profile-wizard.nsh');
const installerFileList = path.join(temp, 'sapifortis-payload-files.txt');
const orbitBuild = path.join(temp, 'orbit');
try {
  const orbitPlugin = buildInstallerOrbit(orbitBuild);
  const extraResources = [...build.extraResources, { from: profileFile, to: 'distribution-profile.json' },
    { from: translationCore, to: 'translation-core', filter: ['wasm', 'glue', ...corePairs.flatMap(pair => ['model', 'vocab', 'lex'].map(file => `${pair}/${file}`))] }];
  if (packageProfile === 'full') {
    extraResources.push({
      from: 'assets/languages', to: 'languages', filter: optionalLocales.map(locale => `${locale}.json`),
    });
  }
  const wizard = [
    '!define SAPIFORTIS_INSTALL_FILE_INVENTORY "' + installerFileList + '"',
    '!define SAPIFORTIS_ORBIT_PLUGIN_DIR "' + orbitPlugin + '"',
    '!include /CHARSET=UTF8 "' + path.resolve(build.nsis.include) + '"',
  ];
  if (packageProfile === 'full') wizard.unshift('!define SAPIFORTIS_FULL_DISTRIBUTION');
  await writeFile(wizardRules, wizard.join('\r\n') + '\r\n', 'utf8');
  const config = {
    ...build, artifactName, electronLanguages: displayLocales,
    afterPack: path.resolve('scripts/nsis-file-inventory.cjs'),
    directories: { ...build.directories, output }, extraResources,
    nsis: { ...build.nsis, include: wizardRules },
    ...(customDistribution ? { electronDist: customDistribution } : {}),
  };
  // Preserve the compiler's source configuration while selecting this package's
  // offline content before NSIS compresses the inspected unpacked application.
  await writeFile(profileFile, `${JSON.stringify(profileManifest, null, 2)}\n`, 'utf8');
  await writeFile(configFile, JSON.stringify(config), 'utf8');
  environment.SAPIFORTIS_NSIS_INVENTORY_PATH = installerFileList;
  environment.SAPIFORTIS_NSIS_CHROMIUM_LOCALES = JSON.stringify(chromiumLocales);
  const run = spawnSync(process.execPath, [
    'node_modules/electron-builder/out/cli/cli.js', '--win', 'nsis', '--x64', '--publish', 'never', '--config', configFile,
  ], { env: environment, stdio: 'inherit', windowsHide: true });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`electron-builder exited with status ${run.status ?? 'unknown'}.`);

  const unpacked = path.join(output, 'win-unpacked');
  const resources = path.join(unpacked, 'resources');
  await verifyTranslationCore(path.join(resources, 'translation-core'));
  const archive = path.join(resources, 'app.asar');
  const unsafeWeight = /\.(?:gguf|safetensors|onnx)$/i;
  assert.ok(listPackage(archive).every(filename => !unsafeWeight.test(filename)), 'ASAR model payload inventory');
  assert.deepEqual(JSON.parse(await readFile(path.join(resources, 'distribution-profile.json'), 'utf8')), profileManifest);
  const locales = (await readdir(path.join(unpacked, 'locales'))).filter(file => file.endsWith('.pak')).sort();
  assert.deepEqual(locales, chromiumLocales.map(locale => `${locale}.pak`).sort(), 'Chromium locale payload inventory');
  const packedLanguages = path.join(resources, 'languages');
  if (packageProfile === 'full') {
    assert.deepEqual((await readdir(packedLanguages)).sort(), optionalLocales.map(locale => `${locale}.json`).sort());
    for (const locale of optionalLocales) {
      assert.deepEqual(await fingerprint(path.join(packedLanguages, `${locale}.json`)), inventory.packs[locale], `packaged ${locale}`);
    }
  } else {
    assert.equal(await statIfPresent(packedLanguages), undefined, 'Core locales are the only bundled shell dictionaries');
  }
  const files = {};
  const readback = await readdir(unpacked, { recursive: true, withFileTypes: true });
  for (const item of readback.filter(entry => !entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(item.parentPath, item.name);
    const name = path.relative(output, file).split(path.sep).join('/');
    assert.ok(!unsafeWeight.test(name), `excludes weight payload ${name}`);
    files[name] = await fingerprint(file);
  }
  const progressFiles = (await readFile(installerFileList, 'utf16le')).trimEnd().split('\r\n').map(file => file.replaceAll('\\', '/'));
  assert.deepEqual(progressFiles.toSorted(), Object.keys(files).map(file => file.slice('win-unpacked/'.length)).toSorted(),
    'the native post-extraction file list covers the complete inspected app payload');
  await writeFile(path.join(output, 'installer-file-log-inventory.txt'), progressFiles.join('\n') + '\n', 'utf8');
  files[artifactName] = await fingerprint(path.join(output, artifactName));
  const manifest = { ...profileManifest, files,
    setupAnimation: {
      frames: await fingerprint(path.resolve('assets', 'branding', 'nsis-orbit-frames.bmp')),
      renderer: await fingerprint(path.join(orbitPlugin, 'SapifortisOrbit.dll')),
    },
    ...(customDistribution ? { electronDistribution: await fingerprint(customDistribution) } : {}),
  };
  await writeFile(path.join(output, 'distribution-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Verified ${profileManifest.title} package inventory and hashes in ${output}`);
} finally {
  await rm(configFile, { force: true });
  await rm(profileFile, { force: true });
  await rm(wizardRules, { force: true });
  await rm(installerFileList, { force: true });
  if (await statIfPresent(orbitBuild)) {
    const resolved = await realpath(orbitBuild);
    assert.equal(path.dirname(resolved).toLowerCase(), (await realpath(temp)).toLowerCase());
    assert.equal(path.basename(resolved).toLowerCase(), 'orbit');
    await rm(resolved, { recursive: true, force: true });
  }
  await rmdir(temp);
}

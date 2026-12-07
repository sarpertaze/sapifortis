import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { extractFile, listPackage } from '@electron/asar';
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { FuseState } from '@electron/fuses/dist/constants.js';
import { fixtureServer, until } from './browser-fixture.mjs';

const { version, build } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const outputDirectory = process.env.SAPIFORTIS_PACKAGE_OUTPUT || build.directories.output.replace('${version}', version);
const local = path.resolve(outputDirectory, 'win-unpacked');
const executable = path.join(local, 'Sapifortis.exe');
const profileManifest = await readFile(path.resolve(outputDirectory, 'distribution-manifest.json'), 'utf8')
  .then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
const installerNames = {
  core: `Sapifortis-Setup-${version}-x64.exe`,
  smart: `Sapifortis-Smart-Setup-${version}-x64.exe`,
  full: `Sapifortis-Full-Setup-${version}-x64.exe`,
};
const profile = profileManifest?.profile ?? 'core';
assert.ok(Object.hasOwn(installerNames, profile), 'Unknown packaged distribution profile');
const installer = path.resolve(outputDirectory, installerNames[profile]);
const nativeAddon = path.join(local, 'resources', 'sapifortis-core.node');
const archive = path.join(local, 'resources', 'app.asar');
const fileHash = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
const [installerSha256, executableSha256, asarSha256] = await Promise.all([installer, executable, archive].map(fileHash));
if (profileManifest) {
  assert.equal(profileManifest.productVersion, version);
  assert.equal(profileManifest.files[installerNames[profile]].sha256, installerSha256);
  assert.equal(profileManifest.files['win-unpacked/Sapifortis.exe'].sha256, executableSha256);
  assert.equal(profileManifest.files['win-unpacked/resources/app.asar'].sha256, asarSha256);
}
async function checkResource(relative) {
  const digest = await fileHash(path.join(local, 'resources', relative));
  const expected = profileManifest ? profileManifest.files[`win-unpacked/resources/${relative}`].sha256
    : await fileHash(path.join('native', relative));
  assert.equal(digest, expected, `Packaged resource ${relative}`);
}
await checkResource('sapifortis-core.node');
assert.ok((await stat(archive)).size > 100_000);
const packagedManifest = JSON.parse(extractFile(archive, 'package.json').toString('utf8'));
assert.equal(packagedManifest.version, version);
assert.ok(listPackage(archive).every((filename) => !filename.toLowerCase().endsWith('.gguf')));
const aiEntries = (await readdir(path.join(local, 'resources', 'ai'))).sort();
const vulkanBundled = aiEntries.includes('vulkan');
assert.deepEqual(aiEntries, ['LICENSE.txt', 'sapifortis-ai.exe', ...(vulkanBundled ? ['vulkan'] : [])]);
for (const name of ['sapifortis-ai.exe', 'LICENSE.txt']) {
  await checkResource(`ai/${name}`);
}
if (vulkanBundled) {
  const bundle = JSON.parse(await readFile(new URL('../src/main/ai/vulkan-bundle.json', import.meta.url), 'utf8'));
  const directory = path.join(local, 'resources', 'ai', 'vulkan');
  assert.deepEqual((await readdir(directory)).sort(), [...Object.keys(bundle.files), 'sapifortis-ai-vulkan.exe'].sort());
  for (const [name, record] of Object.entries(bundle.files)) {
    const file = path.join(directory, name);
    assert.equal((await stat(file)).size, record.bytes);
    assert.equal(await fileHash(file), record.sha256);
    await checkResource(`ai/vulkan/${name}`);
  }
  await checkResource('ai/vulkan/sapifortis-ai-vulkan.exe');
}
const fuseWire = await getCurrentFuseWire(executable);
const testedFuses = {
  runAsNode: FuseV1Options.RunAsNode,
  enableCookieEncryption: FuseV1Options.EnableCookieEncryption,
  enableNodeOptionsEnvironmentVariable: FuseV1Options.EnableNodeOptionsEnvironmentVariable,
  enableNodeCliInspectArguments: FuseV1Options.EnableNodeCliInspectArguments,
  enableEmbeddedAsarIntegrityValidation: FuseV1Options.EnableEmbeddedAsarIntegrityValidation,
  onlyLoadAppFromAsar: FuseV1Options.OnlyLoadAppFromAsar,
  grantFileProtocolExtraPrivileges: FuseV1Options.GrantFileProtocolExtraPrivileges,
};
for (const [name, index] of Object.entries(testedFuses)) {
  const expected = build.electronFuses[name] ? FuseState.ENABLE : FuseState.DISABLE;
  assert.equal(fuseWire[index], expected, `Packaged ${name} fuse`);
}
assert.ok((await stat(path.join(local, 'resources', 'licenses', 'components.tsv'))).size > 0);
const image = await readFile(installer);
assert.equal(image.toString('ascii', 0, 2), 'MZ');
assert.equal(image.readUInt32LE(image.readUInt32LE(0x3c)), 0x4550);
assert.ok(image.length > 50_000_000);

import { launchPackagedFixture } from './packaged-fixture.mjs';

const fixture = await fixtureServer();
let browser;
const runPs = (expression) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', expression],
  { encoding: 'utf8', windowsHide: true });

try {
  browser = await launchPackagedFixture(executable, ['--open=' + fixture.origin + '/packaged']);
  await until(() => fixture.requests.find(request => request.url === '/packaged' && (request.agent ?? '').includes('Chrome/')),
    'actual HTTP request from packaged Chromium', 18_000);
  const shell = await browser.evaluate(`window.sapifortis.getState().then(state => ({ title: document.title, version: state.version,
    aiEnabled: state.ai.enabled, researchMode: state.research.mode, locale: state.languages.displayLocale }))`);
  assert.match(shell.title, /Sapifortis/);
  assert.equal(shell.version, version);
  assert.equal(shell.aiEnabled, false);
  assert.equal(shell.researchMode, 'offline');
  const nativeModule = await until(() => {
    const inspection = runPs(`$p = Get-Process -Id ${browser.pid} -ErrorAction Stop; ($p.Modules | Where-Object ModuleName -eq 'sapifortis-core.node').FileName`);
    return inspection.status === 0 && inspection.stdout.includes('sapifortis-core.node') ? inspection.stdout.trim() : null;
  }, 'Rust module loaded by the CDP-owned process', 10_000);
  assert.equal(path.resolve(nativeModule).toLowerCase(), path.resolve(nativeAddon).toLowerCase());
  console.log('PASS Chromium HTTP navigation, trusted shell with AI off and research Offline, and Rust DLL loaded by the executable');
  console.log('PASS native module and AI runtime hashes, application version, seven Electron fuses, packaged notices and installer PE header');
  console.log(JSON.stringify({ profile, installerSha256, executableSha256, asarSha256, shell, nativeModule, runtime: browser.runtime }));
} finally {
  try { await browser?.close(); } finally { await fixture.close(); }
}

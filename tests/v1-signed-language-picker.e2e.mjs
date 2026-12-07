import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const [output] = process.argv.slice(2);
assert.ok(output, 'Pass the path for signed language picker evidence on an isolated Windows desktop.');
const execute = promisify(execFile);
const profile = await disposableDirectory();
const fixture = await disposableDirectory();
const application = join(fixture, 'test-key-app');
const file = join(fixture, 'de.sapilang');
const key = generateKeyPairSync('ed25519');
const pub = key.publicKey.export({ type: 'spki', format: 'der' });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = { testTrustOnly: true, locale: 'de', pinnedPublicKeySha256: hash(pub) };
let app;
let shell;

function envelope(revision, mark) {
  const payload = Buffer.from(JSON.stringify({ schema: 1, locale: 'de', strings: { Settings: 'Einstellungen', Language: mark } }));
  const manifest = { schema: 1, productVersion: '1.0.0', locale: 'de', revision, bytes: payload.length, sha256: hash(payload) };
  const canonical = Buffer.from(JSON.stringify(['sapifortis-language-pack', 1, '1.0.0', 'de', revision, manifest.bytes, manifest.sha256]));
  return { manifest, payload: payload.toString('base64'), signature: sign(null, canonical, key.privateKey).toString('base64') };
}

async function start() {
  ({ app, shell } = await launchBrowser(profile, ['--proxy-server=http://127.0.0.1:9'], application));
  await until(async () => (await state(shell)).windowVisible, 'owned language picker test window');
  const settings = (await state(shell)).languages;
  assert.equal(settings.trustAvailable, true);
}

async function choosePackage(revision, mark, invalid = false) {
  const pack = envelope(revision, mark);
  if (invalid) {
    const broken = Buffer.from(pack.signature, 'base64');
    broken[0] ^= 1;
    pack.signature = broken.toString('base64');
  }
  await writeFile(file, JSON.stringify(pack));
  const operation = invoke(shell, { type: 'language:install' });
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
    fileURLToPath(new URL('./browser-bookmarks-dialog.ps1', import.meta.url)), '-BrowserPid', String(app.process().pid),
    '-Operation', 'open', '-LanguageFixture', '-File', file], { timeout: 18_000, encoding: 'utf8', windowsHide: true });
  assert.match(stdout, /Verified native browser file dialog accepted the fixture/);
  return operation;
}

try {
  await mkdir(application);
  await writeFile(join(application, 'package.json'), JSON.stringify({ name: 'sapifortis-browser', version: '1.0.0', main: 'dist/main/index.cjs' }));
  await cp(resolve('dist/shell'), join(application, 'dist/shell'), { recursive: true });
  await build({ entryPoints: ['src/main/index.ts', 'src/preload/index.ts'], outdir: join(application, 'dist'), outbase: 'src',
    entryNames: '[dir]/[name]', outExtension: { '.js': '.cjs' }, platform: 'node', target: 'node24', format: 'cjs', bundle: true,
    external: ['electron'], define: { __SAPIFORTIS_LANGUAGE_PUBLIC_KEY__: JSON.stringify(pub.toString('base64')) } });
  evidence.testMainArchiveSha256 = hash(await readFile(join(application, 'dist/main/index.cjs')));
  await start();
  assert.ok((await invoke(shell, { type: 'language:select', locale: 'en-US' })).ok);
  assert.ok((await invoke(shell, { type: 'panel', panel: 'languages' })).ok);
  assert.ok((await choosePackage(1, 'Sprache eins')).ok);
  assert.ok((await invoke(shell, { type: 'language:select', locale: 'de' })).ok);
  assert.equal((await state(shell)).languages.strings.Language, 'Sprache eins');
  assert.ok((await invoke(shell, { type: 'language:select', locale: 'en-US' })).ok);
  assert.equal((await choosePackage(2, 'Unsicher', true)).ok, false);
  assert.ok((await choosePackage(2, 'Sprache zwei')).ok);
  assert.equal((await choosePackage(1, 'Rücksetzen')).ok, false);
  assert.ok((await invoke(shell, { type: 'language:verify', locale: 'de' })).ok);
  assert.ok((await invoke(shell, { type: 'language:select', locale: 'de' })).ok);
  await app.close();
  app = undefined;
  await start();
  const reopened = await state(shell);
  assert.equal(reopened.settings.displayLocale, 'de');
  assert.equal(reopened.languages.strings.Language, 'Sprache zwei');
  assert.ok(reopened.languages.packs.some(pack => pack.id === 'de' && pack.source === 'managed' && pack.revision === 2));
  evidence.result = { nativeOpenCount: 4, initialInstall: true, invalidSignatureRejected: true, signedRevisionUpdated: true,
    rollbackRejected: true, verifyAfterUpdate: true, translationAndSelectionPersisted: true };
  console.log('PASS build-pinned test key, four real Windows file selections, UI install/upgrade, signature rejection, rollback rejection and reopen.');
} catch (error) {
  evidence.failure = error.message;
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => undefined);
  const path = resolve(output);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(evidence, null, 2));
  await removeDisposable(profile);
  await removeDisposable(fixture);
}

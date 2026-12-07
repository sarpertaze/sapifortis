import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { chromeUrl, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';

const [output, executable] = process.argv.slice(2);
assert.ok(output, 'Pass the evidence JSON path and optionally the exact unpacked Sapifortis executable.');
// Deliberately false credentials. This test never issues a Brave API request.
const token = 'BSA_TEST_ONLY_SAPIFORTIS_SESSIONS_NOT_REAL_2026';
const profile = await disposableDirectory();
const evidence = { syntheticCredential: true, liveAccountUsed: false, checks: {} };
let running;
let context;
let profileDirectory;
let shared;

async function fingerprint(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function start() {
  const flags = ['--proxy-server=http://127.0.0.1:9'];
  if (executable) {
    const owned = await launchPackagedFixture(executable, flags, { disposableLocalAppData: profile });
    let browser;
    running = { close: async () => { await owned.close(); await browser?.close().catch(() => undefined); } };
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${owned.port}`);
    context = browser.contexts()[0];
    if (profileDirectory) assert.equal(owned.profile, profileDirectory);
    profileDirectory = owned.profile;
    if (evidence.binary) assert.equal(owned.executable, evidence.binary.executable);
    else {
      const manifestPath = join(dirname(dirname(owned.executable)), 'distribution-manifest.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      assert.equal(manifest.profile, 'core');
      const exeSha256 = await fingerprint(owned.executable);
      const asarSha256 = await fingerprint(join(dirname(owned.executable), 'resources', 'app.asar'));
      assert.equal(exeSha256, manifest.files['win-unpacked/Sapifortis.exe'].sha256);
      assert.equal(asarSha256, manifest.files['win-unpacked/resources/app.asar'].sha256);
      evidence.binary = { executable: owned.executable, manifestPath, exeSha256, asarSha256 };
    }
  } else {
    const result = await launchBrowser(profile, flags);
    running = result.app;
    context = result.app.context();
    profileDirectory = profile;
    evidence.binary = { sourceMainSha256: await fingerprint('dist/main/index.cjs') };
  }
  shared = await until(() => context.pages().find(page => page.url() === chromeUrl), 'the owned browser shell');
  await until(async () => (await state(shared)).windowVisible, 'a window on the isolated desktop');
  await command(shared, { type: 'language:select', locale: 'en-US' });
}

async function command(page, action, wanted = true) {
  const result = await invoke(page, action);
  assert(!JSON.stringify(result).includes(token));
  assert.equal(result.ok, wanted, 'unexpected trusted-shell action result');
  return result;
}

async function read(page) {
  const snapshot = await state(page);
  assert(!JSON.stringify(snapshot).includes(token));
  return snapshot;
}

async function localScan(directory) {
  let files = 0;
  let bytes = 0;
  const marker = Buffer.from(token);
  const markerUtf16 = Buffer.from(token, 'utf16le');
  for (const item of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue;
    const file = join(item.parentPath, item.name);
    const stat = await lstat(file);
    assert(stat.isFile() && stat.size < 32 * 1024 * 1024, 'unexpected file in the isolated storage fixture');
    const contents = await readFile(file);
    assert(!contents.includes(marker) && !contents.includes(markerUtf16), 'test credential appeared in profile storage');
    files++;
    bytes += contents.length;
  }
  assert(files > 0 && bytes > 0);
  return { scannedFiles: files, scannedBytes: bytes };
}

try {
  await start();
  const first = await read(shared);
  assert.equal(first.research.mode, 'offline');
  assert.equal(first.research.provider, 'wikipedia');
  assert.equal(first.researchBraveReady, false);
  await shared.evaluate(marker => {
    window.__fixtureSecretEvents = { states: 0, tokens: 0, leak: false };
    const watch = (kind, payload) => {
      window.__fixtureSecretEvents[kind]++;
      window.__fixtureSecretEvents.leak ||= JSON.stringify(payload).includes(marker);
    };
    window.sapifortis.subscribe(snapshot => watch('states', snapshot));
    window.sapifortis.onAiToken(output => watch('tokens', output));
  }, token);
  await command(shared, { type: 'panel', panel: 'settings' });
  await command(shared, { type: 'ai:researchSettings', patch: { provider: 'brave', mode: 'offline' } });
  await command(shared, { type: 'ai:braveKey', key: `invalid\r\n${token}` }, false);
  await command(shared, { type: 'ai:braveKey', key: token, extra: true }, false);
  const entry = shared.getByLabel('Brave Search API key', { exact: true });
  assert.equal(await entry.getAttribute('type'), 'password');
  await entry.fill(token);
  await shared.getByRole('button', { name: 'Use key for this session' }).click();
  await until(async () => (await read(shared)).researchBraveReady, 'session key ready');
  assert.equal(await entry.inputValue(), '');
  await command(shared, { type: 'workspace:create', name: 'Brave session isolation fixture', isolated: true });
  const isolated = await read(shared);
  assert.notEqual(isolated.workspaceId, first.workspaceId);
  assert.equal(isolated.researchBraveReady, false);
  assert.equal(isolated.research.mode, 'offline');
  await command(shared, { type: 'workspace:select', id: first.workspaceId });
  assert.equal((await read(shared)).researchBraveReady, true);
  await command(shared, { type: 'window:private' });
  const privateWindow = await until(async () => {
    for (const page of context.pages()) {
      if (page === shared || page.url() !== chromeUrl) continue;
      const data = await state(page).catch(() => undefined);
      if (data?.private) return page;
    }
  }, 'the disposable private shell');
  await command(privateWindow, { type: 'panel', panel: 'settings' });
  assert.equal((await read(privateWindow)).researchBraveReady, false);
  await command(privateWindow, { type: 'ai:braveKey', key: token }, false);
  await command(privateWindow, { type: 'ai:braveKey', key: null }, false);
  assert.equal((await read(shared)).researchBraveReady, true);
  await command(shared, { type: 'panel', panel: 'settings' });
  await shared.getByRole('button', { name: 'Clear session key' }).click();
  await until(async () => !(await read(shared)).researchBraveReady, 'explicit session clear');
  assert.equal(await entry.inputValue(), '');
  await command(shared, { type: 'ai:braveKey', key: token });
  assert.equal((await read(shared)).researchBraveReady, true);
  const events = await shared.evaluate(() => window.__fixtureSecretEvents);
  assert(events.states >= 4 && !events.leak);
  evidence.checks = { defaultOffline: true, rejectsMalformedOrExtraFields: true, ownProfileReady: true,
    isolatedProfileNotReady: true, privateCannotSetOrClear: true, passwordFieldClearedAfterSubmit: true, explicitClear: true, events };
  await running.close();
  running = undefined;
  Object.assign(evidence.checks, await localScan(profileDirectory));
  await start();
  const reopened = await read(shared);
  assert.equal(reopened.research.provider, 'brave');
  assert.equal(reopened.research.mode, 'offline');
  assert.equal(reopened.researchBraveReady, false);
  evidence.checks.providerSettingPersistsWithoutSecret = true;
  evidence.passed = true;
  console.log('PASS Brave session-only key, trusted-IPC shape checks, explicit clear, private/profile isolation, sanitized events and safe restart.');
} catch (error) {
  evidence.passed = false;
  evidence.failure = error.message;
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
} finally {
  await running?.close().catch(() => undefined);
  const destination = resolve(output);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, JSON.stringify(evidence, null, 2));
  await removeDisposable(profile);
}

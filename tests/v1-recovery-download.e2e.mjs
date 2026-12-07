import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:https';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { chromeUrl, delay, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';

const [reportPath, mode = 'manual', releaseExecutable] = process.argv.slice(2);
assert.ok(reportPath, 'Pass a JSON evidence path. Run on the isolated Windows test desktop.');
assert.ok(['manual', 'automatic', 'paused'].includes(mode), 'Use manual, automatic, or paused.');
const execute = promisify(execFile);
const profile = await disposableDirectory();
const fixture = await disposableDirectory();
const destination = join(fixture, 'verified-restart.bin');
const keyPath = join(fixture, 'key.pem');
const certPath = join(fixture, 'cert.pem');
const payload = Buffer.alloc(8 * 1024 * 1024);
for (let position = 0; position < payload.length; position++) {
  payload[position] = ((position * 9631) ^ (position >>> 8) ^ (position >>> 16)) & 255;
}
const digest = value => createHash('sha256').update(value).digest('hex');
const sha256 = digest(payload);
const requests = [];
const evidence = { mode, route: 'chromium-recovery', artifactBytes: payload.length, sha256, requests };
let server;
let app;
let shell;
let origin;
let pin;
let activeProfile;

function documentedScript(file) { return fileURLToPath(new URL(file, import.meta.url)); }

async function powershell(file, params, timeout = 20_000) {
  return execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', documentedScript(file), ...params], {
    windowsHide: true, timeout, encoding: 'utf8',
  });
}

async function start() {
  const flags = ['--proxy-server=http://127.0.0.1:9', `--ignore-certificate-errors-spki-list=${pin}`];
  if (releaseExecutable) {
    const packaged = await launchPackagedFixture(releaseExecutable, flags, { disposableLocalAppData: profile });
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${packaged.port}`);
    const context = browser.contexts()[0];
    app = { context: () => context, process: () => packaged.process, close: async () => {
      await packaged.close();
      await browser.close().catch(() => undefined);
    } };
    shell = await until(() => context.pages().find(page => page.url() === chromeUrl), 'owned packaged trusted renderer');
    if (activeProfile) assert.equal(packaged.profile, activeProfile, 'Both launches must resolve the same owned fixture profile.');
    activeProfile = packaged.profile;
    evidence.runtime = packaged.runtime;
  } else {
    ({ app, shell } = await launchBrowser(profile, flags));
    activeProfile = profile;
  }
  assert.ok((await invoke(shell, { type: 'language:select', locale: 'en-US' })).ok);
  assert.ok((await invoke(shell, { type: 'settings', patch: { downloadEngine: 'legacy', downloadLimitKiB: 0 } })).ok);
  await until(async () => (await state(shell)).windowVisible, 'owned browser window');
}

try {
  if (releaseExecutable) {
    const executable = resolve(releaseExecutable);
    const archive = join(dirname(executable), 'resources', 'app.asar');
    const manifestPath = join(dirname(dirname(executable)), 'distribution-manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    assert.equal(manifest.profile, 'core');
    const fingerprint = async file => {
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const chunk of createReadStream(file)) { hash.update(chunk); bytes += chunk.length; }
      return { sha256: hash.digest('hex'), bytes };
    };
    const exe = await fingerprint(executable);
    const asar = await fingerprint(archive);
    assert.deepEqual(exe, manifest.files['win-unpacked/Sapifortis.exe']);
    assert.deepEqual(asar, manifest.files['win-unpacked/resources/app.asar']);
    const nativeAddon = await fingerprint(join(dirname(archive), 'sapifortis-core.node'));
    assert.deepEqual(nativeAddon, manifest.files['win-unpacked/resources/sapifortis-core.node']);
    evidence.installerManifest = manifestPath;
    evidence.package = { executable: exe, archive: asar, nativeAddon };
  }
  await execute(process.env.SAPIFORTIS_OPENSSL_EXE ?? 'C:/Program Files/Git/usr/bin/openssl.exe',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '1',
      '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { windowsHide: true, timeout: 12_000 });
  const cert = await readFile(certPath);
  const packetKey = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  pin = createHash('sha256').update(packetKey).digest('base64');
  server = createServer({ key: await readFile(keyPath), cert }, (request, response) => {
    if (request.url === '/portal') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'fixture=normal-partition; Path=/; Secure' });
      response.end('<html><body><a href="/verified-restart.bin" download>Public restart fixture</a></body></html>');
      return;
    }
    if (request.url !== '/verified-restart.bin') { response.writeHead(404).end(); return; }
    const observation = { method: request.method, authorization: Boolean(request.headers.authorization), cookie: Boolean(request.headers.cookie),
      referer: Boolean(request.headers.referer), range: request.headers.range ?? null, ifRange: request.headers['if-range'] ?? null, sent: 0 };
    requests.push(observation);
    if (observation.authorization || observation.cookie || observation.referer || request.method !== 'GET') { response.writeHead(400).end(); return; }
    const initial = Number(observation.range?.match(/^bytes=(\d+)-$/u)?.[1] ?? 0);
    const headers = { ETag: '"restart-recovery-fixture-v1"', 'Cache-Control': 'public, max-age=30', 'Accept-Ranges': 'bytes',
      'Content-Length': payload.length - initial, 'Content-Type': 'application/octet-stream' };
    if (initial) headers['Content-Range'] = `bytes ${initial}-${payload.length - 1}/${payload.length}`;
    response.writeHead(initial ? 206 : 200, headers);
    const timer = setInterval(() => {
      if (response.destroyed || response.writableEnded || response.writableNeedDrain) return;
      const from = initial + observation.sent;
      if (from === payload.length) { response.end(); return; }
      const piece = payload.subarray(from, from + 64 * 1024);
      response.write(piece);
      observation.sent += piece.length;
    }, initial ? 12 : 70);
    response.once('close', () => clearInterval(timer));
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  origin = `https://127.0.0.1:${server.address().port}`;
  await start();
  assert.ok((await invoke(shell, { type: 'navigate', input: `${origin}/portal` })).ok);
  const page = await until(() => app.context().pages().find(candidate => candidate.url() === `${origin}/portal`), 'fixture page in normal browser profile');
  const href = await page.getByRole('link', { name: 'Public restart fixture' }).getAttribute('href');
  assert.ok((await invoke(shell, { type: 'panel', panel: 'downloads' })).ok);
  await shell.getByLabel('Public HTTPS file link').fill(new URL(href, origin).href);
  const optIn = shell.getByRole('checkbox', { name: 'Resume automatically when Sapifortis reopens' });
  assert.equal(await optIn.isChecked(), false);
  if (mode !== 'manual') await optIn.check();
  await shell.getByRole('button', { name: 'Save with restart recovery' }).click();
  const pid = String(app.process().pid);
  assert.equal(requests.length, 0, 'No request before Save approval');
  const save = await powershell('./browser-bookmarks-dialog.ps1', ['-BrowserPid', pid, '-Operation', 'save',
    '-DownloadFixture', '-File', destination]);
  assert.match(save.stdout, /Verified native browser file dialog accepted the fixture/);
  const staged = await until(async () => {
    const row = (await state(shell)).downloads.find(item => item.filename === 'verified-restart.bin');
    if (row?.status === 'interrupted') throw new Error(`Recovery fixture failed before the first checkpoint (${requests.length} request(s)).`);
    return row?.received >= 1024 * 1024 && row;
  },
    'stable durable checkpoint', 25_000);
  assert.equal(staged.route, 'chromium-recovery');
  assert.equal(staged.status, 'progressing');
  await assert.rejects(access(destination), { code: 'ENOENT' });
  const journal = join(activeProfile, 'download-recovery', staged.id, 'record.json');
  const raw = await readFile(journal, 'utf8');
  assert(!raw.includes(origin), 'Download source is encrypted at rest');
  const beforeStop = JSON.parse(raw);
  assert(beforeStop.received > 0 && beforeStop.received < payload.length);
  assert.equal(beforeStop.automatic, mode !== 'manual');
  if (mode === 'paused') {
    await shell.getByRole('button', { name: 'Pause download' }).click();
    await until(async () => (await state(shell)).downloads.find(row => row.id === staged.id && row.status === 'paused'), 'explicit pause');
    await access(join(dirname(journal), 'automatic.disabled'));
  }
  const owned = app.process();
  await execute('taskkill.exe', ['/PID', String(owned.pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 });
  await until(() => owned.exitCode !== null || owned.signalCode !== null, 'owned browser process stopped');
  if (releaseExecutable) await app.close();
  app = undefined;
  const restartOffset = JSON.parse(await readFile(journal, 'utf8')).received;
  const vault = new DatabaseSync(join(activeProfile, 'vault.sqlite'), { readOnly: true });
  try {
    const snapshot = JSON.parse(vault.prepare("SELECT snapshot FROM vault_snapshot WHERE kind = 'live'").get().snapshot);
    evidence.savedRowBeforeProcessRestart = snapshot.downloads.filter(row => row.id === staged.id).map(row => ({
      status: row.status, route: row.route, profile: row.profile, received: row.received,
    }));
  } catch { evidence.savedVaultDiagnostic = 'Read-only access could not inspect the crashed SQLite WAL.'; }
  finally { vault.close(); }
  evidence.checkpointOnDiskBeforeProcessRestart = restartOffset;
  await start();
  assert.ok((await invoke(shell, { type: 'panel', panel: 'downloads' })).ok);
  evidence.reopenedRows = (await state(shell)).downloads.filter(row => row.id === staged.id).map(row => ({
    status: row.status, route: row.route, profile: row.profile, received: row.received, canResume: row.canResume,
  }));
  evidence.checkpointPresentAfterProcessRestart = await access(journal).then(() => true, () => false);
  if (mode !== 'automatic') {
    const reopened = await until(async () => (await state(shell)).downloads.find(row => row.id === staged.id && row.canResume), 'restored recovery action');
    assert.equal(reopened.status, 'interrupted');
    assert.equal(reopened.path, staged.path);
    assert.equal(reopened.received, restartOffset);
    await delay(500);
    assert.equal(requests.length, 1, 'No automatic recovery connection');
    await assert.rejects(access(destination), { code: 'ENOENT' });
    await shell.getByRole('button', { name: 'Resume download' }).click();
  }
  const finished = await until(async () => (await state(shell)).downloads.find(row => row.id === staged.id && row.status === 'completed'),
    'resumed transfer completed and promoted', 30_000);
  assert.equal(finished.received, payload.length);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].range, `bytes=${restartOffset}-`);
  assert.equal(requests[1].ifRange, '"restart-recovery-fixture-v1"');
  assert.equal(digest(await readFile(destination)), sha256);
  const zone = await readFile(`${destination}:Zone.Identifier`, 'utf8');
  assert.match(zone, /ZoneId=3/u);
  await assert.rejects(access(journal), { code: 'ENOENT' });
  evidence.result = { downloadsPanel: true, nativeSave: true, manualResume: mode !== 'automatic',
    explicitlyAuthorizedAutomaticResume: mode === 'automatic', noAutomaticConnectionAfterPause: mode === 'paused', encryptedSource: true,
    previousCheckpoint: beforeStop.received, restoredCheckpoint: restartOffset, exactSha256: sha256, attachmentZone: 3, journalRemoved: true };
  console.log('PASS actual restart recovery resumed a verified HTTPS suffix after Downloads panel action and native Save approval.');
} catch (error) {
  evidence.failure = error.message;
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => undefined);
  if (server) {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
  const path = resolve(reportPath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(evidence, null, 2));
  await removeDisposable(profile);
  await removeDisposable(fixture);
}

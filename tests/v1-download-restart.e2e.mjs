import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { delay, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const [output] = process.argv.slice(2);
assert.ok(output, 'Pass the JSON evidence output. This test uses the source build and a disposable existing-profile restart.');
const execute = promisify(execFile);
const profile = await disposableDirectory();
const targetDirectory = await disposableDirectory();
const payloadLength = 32 * 1024 * 1024;
const recoveryLength = 4 * 1024 * 1024;
const chunk = Buffer.alloc(64 * 1024, 0x39);
const requests = [];
const fixture = createServer((request, response) => {
  const path = new URL(request.url, 'http://fixture.test').pathname;
  if (path === '/portal') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<a href="/recover.bin" download>Start restart case</a><a href="/network-drop.bin" download>Start network drop case</a>');
    return;
  }
  if (!['/recover.bin', '/network-drop.bin'].includes(path)) { response.writeHead(404).end(); return; }
  const interruptedCase = path === '/network-drop.bin';
  const length = interruptedCase ? recoveryLength : payloadLength;
  const range = request.headers.range?.match(/^bytes=(\d+)-$/u);
  const initial = range ? Number(range[1]) : 0;
  const observation = { path, range: request.headers.range ?? null, ifRange: request.headers['if-range'] ?? null, sent: 0 };
  requests.push(observation);
  const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': length - initial,
    'Content-Disposition': `attachment; filename="${path.slice(1)}"`, 'Accept-Ranges': 'bytes', ETag: '"download-lifecycle-v1"' };
  if (range) headers['Content-Range'] = `bytes ${initial}-${length - 1}/${length}`;
  response.writeHead(range ? 206 : 200, headers);
  const send = setInterval(() => {
    if (response.destroyed || response.writableEnded) return;
    if (interruptedCase && !range && observation.sent >= 512 * 1024) {
      response.destroy();
      return;
    }
    const remaining = length - initial - observation.sent;
    if (remaining <= 0) { response.end(); return; }
    if (response.writableNeedDrain) return;
    const size = Math.min(remaining, chunk.length);
    response.write(chunk.subarray(0, size));
    observation.sent += size;
  }, interruptedCase && range ? 12 : 75);
  response.once('close', () => clearInterval(send));
});
await new Promise(resolveListen => fixture.listen(0, '127.0.0.1', resolveListen));
const portal = `http://127.0.0.1:${fixture.address().port}/portal`;
const evidence = { profile: 'disposable source restart', requests };
let app;
let shell;
let page;

async function start() {
  ({ app, shell } = await launchBrowser(profile, ['--proxy-server=http://127.0.0.1:9']));
  await until(async () => (await state(shell)).windowVisible, 'browser in the isolated desktop');
  assert.ok((await invoke(shell, { type: 'language:select', locale: 'en-US' })).ok);
  assert.ok((await invoke(shell, { type: 'settings', patch: { downloadEngine: 'legacy', downloadLimitKiB: 0 } })).ok);
}

async function openFixture() {
  assert.ok((await invoke(shell, { type: 'navigate', input: portal })).ok);
  page = await until(() => app.context().pages().find(candidate => candidate.url() === portal), 'isolated local fixture page');
}

async function startTransfer(label, filename) {
  await page.getByRole('link', { name: label }).click();
  const pending = await until(async () => (await state(shell)).downloads.find(row => row.filename === filename), 'user-gesture download admission');
  assert.equal(pending.path, '');
  const destination = join(targetDirectory, filename);
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
    fileURLToPath(new URL('./browser-bookmarks-dialog.ps1', import.meta.url)),
    '-BrowserPid', String(app.process().pid), '-Operation', 'save', '-DownloadFixture', '-File', destination],
  { timeout: 20_000, encoding: 'utf8', windowsHide: true });
  assert.match(stdout, /Verified native browser file dialog accepted the fixture/);
  return { id: pending.id, destination };
}

async function readDownload(id) {
  return (await state(shell)).downloads.find(row => row.id === id);
}

try {
  await start();
  await openFixture();
  const { id, destination } = await startTransfer('Start restart case', 'recover.bin');
  const running = await until(async () => {
    const row = await readDownload(id);
    return row?.path && row.received >= 128 * 1024 && row;
  }, 'some committed bytes after target approval', 18_000);
  assert.equal((await realpath(running.path)).toLowerCase(), (await realpath(destination)).toLowerCase());
  assert.ok((await invoke(shell, { type: 'download', id, operation: 'pause' })).ok);
  const paused = await until(async () => {
    const row = await readDownload(id);
    return row?.status === 'paused' && row.canResume && row;
  }, 'native item paused and resumable in this process');
  assert.ok((await invoke(shell, { type: 'download', id, operation: 'resume' })).ok);
  await until(async () => (await readDownload(id))?.received > paused.received, 'same-session native resume continued');
  assert.ok((await invoke(shell, { type: 'download', id, operation: 'pause' })).ok);
  const persisted = await until(async () => {
    const row = await readDownload(id);
    return row?.status === 'paused' && row;
  }, 'second pause recorded before interruption');
  // Give the production debounce time to commit this actual snapshot.
  await delay(1_000);
  const partial = await stat(destination);
  assert.ok(partial.size > 0 && partial.size < payloadLength);
  const beforeRestart = requests.length;
  const ownProcess = app.process();
  await execute('taskkill.exe', ['/PID', String(ownProcess.pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 });
  await until(() => ownProcess.exitCode !== null || ownProcess.signalCode !== null, 'only the owned fixture process ended');
  app = undefined;

  await start();
  const reopened = await until(() => readDownload(id), 'stored download restored in the same disposable profile');
  assert.equal(reopened.status, 'interrupted');
  assert.equal(reopened.interruption, 'browser-restarted');
  assert.equal(reopened.canResume, false);
  assert.equal(reopened.received, persisted.received);
  assert.equal((await realpath(reopened.path)).toLowerCase(), (await realpath(destination)).toLowerCase());
  assert.equal(requests.length, beforeRestart);
  assert.equal((await stat(destination)).size, partial.size);
  assert.ok((await invoke(shell, { type: 'panel', panel: 'downloads' })).ok);
  await shell.getByText('The browser restarted before this download finished. Start it again from the original page.', { exact: true }).waitFor();
  evidence.restart = { priorBytes: persisted.received, existingFileBytes: partial.size, status: reopened.status,
    canResumeAfterRestart: reopened.canResume, fallbackTextVisible: true, noUnsolicitedRetry: true };
  console.log('PASS same-session native pause/resume and explicit, non-resumable interrupted state after abrupt restart.');

  await openFixture();
  const drop = await startTransfer('Start network drop case', 'network-drop.bin');
  let requestedManualResume = false;
  const ended = await until(async () => {
    const row = await readDownload(drop.id);
    if (!requestedManualResume && row?.status === 'interrupted' && row.canResume) {
      requestedManualResume = true;
      assert.ok((await invoke(shell, { type: 'download', id: drop.id, operation: 'resume' })).ok);
    }
    return row?.status === 'completed' && row;
  }, 'actual native byte-range recovery after network interruption', 24_000);
  assert.equal(basename(ended.path), basename(drop.destination));
  assert.equal((await realpath(dirname(ended.path))).toLowerCase(), (await realpath(dirname(drop.destination))).toLowerCase());
  assert.ok(requests.some(wire => wire.path === '/network-drop.bin' && wire.sent >= 512 * 1024));
  const resumed = requests.find(wire => wire.path === '/network-drop.bin' && wire.range === `bytes=${512 * 1024}-`);
  assert.ok(resumed);
  const bytes = await readFile(drop.destination);
  const expectedHash = createHash('sha256').update(Buffer.alloc(recoveryLength, 0x39)).digest('hex');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedHash);
  evidence.networkDrop = { bytes: ended.received, range: resumed.range, ifRange: resumed.ifRange,
    requestedManualResume, sha256: expectedHash };
  console.log('PASS ordinary source-network failure recovered from the correct byte offset with exact saved bytes.');
} catch (error) {
  evidence.failure = error.message;
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
} finally {
  try { await app?.close(); } finally {
    fixture.closeAllConnections();
    await new Promise(resolveClose => fixture.close(resolveClose));
    const destination = resolve(output);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, JSON.stringify(evidence, null, 2) + '\n');
    await removeDisposable(profile);
    await removeDisposable(targetDirectory);
  }
}

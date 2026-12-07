const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, mkdtempSync, realpathSync, rmSync } = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { basename, dirname, join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const prefix = 'sapifortis-sade-pause-';
const temporaryRoot = realpathSync(tmpdir());

function disposableDirectory(path) {
  const resolved = realpathSync(path);
  assert.equal(dirname(resolved).toLowerCase(), temporaryRoot.toLowerCase());
  assert.ok(basename(resolved).startsWith(prefix));
  return resolved;
}

if (!process.versions.electron) {
  const profile = mkdtempSync(join(temporaryRoot, prefix));
  try {
    const result = spawnSync(require('electron'), [__filename, profile], {
      stdio: 'inherit', windowsHide: true, timeout: 35_000,
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(disposableDirectory(profile), { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
} else {
  const { app, BrowserWindow } = require('electron');
  const profile = disposableDirectory(process.argv[2]);
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  const timeout = setTimeout(() => {
    console.error('Native pause probe timed out.');
    app.exit(1);
  }, 25_000);
  testNativePause(app, BrowserWindow, profile).then(
    () => { clearTimeout(timeout); app.exit(0); },
    (error) => { clearTimeout(timeout); console.error(error); app.exit(1); },
  );
}

async function testNativePause(app, BrowserWindow, profile) {
  const payloadBytes = 24 * 1024 * 1024;
  const chunk = Buffer.alloc(64 * 1024, 0x75);
  const destination = join(profile, 'fixture.bin');
  const requests = [];
  let enqueued = 0;
  const originServer = createServer((request, response) => {
    switch (request.url) {
      case '/fixture.bin': {
        requests.push({ method: request.method, range: request.headers.range ?? null, protocol: request.httpVersion });
        response.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename=fixture.bin',
          'Content-Length': payloadBytes,
          'Cache-Control': 'no-store',
        });
        function enqueue() {
          if (response.destroyed) return;
          if (enqueued === payloadBytes) { response.end(); return; }
          enqueued += chunk.length;
          if (response.write(chunk)) setTimeout(enqueue, 10);
          else response.once('drain', () => setTimeout(enqueue, 10));
        }
        enqueue();
        break;
      }
      case '/foreground':
        response.end('foreground response');
        break;
      default:
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end('<a id="download" href="/fixture.bin" download>Download</a>');
    }
  });

  try {
    await app.whenReady();
    await new Promise((resolve, reject) => {
      originServer.once('error', reject);
      originServer.listen(0, '127.0.0.1', resolve);
    });
    const origin = `http://127.0.0.1:${originServer.address().port}`;
    const window = new BrowserWindow({ show: false, webPreferences: { partition: 'sade-native-pause' } });
    const session = window.webContents.session;
    let item;
    let phase;
    let observedPauseSynchronously = false;
    let observedResumeSynchronously = false;
    const completed = new Promise((resolve, reject) => {
      session.once('will-download', (_event, admitted, contents) => {
        try {
          assert.equal(contents, window.webContents);
          assert.equal(admitted.getSavePath(), '');
          item = admitted;
          admitted.setSavePath(destination);
          admitted.on('updated', () => {
            if (phase === 'pause') observedPauseSynchronously = true;
            if (phase === 'resume') observedResumeSynchronously = true;
          });
          admitted.once('done', (_event, status) => resolve(status));
        } catch (error) { reject(error); }
      });
    });
    await window.loadURL(origin);
    await window.webContents.executeJavaScript('document.getElementById("download").click()', true);
    const start = performance.now();
    while (!item || item.getReceivedBytes() < 1024 * 1024) {
      assert.ok(performance.now() - start < 10_000, 'Native item did not receive its first MiB.');
      await sleep(20);
    }
    const receivedBeforePause = item.getReceivedBytes();
    const enqueuedBeforePause = enqueued;
    const pausedAt = performance.now();
    phase = 'pause';
    item.pause();
    phase = undefined;
    assert.equal(item.getState(), 'progressing');
    assert.equal(item.isPaused(), true);
    assert.equal(item.canResume(), true);
    const foregroundStart = performance.now();
    assert.equal(await (await session.fetch(`${origin}/foreground`)).text(), 'foreground response');
    const sameSessionFetchMs = Math.round(performance.now() - foregroundStart);
    await sleep(1_400);
    const receivedAfterPause = item.getReceivedBytes();
    const serverEnqueuedWhilePaused = enqueued - enqueuedBeforePause;
    assert.equal(receivedAfterPause, receivedBeforePause);
    assert.ok(enqueued < payloadBytes, 'The undrained download must backpressure the large response.');
    phase = 'resume';
    item.resume();
    phase = undefined;
    const pauseDurationMs = Math.round(performance.now() - pausedAt);
    assert.equal(await completed, 'completed');
    assert.deepEqual(requests, [{ method: 'GET', range: null, protocol: '1.1' }]);
    assert.equal(observedPauseSynchronously, true);
    assert.equal(observedResumeSynchronously, true);
    const expected = createHash('sha256');
    for (let offset = 0; offset < payloadBytes; offset += chunk.length) expected.update(chunk);
    const actual = createHash('sha256');
    for await (const bytes of createReadStream(destination)) actual.update(bytes);
    const sha256 = actual.digest('hex');
    assert.equal(sha256, expected.digest('hex'));
    console.log(JSON.stringify({
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      payloadBytes,
      requestCount: requests.length,
      receivedBeforePause,
      receivedAfterPause,
      serverEnqueuedWhilePaused,
      sameSessionFetchMs,
      pauseDurationMs,
      observedPauseSynchronously,
      observedResumeSynchronously,
      sha256,
    }));
  } finally {
    originServer.closeAllConnections();
    originServer.close();
  }
}

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { active, delay, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from '../tests/browser-fixture.mjs';

const mode = process.argv[2];
assert.ok(['baseline', 'candidate', 'edges'].includes(mode), 'Use node benchmarks/sade-downloads.mjs baseline|candidate|edges.');
const repetitions = 3;
const limitKiB = 512;
const regularSize = 4 * 1024 * 1024;
const largeSize = 16 * 1024 * 1024;
const payload = Buffer.alloc(mode === 'edges' ? largeSize : regularSize);
for (let offset = 0; offset < payload.length; offset++) payload[offset] = (offset * 11 + Math.floor(offset / 1021)) % 251;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const expectedSha256 = hash(payload.subarray(0, regularSize));
const evidence = path.join('evidence', 'sade-20261206');
const raw = [];
const requests = [];

function profileFor(tag) {
  if (tag.startsWith('small-')) return { size: 128 * 1024, chunkSize: 32 * 1024, intervalMs: 2 };
  if (tag.startsWith('slow-')) return { size: 1024 * 1024, chunkSize: 16 * 1024, intervalMs: 65 };
  if (tag.startsWith('large-')) return { size: largeSize, chunkSize: 32 * 1024, intervalMs: 12 };
  if (tag.startsWith('pause-')) return { size: regularSize, chunkSize: 16 * 1024, intervalMs: 30 };
  return { size: regularSize, chunkSize: 32 * 1024, intervalMs: 12 };
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const tag = url.searchParams.get('tag');
  if (!/^[a-z0-9-]{1,32}$/u.test(tag ?? '')) return res.writeHead(404).end();
  if (url.pathname === '/') {
    return res.writeHead(200, { 'Content-Type': 'text/html' }).end(
      `<!doctype html><title>SADE fixture</title><a download id="payload" href="/data?tag=${tag}">Download fixture</a>`,
    );
  }
  if (url.pathname !== '/data') return res.writeHead(404).end();
  const request = {
    tag, httpVersion: req.httpVersion, method: req.method, range: req.headers.range ?? null,
    startMs: performance.now(), sentBytes: 0, endedMs: null,
  };
  requests.push(request);
  const { size, chunkSize, intervalMs } = profileFor(tag);
  // Deliberately advertise no range support. One stream carries the whole representation.
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream', 'Content-Length': size,
    'Content-Disposition': `attachment; filename="${tag}.bin"`, 'Cache-Control': 'no-store',
  });
  let timer;
  function write() {
    if (res.destroyed) return;
    const from = request.sentBytes;
    request.sentBytes = Math.min(from + chunkSize, size);
    const chunk = payload.subarray(from, request.sentBytes);
    if (request.sentBytes >= size) return res.end(chunk);
    if (res.write(chunk)) timer = setTimeout(write, intervalMs);
    else res.once('drain', () => { timer = setTimeout(write, intervalMs); });
  }
  res.once('close', () => { clearTimeout(timer); request.endedMs = performance.now(); });
  write();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await disposableDirectory('benchmark');
const destination = path.join(profile, 'fixture-downloads');
await mkdir(destination);
let browser;

const statistics = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1) };
};

try {
  browser = await launchBrowser(profile);
  const { app, shell } = browser;
  const runtime = await app.evaluate(({ app: electron }) => ({
    product: electron.getVersion(), electron: process.versions.electron, chromium: process.versions.chrome,
    sandboxDisabled: electron.commandLine.hasSwitch('no-sandbox'),
  }));
  assert.equal(runtime.product, '1.0.0');
  assert.equal(runtime.sandboxDisabled, false);
  const act = async (action) => {
    const result = await invoke(shell, action);
    assert.equal(result.ok, true, result.message ?? action.type);
  };
  const settings = async (patch) => act({ type: 'settings', patch });
  const download = (id, operation) => act({ type: 'download', id, operation });
  const initial = (await state(shell)).settings;
  if (mode !== 'baseline') {
    assert.equal(initial.downloadEngine, 'sade');
    assert.equal(initial.downloadLimitKiB, 0);
    assert.deepEqual((await state(shell)).downloadCapabilities, { sade: false, rateLimit: true });
    for (const patch of [{ downloadEngine: 'forged' }, { downloadLimitKiB: -1 }, { downloadLimitKiB: '512' }]) {
      const invalid = await invoke(shell, { type: 'settings', patch });
      assert.equal(invalid.ok, false, `IPC must reject ${JSON.stringify(patch)}`);
    }
  }

  async function transfer(tag, engine, speedLimitKiB, during) {
    if (mode !== 'baseline') await settings({ downloadEngine: engine, downloadLimitKiB: speedLimitKiB });
    const { size } = profileFor(tag);
    const target = `${origin}/?tag=${tag}`;
    const file = path.join(destination, `${tag}.bin`);
    await act({ type: 'navigate', input: target });
    await until(async () => {
      const tab = active(await state(shell));
      return tab?.url === target && !tab.loading && !tab.error;
    }, 'visible loopback fixture');
    const startMs = performance.now();
    const trigger = app.evaluate(async ({ webContents }, values) => {
      const view = webContents.getAllWebContents().find((contents) => contents.getURL() === values.url);
      if (!view) throw new Error('Fixture page did not load.');
      // Exercise the real browser DownloadItem but avoid selecting a real user file.
      view.session.once('will-download', (_event, item) => item.setSavePath(values.file));
      await view.executeJavaScript("document.getElementById('payload').click()", true);
    }, { url: target, file });
    let firstProgressMs = null;
    let terminal;
    let observedActive;
    let duringRun = false;
    const snapshots = [];
    const maxProbes = size > regularSize ? 1_500 : 730;
    for (let attempt = 0; attempt < maxProbes; attempt++) {
      const row = (await state(shell)).downloads.find((item) => item.filename === `${tag}.bin`);
      if (row?.received > 0 && firstProgressMs === null) firstProgressMs = performance.now() - startMs;
      if (row && ['completed', 'cancelled', 'interrupted'].includes(row.status)) { terminal = row; break; }
      if (row && row.received > 0) {
        observedActive ??= row;
        const prev = snapshots.at(-1);
        if (!prev || prev.received !== row.received || prev.status !== row.status) {
          snapshots.push({ elapsedMs: performance.now() - startMs, received: row.received, status: row.status });
        }
        if (during && !duringRun) { duringRun = true; await during(row, engine, speedLimitKiB); }
      }
      await delay(40);
    }
    await trigger;
    assert.ok(terminal, `Timed out observing ${tag}`);
    const completionMs = performance.now() - startMs;
    const fileDigest = terminal.status === 'completed' ? hash(await readFile(file)) : null;
    const wire = requests.filter((entry) => entry.tag === tag);
    assert.equal(wire.length, 1, 'Each paused/resumed transfer on the live stream should make one payload request');
    assert.equal(wire[0].method, 'GET');
    assert.equal(wire[0].range, null);
    assert.equal(wire[0].httpVersion, '1.1');
    if (mode !== 'baseline') {
      assert.equal(terminal.engine, engine, 'Changing global settings cannot alter an admitted job');
      assert.equal(terminal.route, engine === 'sade' ? 'chromium-fallback' : 'legacy');
      assert.equal(terminal.limitKiB ?? 0, speedLimitKiB);
    }
    if (terminal.status === 'completed') {
      assert.equal(terminal.received, size);
      assert.equal(fileDigest, size === regularSize ? expectedSha256 : hash(payload.subarray(0, size)));
      assert.equal(wire[0].sentBytes, size);
    }
    const sample = {
      tag, engine, speedLimitKiB, payloadBytes: size, protocol: `HTTP/${wire[0].httpVersion}`, requests: wire.length,
      sentBytes: wire[0].sentBytes, firstProgressMs, completionMs,
      serverResponseMs: wire[0].endedMs === null ? null : wire[0].endedMs - wire[0].startMs,
      usefulKiBPerSecond: fileDigest ? size / 1024 / (completionMs / 1_000) : null,
      terminal, observedActive, outputSha256: fileDigest, snapshots,
    };
    raw.push(sample);
    console.log(JSON.stringify({ tag, speedLimitKiB, status: terminal.status, completionMs, usefulKiBPerSecond: sample.usefulKiBPerSecond }));
    return sample;
  }

  if (mode === 'baseline') {
    for (let iteration = 1; iteration <= repetitions; iteration++) {
      assert.equal((await transfer(`old-${iteration}`, 'baseline', 0)).terminal.status, 'completed');
    }
  } else if (mode === 'edges') {
    for (const [tag, ceiling] of [
      ['small-off', 0], ['small-512', limitKiB], ['slow-512', limitKiB], ['slow-off', 0],
      ['large-off', 0], ['large-1024', 1_024],
    ]) {
      assert.equal((await transfer(tag, 'sade', ceiling)).terminal.status, 'completed');
    }
  } else {
    for (let iteration = 1; iteration <= repetitions; iteration++) {
      const scenarios = iteration % 2 === 1
        ? [['sade', 0], ['legacy', limitKiB], ['sade', limitKiB], ['legacy', 0]]
        : [['legacy', 0], ['sade', limitKiB], ['legacy', limitKiB], ['sade', 0]];
      for (const [engine, ceiling] of scenarios) {
        assert.equal((await transfer(`${engine}-${ceiling}-${iteration}`, engine, ceiling)).terminal.status, 'completed');
      }
    }
    const pause = await transfer('pause-switch', 'sade', limitKiB, async (row) => {
      await download(row.id, 'pause');
      await settings({ downloadEngine: 'legacy', downloadLimitKiB: 0 });
      const before = await until(async () => (await state(shell)).downloads.find((item) => item.id === row.id && item.status === 'paused'), 'manual pause');
      await delay(500);
      const stillPaused = (await state(shell)).downloads.find((item) => item.id === row.id);
      assert.equal(stillPaused.status, 'paused');
      assert.equal(stillPaused.engine, 'sade');
      assert.equal(stillPaused.limitKiB, limitKiB);
      assert.ok(stillPaused.received <= before.received + 64 * 1024, 'Manual pause remains distinct from rate pacing.');
      await download(row.id, 'resume');
    });
    assert.equal(pause.terminal.status, 'completed');
    assert.equal((await state(shell)).settings.downloadEngine, 'legacy');
    assert.equal((await state(shell)).settings.downloadLimitKiB, 0);
    const cancel = await transfer('pause-cancel', 'sade', limitKiB, (row) => download(row.id, 'cancel'));
    assert.equal(cancel.terminal.status, 'cancelled');
    await act({ type: 'panel', panel: 'downloads' });
    const fallbackRow = shell.getByRole('article').filter({ has: shell.getByText('pause-switch.bin', { exact: true }) });
    await fallbackRow.getByText('Standard Chromium fallback · Average speed limit 512 KiB/s').waitFor();
    const legacyRow = shell.getByRole('article').filter({ has: shell.getByText('legacy-0-3.bin', { exact: true }) });
    await legacyRow.getByText('Legacy Download Engine', { exact: true }).waitFor();
    await fallbackRow.scrollIntoViewIfNeeded();
    await mkdir(evidence, { recursive: true });
    const pathMask = shell.locator('.record-details > span').filter({ hasText: destination });
    await shell.screenshot({ path: path.join(evidence, 'downloads-routes.png'), mask: [pathMask], maskColor: '#2c224a', animations: 'disabled' });
  }

  const groups = Object.groupBy(raw.filter((trial) => !trial.tag.startsWith('pause-')),
    (trial) => mode === 'edges' ? trial.tag : `${trial.engine}:${trial.speedLimitKiB}`);
  const summary = Object.entries(groups).map(([scenario, trials]) => ({
    scenario, trials: trials.length, protocol: trials[0].protocol, completionMs: statistics(trials.map((trial) => trial.completionMs)),
    usefulKiBPerSecond: statistics(trials.map((trial) => trial.usefulKiBPerSecond)),
  }));
  const sanitizedRaw = raw.map(({ terminal, observedActive, ...rest }) => ({
    ...rest, terminal: { ...terminal, path: '' }, observedActive: observedActive && { ...observedActive, path: '' },
  }));
  await mkdir(evidence, { recursive: true });
  await writeFile(path.join(evidence, `download-${mode}.json`), JSON.stringify({
    mode, runtime, buildMainSha256: hash(await readFile('dist/main/index.cjs')), expectedSha256, payloadBytes: regularSize,
    machine: { os: os.release(), cpu: os.cpus()[0].model }, summary, raw: sanitizedRaw,
    method: 'Development Electron with live Sapifortis bundle and disposable profile. One HTTP/1.1 loopback response. Regular: 4 MiB, 32 KiB every 12 ms. Pause/cancel: 4 MiB, 16 KiB every 30 ms. Small edge: 128 KiB, 32 KiB every 2 ms. Slow edge: 1 MiB, 16 KiB every 65 ms. Large edge: 16 MiB, 32 KiB every 12 ms. Native DownloadItem save destination is set by the fixture after admission. Timing starts just before the browser click and ends when the trusted shell observes completion. First progress is the first nonzero Chromium byte count observed by shell polling.',
  }, null, 2) + '\n');
  if (mode === 'candidate') {
    for (const engine of ['sade', 'legacy']) {
      const capped = summary.find(({ scenario }) => scenario === `${engine}:${limitKiB}`);
      const uncapped = summary.find(({ scenario }) => scenario === `${engine}:0`);
      assert.ok(capped.usefulKiBPerSecond.median <= limitKiB * 1.1, `${engine} cap exceeds 10% small-fixture timing tolerance`);
      assert.ok(uncapped.usefulKiBPerSecond.median >= capped.usefulKiBPerSecond.median * 2, `${engine} cap does not materially change completion rate`);
    }
  }
} finally {
  await browser?.app.close().catch(() => {});
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await removeDisposable(profile);
}

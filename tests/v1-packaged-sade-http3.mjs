import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { disposableDirectory, removeDisposable, until } from './browser-fixture.mjs';
import { connectCdp, launchPackagedFixture } from './packaged-fixture.mjs';

const [executable, pythonInputs, output] = process.argv.slice(2);
assert.ok(executable && pythonInputs && output, 'Pass an unpacked Sapifortis EXE, isolated aioquic==1.3.0 import directory, and JSON output.');
const execute = promisify(execFile);
const work = await disposableDirectory();
const target = join(work, 'sade-h3.bin');
const cert = join(work, 'loopback.pem');
const key = join(work, 'loopback-key.pem');
const responses = [];
let browser;
let server;
let stderr = '';
const record = { protocolExpectation: 'HTTP/3 over QUIC', destination: 'browser-owned Windows Save picker', responses };

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

try {
  await execute(process.env.SAPIFORTIS_OPENSSL_EXE ?? 'C:/Program Files/Git/usr/bin/openssl.exe',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1',
      '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { windowsHide: true, timeout: 10_000 });
  const spki = new X509Certificate(await readFile(cert)).publicKey.export({ type: 'spki', format: 'der' });
  const pin = createHash('sha256').update(spki).digest('base64');
  server = spawn('python.exe', [fileURLToPath(new URL('./sade-http3-origin.py', import.meta.url)), cert, key], {
    windowsHide: true, env: { ...process.env, PYTHONPATH: resolve(pythonInputs), PYTHONDONTWRITEBYTECODE: '1' },
  });
  let pending = '';
  server.stdout.setEncoding('utf8').on('data', chunk => {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) if (line.trim()) responses.push(JSON.parse(line));
  });
  server.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-1400); });
  const ready = await until(() => {
    if (server.exitCode !== null) throw new Error(`The isolated HTTP/3 origin exited (${server.exitCode}). ${stderr}`);
    return responses.find(item => item.event === 'ready');
  }, 'loopback-only HTTP/3 origin');
  assert.equal(ready.address, '127.0.0.1');
  assert.ok(Number.isInteger(ready.port) && ready.port > 0 && ready.port < 65_536);
  const endpoint = `127.0.0.1:${ready.port}`;
  const portal = `https://${endpoint}/portal`;
  // These options are exclusive to this disposable fixture. TLS for the
  // loopback server is pinned to its fresh certificate without a system CA.
  browser = await launchPackagedFixture(executable, ['--enable-quic', `--origin-to-force-quic-on=${endpoint}`,
    `--user-data-dir=${join(work, 'loopback-trust')}`, `--ignore-certificate-errors-spki-list=${pin}`]);
  record.executable = browser.executable;
  record.executableSha256 = await sha256(browser.executable);
  record.asarSha256 = await sha256(join(dirname(browser.executable), 'resources', 'app.asar'));
  record.runtime = browser.runtime;
  const invoke = action => browser.evaluate(`window.sapifortis.invoke(${JSON.stringify(action)})`);
  const snapshot = () => browser.evaluate('window.sapifortis.getState()');
  await until(async () => (await snapshot()).windowVisible, 'owned headless browser window');
  assert.equal((await snapshot()).downloadCapabilities.sade, true);
  assert.equal((await snapshot()).settings.downloadEngine, 'sade');
  assert.ok((await invoke({ type: 'navigate', input: portal })).ok);
  const tab = await until(() => browser.target(portal), 'actual page over forced loopback QUIC');
  const content = connectCdp(tab.webSocketDebuggerUrl, browser.port);
  try {
    await until(async () => (await content.send('Runtime.evaluate', {
      expression: 'Boolean(document.getElementById("download-h3"))', returnByValue: true,
    })).result.value, 'HTTP/3 fixture download link');
    await content.send('Runtime.evaluate', { expression: 'document.getElementById("download-h3").click()', userGesture: true });
  } finally { content.close(); }
  const model = async () => (await snapshot()).downloads.find(row => row.filename === 'sade-h3.bin');
  const admitted = await until(model, 'HTTP/3 transfer admitted from page gesture');
  assert.equal(admitted.path, '');
  assert.equal(responses.filter(item => item.event === 'request' && item.range).length, 0);
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
    fileURLToPath(new URL('./browser-bookmarks-dialog.ps1', import.meta.url)), '-BrowserPid', String(browser.pid),
    '-Operation', 'save', '-File', target, '-DownloadFixture'], { windowsHide: true, timeout: 20_000, encoding: 'utf8' });
  assert.match(stdout, /Verified native browser file dialog accepted the fixture/);
  const concurrency = new Set();
  const complete = await until(async () => {
    const row = await model();
    if (['interrupted', 'cancelled'].includes(row?.status)) throw new Error(`The HTTP/3 download ${row.status}.`);
    if (Number.isSafeInteger(row?.sade?.activeRequests)) concurrency.add(row.sade.activeRequests);
    return row?.status === 'completed' ? row : null;
  }, 'real HTTP/3 download completion', 100_000);
  assert.equal(complete.route, 'sade');
  assert.equal((await realpath(complete.path)).toLowerCase(), (await realpath(target)).toLowerCase());
  assert.equal((await stat(target)).size, ready.bytes);
  assert.equal(await sha256(target), ready.sha256);
  const all = responses.filter(item => item.event === 'request');
  const ranges = all.filter(item => item.range);
  assert.ok(all.length >= 2 && all.every(item => item.alpn === 'h3'));
  assert.ok(ranges.length > 0 && ranges.every(item => item.ifRange === ready.etag && item.status === 206));
  assert.ok([...concurrency].some(value => value > 1 && value <= 32));
  record.result = { bytes: ready.bytes, sha256: ready.sha256, route: complete.route, rangeRequests: ranges.length,
    highestReportedStreams: Math.max(...concurrency), preapprovalRangeRequests: 0 };
  console.log('PASS actual browser-owned Save picker, QUIC HTTP/3, qualified SADE ranges and exact fixture bytes.');
} catch (error) {
  record.failure = error.message.replaceAll(work, '[fixture]');
  console.error(record.failure);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      server.kill();
      await until(() => server.exitCode !== null || server.signalCode !== null, 'isolated QUIC origin exit', 6000).catch(() => undefined);
    }
    const destination = resolve(output);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, JSON.stringify(record, null, 2) + '\n');
    await removeDisposable(work);
  }
}

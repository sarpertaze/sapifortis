import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createCipheriv, createHash, X509Certificate } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, stat, statfs, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createSecureServer } from 'node:http2';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { extractFile } from '@electron/asar';
import { chromeUrl, delay, disposableDirectory, removeDisposable, until } from './browser-fixture.mjs';

const execute = promisify(execFile);
const repo = fileURLToPath(new URL('../', import.meta.url));
const [bundle, ...flags] = process.argv.slice(2);
const stockControl = flags.includes('--stock-control');
const cdpDestination = flags.includes('--cdp-destination');
const reach32 = flags.includes('--reach-32');
const http2 = reach32 || flags.includes('--http2');
const rangeRejections = flags.includes('--range-rejections');
assert.ok(bundle && !(stockControl && reach32) && (!rangeRejections || !stockControl && !reach32) &&
  flags.every((flag) => ['--stock-control', '--cdp-destination', '--http2', '--reach-32', '--range-rejections'].includes(flag)),
  'Usage: node tests/native-sade-packaged.mjs <unpacked-directory> [--stock-control] [--cdp-destination] [--http2] [--reach-32] [--range-rejections]');

const directory = path.resolve(bundle);
const executable = path.join(directory, 'Sapifortis.exe');
const archive = path.join(directory, 'resources', 'app.asar');
assert.ok((await stat(executable)).isFile(), 'Select an unpacked Sapifortis package directory.');
const manifest = JSON.parse(extractFile(archive, 'package.json').toString('utf8'));
assert.equal(manifest.version, '1.0.0');
assert.equal(manifest.name, 'sapifortis-browser');
assert.equal(manifest.productName, 'Sapifortis Browser');

const MiB = 1024 * 1024;
const ordinarySize = 64 * MiB;
const largeSize = 2_304 * MiB;
const maximumParallelRequests = 32;
const fixtureKey = createHash('sha256').update('Sapifortis synthetic download fixture v1').digest().subarray(0, 16);
const zeroes = Buffer.alloc(MiB + 15);

// A seekable deterministic byte stream keeps even the large corpus off the heap.
function fixtureBytes(offset, count) {
  const skip = offset % 16;
  const counter = Buffer.alloc(16);
  counter.writeBigUInt64BE(BigInt(Math.floor(offset / 16)), 8);
  return createCipheriv('aes-128-ctr', fixtureKey, counter).update(zeroes.subarray(0, count + skip)).subarray(skip);
}

function expectedHash(length) {
  const digest = createHash('sha256');
  for (let position = 0; position < length; position += MiB) {
    digest.update(fixtureBytes(position, Math.min(MiB, length - position)));
  }
  return digest.digest('hex');
}

const fileSha256 = async (file) => {
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(file)) digest.update(bytes);
  return digest.digest('hex');
};

const cases = rangeRejections ? ['range-ignored', 'validator-changed', 'range-unsatisfiable', 'range-throttled']
  .map(name => ({ name, engine: 'sade', size: 24 * MiB, cadenceMs: 12, rejectedRange: true })) : stockControl
  ? [{ name: 'stock-fallback', engine: 'sade', size: 128 * 1024, cadenceMs: 4, route: 'chromium-fallback' }]
  : [
    { name: 'eligible', engine: 'sade', size: ordinarySize, cadenceMs: 25, route: 'sade', adaptive: true },
    { name: 'legacy-disabled', engine: 'legacy', size: ordinarySize, cadenceMs: 25, route: 'legacy' },
    { name: 'small-ineligible', engine: 'sade', size: 128 * 1024, cadenceMs: 4, route: 'chromium-fallback' },
  ];
if (reach32) {
  cases.push({ name: 'eligible-ramp', engine: 'sade', size: largeSize, cadenceMs: 25, route: 'sade', adaptive: true, require32: true });
}
const fixtureCases = new Map(cases.map((definition) => [definition.name, {
  ...definition, etag: `"sade-fixture-${definition.size}-v1"`,
  requests: [], preApprovalRangeCount: null, timedStates: [],
}]));
const expectedProtocol = http2 ? '2.0' : '1.1';
const maxConcurrentStreams = 64;

const loopback = '127.0.0.1';
const report = {
  expectation: stockControl ? 'stock runtime negative control' : 'genuine packaged native SADE',
  version: manifest.version,
  packageName: manifest.name,
  requireThirtyTwoOnWire: reach32,
  executableSha256: await fileSha256(executable),
  asarSha256: await fileSha256(archive),
  destinationMode: cdpDestination ? 'isolated CDP destination' : 'native Windows save dialog',
  expectedProtocol: `HTTP/${expectedProtocol}`,
  tlsTrust: http2 ? 'Fresh loopback certificate pinned by SPKI for this disposable process' : 'No TLS in local HTTP/1.1 control',
  serverMaxConcurrentStreams: http2 ? maxConcurrentStreams : null,
  method: `HTTP/${expectedProtocol} loopback, strong ETag, identity encoding, one deterministic payload and serialized jobs. ` +
    'For each case, the actual packaged browser opens a disposable profile. CDP gives a synthetic user gesture to the fixture link. ' +
    (cdpDestination ? 'Chromium CDP preauthorizes the isolated fixture directory. The native save dialog is outside this mode. '
      : 'Windows UI Automation approves a path in the fixture directory through the browser-owned native save dialog. ') +
    'Concurrency is derived from overlapping server payload-response intervals, independently of the browser telemetry.',
  cases: [],
  successful: false,
};

function parseByteRange(value, total) {
  if (!value) return null;
  const match = /^bytes=(\d+)-(\d*)$/u.exec(value);
  if (!match) return 'invalid';
  const from = Number(match[1]);
  const to = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from <= to && from < total
    ? { from, to }
    : 'invalid';
}

function serveFixture(request, response) {
  const url = new URL(request.url, 'http://localhost');
  const requestedPath = /^\/(portal|payload)\/([a-z-]+)$/u.exec(url.pathname);
  const job = url.search ? null : fixtureCases.get(requestedPath?.[2]);
  if (!job) return response.writeHead(404).end();
  if (requestedPath[1] === 'portal') {
    return response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    }).end(`<!doctype html><meta charset="utf-8"><title>Native SADE fixture</title>
      <h1>Native SADE fixture</h1><a id="download-payload" href="/payload/${job.name}"
      download>Download the fixture payload</a>`);
  }

  const wire = {
    id: job.requests.length + 1, method: request.method, protocol: request.httpVersion,
    requestRange: request.headers.range ?? null, requestIfRange: request.headers['if-range'] ?? null,
    requestAtMs: performance.now(), payloadStartedAtMs: null, payloadEndedAtMs: null,
    responseEndedAtMs: null, responseEndReason: null,
    responseStatus: null, servedRange: null, validator: null, bytesQueued: 0, finished: false,
  };
  job.requests.push(wire);
  let timer;
  function endResponse(reason) {
    if (wire.responseEndedAtMs !== null) return;
    wire.responseEndedAtMs = performance.now();
    wire.responseEndReason = reason;
    if (wire.payloadStartedAtMs !== null) wire.payloadEndedAtMs = wire.responseEndedAtMs;
    clearTimeout(timer);
  }
  response.once('finish', () => {
    wire.finished = true;
    endResponse('finish');
  });
  response.once('close', () => endResponse('close'));
  request.once('aborted', () => endResponse('aborted'));

  const requested = parseByteRange(wire.requestRange, job.size);
  if (requested === 'invalid') {
    wire.responseStatus = 416;
    return response.writeHead(416, { 'Content-Range': `bytes */${job.size}` }).end();
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    wire.responseStatus = 405;
    return response.writeHead(405).end();
  }
  if (requested && (job.name === 'range-unsatisfiable' || job.name === 'range-throttled')) {
    wire.responseStatus = job.name === 'range-unsatisfiable' ? 416 : 429;
    const headers = wire.responseStatus === 416 ? { 'Content-Range': `bytes */${job.size}` } : { 'Retry-After': '2' };
    return response.writeHead(wire.responseStatus, headers).end();
  }

  // HTTP If-Range mismatch requests the full unchanged representation.
  const range = requested && job.name !== 'range-ignored' && (!wire.requestIfRange || wire.requestIfRange === job.etag) ? requested : null;
  const start = range?.from ?? 0;
  const end = range?.to ?? job.size - 1;
  wire.responseStatus = range ? 206 : 200;
  wire.servedRange = range;
  wire.validator = requested && job.name === 'validator-changed' ? '"fixture-changed"' : job.etag;
  response.writeHead(wire.responseStatus, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${job.name}.bin"`,
    'Content-Length': end - start + 1,
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
    ETag: wire.validator,
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${job.size}` } : {}),
  });
  if (request.method === 'HEAD') return response.end();
  response.flushHeaders();
  let offset = start;
  function send() {
    if (response.destroyed || wire.responseEndedAtMs !== null) return;
    const next = Math.min(end + 1, offset + 32 * 1024);
    const chunk = wire.validator === job.etag ? fixtureBytes(offset, next - offset) : Buffer.alloc(next - offset, 0xa5);
    offset = next;
    wire.payloadStartedAtMs ??= performance.now();
    wire.bytesQueued += chunk.length;
    if (offset > end) return response.end(chunk);
    if (response.write(chunk)) timer = setTimeout(send, job.cadenceMs);
    else response.once('drain', () => { timer = setTimeout(send, job.cadenceMs); });
  }
  timer = setTimeout(send, 250);
}

async function generateLoopbackIdentity(directoryPath) {
  const certificate = path.join(directoryPath, 'loopback.cert.pem');
  const privateKey = path.join(directoryPath, 'loopback.key.pem');
  const gitOpenSsl = path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'usr', 'bin', 'openssl.exe');
  const gitCopy = await stat(gitOpenSsl).catch(() => undefined);
  const openssl = process.env.SAPIFORTIS_FIXTURE_OPENSSL ?? (gitCopy?.isFile() ? gitOpenSsl : 'openssl.exe');
  try {
    await execute(openssl, [
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes',
      '-keyout', privateKey, '-out', certificate, '-days', '1', '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-addext', 'extendedKeyUsage=serverAuth',
    ], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('HTTP/2 fixture requires OpenSSL. Set SAPIFORTIS_FIXTURE_OPENSSL to its local executable.');
    const message = String(error.stderr ?? error.message).trim().replaceAll(directoryPath, '[fixture-path]');
    throw new Error(`HTTP/2 fixture certificate generation failed: ${message}`);
  }
  const cert = await readFile(certificate);
  const key = await readFile(privateKey);
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  return { cert, key, pin: createHash('sha256').update(spki).digest('base64') };
}

const temp = await disposableDirectory();
let tls;
try {
  if (http2) tls = await generateLoopbackIdentity(temp);
} catch (error) {
  await removeDisposable(temp);
  throw error;
}
const tlsSessions = new Set();
const fixture = tls
  ? createSecureServer({ cert: tls.cert, key: tls.key, allowHTTP1: false, settings: { maxConcurrentStreams } }, serveFixture)
  : createServer(serveFixture);
if (tls) {
  fixture.on('session', (session) => {
    tlsSessions.add(session);
    session.on('error', () => {});
    session.once('close', () => tlsSessions.delete(session));
  });
}

async function listenOnLoopback(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, loopback, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return server.address().port;
}

const fixturePort = await listenOnLoopback(fixture);
const origin = `${tls ? 'https' : 'http'}://${loopback}:${fixturePort}`;
const probe = createServer();
const debugPort = await listenOnLoopback(probe);
await new Promise((resolve) => probe.close(resolve));
const debugOrigin = `http://${loopback}:${debugPort}`;
const tempEnv = { ...process.env, TEMP: temp, TMP: temp };
delete tempEnv.ELECTRON_RUN_AS_NODE;
delete tempEnv.SAPIFORTIS_TEST_PROFILE;

const child = spawn(executable, [
  '--temporary-profile', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${debugPort}`,
  ...(tls ? [`--user-data-dir=${path.join(temp, 'pinned-loopback-profile')}`, `--ignore-certificate-errors-spki-list=${tls.pin}`] : []),
  `--open=${origin}/portal/${cases[0].name}`,
], { cwd: directory, env: tempEnv, stdio: 'ignore' });

const ready = new Promise((resolve, reject) => {
  child.once('spawn', resolve);
  child.once('error', reject);
});

async function debugJson(endpoint) {
  const response = await fetch(debugOrigin + endpoint, { signal: AbortSignal.timeout(1_600) });
  if (!response.ok) throw new Error('The loopback Chromium endpoint is unavailable.');
  return response.json();
}

const retainedSessions = new Set();

function cdp(url, commands, keepOpen = false) {
  const address = new URL(url);
  assert.equal(address.protocol, 'ws:');
  assert.equal(address.hostname, loopback);
  assert.equal(Number(address.port), debugPort);
  assert.match(address.pathname, /^\/devtools\/(browser|page)\/[a-fA-F0-9-]+$/u);
  return new Promise((resolve, reject) => {
    const client = new WebSocket(address);
    const values = [];
    const timeout = setTimeout(() => end(new Error('Chromium fixture CDP timed out.')), 8_000);
    let done = false;
    function end(error) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      if (error || !keepOpen) client.close();
      else retainedSessions.add(client);
      if (error) reject(error);
      else resolve(values);
    }
    function send(index) {
      if (index === commands.length) return end();
      const [method, params] = commands[index];
      client.send(JSON.stringify({ id: index + 1, method, params }));
    }
    client.addEventListener('open', () => send(0));
    client.addEventListener('error', () => end(new Error('Chromium fixture CDP connection failed.')));
    client.addEventListener('close', () => end(new Error('Chromium fixture CDP closed early.')));
    client.addEventListener('message', ({ data }) => {
      const result = JSON.parse(data);
      if (result.id !== values.length + 1) return;
      if (result.error) return end(new Error(result.error.message));
      values.push(result.result);
      send(values.length);
    });
  });
}

let verifiedBrowserAddress;
async function target(url) {
  return until(async () => {
    const pages = await debugJson('/json/list').catch(() => []);
    return pages.find((page) => page.type === 'page' && page.url === url);
  }, 'the exact browser target', 15_000);
}

async function evaluate(page, expression) {
  const [outcome] = await cdp(page.webSocketDebuggerUrl, [
    ['Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }],
  ]);
  if (outcome.exceptionDetails) throw new Error(outcome.result.description ?? 'A browser fixture expression failed.');
  return outcome.result.value;
}

const getState = async () => evaluate(await target(chromeUrl), 'window.sapifortis?.getState()');
async function invoke(action) {
  const reply = await evaluate(await target(chromeUrl), `window.sapifortis.invoke(${JSON.stringify(action)})`);
  assert.ok(reply?.ok, `Trusted browser action failed: ${action.type}`);
}

async function clickDownload(page) {
  const [outcome] = await cdp(page.webSocketDebuggerUrl, [[
    'Runtime.evaluate',
    { expression: 'document.getElementById("download-payload").click()', userGesture: true, returnByValue: true },
  ]]);
  assert.ok(!outcome.exceptionDetails, 'The fixture link could not be activated.');
}

function concurrentCounts(intervals) {
  const events = intervals.filter(([start, end]) => start !== null && end !== null && end > start).flatMap(([start, end]) => [
    { at: start, change: 1 },
    { at: end, change: -1 },
  ]).sort((left, right) => left.at - right.at || left.change - right.change);
  let active = 0;
  const counts = new Set();
  for (const [index, event] of events.entries()) {
    active += event.change;
    if (active > 0 && events[index + 1]?.at > event.at) counts.add(active);
  }
  return [...counts].sort((left, right) => left - right);
}

async function runCase(job) {
  const url = `${origin}/portal/${job.name}`;
  await invoke({ type: 'settings', patch: { downloadEngine: job.engine } });
  await invoke({ type: 'navigate', input: url });
  const page = await target(url);
  await until(async () => evaluate(page, 'document.readyState === "complete" && Boolean(document.getElementById("download-payload"))'),
    'the local fixture link', 10_000);
  if (cdpDestination) {
    await cdp(page.webSocketDebuggerUrl, [['Page.setDownloadBehavior', { behavior: 'allow', downloadPath: temp }]], true);
  }
  const started = performance.now();
  await clickDownload(page);
  const name = `${job.name}.bin`;
  const output = path.join(temp, name);
  const visibleRow = async () => (await getState()).downloads.find((row) => row.filename === name);
  const admitted = await until(visibleRow, 'the Download Center admitted this user-initiated job', 12_000);
  job.admission = { status: admitted.status, received: admitted.received, hasPath: Boolean(admitted.path) };
  if (cdpDestination) {
    assert.ok(!admitted.path || admitted.path === output, 'Chromium chose a destination outside the authorized fixture path.');
  } else {
    assert.ok(!admitted.path && admitted.status === 'progressing', 'The packaged download did not wait for a destination.');
    if (job.adaptive || job.rejectedRange) await delay(1_500);
    job.preApprovalRangeCount = job.requests.filter((wire) => wire.requestRange).length;
    assert.equal(job.preApprovalRangeCount, 0, 'Range workers started before the fixture approved the save destination.');
    let stdout;
    try {
      ({ stdout } = await execute('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-File', path.join(repo, 'tests', 'browser-bookmarks-dialog.ps1'),
        '-BrowserPid', String(child.pid), '-Operation', 'save', '-File', output, '-DownloadFixture',
      ], { timeout: 15_000, encoding: 'utf8', windowsHide: true }));
    } catch (error) {
      const rejected = await visibleRow();
      job.afterDialogFailure = rejected && { status: rejected.status, received: rejected.received, hasPath: Boolean(rejected.path) };
      const detail = String(error.stderr ?? '').match(/The browser-owned download dialog could not be operated \(([^.]+)\)/u)?.[1];
      throw new Error('The Windows fixture save dialog was not approved.' + (detail ? ` ${detail}.` : ''));
    }
    assert.match(stdout, /Verified native browser file dialog accepted the fixture\./u);
    job.nativeSaveDialogVerified = true;
  }

  let previous;
  const completed = await until(async () => {
    const row = await visibleRow();
    assert.ok(row, 'A live admitted job disappeared.');
    assert.ok(Number.isSafeInteger(row.received) && row.received >= 0 && row.received <= job.size,
      'Observed download progress exceeds the authorized representation.');
    assert.ok(row.total === 0 || row.total === job.size, 'Observed download metadata changed the authorized length.');
    const sampleState = {
      received: row.received, total: row.total, status: row.status, route: row.route,
      activeRequests: row.sade?.activeRequests ?? null, segments: row.sade?.segments ?? null,
    };
    const next = JSON.stringify(sampleState);
    if (next !== previous) {
      job.timedStates.push({ elapsedMs: performance.now() - started, ...sampleState });
      previous = next;
    }
    if (['interrupted', 'cancelled'].includes(row.status)) throw new Error(`Download failed: ${job.name} ${row.status}`);
    return row.status === 'completed' ? row : null;
  }, `verified completion of ${job.name}`, job.require32 ? 300_000 : job.size >= 8 * MiB ? 140_000 : 20_000);

  if (completed.path) assert.equal(await realpath(completed.path), await realpath(output));
  else assert.ok(cdpDestination, 'The ordinary Windows picker did not report the approved final destination.');
  job.shellReportedFinalPath = Boolean(completed.path);
  assert.equal(completed.engine, job.engine);
  if (job.rejectedRange) assert.ok(['sade', 'chromium-fallback'].includes(completed.route));
  else assert.equal(completed.route, job.route);
  job.reportedFinalRoute = completed.route;
  assert.equal(completed.limitKiB ?? 0, 0);
  assert.equal(completed.received, job.size);
  assert.equal(completed.total, job.size);
  assert.equal((await getState()).downloads.filter((row) => row.filename === name).length, 1);
  job.elapsedMs = performance.now() - started;
  job.outputSha256 = await fileSha256(output);
  job.expectedSha256 = expectedHash(job.size);
  assert.equal(job.outputSha256, job.expectedSha256, 'The saved bytes are not the authorized representation.');

  await until(() => job.requests.every((wire) => wire.responseEndedAtMs !== null),
    'the fixture to observe every response finishing, closing or aborting', 5_000);
  const gets = job.requests.filter((wire) => wire.method === 'GET');
  const primaryRequests = gets.filter((wire) => !wire.requestRange);
  const payload = gets.filter((wire) => wire.bytesQueued > 0);
  const rangeRequests = job.requests.filter((wire) => wire.requestRange);
  job.observedConcurrentRequests = concurrentCounts(payload.map((wire) => [wire.payloadStartedAtMs, wire.payloadEndedAtMs]));
  job.peakRequests = job.observedConcurrentRequests.at(-1) ?? 0;
  job.observedOpenGetCounts = concurrentCounts(gets.map((wire) => [wire.requestAtMs, wire.responseEndedAtMs]));
  job.peakOpenGetRequests = job.observedOpenGetCounts.at(-1) ?? 0;
  job.rangeRequests = rangeRequests.length;
  job.totalPayloadBytesQueued = payload.reduce((total, wire) => total + wire.bytesQueued, 0);
  assert.equal(primaryRequests.length, 1, 'Each case requires exactly one un-ranged primary GET.');
  const [primary] = primaryRequests;
  assert.ok(primary.responseStatus === 200 && primary.bytesQueued > 0, 'The primary GET must begin an HTTP 200 payload.');
  assert.ok(gets.every((wire) => wire.protocol === expectedProtocol),
    `The fixture GET requests did not negotiate HTTP/${expectedProtocol} as required.`);
  assert.ok(job.peakRequests >= 1 && job.peakRequests <= maximumParallelRequests,
    'The origin-side payload-response count violated the fixture bound.');
  // Origin occupancy also includes the time before a GET sends its first bytes.
  // Server-side cancellation ordering is independent of the native slot count.
  assert.ok(job.peakOpenGetRequests >= 1 && job.peakOpenGetRequests <= maximumParallelRequests,
    'The origin-side open GET count violated the fixture bound.');
  if (job.rejectedRange) {
    const rejectedStatus = { 'range-ignored': 200, 'validator-changed': 206, 'range-unsatisfiable': 416, 'range-throttled': 429 };
    assert.ok(rangeRequests.some(wire => wire.responseStatus === rejectedStatus[job.name] && wire.requestIfRange === job.etag),
      'The selected server-side rejection was not exercised.');
    if (job.name === 'validator-changed') assert.ok(rangeRequests.some(wire => wire.validator === '"fixture-changed"'));
    assert.ok(rangeRequests.length <= maximumParallelRequests, 'Invalid ranges caused unbounded retries.');
  } else if (job.adaptive) {
    assert.ok(job.peakRequests > 1, 'The packaged download never overlapped two real payload requests.');
    assert.ok(rangeRequests.length > 0, 'The origin never observed a byte-range request.');
    assert.ok(rangeRequests.every((wire) => wire.method === 'GET' && wire.requestIfRange === job.etag && wire.responseStatus === 206 &&
      wire.servedRange && wire.bytesQueued <= wire.servedRange.to - wire.servedRange.from + 1),
    'At least one observed native worker did not validate the pinned strong ETag or range.');
    const activeCounts = job.timedStates.map((row) => row.activeRequests).filter(Number.isFinite);
    assert.ok(activeCounts.some((count) => count > 1), 'Live browser telemetry did not independently corroborate parallel requests.');
    assert.ok(activeCounts.every((count) => Number.isSafeInteger(count) && count >= 0 && count <= maximumParallelRequests));
    job.peakTelemetry = Math.max(...activeCounts);
    job.observedMaximum = job.peakRequests === maximumParallelRequests && job.peakTelemetry === maximumParallelRequests;
    if (job.require32) {
      assert.ok(job.observedMaximum, 'The ramp did not reach 32 simultaneous payloads on wire and in browser telemetry.');
      assert.deepEqual(job.observedConcurrentRequests,
        Array.from({ length: maximumParallelRequests }, (_, index) => index + 1),
        'The origin did not observe every simultaneous payload count from 1 through 32.');
    }
  } else {
    assert.equal(rangeRequests.length, 0, 'Legacy or ineligible fallback issued a range worker.');
    assert.equal(gets.length, 1, 'Legacy or ineligible fallback issued a duplicate GET.');
    assert.ok(primary.finished && primary.bytesQueued === job.size, 'The single control GET did not finish the full representation.');
    assert.equal(job.peakRequests, 1);
    assert.ok(job.timedStates.every((row) => row.route !== 'sade' && (row.activeRequests ?? 0) <= 1));
  }
  job.successful = true;
  console.log(`PASS ${job.name}: ${job.reportedFinalRoute}, payload peak ${job.peakRequests}, open GET peak ${job.peakOpenGetRequests}, ${job.rangeRequests} range requests, exact SHA-256`);
}

let failure;
try {
  await ready;
  const endpoint = await until(async () => debugJson('/json/version').catch(() => null),
    'the packaged Chromium loopback debugging endpoint', 18_000);
  const [identity, runtime] = await cdp(endpoint.webSocketDebuggerUrl, [
    ['SystemInfo.getProcessInfo', {}], ['Browser.getVersion', {}],
  ]);
  assert.ok(identity.processInfo.some(({ type, id }) => type === 'browser' && id === child.pid),
    'The browser endpoint does not belong to the fixture process.');
  verifiedBrowserAddress = endpoint.webSocketDebuggerUrl;
  report.runtime = runtime;
  const first = await until(getState, 'the trusted shell preload to become ready');
  assert.equal(first.version, '1.0.0');
  assert.equal(first.settings.downloadEngine, 'sade');
  assert.equal(first.settings.downloadLimitKiB, 0);
  assert.equal(first.downloads.length, 0);
  report.capability = first.downloadCapabilities;
  assert.equal(first.downloadCapabilities?.sade, !stockControl,
    stockControl ? 'Use a stock pre-native package for the negative control.'
      : 'The packaged runtime does not expose native SADE. Acceptance fails closed before any fixture transfer.');
  if (reach32) {
    const space = await statfs(temp, { bigint: true });
    assert.ok(space.bavail * space.bsize >= BigInt(3_072 * MiB),
      'The maximum-concurrency fixture requires 3 GiB of free space for disposable downloads.');
  }
  for (const job of fixtureCases.values()) await runCase(job);
  report.successful = true;
} catch (error) {
  failure = error;
  report.failure = error.message.replaceAll(temp, '[fixture-path]');
} finally {
  for (const session of retainedSessions) session.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    if (verifiedBrowserAddress) await cdp(verifiedBrowserAddress, [['Browser.close', {}]]).catch(() => {});
    if (child.exitCode === null && child.signalCode === null) {
      await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `$p = Get-Process -Id ${child.pid} -ErrorAction SilentlyContinue; if ($p) { $null = $p.CloseMainWindow() }`],
      { windowsHide: true, timeout: 3_000 }).catch(() => {});
    }
    await until(() => child.exitCode !== null || child.signalCode !== null, 'the packaged fixture exiting', 5_000).catch(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        await execute('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8_000 });
      }
    });
  }
  for (const session of tlsSessions) session.destroy();
  fixture.closeAllConnections?.();
  await new Promise((resolve) => fixture.close(resolve));
  await removeDisposable(temp);
  report.cases = [...fixtureCases.values()];
  const evidence = process.env.SAPIFORTIS_SADE_TEST_EVIDENCE
    ? path.resolve(process.env.SAPIFORTIS_SADE_TEST_EVIDENCE) : path.join(repo, 'evidence', 'sade-native');
  await mkdir(evidence, { recursive: true });
  const outputName = stockControl ? 'packaged-stock-control'
    : report.successful ? 'packaged-native-validation' : 'packaged-native-failure';
  const result = outputName + (cdpDestination ? '-cdp' : '') + (http2 ? '-h2' : '') + (reach32 ? '-reach32' : '') +
    (rangeRejections ? '-rejections' : '') + '.json';
  await writeFile(path.join(evidence, result), JSON.stringify(report, null, 2) + '\n');
}
if (failure) throw new Error(report.failure);

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createSecureServer } from 'node:http2';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Sade, type DownloadSummary } from '../../src/main/services/sade.js';
import { openPinnedTlsClient } from '../../src/main/services/transport.js';

const openssl = process.argv[2] ?? 'openssl';
const root = await mkdtemp(path.join(tmpdir(), 'sapifortis-sade-fixture-'));
const MiB = 1024 * 1024;
const file = Buffer.allocUnsafe(16 * MiB);
for (let offset = 0; offset < file.length; offset++) file[offset] = (offset * 31 + Math.floor(offset / 1024)) % 251;
const expected = createHash('sha256').update(file).digest('hex');
const fixtureHostname = 'fixture.sade.net';
const validator = '"sade-controlled-v1"';
const profileId = 'fixture';
const requests: Array<{ protocol: string; range: string; route: string }> = [];
const active = new Map<string, number>();
const peak = new Map<string, number>();

const keyPath = path.join(root, 'leaf.key');
const certPath = path.join(root, 'leaf.crt');
execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath,
  '-out', certPath, '-days', '2', '-subj', `/CN=${fixtureHostname}`,
  '-addext', `subjectAltName=DNS:${fixtureHostname}`], { stdio: 'ignore' });
const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)]);
const server = createSecureServer({ key, cert, allowHTTP1: true });
server.on('request', (request, response) => {
  const route = request.url ?? '/';
  const range = request.headers.range ?? '';
  requests.push({ protocol: request.httpVersion, range, route });
  assert.equal(request.headers.cookie, undefined);
  assert.equal(request.headers.authorization, undefined);
  assert.equal(request.headers.referer, undefined);
  if (request.method === 'HEAD') {
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': file.length,
      etag: validator, 'accept-ranges': 'bytes' });
    response.end();
    return;
  }
  assert.equal(request.headers['if-range'], validator);
  const match = /^bytes=(\d+)-(\d+)$/u.exec(range);
  assert.ok(match);
  const first = Number(match[1]);
  const last = Number(match[2]);
  const data = file.subarray(first, last + 1);
  response.writeHead(206, { 'content-range': `bytes ${first}-${last}/${file.length}`,
    'content-length': data.length, etag: route === '/wrong-validator.bin' && data.length > 1 ? '"changed"' : validator });
  if (data.length === 1) {
    response.end(data);
    return;
  }
  const concurrency = (active.get(route) ?? 0) + 1;
  active.set(route, concurrency);
  peak.set(route, Math.max(peak.get(route) ?? 0, concurrency));
  let sent = 0;
  // Pace the fixture so adaptive concurrency samples actual useful progress.
  const pacing = setInterval(() => {
    const next = Math.min(sent + 64 * 1024, data.length);
    response.write(data.subarray(sent, next));
    sent = next;
    if (sent === data.length) {
      clearInterval(pacing);
      response.end();
    }
  }, route === '/h2.bin' ? 70 : 10);
  response.once('close', () => {
    clearInterval(pacing);
    active.set(route, (active.get(route) ?? 1) - 1);
  });
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const port = address.port;

function readState(engine: Sade, id: string) {
  return engine.list(profileId).find((row) => row.id === id);
}

async function observe(engine: Sade, id: string, check: (value: DownloadSummary) => boolean) {
  for (const until = performance.now() + 20_000; performance.now() < until;) {
    const observed = readState(engine, id);
    if (observed && check(observed)) return observed;
    await delay(20);
  }
  assert.fail(`Expected transfer state did not arrive: ${JSON.stringify(readState(engine, id))}`);
}

// Synthetic process-local encryption for this mechanism test. Electron uses safeStorage on Windows.
const secret = randomBytes(32);
function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, iv);
  const bytes = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
}
function decrypt(value: Buffer) {
  const decipher = createDecipheriv('aes-256-gcm', secret, value.subarray(0, 12));
  decipher.setAuthTag(value.subarray(12, 28));
  return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
}

const journal = path.join(root, 'journal');
const connect = (url: URL, signal: AbortSignal) =>
  openPinnedTlsClient(url, { address: '127.0.0.1', family: 4, port, ca: cert }, signal, url.pathname !== '/h1.bin');
const options = { journal, encrypt, decrypt, connect, notify: () => undefined, lowMemory: () => false };
let engine = new Sade(options);

try {
  await engine.ready;
  assert.equal(requests.length, 0);
  for (const [variant, title] of [['h1', 'SADE HTTP/1.1'], ['h2', 'SADE HTTP/2']] as const) {
    const destination = path.join(root, `${variant}.bin`);
    const started = await engine.add({ profileId, url: `https://${fixtureHostname}/${variant}.bin`, destination });
    const done = await observe(engine, started.id, (row) => row.state === 'completed' || row.state === 'failed');
    assert.equal(done.state, 'completed', done.reason);
    assert.equal(done.route, title);
    assert.equal(done.committedBytes, file.length);
    assert.equal(done.sha256, expected);
    assert.deepEqual(await readFile(destination), file);
    assert.ok((peak.get(`/${variant}.bin`) ?? 0) >= 2);
    const directed = requests.filter((item) => item.route === `/${variant}.bin` && item.range);
    assert.deepEqual(new Set(directed.map((item) => item.protocol)), new Set([variant === 'h1' ? '1.1' : '2.0']));
    assert.equal(new Set(directed.map((item) => item.range)).size, 9);
    for (let start = 0; start < file.length; start += 2 * MiB) {
      assert.ok(directed.find((item) => item.range === `bytes=${start}-${start + 2 * MiB - 1}`));
    }
    await assert.rejects(engine.add({ profileId, url: `https://${fixtureHostname}/${variant}.bin`,
      destination }), /not overwrite/u);
    console.log(JSON.stringify({ protocol: done.route, bytes: done.committedBytes, sha256: done.sha256,
      distinctRanges: directed.length - 1, peakConcurrentSlices: peak.get(`/${variant}.bin`) }));
  }
  const wrong = await engine.add({
    profileId, url: `https://${fixtureHostname}/wrong-validator.bin`, destination: path.join(root, 'wrong.bin'),
  });
  const rejected = await observe(engine, wrong.id, (row) => row.state === 'interrupted');
  assert.match(rejected.reason ?? '', /same strong validator/u);
  assert.equal(rejected.committedBytes, 0);
  await assert.rejects(access(path.join(root, 'wrong.bin')));
  await engine.control(profileId, wrong.id, 'cancel');
  console.log('Wrong validator rejected before any bytes committed. Cancel leaves no final file.');

  const restart = await engine.add({
    profileId, url: `https://${fixtureHostname}/recover.bin`, destination: path.join(root, 'recover.bin'),
    recovery: true, autoResume: true, speedKiB: 1024,
  });
  const pausedAfter = await observe(engine, restart.id, (row) => row.committedBytes >= 2 * MiB);
  assert.equal(pausedAfter.route, 'Legacy restart recovery');
  const pause = await engine.control(profileId, restart.id, 'pause');
  assert.equal(pause?.state, 'paused');
  await delay(200);
  engine.dispose();
  const count = requests.length;
  engine = new Sade(options);
  await engine.ready;
  await delay(200);
  assert.equal(requests.length, count, 'Explicit pause must suppress auto-resume.');
  assert.equal(readState(engine, restart.id)?.committedBytes, 2 * MiB);
  assert.equal(await engine.control('other-profile', restart.id, 'resume'), null);
  await engine.control(profileId, restart.id, 'resume');
  const done = await observe(engine, restart.id, (row) => row.state === 'completed' || row.state === 'failed');
  assert.equal(done.state, 'completed', done.reason);
  assert.equal(done.sha256, expected);
  assert.deepEqual(await readFile(path.join(root, 'recover.bin')), file);
  assert.equal((await readdir(journal)).filter((name) => name.endsWith('.sade')).length, 0);
  console.log('Speed-capped serial recovery retains 2 MiB and does not reopen while explicitly paused. Verified explicit resume and final hash.');
} finally {
  engine.dispose();
  server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

// Run with --import tsx and pass the extracted upstream SearXNG source and its disposable Python interpreter.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ResearchGateway } from '../src/main/research/gateway.ts';
import { researchUrl, verifyResearchResponse } from '../src/main/research/transport.ts';
import { defaultResearchPreferences } from '../src/shared/research.ts';
import { disposableDirectory, removeDisposable } from './browser-fixture.mjs';

const [source, python, evidence] = process.argv.slice(2);
assert.ok(source && python && evidence, 'Pass upstream source, Python executable and evidence directory');
const engineName = 'local astronomy fixture';
const fixture = await disposableDirectory();
const config = path.join(fixture, 'settings.yml');
const database = path.join(fixture, 'sources.sqlite');
const producer = String.raw`
import os, sqlite3, sys, types
if sys.platform == 'win32':
    # The disabled Valkey client imports this Unix-only module. The fixture never configures Valkey.
    sys.modules['pwd'] = types.ModuleType('pwd')
with sqlite3.connect(sys.argv[1]) as db:
    db.execute('CREATE TABLE sources (title, url, content)')
    db.execute('INSERT INTO sources VALUES (?, ?, ?)', ('Kepler spacecraft fixture', 'https://example.com/kepler', 'A controlled observation about an Earth-trailing orbit.'))
from werkzeug.serving import make_server
from searx.webapp import app
with make_server('127.0.0.1', 0, app, threaded=True) as service:
    print(f'SAPIFORTIS_LOCAL_SEARXNG={service.server_port}', flush=True)
    service.serve_forever()
`;
let child;
try {
  await writeFile(config, JSON.stringify({
    use_default_settings: { engines: { keep_only: [] } },
    general: { debug: false, instance_name: 'Sapifortis disposable evidence' },
    search: { formats: ['html', 'json'], default_lang: 'en-US' },
    server: { secret_key: 'disposable-local-fixture-only', limiter: false, public_instance: false, image_proxy: false },
    valkey: { url: false },
    outgoing: { request_timeout: 2 },
    engines: [{ name: engineName, engine: 'sqlite', shortcut: 'fixture', categories: ['general'], result_type: 'MainResult',
      database: database.replaceAll('\\', '/'), query_str: 'SELECT title, url, content FROM sources WHERE title LIKE :wildcard', disabled: false }],
  }));
  child = spawn(path.resolve(python), ['-c', producer, database], { cwd: path.resolve(source), windowsHide: true,
    env: { ...process.env, SEARXNG_SETTINGS_PATH: config, SEARXNG_CACHE_DIR: fixture, PYTHONNOUSERSITE: '1' } });
  let log = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { log = (log + chunk).slice(-8_000); });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`SearXNG startup timed out. ${log}`)), 15000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`SearXNG exited with ${code}. ${log}`)); });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', chunk => {
      output = (output + chunk).slice(-8_000);
      const match = /SAPIFORTIS_LOCAL_SEARXNG=(\d+)/u.exec(output);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
  });
  const localOrigin = `http://127.0.0.1:${port}`;
  assert.throws(() => researchUrl(localOrigin), /Unsafe research destination/u);
  const serviceInfo = await fetch(`${localOrigin}/config`, { signal: AbortSignal.timeout(3000) }).then(response => response.json());
  assert.equal(serviceInfo.instance_name, 'Sapifortis disposable evidence');
  assert.deepEqual(serviceInfo.engines.map(({ name }) => name), [engineName]);
  const endpoint = 'https://search.safefixture.org/search';
  let admitted = 0;
  const gateway = new ResearchGateway(async (target, format, signal, authorize) => {
    authorize();
    assert.equal(target.origin + target.pathname, endpoint);
    assert.equal(target.searchParams.get('format'), 'json');
    admitted++;
    const response = await fetch(`${localOrigin}${target.pathname}${target.search}`, { redirect: 'error', credentials: 'omit', signal });
    verifyResearchResponse(format, response.status, Object.fromEntries(response.headers));
    return response.text();
  });
  const job = { input: { explicit: true, depth: 'quick' }, preferences: { ...defaultResearchPreferences, provider: 'searxng', endpoint,
    mode: 'manual', maxRequests: 1, maxSources: 1 }, query: 'Kepler spacecraft', language: 'en-US', privateWindow: false,
    current: () => true, signal: AbortSignal.timeout(5000) };
  await gateway.run({ ...job, preferences: { ...job.preferences, mode: 'offline' } });
  await gateway.run({ ...job, privateWindow: true });
  await gateway.run({ ...job, preferences: { ...job.preferences, mode: 'permission' }, approve: async () => false });
  assert.equal(admitted, 0);
  const report = await gateway.run(job);
  assert.equal(admitted, 1);
  await mkdir(evidence, { recursive: true });
  const summary = { genuineSearxng: true, upstreamVersion: serviceInfo.version, engine: 'upstream SQLite',
    fixtureTransportOnly: true, productionRejectsLoopback: true, deniedDispatches: 0, admitted, report };
  await writeFile(path.join(evidence, 'readback.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  assert.deepEqual(report.sources.map(({ id, title, url, status, provider }) => ({ id, title, url, status, provider })), [
    { id: 'S1', title: 'Kepler spacecraft fixture', url: 'https://example.com/kepler', status: 'metadata', provider: 'searxng' },
  ]);
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    await new Promise(resolve => { child.once('exit', resolve); child.kill(); });
  }
  await removeDisposable(fixture);
}

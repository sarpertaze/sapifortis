import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const project = fileURLToPath(new URL('../..', import.meta.url));
const languages = path.join(project, 'assets', 'languages');
const inventory = JSON.parse(await readFile(path.join(languages, 'optional', 'inventory.json'), 'utf8')).packs;

if (process.argv[2] === '--verify-fixture') {
  const [, , , directory, origin] = process.argv;
  const { createPreferences } = createRequire(import.meta.url)(path.join(directory, 'preferences.cjs'));
  const store = createPreferences(directory, path.dirname(languages), { version: '1.1.0-rc.1', origin, packs: inventory });
  for (const locale of ['sv', 'en-US', 'tr']) assert.equal((await store.strings(locale)).locale, locale);
  for (const locale of Object.keys(inventory)) {
    assert.equal((await store.install(locale)).installed, true);
    const content = await readFile(path.join(directory, 'Languages', `${locale}.json`));
    assert.equal(createHash('sha256').update(content).digest('hex'), inventory[locale].sha256);
    const output = await store.strings(locale);
    assert.equal(output.locale, locale);
    assert.ok(Object.keys(output.renderer).length > 900);
  }
  assert.equal((await store.update('first-fixture', { locale: 'ar' }, false)).locale, 'ar');
  await assert.rejects(store.remove('ar', await store.read('first-fixture')), /different display language/);
  const tampered = createPreferences(directory, path.dirname(languages), { version: '1.1.0-rc.1', origin: new URL('tampered/', origin).href, packs: inventory });
  await assert.rejects(tampered.install('de'), /failed SHA-256/);
  assert.equal((await tampered.strings('de')).locale, 'de');
  assert.equal((await store.remove('de', await store.read('first-fixture'))).installed, false);
  await assert.rejects(store.strings('de'), /unavailable/);
  console.log('PASS 3 embedded locales, 7 verified HTTPS installs, active protection, tamper rejection and removal');
} else {
  const dir = await mkdtemp(path.join(await realpath(os.tmpdir()), 'sapifortis-language-fixture-'));
  let server;
  try {
    const openssl = process.argv[2] ?? 'openssl';
    const keyFile = path.join(dir, 'fixture.key');
    const certFile = path.join(dir, 'fixture.crt');
    execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '2',
      '-subj', '/CN=Sapifortis fixture', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
    await build({ entryPoints: [path.join(project, 'src', 'main', 'preferences.ts')], outfile: path.join(dir, 'preferences.cjs'), platform: 'node', bundle: true });
    server = createServer({ key: await readFile(keyFile), cert: await readFile(certFile) }, async (request, response) => {
      try {
        const route = request.url ?? '';
        const match = /^\/(?:tampered\/)?([A-Za-z-]+)\.json$/.exec(route);
        if (!match || !Object.hasOwn(inventory, match[1])) { response.writeHead(404).end(); return; }
        const bytes = await readFile(path.join(languages, 'optional', `${match[1]}.json`));
        if (route.startsWith('/tampered/')) bytes[0] ^= 1;
        response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': bytes.length }).end(bytes);
      } catch { response.writeHead(500).end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `https://127.0.0.1:${server.address().port}/`;
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--verify-fixture', dir, origin], {
      env: { ...process.env, NODE_EXTRA_CA_CERTS: certFile }, stdio: 'inherit', windowsHide: true,
    });
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    assert.equal(code, 0);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
}

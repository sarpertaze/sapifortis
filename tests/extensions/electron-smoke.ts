import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, cp, link, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { app, session, WebContentsView, type Session } from 'electron';
import { ExtensionManager } from '../../src/main/extensions';
import { PrivacyShield } from '../../src/main/privacy';
import type { ExtensionRecord } from '../../src/shared/contracts';

const [temporary, root, phase] = process.argv.slice(-3);
if (!temporary || !root || (phase !== 'install' && phase !== 'restart')) throw new Error('Expected isolated test paths and phase');
app.setPath('userData', join(temporary, 'user-data'));
app.setName('Sapifortis Privacy Test');
const views: WebContentsView[] = [];
const server = createServer((request, response) => {
  if (request.url === '/track-traffic.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
    response.end('document.documentElement.dataset.localNetwork = "delivered";');
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end('<!doctype html><title>Loopback fixture</title><script src="/track-traffic.js"></script>');
});

type State = { localNetwork?: string; localMarker?: string; localVisits?: string; localLateEdit?: string; localCss?: string };

function createView(browserSession: Session): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      session: browserSession, nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, backgroundThrottling: false,
    },
  });
  views.push(view);
  return view;
}

async function state(view: WebContentsView): Promise<State> {
  return view.webContents.executeJavaScript(`({
    ...document.documentElement.dataset,
    localCss: getComputedStyle(document.documentElement).getPropertyValue('--sapifortis-fixture').trim(),
  })`);
}

async function waitForMarker(view: WebContentsView): Promise<State> {
  for (let index = 0; index < 80; index += 1) {
    const current = await state(view);
    if (current.localMarker) return current;
    await setTimeout(50);
  }
  assert.fail(`The fixture content script did not run: ${JSON.stringify(await state(view))}`);
}

async function verify() {
  await app.whenReady();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const profile = 'test-persistent';
  const primary = session.fromPartition('persist:sapifortis-extension-fixture');
  const addonPath = join(root!, 'native', 'sapifortis-core.node');
  const directory = join(temporary!, 'managed-extensions');
  const recordsPath = join(temporary!, 'registry.json');
  const markerIdPath = join(temporary!, 'runtime-id');
  let records: ExtensionRecord[] = phase === 'restart' ? JSON.parse(await readFile(recordsPath, 'utf8')) : [];
  const extensions = new ExtensionManager({ directory, records: () => records, save: updated => { records = updated; } });
  const view = createView(primary);

  if (phase === 'install') {
    let exceptions: string[] = [];
    let filtered = true;
    let eventCount = 0;
    const rules = '||127.0.0.1^$script\n';
    const filtersPath = join(temporary!, 'fixture-rules.txt');
    await writeFile(filtersPath, rules);
    const shield = new PrivacyShield({
      addonPath,
      filtersPath,
      filtersSha256: createHash('sha256').update(rules).digest('hex'),
      isEnabled: () => filtered,
      exceptions: () => exceptions,
      onBlocked: () => { eventCount += 1; },
    });
    await shield.ready;
    assert.equal(shield.status(profile, url).available, true);
    shield.attach(primary, profile, () => view.webContents.getURL());
    shield.attach(primary, profile, () => undefined);
    await view.webContents.loadURL(url);
    assert.equal((await state(view)).localNetwork, undefined);
    assert.equal(shield.status(profile, url).siteBlocked, 1);
    assert.equal(shield.status(profile, url).blocked, 1);
    assert.equal(eventCount, 1);
    exceptions = ['127.0.0.1'];
    await view.webContents.loadURL(url);
    assert.equal((await state(view)).localNetwork, 'delivered');
    assert.equal(shield.status(profile, url).exception, true);
    assert.equal(eventCount, 1);
    exceptions = [];
    filtered = false;
    await view.webContents.loadURL(url);
    assert.equal((await state(view)).localNetwork, 'delivered');
    assert.equal(eventCount, 1);
    shield.detach(primary);
    filtered = true;
    await view.webContents.loadURL(url);
    assert.equal((await state(view)).localNetwork, 'delivered');
    shield.forgetProfile(profile);
    assert.equal(shield.status(profile, url).blocked, 0);
    const inactive = new PrivacyShield({
      addonPath, filtersPath, isEnabled: () => true, exceptions: () => [], onBlocked: () => assert.fail(),
    });
    await inactive.ready;
    assert.equal(inactive.status(profile, url).available, false);
    assert.match(inactive.status(profile, url).message ?? '', /unavailable/);
    const missingAddon = new PrivacyShield({
      addonPath: join(temporary!, 'missing.node'),
      filtersPath,
      filtersSha256: createHash('sha256').update(rules).digest('hex'),
      isEnabled: () => true,
      exceptions: () => [],
      onBlocked: () => assert.fail(),
    });
    await missingAddon.ready;
    assert.equal(missingAddon.status(profile, url).available, false);
    missingAddon.attach(primary, profile, () => view.webContents.getURL());
    await view.webContents.loadURL(url);
    assert.equal((await state(view)).localNetwork, 'delivered');
    missingAddon.detach(primary);

    const fixture = join(root!, 'tests', 'extensions', 'fixtures', 'local-marker');
    const source = join(temporary!, 'selected-extension');
    await cp(fixture, source, { recursive: true });
    const prepared = await extensions.prepare(source);
    assert.deepEqual(prepared.permissions, ['storage', 'http://127.0.0.1/*']);
    const ephemeral = session.fromPartition('sapifortis-extension-ephemeral');
    await assert.rejects(extensions.install(ephemeral, 'test-private', prepared), /persistent/);
    assert.equal(records.length, 0);
    const malformed = join(temporary!, 'manifest-checks');
    await mkdir(malformed);
    const original = JSON.parse(await readFile(join(fixture, 'manifest.json'), 'utf8'));
    await writeFile(join(malformed, 'manifest.json'), JSON.stringify({ ...original, manifest_version: 2 }));
    await assert.rejects(extensions.prepare(malformed), /Manifest V3/);
    await writeFile(join(malformed, 'manifest.json'), JSON.stringify({ ...original, permissions: ['tabs'] }));
    await assert.rejects(extensions.prepare(malformed), /storage/);
    const script = { ...original.content_scripts[0], js: ['../marker.js'] };
    await writeFile(join(malformed, 'manifest.json'), JSON.stringify({ ...original, content_scripts: [script] }));
    await assert.rejects(extensions.prepare(malformed), /file is missing/);
    script.matches = ['<all_urls>'];
    await writeFile(join(malformed, 'manifest.json'), JSON.stringify({ ...original, content_scripts: [script] }));
    await assert.rejects(extensions.prepare(malformed), /exact HTTP/);
    await writeFile(join(malformed, 'manifest.json'), JSON.stringify(original));
    await link(join(source, 'marker.js'), join(malformed, 'marker.js'));
    await assert.rejects(extensions.prepare(malformed), /Linked extension files/);
    await writeFile(join(source, 'marker.js'), 'document.documentElement.dataset.localLateEdit = "present";');

    const installed = await extensions.install(primary, profile, prepared);
    const separate = session.fromPartition('persist:sapifortis-extension-other-profile');
    const separateView = createView(separate);
    await extensions.mount(separate, 'test-other-profile');
    await separateView.webContents.loadURL(url);
    assert.deepEqual(separate.extensions.getAllExtensions(), []);
    assert.equal((await state(separateView)).localMarker, undefined);
    assert.equal(ephemeral.extensions.getAllExtensions().length, 0);
    await view.webContents.loadURL(url);
    const injected = await waitForMarker(view);
    assert.equal(injected.localVisits, '1');
    assert.equal(injected.localLateEdit, undefined);
    assert.equal(injected.localCss, 'loaded');
    assert.equal(injected.localMarker, primary.extensions.getAllExtensions()[0]?.id);
    await writeFile(recordsPath, JSON.stringify(records));
    await writeFile(markerIdPath, injected.localMarker!);
    assert.equal((await stat(join(directory, installed.path))).isDirectory(), true);
    console.log(`Electron ${process.versions.electron} / Chromium ${process.versions.chrome}: privacy, profile isolation, manifest policy, consent snapshot and extension install passed.`);
  } else {
    await extensions.mount(primary, profile);
    assert.equal(records[0]?.enabled, true);
    const record = records[0]!;
    const managed = join(directory, record.path);
    await view.webContents.loadURL(url);
    const injected = await waitForMarker(view);
    assert.equal(injected.localMarker, await readFile(markerIdPath, 'utf8'));
    assert.equal(injected.localVisits, '2');
    await extensions.toggle(primary, profile, record.key, false);
    assert.deepEqual(primary.extensions.getAllExtensions(), []);
    await view.webContents.loadURL(url);
    assert.equal((await state(view)).localMarker, undefined);
    assert.equal((await state(view)).localCss, '');
    await access(managed);
    await extensions.toggle(primary, profile, record.key, true);
    await view.webContents.loadURL(url);
    assert.equal((await waitForMarker(view)).localVisits, '3');
    await extensions.toggle(primary, profile, record.key, false);
    await writeFile(join(managed, 'marker.js'), 'document.documentElement.dataset.localLateEdit = "present";');
    await assert.rejects(extensions.toggle(primary, profile, record.key, true), /package changed/);
    assert.equal(records[0]?.enabled, false);
    assert.equal(primary.extensions.getAllExtensions().length, 0);
    await extensions.remove(primary, profile, record.key);
    assert.equal(records.length, 0);
    await assert.rejects(access(managed), { code: 'ENOENT' });
    await access(join(temporary!, 'selected-extension', 'manifest.json'));
    console.log('Extension restart, stable instance identity, local storage, disable, re-enable, tamper refusal and uninstall passed.');
  }
}

void verify().then(() => finish(0), (error: unknown) => {
  console.error(error);
  finish(1);
});

function finish(code: number) {
  for (const view of views) view.webContents.close();
  server.close(() => app.exit(code));
  server.closeAllConnections();
}

import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { extensionId, packageDigest, readCrx, readZip } from '../../src/main/platform/extension-archive';
import { readExtensionManifest, requireKeyMatch } from '../../src/main/platform/extension-manifest';
import { parseStoreUpdate, updateRequest } from '../../src/main/platform/extension-store';
import { addressDestination, httpsDecision, webStoreListing, websiteDisplayUrl } from '../../src/main/platform/policy';
import { PlatformState } from '../../src/main/platform/state-db';
import { dbWorkspaces } from '../../src/main/platform/workspaces';
import { developerSigner, zipFixture } from './package-fixtures';

test('omnibox, HTTPS-first and listing policies limit destinations', () => {
  assert.equal(addressDestination('privacy browser').origin, 'https://www.google.com');
  assert.equal(addressDestination('privacy browser', 'duckduckgo').origin, 'https://duckduckgo.com');
  assert.equal(addressDestination('example.com/path').href, 'https://example.com/path');
  assert.equal(addressDestination('127.0.0.1:32000/check').href, 'http://127.0.0.1:32000/check');
  for (const input of ['file:///tmp/document', 'https://user:pass@example.com', 'javascript:alert(1)', '//example.com', 'a\u202eb']) {
    assert.throws(() => addressDestination(input));
  }
  const target = new URL('http://example.com/path?q=one');
  assert.deepEqual(httpsDecision(target, 'GET', 'prefer', new Set()), { redirectURL: 'https://example.com/path?q=one' });
  assert.deepEqual(httpsDecision(target, 'POST', 'prefer', new Set()), { cancel: true });
  assert.deepEqual(httpsDecision(target, 'GET', 'prefer', new Set([target.origin])), {});
  assert.equal(websiteDisplayUrl('https://example.com/path?q=one#state'), 'https://example.com/path');
  assert.throws(() => webStoreListing('https://chromewebstore.google.com.example.com/'));
  const adobe = 'https://chromewebstore.google.com/detail/adobe-acrobat-verktyg-f%C3%B6r/efaidnbmnnnibpcajpcglclefindmkaj';
  assert.equal(webStoreListing(adobe + '?hl=sv').href, adobe);
  for (const bad of ['%2F', '%5c', '%252F', '%00', '%E2%80%AE', '%ZZ']) {
    assert.throws(() => webStoreListing(adobe.replace('%C3%B6', bad)));
  }
  assert.equal(webStoreListing('https://chromewebstore.google.com/detail/fixture/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa?secret=one').search, '');
});

test('Extension settings use package-local pages, prefer options_ui and report PDF ownership', () => {
  const read = (fields: object) => readExtensionManifest(new Map([
    ['manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name: 'Settings', version: '1', ...fields }))],
    ['settings.html', Buffer.from('<title>Settings</title>')],
  ]));
  assert.equal(read({ options_page: 'settings.html' }).surface.options, 'settings.html');
  assert.equal(read({ options_ui: { page: 'settings.html' }, options_page: 'unused.html' }).surface.options, 'settings.html');
  for (const page of ['../settings.html', 'missing.html', 'https://example.org/', '%2e%2e/settings.html']) {
    assert.throws(() => read({ options_ui: { page } }));
  }
  assert.ok(read({ mime_types_handler: { 'application/pdf': {} } }).warnings.some(w => w.includes('built-in viewer')));
});

test('ZIP snapshots support wrappers and refuse ambiguous or linked members', () => {
  const manifest = Buffer.from('{"manifest_version":3,"name":"ZIP marker","version":"1"}');
  const good = readZip(zipFixture([['demo/manifest.json', manifest], ['demo/style.css', Buffer.from('p{}')]]));
  assert.deepEqual([...good.keys()], ['manifest.json', 'style.css']);
  assert.equal(readExtensionManifest(good).version, '1');
  assert.match(packageDigest(good), /^[\da-f]{64}$/u);
  for (const names of [
    [['demo/manifest.json', manifest], ['demo/../style.css', Buffer.from('p{}')]],
    [['manifest.json', manifest], ['Manifest.JSON', manifest]],
    [['manifest.json', manifest], ['link.txt', Buffer.from('elsewhere'), 0xa000]],
    [['manifest.json', manifest], ['console.LNK', Buffer.from('link')]],
  ] satisfies [string, Buffer, number?][][]) {
    assert.throws(() => readZip(zipFixture(names)), /Extension package:/u);
  }
});

test('CRX3 checks signed developer identity, unchanged bytes, and separate publisher proof', () => {
  const signer = developerSigner();
  const manifest = { manifest_version: 3, name: 'Signed marker', version: '1', key: signer.key };
  const contents = zipFixture([['manifest.json', Buffer.from(JSON.stringify(manifest))]]);
  const signed = signer.package(contents);
  const crx = readCrx(signed);
  assert.equal(crx.id, extensionId(Buffer.from(signer.key, 'base64')));
  assert.equal(crx.publisher, false);
  assert.equal(requireKeyMatch(crx.developerKey, readExtensionManifest(crx.files)), undefined);
  const tampered = Buffer.from(signed);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => readCrx(tampered), /signature/u);
  assert.throws(() => readCrx(signed, crx.id), /publisher proof/u);
});

test('Store update metadata binds its exact ID, public access, byte count and fixed CDN', () => {
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const good = `<?xml version="1.0"?><gupdate><app appid="${id}" status="ok"><updatecheck status="ok" protected="0"
    codebase="https://clients2.googleusercontent.com/crx/blobs/FixtureBlob/FIXTURE.CRX" hash_sha256="${'f'.repeat(64)}"
    version="1.2.3" size="312"/></app></gupdate>`;
  assert.equal(updateRequest(id, '156.0.8078.129').searchParams.get('x'), `id=${id}&v=0.0.0.0&uc`);
  assert.equal(parseStoreUpdate(good, id).bytes, 312);
  assert.throws(() => parseStoreUpdate(good, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'), /unavailable/u);
  assert.throws(() => parseStoreUpdate(good.replace('protected="0"', 'protected="1"'), id), /unavailable/u);
  assert.throws(() => parseStoreUpdate(good.replace('clients2.googleusercontent.com', 'clients2.googleusercontent.com.example.org'), id), /outside/u);
  assert.throws(() => parseStoreUpdate(good.replace('size="312"', 'size="312" size="3"'), id), /repeats/u);
});

test('platform SQLite state persists and rejects unexpected schema files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sapifortis-platform-node-'));
  const db = new PlatformState(root);
  try {
    assert.deepEqual(dbWorkspaces(db).map(({ id }) => id), ['personal', 'ai-research', 'science', 'development', 'work']);
    db.set('active-workspace', 'science');
    assert.throws(() => db.write([['active-workspace', 'work'], ['overflow', 'x'.repeat(16 * 1024 * 1024)]]), /size limit/u);
    assert.equal(db.get('active-workspace'), 'science');
  } finally {
    db.close();
  }
  const reopened = new PlatformState(root);
  assert.equal(reopened.get('active-workspace'), 'science');
  reopened.close();
  const corrupt = await mkdtemp(join(tmpdir(), 'sapifortis-platform-node-'));
  await writeFile(join(corrupt, 'browser-platform.sqlite'), 'This is not SQLite');
  assert.throws(() => new PlatformState(corrupt));
});

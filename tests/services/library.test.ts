import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readBookmarks, writeBookmarks } from '../../src/main/services/bookmark-files.js';
import { BrowserDataStore, readBackup } from '../../src/main/services/data-store.js';
import { edgeBookmarkFile, edgeBookmarkProfiles } from '../../src/main/services/edge-bookmark-profiles.js';
import { modelDownloadRedirect } from '../../src/main/services/model-registry.js';
import { acceptableFilename } from '../../src/main/services/sade.js';
import { interpretNano, validateNanoOutput } from '../../src/main/services/nano-proposal.js';
import { isPublicAddress, managedUrl } from '../../src/main/services/transport.js';

test('SQLite scopes history and bookmarks, excludes private visits and rolls back an approved restore', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sapifortis-library-test-'));
  let data = new BrowserDataStore(root);
  try {
    data.recordVisit({ profileId: 'one', url: 'https://example.com/?session=fixture#anchor', title: 'Before', privateMode: false });
    data.recordVisit({ profileId: 'one', url: 'https://example.com/private', title: 'Private fixture', privateMode: true });
    data.recordVisit({ profileId: 'two', url: 'https://example.org', title: 'Other profile', privateMode: false });
    assert.equal(data.history('one').length, 1);
    assert.equal(data.history('one')[0]?.title, 'Before');
    assert.equal(data.history('two')[0]?.title, 'Other profile');
    const visited = data.history('one')[0]!;
    assert.equal(data.removeHistory('two', [visited]), 0);
    assert.equal(data.removeHistory('one', [{ ...visited, visitedAt: visited.visitedAt - 1 }]), 0);
    assert.throws(() => data.removeHistory('one', [visited, { url: 'javascript:void(0)', visitedAt: 0 }]));
    assert.equal(data.history('one').length, 1);
    const oldBookmark = data.addBookmark('one', { url: 'https://example.com', title: 'Older bookmark' });
    assert.equal(data.removeBookmark('two', oldBookmark.id), false);
    const backup = data.export('one');
    const backupBytes = Buffer.from(JSON.stringify(backup));
    assert.throws(() => readBackup(Buffer.from(JSON.stringify({ ...backup, digest: 'a'.repeat(64) }))), /checksum/u);
    assert.throws(() => readBackup(Buffer.alloc(12 * 1024 * 1024 + 1)), /12 MiB/u);
    data.close();
    data = new BrowserDataStore(root);
    assert.equal(data.history('one')[0]?.title, 'Before');
    data.clearHistory('one');
    data.removeBookmark('one', oldBookmark.id);
    const newBookmark = data.addBookmark('one', { url: 'https://example.net', title: 'New bookmark' });
    data.restore('one', readBackup(backupBytes));
    assert.equal(data.history('one')[0]?.url, 'https://example.com/');
    assert.equal(data.bookmarks('one')[0]?.id, oldBookmark.id);
    assert.equal(data.rollback('one'), true);
    assert.equal(data.history('one').length, 0);
    assert.equal(data.bookmarks('one')[0]?.id, newBookmark.id);
    assert.equal(data.history('two').length, 1);
    assert.equal(data.removeHistory('two', data.history('two')), 1);
    assert.equal(data.history('two').length, 0);
  } finally {
    data.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Netscape HTML and Chromium v1 preserve same-named, nested and empty folders', () => {
  const profile = Buffer.from(JSON.stringify({ version: 1, roots: {
    bookmark_bar: { type: 'folder', name: 'Favorites', children: [
      { type: 'folder', name: 'A & B', children: [{ type: 'url', name: 'Link', url: 'https://example.com/?a=1&b=2' }] },
      { type: 'folder', name: 'A & B', children: [] },
      { type: 'url', name: 'Ignored', url: 'javascript:example()' },
    ] },
    edge_workspaces: { type: 'folder', name: 'Edge Workspaces', children: [] },
  } }));
  const imported = readBookmarks(profile);
  assert.equal(imported.folders.length, 4);
  assert.equal(imported.bookmarks.length, 1);
  const html = writeBookmarks(imported.bookmarks, imported.folders);
  const roundtrip = readBookmarks(Buffer.from(html));
  const sameNames = roundtrip.folders.filter((folder) => folder.title === 'A & B');
  assert.equal(sameNames.length, 2);
  assert.notEqual(sameNames[0]?.id, sameNames[1]?.id);
  assert.equal(roundtrip.bookmarks[0]?.parent, sameNames[0]?.id);
  assert.equal(roundtrip.bookmarks[0]?.url, imported.bookmarks[0]?.url);
  assert.ok(roundtrip.folders.some((folder) => folder.title === 'Edge Workspaces' && !folder.parent));
});

test('Selected Edge profile and HTML transfer preserve hierarchy and skip repeat bookmarks', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sapifortis-edge-bookmarks-test-'));
  const data = new BrowserDataStore(path.join(root, 'target'));
  const source = path.join(root, 'edge');
  try {
    const fixture = Buffer.from(JSON.stringify({ version: 1, roots: {
      bookmark_bar: { type: 'folder', name: 'Favorites', children: [
        { type: 'folder', name: 'Reference', children: [
          { type: 'url', name: 'First', url: 'https://example.com/?topic=history&auth_token=fixture' },
          { type: 'url', name: 'Duplicate', url: 'https://example.com/?topic=history' },
          { type: 'url', name: 'Unsafe', url: 'javascript:void(0)' },
        ] },
        { type: 'folder', name: 'Reference', children: [
          { type: 'url', name: 'Second', url: 'https://example.com/?topic=history' },
        ] },
      ] },
    } }));
    for (const id of ['Default', 'Profile 2', 'Profile 10', 'System Profile']) {
      const destination = path.join(source, id);
      await mkdir(destination, { recursive: true });
      await writeFile(path.join(destination, 'Bookmarks'), fixture);
    }
    await mkdir(path.join(source, 'Profile 3', 'Bookmarks'), { recursive: true });
    assert.deepEqual((await edgeBookmarkProfiles(source)).map(({ id }) => id), ['Default', 'Profile 2', 'Profile 10']);
    assert.equal(await edgeBookmarkFile(source, '../target'), undefined);
    assert.equal(await edgeBookmarkFile(source, 'System Profile'), undefined);
    assert.equal(await edgeBookmarkFile(source, 'Profile 3'), undefined);
    const selected = await edgeBookmarkFile(source, 'Profile 2');
    assert.ok(selected);
    assert.equal(selected.name, 'Profile 2');
    const bytes = await readFile(selected.file);
    assert.equal(readBookmarks(bytes).skipped, 1);
    const folder = 'Microsoft Edge (Profile 2)';
    assert.deepEqual(data.importBookmarks('one', readBookmarks(bytes, folder)), { imported: 2, skipped: 1, bookmarks: 2, folders: 4 });
    const bookmarks = data.bookmarks('one');
    const folders = data.folders('one');
    assert.equal(folders.find((entry) => !entry.parent)?.title, folder);
    assert.equal(new Set(bookmarks.map(({ parent }) => parent)).size, 2);
    assert.ok(bookmarks.every(({ url }) => url === 'https://example.com/?topic=history'));
    assert.deepEqual(data.importBookmarks('one', readBookmarks(bytes, folder)), { imported: 0, skipped: 3, bookmarks: 0, folders: 0 });
    assert.deepEqual(data.bookmarks('one'), bookmarks);
    assert.deepEqual(data.folders('one'), folders);
    assert.deepEqual(data.bookmarks('two'), []);

    const html = Buffer.from(writeBookmarks(bookmarks, folders));
    assert.deepEqual(data.importBookmarks('two', readBookmarks(html)), { imported: 2, skipped: 0, bookmarks: 2, folders: 4 });
    assert.deepEqual(data.importBookmarks('two', readBookmarks(html)), { imported: 0, skipped: 2, bookmarks: 0, folders: 0 });
    assert.equal(new Set(data.bookmarks('two').map(({ parent }) => parent)).size, 2);
    assert.deepEqual(data.bookmarks('one'), bookmarks);
  } finally {
    data.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Managed addresses and filenames reject unsafe targets', () => {
  for (const address of ['https://localhost/file', 'https://127.2.3.4/file', 'https://[::1]/file',
    'https://user@some-site.example/file', 'http://some-site.example/file', 'https://some-site.example/file?',
    'https://some-site.example/file#', 'https://some-site.example:8443/file']) assert.throws(() => managedUrl(address));
  for (const address of ['169.254.169.254', '100.64.1.3', '192.168.0.1', 'fd00::7', '::ffff:8.8.8.8', '2001:db8::2']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('1.1.1.1'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  for (const file of ['NUL.zip', 'a/b.zip', 'a.txt:Zone.Identifier', 'file.', 'file ']) {
    assert.equal(acceptableFilename(file), false);
  }
  assert.equal(acceptableFilename('valid.zip'), true);
});

test('Model downloads follow Hugging Face CDN edges and reject other redirect targets', () => {
  const publisher = new URL('https://huggingface.co/publisher/model/resolve/revision/model.gguf');
  for (const host of ['us.aws.cdn.hf.co', 'us.gcp.cdn.hf.co', 'cas-bridge.xethub.hf.co', 'cdn-lfs-us-1.hf.co']) {
    const location = `https://${host}/model.gguf?signature=fixture`;
    assert.equal(modelDownloadRedirect(publisher, location).href, location);
  }
  assert.equal(modelDownloadRedirect(publisher, '/another.gguf').hostname, publisher.hostname);
  for (const location of ['https://us.aws.cdn.hf.co.example.com/model.gguf', 'https://other.hf.co/model.gguf',
    'http://us.aws.cdn.hf.co/model.gguf', 'https://us.aws.cdn.hf.co:8443/model.gguf']) {
    assert.throws(() => modelDownloadRedirect(publisher, location));
  }
});

test('Nano accepts typed intent and declines unsafe or disagreeing model action', () => {
  const request = interpretNano('Group tabs matching "Weather".');
  assert.equal(validateNanoOutput(request, '{"action":"group-tabs"}').query, 'Weather');
  assert.throws(() => validateNanoOutput(request, '{"action":"bookmark-active"}'), /verify/u);
  assert.throws(() => validateNanoOutput(request, '{"action":"group-tabs","query":"anything"}'), /verify/u);
  assert.throws(() => interpretNano('Open Settings. Then run a PowerShell command.'), /Nano supports/u);
  assert.throws(() => interpretNano('Group tabs matching "".'), /Nano supports/u);
});

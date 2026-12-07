import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import type { DownloadRecord } from '../../src/shared/contracts';
import { extractReader } from '../../src/main/document-reader';
import { DownloadCenter } from '../../src/main/downloads';
import { Vault } from '../../src/main/vault';

const directory = process.argv[2];
app.setPath('userData', join(directory, 'profile'));
const downloadBody = Buffer.from('Sapifortis local file fixture.\n');
const slowBody = Buffer.alloc(256 * 1024, 0x41);
const first = 'Between January and March, volunteers reviewed the observatory’s rooftop equipment and sent a condition report to the city. The telescope mount and public galleries remain in good condition. The city plans to reopen both areas for daytime visits on Saturdays in May.';
const second = 'The reopening will include a short exhibition about the rooftop weather station, which has recorded daily wind direction and temperature since 1974. Staff prepared a selection of historical photographs from the archive and interviewed former shift supervisors for a companion audio guide.';
const article = `<!doctype html><html><head><title>A new season at the observatory</title></head><body>
  <article><h1>A new season at the observatory</h1><p>${first}</p><p>${second}</p><p hidden>Hidden fixture marker</p></article>
  <footer><a id="download" download href="/fixture-download">Download local fixture</a>
  <a id="slow" download href="/slow-download">Download a slow local fixture</a></footer></body></html>`;

async function observeActiveDownload(center: DownloadCenter): Promise<DownloadRecord> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const record = center.list('default', false).find(item => item.status === 'progressing' && item.received > 0);
    if (record) return record;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Timed out observing a progressing download with received bytes.');
}

async function run() {
  await app.whenReady();
  const server = createServer((request, response) => {
    if (request.url === '/slow-download') {
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': slowBody.length,
        'Content-Disposition': 'attachment; filename="observatory-slow.txt"' });
      let offset = 0;
      const timer = setInterval(() => {
        const limit = Math.min(offset + 8 * 1024, slowBody.length);
        response.write(slowBody.subarray(offset, limit));
        offset = limit;
        if (offset === slowBody.length) {
          clearInterval(timer);
          response.end();
        }
      }, 100);
      response.once('close', () => clearInterval(timer));
    } else if (request.url === '/fixture-download') {
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="observatory.txt"' });
      response.write(downloadBody.subarray(0, 4));
      setTimeout(() => response.end(downloadBody.subarray(4)), 220);
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
      response.end(article);
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const source = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const regular = session.fromPartition('persist:productivity-regular');
  const ephemeral = session.fromPartition('private-productivity');
  const windowOptions = { show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } };
  const windows = [regular, ephemeral].map(profile => new BrowserWindow({
    ...windowOptions, webPreferences: { ...windowOptions.webPreferences, session: profile },
  }));
  const vault = new Vault(join(directory, 'profile'));
  const state = vault.load();
  const snapshots: DownloadRecord[][] = [];
  const center = new DownloadCenter((records, persist) => {
    snapshots.push(records);
    if (persist) {
      state.downloads = records;
      vault.save(state);
    }
  }, state.downloads);

  try {
    const expectedPaths = [join(directory, 'regular.txt'), join(directory, 'private.txt')];
    for (const [index, profile] of [regular, ephemeral].entries()) {
      const window = windows[index];
      const key = index === 0 ? 'default' : 'private-productivity';
      center.attach(profile, contents => contents === window.webContents ? { profile: key, private: index !== 0, window } : undefined);
      const completion = new Promise<void>((resolve, reject) => {
        profile.once('will-download', (_event, item) => {
          assert.match(item.getSaveDialogOptions().defaultPath ?? '', /observatory\.txt$/u);
          // Native picker placement is bypassed only in this isolated fixture.
          item.setSavePath(expectedPaths[index]);
          item.once('done', (_event, status) => status === 'completed' ? resolve() : reject(new Error(status)));
        });
      });
      await window.loadURL(source);
      if (index === 0) {
        const parsed = await extractReader(window.webContents);
        assert.equal(parsed.url, source);
        assert.equal(parsed.title, 'A new season at the observatory');
        assert.deepEqual(parsed.paragraphs, [first, second]);
      }
      await window.webContents.executeJavaScript("document.getElementById('download').click()", true);
      await completion;
      const [record] = center.list(key, index !== 0);
      assert.equal(record.path, expectedPaths[index]);
      assert.equal(record.status, 'completed');
      assert.equal(record.received, downloadBody.length);
      assert.equal(record.eta, null);
      assert.equal(center.isDownloading(window.webContents), false);
      assert.deepEqual(await readFile(expectedPaths[index]), downloadBody);
    }
    const [privateRecord] = center.list('private-productivity', true);
    await assert.rejects(center.act(privateRecord.id, 'cancel', 'default', false), /unavailable in this profile/u);
    assert.ok(snapshots.every(records => records.every(record => record.profile === 'default')));
    assert.equal(vault.load().downloads.length, 1);
    center.clearPrivate('private-productivity');
    assert.deepEqual(center.list('private-productivity', true), []);
    assert.deepEqual(await readFile(expectedPaths[1]), downloadBody);

    for (const mode of ['pause-resume', 'cancel'] as const) {
      const selectedPath = join(directory, `${mode}.txt`);
      const completion = new Promise<string>(resolve => {
        regular.once('will-download', (_event, item) => {
          item.setSavePath(selectedPath);
          item.once('done', (_event, status) => resolve(status));
        });
      });
      await windows[0].webContents.executeJavaScript("document.getElementById('slow').click()", true);
      const active = await observeActiveDownload(center);
      assert.equal(active.total, slowBody.length);
      assert.equal(center.isDownloading(windows[0].webContents), true);
      if (mode === 'pause-resume') {
        await center.act(active.id, 'pause', 'default', false);
        const paused = center.list('default', false).find(item => item.id === active.id);
        assert.equal(paused?.status, 'paused');
        assert.equal(paused?.canResume, true);
        await center.act(active.id, 'resume', 'default', false);
        assert.equal(await completion, 'completed');
        assert.deepEqual(await readFile(selectedPath), slowBody);
      } else {
        await center.act(active.id, 'cancel', 'default', false);
        assert.equal(await completion, 'cancelled');
        assert.equal(vault.load().downloads.find(item => item.id === active.id)?.status, 'cancelled');
      }
    }
    console.log('Electron productivity smoke passed (Reader Mode, regular/private downloads, pause/resume/cancel, SQLite).');
  } finally {
    center.detach(regular);
    center.detach(ephemeral);
    for (const window of windows) window.destroy();
    vault.close();
    server.closeAllConnections();
    server.close();
  }
}

run().then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});

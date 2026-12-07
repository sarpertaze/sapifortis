import assert from 'node:assert/strict';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { WebContents } from 'electron';
import { openPdfFile } from '../src/main/document-files';
import { extractReader, readerFromHTML } from '../src/main/document-reader';

const source = 'https://example.test/news';
const articleTitle = 'The observatory reopens after its winter survey';
const paragraph1 = 'Between January and March, volunteers reviewed the observatory’s rooftop equipment and sent a condition report to the city. The telescope mount and public galleries remain in good condition. The city plans to reopen both areas for daytime visits on Saturdays in May, while night visits continue during clear weather.';
const paragraph2 = 'The reopening will include a short exhibition about the rooftop weather station, which has recorded daily wind direction and temperature since 1974. Staff prepared a selection of historical photographs from the archive and interviewed former shift supervisors for a companion audio guide.';
const fixtureArticle = `<!doctype html><html><head><title>${articleTitle}</title></head><body>
  <header><nav>News Archive and Links</nav></header>
  <article><h1>${articleTitle}</h1><div class="byline" rel="author">Test Reporter</div>
  <p>${paragraph1}</p><p>${paragraph2}</p>
  <form><p>Form fixture marker</p></form><iframe>Embedded fixture marker</iframe></article>
  <footer>Footer fixture marker</footer></body></html>`;

test('Reader Mode returns the original source, byline, and plain text from article markup', async () => {
  const article = await readerFromHTML(source, fixtureArticle);
  assert.equal(article.url, source);
  assert.equal(article.title, articleTitle);
  assert.equal(article.byline, 'Test Reporter');
  assert.deepEqual(article.paragraphs, [paragraph1, paragraph2]);
  assert.doesNotMatch(JSON.stringify(article), /Form fixture|Embedded fixture|Footer fixture|<html/u);
});

test('Reader Mode declines nonarticle, unsupported source, and oversized markup', async () => {
  await assert.rejects(readerFromHTML(source, '<html><body><p>Short greeting</p></body></html>'), /could not find an article/u);
  await assert.rejects(readerFromHTML('file:///local.pdf', fixtureArticle), /HTTP and HTTPS/u);
  await assert.rejects(readerFromHTML(source, 'x'.repeat(1_000_001)), /size limit/u);
});

test('Reader Mode rejects a stale tab and uses a fixed isolated world', async () => {
  let currentUrl = source;
  const contents = {
    isDestroyed: () => false,
    getURL: () => currentUrl,
    executeJavaScriptInIsolatedWorld: (world: number, scripts: { code: string }[], userGesture: boolean) => {
      assert.equal(world, 1101);
      assert.equal(scripts.length, 1);
      assert.match(scripts[0].code, /location.href/u);
      assert.equal(userGesture, false);
      currentUrl = 'https://example.test/another-document';
      return Promise.resolve({ kind: 'ready', source, markup: fixtureArticle });
    },
  } as unknown as WebContents;
  await assert.rejects(extractReader(contents), /page changed/u);
});

test('PDF byte loader preserves selected data and declines malformed headers and large files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sapifortis-documents-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const goodPath = join(directory, 'observatory.pdf');
  const badPath = join(directory, 'invalid.pdf');
  const largePath = join(directory, 'oversized.pdf');
  const bytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
  await writeFile(goodPath, bytes);
  await writeFile(badPath, 'This is a plain text file.');
  await writeFile(largePath, bytes);
  await truncate(largePath, 32 * 1024 * 1024 + 1);
  assert.deepEqual(await openPdfFile(goodPath), { name: 'observatory.pdf', bytes });
  await assert.rejects(openPdfFile(badPath), /PDF header/u);
  await assert.rejects(openPdfFile(largePath), /32 MiB/u);
  await assert.rejects(openPdfFile(join(directory, 'different.txt')), /Select a PDF/u);
});

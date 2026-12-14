import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import type { WebContents } from 'electron';
import { readArticle } from '../../src/main/platform/reader';

// Exercise the same serialized script as Electron, including its document-local
// cursor. Each test starts in its own isolated world.
function documentFixture(paragraphs: string[], excluded = 0) {
  const location = { href: 'https://reader.test/article?q=demo#section' };
  const root = { contains: () => true };
  const nodes = [...Array<string>(excluded).fill('private form text'), ...paragraphs].map((text, i) => {
    const element = { tagName: 'P', closest: (selector: string) => selector.includes('textarea') && i < excluded ? element : null };
    return { parentElement: element, length: text.length, substringData(start: number, count: number) {
      assert.ok(count <= 2400);
      return text.slice(start, start + count);
    } };
  });
  const document = {
    querySelector: () => root,
    createTreeWalker() {
      let index = -1;
      return { root, nextNode: () => nodes[++index] ?? null, get currentNode() { return nodes[index]; } };
    },
  };
  const context = createContext({ document, location, window: {}, NodeFilter: { SHOW_TEXT: 4 } });
  const contents = {
    getURL: () => location.href, getTitle: () => 'Sample article', mainFrame: {}, isDestroyed: () => false,
    async executeJavaScriptInIsolatedWorld(world: number, scripts: { code: string }[]) {
      assert.equal(world, 1001);
      return runInContext(scripts[0].code, context);
    },
  } as unknown as WebContents;
  return { location, read: (id?: unknown) => readArticle(contents, () => true, id) };
}

test('Reader keeps whole paragraphs and the conclusion across bounded parts', async () => {
  const paragraphs = Array.from({ length: 240 }, (_, i) => (i + 1) + '. ' + 'İstanbul’da bir gün. '.repeat(10).trim());
  paragraphs.push('Sonuç bölümü. Okuma denetimi burada tamamlandı.');
  const fixture = documentFixture(paragraphs, 3);
  const first = await fixture.read();
  assert.equal(first.url, 'https://reader.test/article');
  assert.ok(first.continuation && first.text.length <= 32000 && first.text.endsWith('gün.'));
  const second = await fixture.read(first.continuation);
  assert.equal(second.continuation, undefined);
  assert.equal(first.text + '\n\n' + second.text, paragraphs.join('\n\n'));
  await assert.rejects(fixture.read(first.continuation), /page changed/);
});

test('Reader supports long text nodes without silently cutting a sentence', async () => {
  const paragraph = 'Bugün İstanbul güneşli. '.repeat(2100).trim();
  const { read } = documentFixture([paragraph]);
  const start = await read();
  assert.ok(start.continuation && start.text.length <= 32000 && start.text.endsWith('.'));
  const end = await read(start.continuation);
  assert.equal(start.text + ' ' + end.text, paragraph);
  assert.equal(end.continuation, undefined);
  const unbroken = await documentFixture(['x'.repeat(33000)]).read();
  assert.equal(unbroken.limited, true);
  assert.equal(unbroken.text, '');
  assert.equal(unbroken.continuation, undefined);
});

test('Reader limits nodes and blocks, filters private text, and escapes HTML', async () => {
  const { read } = documentFixture(Array<string>(451).fill('<example> & text'), 6000);
  const scan = await read();
  assert.ok(scan.continuation);
  assert.equal(scan.text, '');
  const first = await read(scan.continuation);
  assert.ok(first.continuation);
  assert.equal(first.text.split('\n\n').length, 450);
  assert.doesNotMatch(first.html, /private|<example>/);
  const end = await read(first.continuation);
  assert.equal(end.html, '<p>&lt;example&gt; &amp; text</p>');
  assert.equal(end.continuation, undefined);
});

test('Reader rejects untrusted, stale and cross-document cursors', async () => {
  const first = documentFixture(Array<string>(451).fill('word'));
  const { continuation } = await first.read();
  assert.ok(continuation);
  await assert.rejects(first.read({}), /Invalid Reader continuation/);
  await assert.rejects(documentFixture(['unrelated']).read(continuation), /page changed/);
  first.location.href += '-changed';
  await assert.rejects(first.read(continuation), /page changed/);
});

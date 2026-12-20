import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localHtml, parseOpen } from '../../src/main/platform/local-html';
import { browserShortcut } from '../../src/shared/shortcuts';
import { httpUrl, sessionNavigationUrl } from '../../src/main/platform/policy';

test('Windows HTML launches preserve spaces, Unicode, reserved filenames and URL fragments', () => {
  const path = 'C:\\Atlas\\İlk #1 %25.HTM';
  const url = 'file:///C:/Atlas/%C4%B0lk%20%231%20%2525.HTM';
  for (const input of [path, url, '--open=' + path, '--open=' + url]) {
    assert.equal(parseOpen(['Sapifortis.exe', '--flag', input]), url);
  }
  assert.equal(parseOpen(['file:///D:/index.html?v=2#film']), 'file:///D:/index.html?v=2#film');
  assert.equal(parseOpen(['--open=http://localhost:9999/']), 'http://localhost:9999/');
  assert.equal(parseOpen(['--open=https://example.org']), 'https://example.org/');
  assert.equal(httpUrl(url), undefined);
  assert.equal(sessionNavigationUrl(url), '');
  assert.equal(browserShortcut('o', true, false, false, false), 'open-file');
  assert.equal(browserShortcut('O', true, false, true, false), 'bookmarks');
});

test('reject remote shares, alternate streams, unsafe names and non-HTML files', () => {
  const credentialed = new URL('https://example.invalid/');
  credentialed.username = 'fixture';
  credentialed.password = 'fixture';
  for (const value of ['file://server/share/page.html', 'file:////server/share/page.html', 'file:///C:/a%2Fb.html',
    'file:///C:/a%5Cb.html', 'file:///C:/bad%00.html', 'file:///C:/p%0a.htm', 'file:///C:/CON.html',
    '\\\\server\\share\\a.htm', '\\\\?\\C:\\a.htm', 'C:\\a:stream.html', 'C:\\a.html.exe', 'C:\\a.txt',
    'C:\\bad\u202e.htm', 'C:\\' + 'a'.repeat(8200) + '.html', 'relative.html', 'C:a.htm', 'javascript:alert(1)',
    'data:text/html,hello', credentialed.href, 'sapifortis://app/index.html']) {
    assert.equal(localHtml(value), undefined);
    assert.equal(parseOpen([value]), undefined);
    assert.equal(parseOpen(['--open=' + value]), undefined);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanLink,
  customDns,
  health,
  kinds,
  listed,
  parseDomains,
  riskName,
  unusualHost,
  verdict,
} from '../../src/main/platform/security-policy';

test('custom DNS requires an HTTPS endpoint without credentials, query or fragment', () => {
  assert.equal(customDns('https://dns.example/dns-query'),'https://dns.example/dns-query');
  for(const value of ['http://dns.example/dns-query','https://dns.example','https://dns.example/path?q=1','https://dns.example/path#one'])
    assert.equal(customDns(value),undefined);
});

test('media requests never broaden a grant and unknown media fails closed', () => {
  const once = new Set(['microphone']);
  assert.equal(verdict(kinds('media', ['audio']), {}, once), 'grant');
  assert.equal(verdict(kinds('media', ['audio', 'video']), {}, once), 'ask');
  assert.equal(verdict(kinds('media', ['video', 'audio']), { camera: 'block' }, once), 'deny');
  assert.equal(verdict(kinds('media', ['video']), { camera: 'allow' }, once), 'grant');
  for (const keys of [kinds('media'), kinds('media', ['unknown']), kinds('clipboard-read'), kinds('display-capture')])
    assert.equal(verdict(keys, {}, once), 'deny');
  assert.equal(verdict(kinds('media', ['audio']), {}, new Set()), 'ask');
});
test('clean copy preserves ordering, fragments and sensitive or ambiguous links', () => {
  const base = 'https://example.test';
  assert.equal(
    cleanLink(base + '/article?id=2&utm_source=x&q=some%20text#section'),
    base + '/article?id=2&q=some%20text#section',
  );
  assert.equal(cleanLink(base + '/?fbclid=4#part'), base + '/#part');
  for (const path of [
    '/login',
    '/invite',
    '/reset',
    '/pay',
    '/checkout',
    '/auth',
    '/verify',
    '/download',
    '/callback',
  ]) {
    const url = base + path + '?utm_campaign=a';
    assert.equal(cleanLink(url), url);
  }
  for (const param of ['signature', 'session', 'code', 'token', 'unknown']) {
    const url = base + '/?utm_medium=x&' + param + '=123';
    assert.equal(cleanLink(url), url);
  }
});
test('domain warning distinguishes common mixed scripts and localized sites', () => {
  assert.ok(unusualHost('micros0ft.example'));
  assert.ok(unusualHost(new URL('https://аpple.example').hostname));
  for (const name of ['google.com', 'svenska.se', 'köp.se', 'çağrı.com.tr'])
    assert.equal(unusualHost(new URL('https://' + name).hostname), false);
});
test('domain list checks suffix boundaries, rejects malformed entries', () => {
  const hosts = parseDomains('# Example\nblocked.example\nexample.xn--p1ai\n');
  assert.equal(listed(hosts, 'one.blocked.example.'), true);
  assert.equal(listed(hosts, 'notblocked.example'), false);
  assert.equal(listed(hosts, 'blocked.example.test'), false);
  assert.throws(() => parseDomains('*.invalid'));
});
test('password health emits aggregate counts only and filenames show execution risk', () => {
  assert.deepEqual(health(['synthetic', 'synthetic', 'long synthetic test']), { total: 3, short: 2, reused: 2 });
  assert.deepEqual(riskName('report.pdf.EXE'), { executable: true, misleading: true });
  assert.equal(riskName('report.pdf').executable, false);
});

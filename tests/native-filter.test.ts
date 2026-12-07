import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const addon = require('../native/sapifortis-core.node') as {
  compileFilters(rules: string): Promise<{
    shouldBlock(url: string, source: string, type: string, method: string): Promise<boolean>;
  }>;
};

test('loads the Win x64 Node-API addon and evaluates the actual packaged rules', async () => {
  const rules = await readFile(new URL('../assets/filters/sapifortis-network.txt', import.meta.url), 'utf8');
  const engine = await addon.compileFilters(rules);
  const check = (url: string, source = 'https://news.example.test') =>
    engine.shouldBlock(url, source, 'script', 'GET');

  assert.deepEqual(await Promise.all([
    check('https://ad.doubleclick.net/tracker.js'),
    check('https://www.google-analytics.com/analytics.js'),
    check('https://cdn.example.test/site.js'),
    check('https://doubleclick.net.invalid/tracker.js'),
    check('https://ad.doubleclick.net/tracker.js', 'https://doubleclick.net/'),
  ]), [true, true, false, false, false]);
});

test('bounds native input and honors ABP exception rules', async () => {
  assert.throws(() => addon.compileFilters(''), /size/);
  assert.throws(() => addon.compileFilters('!'.repeat(1024 * 1024 + 1)), /size/);
  const engine = await addon.compileFilters(
    '||tracker.example.test^$third-party,script\n@@||tracker.example.test/required.js$script',
  );
  const check = (path: string, type: string) =>
    engine.shouldBlock(`https://tracker.example.test/${path}`, 'https://reader.example.org', type, 'GET');
  assert.equal(await check('ad.js', 'script'), true);
  assert.equal(await check('required.js', 'script'), false);
  assert.equal(await check('ad.js', 'image'), false);
  assert.throws(() => check('a'.repeat(32 * 1024), 'script'), /limits/);
});

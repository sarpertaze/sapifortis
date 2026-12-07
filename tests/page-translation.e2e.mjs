// Run under windows-offscreen.ps1 with the exact locally available Medium GGUF.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { modelRegistry } from '../src/main/ai/registry.ts';
import { active, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

assert.ok(process.argv[2], 'Pass the exact local Medium model GGUF path');
const model = path.resolve(process.argv[2]);
const output = path.resolve(process.argv[3] ?? 'test-results/page-translation');
const sha = createHash('sha256');
for await (const chunk of createReadStream(model)) sha.update(chunk);
assert.equal(sha.digest('hex'), modelRegistry.medium.sha256);
const profile = await disposableDirectory();
const requests = [];
const paragraph = 'The small yellow bird sings in the green garden. The child waters two flowers and puts a blue bowl on the table. Her brother sees a white cat near the garden gate. Together they fill a basket with red apples. After lunch, the yellow bird sings again. The children hear it from their kitchen.';
const fixture = createServer((req, res) => {
  requests.push(req.url);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html lang="en"><head><title>Garden translation fixture</title></head><body><article><h1>Garden translation fixture</h1><p>${paragraph}</p></article></body></html>`);
});
await new Promise((resolve, reject) => { fixture.once('error', reject); fixture.listen(0, '127.0.0.1', resolve); });
const address = `http://127.0.0.1:${fixture.address().port}/page`;
let browser;
try {
  const modelDirectory = path.join(profile, 'ai', 'models');
  await mkdir(modelDirectory, { recursive: true });
  await copyFile(model, path.join(modelDirectory, `medium-${modelRegistry.medium.sha256}.gguf`));
  await mkdir(output, { recursive: true });
  browser = await launchBrowser(profile);
  const { shell, app } = browser;
  const command = async (action) => {
    const result = await invoke(shell, action);
    assert.equal(result.ok, true, result.message);
    return result;
  };
  const chromiumTranslator = await shell.evaluate(() => typeof globalThis.Translator);
  await command({ type: 'ai:settings', patch: { enabled: true, onboarded: true, preferred: 'medium', responseLanguage: 'tr', maxTokens: 96 } });
  await command({ type: 'ai:component', task: 'translation', enabled: true });
  await command({ type: 'ai:researchSettings', patch: { mode: 'manual', provider: 'wikipedia' } });
  await command({ type: 'navigate', input: address });
  await until(async () => {
    const tab = active(await state(shell));
    return tab?.url === address && !tab.loading && !tab.error;
  }, 'local article rendered');
  await until(async () => (await state(shell)).ai.models.some(({ id, state: status }) => id === 'medium' && status === 'installed'), 'the exact Medium model', 35000);
  const denied = await invoke(shell, { type: 'ai:run', requestId: 'translate-without-consent', task: 'translation', prompt: '', pageTranslation: 'sv', context: false });
  assert.equal(denied.ok, false);
  await shell.getByRole('button', { name: 'Open AI sidebar', exact: true }).click();
  const sidebar = shell.getByRole('complementary', { name: 'Sapifortis AI' });
  await sidebar.getByRole('combobox', { name: 'AI task' }).selectOption('translation');
  await sidebar.getByRole('checkbox', { name: 'Translate a readable excerpt from this page', exact: true }).check();
  await sidebar.getByRole('combobox', { name: 'Translate into' }).selectOption('sv');
  const send = sidebar.getByRole('button', { name: 'Send to local AI', exact: true });
  assert.equal(await send.isDisabled(), true);
  await sidebar.getByRole('checkbox', { name: 'Allow this request to use the browser data described above' }).check();
  const seen = requests.length;
  const netlog = path.join(output, 'translation-net-log.json');
  await app.evaluate(async ({ netLog }, filename) => netLog.startLogging(filename), netlog);
  try {
    await send.click();
    await sidebar.getByText('Local translation into Svenska', { exact: false }).waitFor({ timeout: 190000 });
  } finally { await app.evaluate(async ({ netLog }) => netLog.stopLogging()); }
  const translated = await sidebar.locator('.ai-result-text').textContent();
  assert.ok(translated && /fågel|trädgård|äpplen/iu.test(translated), translated);
  assert.equal((await state(shell)).ai.responseLanguage, 'tr');
  assert.equal((await state(shell)).settings.displayLocale, 'en-US');
  assert.equal(active(await state(shell)).url, address);
  assert.equal(await sidebar.getByRole('region', { name: 'Sources' }).count(), 0);
  assert.equal(requests.length, seen, 'translation leaves the source page and network untouched');
  const log = JSON.parse(await (await import('node:fs/promises')).readFile(netlog, 'utf8'));
  const urls = [...new Set(log.events.flatMap(({ params }) => params && typeof params.url === 'string' && /^https?:/iu.test(params.url) ? [params.url] : []))];
  assert.deepEqual(urls.filter(url => new URL(url).hostname !== '127.0.0.1'), []);
  await sidebar.screenshot({ path: path.join(output, 'swedish-page-excerpt.png') });
  await writeFile(path.join(output, 'readback.json'), JSON.stringify({ modelSha256: modelRegistry.medium.sha256,
    sourceMainSha256: createHash('sha256').update(await (await import('node:fs/promises')).readFile('dist/main/index.cjs')).digest('hex'),
    chromiumTranslatorApi: chromiumTranslator, target: 'sv', globalAiLanguage: 'tr', displayLocale: 'en-US', translated, networkUrls: urls,
    missingConsentRejected: true, pageUnchanged: true }, null, 2));
  console.log('PASS permitted active-page excerpt translated locally to Swedish, independent target, no outgoing Chromium requests and unchanged source page.');
} finally {
  if (browser) await browser.app.close();
  fixture.closeAllConnections();
  await new Promise((resolve) => fixture.close(resolve));
  await removeDisposable(profile);
}

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { modelRegistry } from '../src/main/ai/registry.ts';
import { chromeUrl, until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';

const [executable, weights, output, mediumWeights] = process.argv.slice(2);
assert.ok(executable && weights && output, 'Pass the packaged executable, exact Pro weights and evidence folder.');
const evidence = resolve(output);
const hash = createHash('sha256');
for await (const chunk of createReadStream(weights)) hash.update(chunk);
const modelSha256 = hash.digest('hex');
assert.equal(modelSha256, modelRegistry.pro.sha256);

const browser = await launchPackagedFixture(executable);
let connection;
try {
  const models = join(browser.profile, 'ai', 'models');
  await mkdir(models, { recursive: true });
  await link(resolve(weights), join(models, `pro-${modelSha256}.gguf`));
  if (mediumWeights) await link(resolve(mediumWeights), join(models, `medium-${modelRegistry.medium.sha256}.gguf`));
  const dispatch = async action => {
    const result = await browser.evaluate(`window.sapifortis.invoke(${JSON.stringify(action)})`);
    assert.ok(result.ok, result.message);
  };
  await dispatch({ type: 'language:select', locale: 'tr' });
  await dispatch({ type: 'ai:settings', patch: { enabled: true, onboarded: true, preferred: 'pro', preferredBackend: 'vulkan',
    responseLanguage: 'tr', maxTokens: 128, threads: 4, context: 1024, followProfile: false } });
  await until(() => browser.evaluate(`window.sapifortis.getState().then(state => state.windowVisible &&
    state.ai.models.some(model => model.id === 'pro' && model.state === 'installed'))`), 'visible Pro fixture', 35_000);

  connection = await chromium.connectOverCDP(`http://127.0.0.1:${browser.port}`, { timeout: 5000 });
  const shell = connection.contexts().flatMap(context => context.pages()).find(page => page.url() === chromeUrl);
  assert.ok(shell);
  const home = shell.locator('main.home');
  await home.getByRole('button', { name: 'Sapifortis AI', exact: true }).click();
  const projector = home.getByRole('button', { name: 'Pro görsel projektörünü içe aktar', exact: true });
  await projector.waitFor();
  if (mediumWeights) {
    await until(() => browser.evaluate(`window.sapifortis.getState().then(state => state.ai.models.some(model =>
      model.id === 'medium' && model.state === 'installed'))`), 'visible Medium fixture', 35_000);
    await dispatch({ type: 'ai:settings', patch: { preferred: 'medium' } });
    await home.getByRole('button', { name: /Medium AI/u }).waitFor();
    await projector.waitFor({ state: 'hidden' });
  }
  await dispatch({ type: 'ai:settings', patch: { preferred: 'auto' } });
  await projector.waitFor({ state: 'hidden' });
  await dispatch({ type: 'ai:settings', patch: { preferred: 'pro' } });
  await projector.waitFor();
  const nativeInput = home.getByTestId('ai-vision-projector-input');
  assert.equal(await nativeInput.count(), 1);
  assert.equal(await nativeInput.isVisible(), false);
  const choosingFile = shell.waitForEvent('filechooser');
  await projector.click();
  await (await choosingFile).setFiles([]);
  const mode = home.getByRole('combobox', { name: 'Yanıt modu', exact: true });
  assert.equal(await mode.inputValue(), 'fast');
  await mode.selectOption('thinking');
  await projector.waitFor({ state: 'hidden' });
  const prompt = 'Mete kitap okudu. Elif resim çizdi. Kim resim çizdi? Sadece adı yaz.';
  const input = home.getByRole('textbox', { name: 'Sapifortis AI’a sorun', exact: true });
  const submit = home.getByRole('button', { name: 'Yerel yapay zekâya gönder', exact: true });
  const answer = home.locator('.ai-result-text');
  await input.fill(prompt);
  const started = performance.now();
  await submit.click();
  await home.getByText('Bu cihazda düşünülüyor…', { exact: true }).waitFor();
  assert.equal(await answer.count(), 0);
  const interrupted = home.getByText('Yanıt durduruldu', { exact: true }).or(home.getByRole('alert'));
  await answer.or(interrupted).first().waitFor({ timeout: 155_000 });
  assert.equal(await interrupted.count(), 0, JSON.stringify(await browser.evaluate(`window.sapifortis.getState().then(state => ({
    allowed: state.ai.allowed, pressure: state.memory?.pressure, windowVisible: state.windowVisible
  }))`)));
  const elapsedMs = Math.round(performance.now() - started);
  const text = await answer.textContent();
  assert.match(text.trim(), /^Elif[.!]?$/iu);
  const result = home.locator('div.ai-result[aria-busy="false"]');
  await result.getByText('Düşünme', { exact: true }).waitFor();
  const effectiveBackend = await result.getByText(/^Vulkan · /u).count() ? 'vulkan' : 'cpu';
  await mkdir(evidence, { recursive: true });
  await result.screenshot({ path: join(evidence, 'visible-thinking-tr.png'), animations: 'disabled' });
  await mode.selectOption('thinking');
  await input.fill('51 ile 97 arasındaki asal sayıları bul ve aralarındaki farkları hesapla.');
  await submit.click();
  await home.getByText('Bu cihazda düşünülüyor…', { exact: true }).waitFor();
  const stop = home.getByRole('button', { name: 'Yanıtı durdur', exact: true });
  await stop.click();
  try {
    await home.getByText('Yanıt durduruldu', { exact: true }).waitFor({ timeout: 5000 });
  } catch (error) {
    const messages = await home.locator('[role="status"], [role="alert"], .ai-result-text').allTextContents();
    throw new Error(`Visible Stop feedback: ${JSON.stringify(messages)}; Stop buttons still visible: ${await stop.count()}`, { cause: error });
  }
  await until(() => browser.evaluate(`window.sapifortis.getState().then(state =>
    state.ai.models.some(model => model.id === 'pro' && model.state === 'installed'))`), 'cancelled Pro request unload', 14_000);
  assert.equal(await answer.count(), 0);
  const digest = async file => {
    const sum = createHash('sha256');
    for await (const chunk of createReadStream(file)) sum.update(chunk);
    return sum.digest('hex');
  };
  const resources = join(dirname(browser.executable), 'resources');
  await writeFile(join(evidence, 'readback.json'), JSON.stringify({ executable: browser.executable,
    archiveSha256: await digest(join(resources, 'app.asar')), modelSha256, prompt, text, elapsedMs, effectiveBackend,
    progressVisible: true, initialMode: 'fast', cancelledWithoutOutput: true, visualControlsProFastOnly: true }, null, 2));
  console.log(`PASS visible Turkish Pro Thinking: ${text}, ${effectiveBackend}, ${elapsedMs} ms, Stop left no answer.`);
} finally {
  await connection?.close().catch(() => {});
  await browser.close();
}

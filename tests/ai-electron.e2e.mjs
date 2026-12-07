import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { modelRegistry } from '../src/main/ai/registry.ts';
import {
  active, disposableDirectory, fixtureServer, invoke, launchBrowser, removeDisposable, state, until,
} from './browser-fixture.mjs';

const fixtureModels = process.env.SAPIFORTIS_AI_TEST_MODELS;
assert.ok(fixtureModels, 'Set SAPIFORTIS_AI_TEST_MODELS to a fixture directory containing the four verified <tier>.gguf files.');
const evidence = process.env.SAPIFORTIS_AI_TEST_EVIDENCE ?? path.join('evidence', 'v1.0.0');
const profile = await disposableDirectory();
let fixture;
let app;

try {
  const modelDir = path.join(profile, 'ai', 'models');
  await mkdir(modelDir, { recursive: true });
  const stageModel = (id) => copyFile(path.join(fixtureModels, `${id}.gguf`), path.join(modelDir, `${id}-${modelRegistry[id].sha256}.gguf`));
  const fixtureTiers = ['nano', 'light', 'medium', 'pro'];
  for (const id of fixtureTiers) await stageModel(id);
  fixture = await fixtureServer();
  const launched = await launchBrowser(profile);
  app = launched.app;
  const { shell } = launched;
  const dispatch = async action => {
    const result = await invoke(shell, action);
    if (!result.ok) {
      const snapshot = await state(shell);
      assert.fail(JSON.stringify({ action: action.type, task: action.task, message: result.message,
        panel: snapshot.panel, visible: snapshot.windowVisible, memoryPressure: snapshot.memory?.pressure,
        tab: active(snapshot)?.url, allowed: snapshot.ai?.allowed, models: snapshot.ai?.models.map(({ id, state }) => ({ id, state })) }));
    }
    return result;
  };
  const waitForPanel = (panel) => until(async () => (await state(shell)).panel === panel, `panel ${panel}`);
  const run = (task, prompt, model, context) => dispatch({ type: 'ai:run', requestId: randomUUID(), task, prompt, model, context });
  const installStates = () => until(async () => {
    const snapshot = await state(shell);
    const models = snapshot.ai.models.filter(model => fixtureTiers.includes(model.id));
    return models.length === fixtureTiers.length && models.every(model => ['installed', 'active'].includes(model.state)) ? models : null;
  }, 'all four verified model registrations', 90_000);

  assert.equal(await app.evaluate(({ app: electron }) => electron.getPath('userData')), profile);
  await app.evaluate(({ session }, origin) => {
    globalThis.aiUnexpectedRequests = [];
    for (const browsing of [session.defaultSession, session.fromPartition('sapifortis-app-shell'), session.fromPartition('persist:sapifortis-shared')]) {
      browsing.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, ({ url }, done) => {
        if (url.startsWith(`${origin}/`)) return done({});
        globalThis.aiUnexpectedRequests.push(url);
        return done({ cancel: true });
      });
    }
  }, fixture.origin);

  await dispatch({ type: 'ai:settings', patch: { enabled: true, onboarded: true, threads: 4, maxTokens: 48 } });
  const models = await installStates();
  const home = shell.getByRole('main', { name: 'Sapifortis Home' });
  await home.getByRole('button', { name: 'Sapifortis AI', exact: true }).click();
  const input = home.getByRole('textbox', { name: 'Ask Sapifortis AI' });
  const complete = async (composer) => {
    await composer.getByText('Response complete', { exact: true }).or(composer.getByRole('alert')).first().waitFor({ timeout: 180_000 });
    assert.equal(await composer.getByRole('alert').count(), 0, await composer.getByRole('alert').allTextContents());
  };
  const askHome = async (prompt, model) => {
    await input.fill(prompt);
    await home.getByRole('button', { name: 'Send to local AI' }).click();
    await complete(home);
    assert.equal(await home.locator('.ai-result strong').innerText(), model);
    assert.ok((await home.locator('.ai-result-text').innerText()).trim());
  };
  const openChooser = async (composer) => {
    await composer.getByRole('button', { name: /^Choose AI model/ }).click();
    const chooser = composer.getByRole('region', { name: 'Choose AI model' });
    await chooser.waitFor();
    return chooser;
  };
  let chooser = await openChooser(home);
  await chooser.getByRole('article', { name: 'Nano AI' }).getByText('Unavailable for this task', { exact: true }).waitFor();
  for (const title of ['Light AI', 'Medium AI', 'Pro AI']) {
    await chooser.getByRole('article', { name: title }).getByRole('button', { name: `Use ${title}`, exact: true }).waitFor();
  }
  await chooser.getByRole('heading').press('Escape');
  assert.equal(await home.getByRole('button', { name: /^Choose AI model/ }).evaluate((element) => element === document.activeElement), true);
  chooser = await openChooser(home);
  await mkdir(evidence, { recursive: true });
  await chooser.screenshot({ path: path.join(evidence, 'ai-model-chooser.png'), animations: 'disabled' });
  await chooser.getByRole('button', { name: 'Use Medium AI', exact: true }).click();
  await askHome('What is two plus two? Answer briefly.', 'Medium AI');
  await home.getByRole('button', { name: 'Clear conversation' }).click();
  chooser = await openChooser(home);
  assert.equal(await chooser.getByRole('button', { name: 'Use Medium AI', exact: true }).getAttribute('aria-pressed'), 'true');
  await chooser.getByRole('button', { name: 'Use Medium AI', exact: true }).click();
  await input.fill('For this local fixture, finish the sentence: the capital of Sweden is');
  const started = performance.now();
  await home.getByRole('button', { name: 'Send to local AI' }).click();
  await complete(home);
  const assistantMs = Math.round(performance.now() - started);
  const homepageText = await home.locator('.ai-result-text').innerText();
  assert.match(homepageText, /Stockholm/i);
  assert.match(await home.locator('.ai-result strong').innerText(), /Medium AI/);
  await mkdir(evidence, { recursive: true });
  await shell.screenshot({ path: path.join(evidence, 'after-ai-installed-response.png'), animations: 'disabled' });

  await home.getByRole('button', { name: 'Continue in AI sidebar' }).click();
  const sidebar = shell.getByRole('complementary', { name: 'Sapifortis AI' });
  assert.equal(await sidebar.locator('.ai-result-text').innerText(), homepageText);
  chooser = await openChooser(sidebar);
  assert.equal(await chooser.getByRole('button', { name: 'Use Medium AI', exact: true }).getAttribute('aria-pressed'), 'true');
  await chooser.getByRole('button', { name: 'Back to AI', exact: true }).click();
  await shell.screenshot({ path: path.join(evidence, 'after-ai-installed-sidebar.png'), animations: 'disabled' });
  await sidebar.getByRole('textbox', { name: 'Ask Sapifortis AI' }).fill('What country did I ask about? Answer in one word.');
  await sidebar.getByRole('button', { name: 'Send to local AI' }).click();
  await sidebar.getByText('Response complete', { exact: true }).waitFor({ timeout: 180_000 });
  assert.match(await sidebar.locator('.ai-result-text').innerText(), /Sweden/i);
  console.log('PASS four exact model registrations, Medium chat, model chooser and contextual follow-up in the sidebar');

  await dispatch({ type: 'navigate', input: `${fixture.origin}/article` });
  await until(async () => {
    const tab = active(await state(shell));
    return tab?.url.endsWith('/article') && !tab.loading && !tab.error;
  }, 'readable article');
  for (const task of ['summary', 'control', 'tabs']) await dispatch({ type: 'ai:component', task, enabled: true });

  const noConsent = await invoke(shell, { type: 'ai:run', requestId: randomUUID(), task: 'summary', prompt: 'Summarize the page.' });
  assert.equal(noConsent.ok, false);
  const summary = (await run('summary', 'Summarize the article in one sentence.', 'medium', true)).ai;
  assert.equal(summary.model, 'medium');
  assert.ok(summary.text.trim().length > 0);
  assert.equal(summary.suggestion, undefined);

  const groupId = randomUUID();
  const group = await dispatch({
    type: 'ai:run', requestId: groupId, task: 'tabs', model: 'nano', context: true,
    prompt: 'Categorize this field notes tab as Research. Return group Research.',
  });
  assert.equal(group.ai.model, 'nano');
  assert.ok(group.ai.suggestion);
  assert.equal(active(await state(shell)).group, '');
  await dispatch({ type: 'ai:apply', requestId: groupId });
  assert.equal(active(await state(shell)).group, group.ai.suggestion);
  assert.equal((await invoke(shell, { type: 'ai:apply', requestId: groupId })).ok, false);

  const commandId = randomUUID();
  const command = await dispatch({
    type: 'ai:run', requestId: commandId, task: 'control', model: 'light', prompt: 'Open settings.',
  });
  assert.equal(command.ai.model, 'light');
  assert.equal(command.ai.suggestion, 'settings');
  await waitForPanel('browse');
  await dispatch({ type: 'ai:apply', requestId: commandId });
  await waitForPanel('settings');
  console.log('PASS integrated Nano grouping, Medium page extraction consent and Light typed command approval');

  await installStates();
  const attemptedExternal = await app.evaluate(() => globalThis.aiUnexpectedRequests.length);
  assert.equal(attemptedExternal, 0);
  const mainBundle = await readFile(path.join('dist', 'main', 'index.cjs'));
  await writeFile(path.join(evidence, 'browser-local-ai.json'), JSON.stringify({
    version: (await state(shell)).version,
    chromium: await app.evaluate(() => process.versions.chrome),
    mainBundleSha256: createHash('sha256').update(mainBundle).digest('hex'),
    modelSizes: Object.fromEntries(models.map(model => [model.id, model.sizeBytes])),
    assistantMs, homepageText, activeArticleSummary: summary.text,
    groupSuggestion: group.ai.suggestion, commandSuggestion: command.ai.suggestion, attemptedExternal,
  }, null, 2) + '\n');
  console.log('PASS no outbound HTTP(S) requests observed in the instrumented Electron sessions');
} finally {
  try { if (app) await app.close(); }
  finally {
    try { if (fixture) await fixture.close(); }
    finally { await removeDisposable(profile); }
  }
}

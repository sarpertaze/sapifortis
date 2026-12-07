// Run on a hidden Windows desktop with an exact locally available Medium or Light GGUF.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';
import { modelRegistry } from '../src/main/ai/registry.ts';
import { chromeUrl, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

assert.ok(process.argv[2], 'Pass the exact local model GGUF path');
const model = path.resolve(process.argv[2]);
const evidence = path.resolve(process.argv[3] ?? 'test-results/research-browser-ui');
const executable = process.argv[4] && path.resolve(process.argv[4]);
const tier = process.argv[5] ?? 'medium';
assert.ok(tier === 'medium' || tier === 'light', 'This live fixture supports the exact official Medium or Light model');
const selectedProvider = process.argv[6] ?? 'wikipedia';
const providerLabels = { wikipedia: 'Wikipedia', purili: 'Purili', freeserp: 'FreeSerp Global' };
assert.ok(selectedProvider === 'wikipedia' || (['purili', 'freeserp'].includes(selectedProvider) && tier === 'light'),
  'Choose Wikipedia or run Light with Purili or FreeSerp Global');
const providerName = providerLabels[selectedProvider];
const generalWeb = selectedProvider !== 'wikipedia';
const query = generalWeb ? 'Kepler Space Telescope NASA exoplanet' : 'Kepler space telescope';
const modelSha256 = modelRegistry[tier].sha256;
async function sha256(file) {
  const sha = createHash('sha256');
  for await (const chunk of createReadStream(file)) sha.update(chunk);
  return sha.digest('hex');
}
assert.equal(await sha256(model), modelSha256);
const profile = await disposableDirectory();
let browser;
let child;
let connection;

async function startPackaged() {
  const portReservation = createServer();
  await new Promise((resolve, reject) => { portReservation.once('error', reject); portReservation.listen(0, '127.0.0.1', resolve); });
  const port = portReservation.address().port;
  await new Promise((resolve) => portReservation.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, TEMP: profile, TMP: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.SAPIFORTIS_TEST_PROFILE;
  child = spawn(executable, ['--temporary-profile', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`],
    { cwd: path.dirname(executable), env, stdio: 'ignore' });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  await until(async () => {
    const response = await fetch(`${origin}/json/list`, { signal: AbortSignal.timeout(500) }).catch(() => null);
    return response?.ok && (await response.json()).some((page) => page.url === chromeUrl);
  }, 'packaged research shell', 20_000);
  connection = await chromium.connectOverCDP(origin, { timeout: 5000 });
  const shell = connection.contexts().flatMap((context) => context.pages()).find((page) => page.url() === chromeUrl);
  assert.ok(shell);
  const folders = (await readdir(profile, { withFileTypes: true })).filter((entry) => entry.isDirectory() && /^sapifortis-temporary-[a-z0-9-]+$/iu.test(entry.name));
  assert.equal(folders.length, 1, 'find only the exact disposable packaged profile');
  return { shell, profileDirectory: path.join(profile, folders[0].name) };
}

try {
  const packaged = executable ? await startPackaged() : undefined;
  const modelDirectory = path.join(packaged?.profileDirectory ?? profile, 'ai', 'models');
  await mkdir(modelDirectory, { recursive: true });
  await copyFile(model, path.join(modelDirectory, `${tier}-${modelSha256}.gguf`));
  await mkdir(evidence, { recursive: true });
  if (!packaged) browser = await launchBrowser(profile);
  const shell = packaged?.shell ?? browser.shell;
  const command = async (action) => {
    const result = await invoke(shell, action);
    assert.equal(result.ok, true, result.message);
    return result;
  };
  const original = await state(shell);
  assert.equal(original.research.mode, 'offline');
  assert.equal(original.research.provider, 'wikipedia');
  await command({ type: 'ai:settings', patch: { enabled: true, onboarded: true, preferred: tier, preferredBackend: 'cpu', maxTokens: 16 } });
  await command({ type: 'ai:component', task: 'research', enabled: true });
  const maxSources = tier === 'light' ? 20 : 1;
  const maxRequests = tier === 'light' ? 5 : 1;
  await command({ type: 'ai:researchSettings', patch: { provider: 'wikipedia', maxSources, maxRequests } });
  await until(async () => (await state(shell)).ai.models.some(({ id, state: status }) => id === tier && status === 'installed'), `the exact verified ${tier} model`, 35_000);
  let visibleModeSetting;
  let verifiedSearxngDraft;
  if (tier === 'light') {
    const sharedHome = shell.getByRole('main', { name: 'Sapifortis Home' });
    assert.equal(original.settings.animateBackground, true);
    await command({ type: 'settings', patch: { motion: 'full' } });
    const stream = sharedHome.locator('.matrix-stream').first();
    await stream.waitFor();
    const initialPosition = await stream.evaluate((lane) => getComputedStyle(lane, '::before').transform);
    assert.notEqual(initialPosition, 'none');
    await until(async () => await stream.evaluate((lane) => getComputedStyle(lane, '::before').transform) !== initialPosition,
      'packaged Default profile visibly animates the Matrix background');
    await sharedHome.screenshot({ path: path.join(evidence, 'midnight-web-controls.png') });
    await command({ type: 'settings', patch: { motion: original.settings.motion } });
    await sharedHome.getByRole('button', { name: 'Sapifortis AI', exact: true }).click();
    await sharedHome.getByRole('button', { name: 'Internet access', exact: true }).click();
    const permission = shell.getByRole('combobox', { name: 'AI web permission', exact: true });
    await permission.waitFor();
    assert.equal(await permission.inputValue(), 'offline');
    const internet = shell.getByRole('region', { name: 'Internet access', exact: true });
    const provider = internet.getByRole('combobox', { name: 'Research provider', exact: true });
    await internet.getByText('Current provider: Wikipedia', { exact: true }).waitFor();
    await provider.selectOption('searxng');
    await internet.getByText('Draft provider: SearXNG', { exact: true }).waitFor();
    await internet.getByText('To save SearXNG, enter the HTTPS /search address of an instance that lets you send automated JSON queries.', { exact: true }).waitFor();
    const endpoint = internet.getByRole('textbox', { name: 'Approved HTTPS endpoint' });
    assert.equal(await endpoint.inputValue(), '');
    assert.equal(await endpoint.getAttribute('placeholder'), 'https://search.example.org/search');
    assert.equal(await internet.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true);
    assert.equal((await state(shell)).research.provider, 'wikipedia');
    await internet.screenshot({ path: path.join(evidence, 'searxng-draft-endpoint.png') });
    verifiedSearxngDraft = true;
    await provider.selectOption(selectedProvider);
    assert.equal(await endpoint.count(), 0);
    assert.equal((await state(shell)).research.mode, 'offline');
    await until(async () => (await state(shell)).research.provider === selectedProvider, 'selected research source');
    await permission.selectOption({ label: 'Manual Web' });
    await until(async () => (await state(shell)).research.mode === 'manual', 'shared Manual Web permission');
    assert.equal(await permission.inputValue(), 'manual');
    visibleModeSetting = true;
    await command({ type: 'panel', panel: 'browse' });
  } else await command({ type: 'ai:researchSettings', patch: { mode: 'manual' } });
  await command({ type: 'workspace:create', name: 'Research isolation fixture', isolated: true });
  const isolated = await state(shell);
  assert.notEqual(isolated.workspaceId, original.workspaceId);
  assert.equal(isolated.research.mode, 'offline');
  assert.equal(isolated.research.provider, 'wikipedia');
  const lookup = { type: 'ai:run', task: 'research', prompt: query, model: tier, generationMode: 'fast' };
  const denied = await command({ ...lookup, requestId: '3a98bccd-6a10-47f3-a521-87f87940fcd3', web: { explicit: true, depth: 'quick' } });
  assert.equal(denied.ai.research.requestCount, 0);
  assert.deepEqual(denied.ai.research.sources, []);
  console.log('PASS isolated workspace, default Offline, zero research request dispatch.');
  let offlineSettingsButton;
  if (tier === 'light') {
    const isolatedHome = shell.getByRole('main', { name: 'Sapifortis Home' });
    await isolatedHome.getByRole('button', { name: 'Sapifortis AI', exact: true }).click();
    await isolatedHome.getByRole('button', { name: 'Internet access', exact: true }).click();
    const permission = shell.getByRole('combobox', { name: 'AI web permission', exact: true });
    await permission.waitFor();
    assert.equal(await permission.inputValue(), 'offline');
    assert.equal((await state(shell)).research.mode, 'offline');
    offlineSettingsButton = true;
    await command({ type: 'panel', panel: 'browse' });
  }
  await command({ type: 'workspace:select', id: original.workspaceId });
  assert.equal((await state(shell)).research.mode, 'manual');
  assert.equal((await state(shell)).research.provider, selectedProvider);
  let rejectedDepths;
  let unselectedManualRequestCount;
  if (tier === 'light') {
    rejectedDepths = [];
    for (const depth of ['standard', 'extended', 'deep']) {
      const rejected = await invoke(shell, { ...lookup, requestId: `blocked-light-${depth}`, web: { explicit: true, depth } });
      assert.equal(rejected.ok, false);
      assert.match(rejected.message, /Light supports Quick Search/u);
      assert.equal(rejected.ai, undefined);
      rejectedDepths.push(depth);
    }
    const unselected = await command({ ...lookup, requestId: 'unselected-manual', web: { explicit: false, depth: 'quick' } });
    unselectedManualRequestCount = unselected.ai.research.requestCount;
    assert.equal(unselectedManualRequestCount, 0);
    assert.deepEqual(unselected.ai.research.sources, []);
  }
  await command({ type: 'ai:settings', patch: { maxTokens: tier === 'light' ? 72 : 40 } });
  const home = shell.getByRole('main', { name: 'Sapifortis Home' });
  await home.getByRole('button', { name: 'Sapifortis AI', exact: true }).click();
  await home.getByRole('combobox', { name: 'AI task' }).selectOption('research');
  if (tier === 'light') {
    const checkbox = home.getByRole('checkbox', { name: 'Web Search', exact: true });
    for (const theme of ['midnight', 'nordic']) {
      await command({ type: 'settings', patch: { theme } });
      await shell.waitForFunction((id) => document.querySelector('.app')?.dataset.theme === id, theme);
      const prompt = home.getByRole('textbox', { name: 'Ask Sapifortis AI', exact: true });
      const surface = await prompt.evaluate((field) => getComputedStyle(field).backgroundColor);
      for (const name of ['AI task', 'Research depth']) {
        assert.equal(await home.getByRole('combobox', { name }).evaluate((select) => getComputedStyle(select).backgroundColor), surface);
      }
      assert.equal(await checkbox.evaluate((input) => getComputedStyle(input).backgroundColor), surface);
      await checkbox.check();
      assert.notEqual(await checkbox.evaluate((input) => getComputedStyle(input).backgroundColor), surface);
      await checkbox.uncheck();
      await home.locator('.hero').screenshot({ path: path.join(evidence, `${theme}-ai-controls.png`), animations: 'disabled' });
    }
    await command({ type: 'settings', patch: { theme: original.settings.theme } });
  }
  await home.getByRole('checkbox', { name: 'Web Search', exact: true }).check();
  if (tier === 'light') {
    assert.equal(await home.getByRole('combobox', { name: 'Research depth' }).locator('option[value="deep"]').isDisabled(), true);
    await home.getByText('Quick Search can show one source and use up to two web requests.', { exact: true }).waitFor();
  }
  await home.getByRole('textbox', { name: 'Ask Sapifortis AI', exact: true }).fill(query);
  await home.getByRole('button', { name: 'Send to local AI', exact: true }).click();
  const sources = home.getByRole('region', { name: 'Sources', exact: true });
  const sourceTitle = sources.getByRole('button', { name: generalWeb ? /^S1 · /u : /S1.*Kepler space telescope/ });
  await sourceTitle.waitFor({ timeout: 190_000 });
  const source = await sources.locator('.ai-source-address').first().textContent();
  let sourceDates;
  if (generalWeb) {
    assert.match(source, /^https:\/\//u);
    await sources.getByText(`${providerName} · Metadata or abstract`, { exact: false }).waitFor();
    if (selectedProvider === 'freeserp') {
      const crawled = sources.locator('time[data-research-date="crawled"]');
      const published = sources.locator('time[data-research-date="published"]');
      await crawled.waitFor();
      const crawledAt = await crawled.getAttribute('datetime');
      const publishedAt = await published.count() ? await published.getAttribute('datetime') : undefined;
      assert.match(crawledAt, /^\d{4}-\d{2}-\d{2}$/u);
      assert.match(await crawled.textContent(), /^Crawled /u);
      if (publishedAt) {
        assert.match(publishedAt, /^\d{4}-\d{2}-\d{2}$/u);
        assert.match(await published.textContent(), /^Published /u);
      }
      sourceDates = { crawledAt, publishedAt };
    }
  } else assert.equal(source, 'https://en.wikipedia.org/?curid=849815');
  assert.equal(await sources.locator('li').count(), 1);
  if (tier === 'light') assert.match(await home.locator('.ai-result').first().locator('strong').first().textContent(), /Light/u);
  const answer = await home.locator('.ai-result-text').first().textContent();
  assert.ok(answer?.trim(), 'The lookup should display usable text alongside the retrieved sources');
  const notice = await sources.locator('p').allTextContents();
  assert.ok(/\[S1\]/u.test(answer) || notice.some((text) => text.includes('did not cite verified records')));
  const usedRetrievedExcerpt = notice.includes('Showing the retrieved source excerpt.');
  let lightNeverLoaded;
  if (tier === 'light') {
    assert.match(answer, /\[S1\]/u, 'Light lookup should present a canonical citation');
    assert.match(answer, generalWeb ? /Kepler|exoplanet|NASA/iu : /Kepler.*(?:space telescope|NASA|exoplanet)/isu,
      'Light should present relevant verifiable source text');
    assert.equal(usedRetrievedExcerpt, true, 'Light Quick Search must disclose the directly retrieved excerpt');
    assert.match(answer, /^\[S1\] “/u);
    lightNeverLoaded = (await state(shell)).ai.models.find(({ id }) => id === 'light')?.state === 'installed';
    assert.equal(lightNeverLoaded, true, 'Light Quick Search does not require the worker or a resident model');
  }
  await sources.scrollIntoViewIfNeeded();
  await shell.screenshot({ path: path.join(evidence, 'research-and-attributed-source.png'), animations: 'disabled' });
  const identity = executable ? { executable, exeSha256: await sha256(executable), asarSha256: await sha256(path.join(path.dirname(executable), 'resources', 'app.asar')) }
    : { sourceMainSha256: await sha256('dist/main/index.cjs') };
  await writeFile(path.join(evidence, 'readback.json'), JSON.stringify({ ...identity, tier, modelSha256, maxSources, maxRequests,
    version: original.version, chromium: original.chromiumVersion, sharedMode: 'manual', isolatedMode: 'offline', isolatedRequestCount: 0,
    provider: providerName, source, sourceTitle: await sourceTitle.textContent(), sourceDates,
    answer, cited: /\[S1\]/u.test(answer), notice, defaultProvider: original.research.provider,
    rejectedDepths, unselectedManualRequestCount, offlineSettingsButton, visibleModeSetting, lightNeverLoaded, verifiedSearxngDraft,
    answerSource: usedRetrievedExcerpt ? 'retrieved-excerpt' : 'local-model' }, null, 2));
  console.log(`PASS shared Manual Web via Home AI, real ${providerName} source and ${usedRetrievedExcerpt ? 'disclosed retrieved excerpt' : 'local generation'}, isolated default Offline with zero research requests.`);
} finally {
  if (browser) await browser.app.close();
  if (connection) await connection.close().catch(() => {});
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill();
    await until(() => child.exitCode !== null || child.signalCode !== null, 'disposable package exited', 10_000);
  }
  await removeDisposable(profile);
}

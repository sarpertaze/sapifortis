import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { freemem, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { modelRegistry } from '../src/main/ai/registry.ts';
import { aiVision } from '../src/shared/ai.ts';
import { until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';
import { colorPng } from './vision-fixture.mjs';

const [executable, pro, projector, output, backend = 'cpu'] = process.argv.slice(2);
assert.ok(executable && pro && projector && output && ['cpu', 'vulkan'].includes(backend),
  'Pass the unpacked browser, Pro file, F16 projector, evidence file, and optional backend.');
const directory = await mkdtemp(join(tmpdir(), 'sapifortis-vision-fixture-'));
let browser;
const evidence = { backend, projectorSha256: aiVision.projector.sha256, proSha256: modelRegistry.pro.sha256 };

async function digest(path) {
  const result = createHash('sha256');
  for await (const chunk of createReadStream(path)) result.update(chunk);
  return result.digest('hex');
}

async function inputFile(selector, file) {
  await until(() => browser.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), `picker ${selector}`);
  const { root } = await browser.shell.send('DOM.getDocument', { depth: 1 });
  const { nodeId } = await browser.shell.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  assert.ok(nodeId, `Picker not found: ${selector}`);
  await browser.shell.send('DOM.setFileInputFiles', { nodeId, files: [resolve(file)] });
}

async function waitForMemory() {
  await until(() => freemem() >= 4200 * 1024 ** 2, '4,200 MiB of host RAM free for the two artifacts', 45_000);
  return Math.round(freemem() / 1024 ** 2);
}

try {
  assert.equal(await digest(pro), modelRegistry.pro.sha256);
  assert.equal(await digest(projector), aiVision.projector.sha256);
  browser = await launchPackagedFixture(executable);
  const snapshot = () => browser.evaluate('window.sapifortis.getState().then(({ai, windowVisible}) => ({ ai, windowVisible }))');
  const dispatch = (action, timeout) => browser.evaluate(`window.sapifortis.invoke(${JSON.stringify(action)})`, timeout);
  await until(async () => (await snapshot()).windowVisible, 'trusted shell on its dedicated Windows desktop');
  const resourceDir = join(dirname(browser.executable), 'resources');
  evidence.exe = await digest(browser.executable);
  evidence.asar = await digest(join(resourceDir, 'app.asar'));
  evidence.worker = await digest(backend === 'vulkan' ? join(resourceDir, 'ai', 'vulkan', 'sapifortis-ai-vulkan.exe') : join(resourceDir, 'ai', 'sapifortis-ai.exe'));
  assert.equal((await snapshot()).ai.enabled, false);
  const modelRoot = join(browser.profile, 'ai', 'models');
  await mkdir(modelRoot, { recursive: true });
  await link(resolve(pro), join(modelRoot, `pro-${modelRegistry.pro.sha256}.gguf`));
  assert.ok((await dispatch({ type: 'ai:settings', patch: { enabled: true, onboarded: true, threads: 4, maxTokens: 32,
    preferred: 'pro', preferredBackend: backend, followProfile: false, context: 1024 } })).ok);
  await until(async () => (await snapshot()).ai.models.some(model => model.id === 'pro' && model.state === 'installed'), 'exact Pro installed', 90_000);
  assert.equal((await snapshot()).ai.vision.projectorReady, false);

  assert.equal(await browser.evaluate(`(() => {
    const button = document.querySelector('[aria-label="Open AI sidebar"]');
    if (!button) return false;
    button.click();
    return true;
  })()`), true);
  const projectorInput = '.ai-sidebar [data-testid="ai-vision-projector-input"]';
  await inputFile(projectorInput, projector);
  await until(async () => (await snapshot()).ai.vision.projectorReady, 'publisher digest verified through actual projector picker', 90_000);
  const forged = await browser.evaluate(`window.sapifortis.attachAiVision(new File(['PNG'], 'chosen.png'), 'image')`);
  assert.equal(forged.ok, false);

  const image = join(directory, 'selected.png');
  await writeFile(image, colorPng([0, 0, 255]));
  await inputFile('.ai-sidebar [data-testid="ai-vision-image-input"]', image);
  await until(() => browser.evaluate(`document.querySelector('.ai-sidebar')?.innerText.includes('selected.png')`), 'selected image attachment');

  const prompt = 'What is the sole color of this image? Answer red or blue, one word.';
  await browser.evaluate(`document.querySelector('.ai-sidebar textarea.ai-prompt').focus()`);
  await browser.shell.send('Input.insertText', { text: prompt });
  await until(() => browser.evaluate(`document.querySelector('.ai-sidebar button[type=submit]:not([disabled])') !== null`), 'enabled image submit');
  evidence.freeMiBBeforeUi = await waitForMemory();
  await browser.evaluate(`document.querySelector('.ai-sidebar button[type=submit]').click()`);
  const shown = await until(async () => {
    const result = await browser.evaluate(`({
      text:document.querySelector('.ai-sidebar .ai-result[aria-busy="false"] .ai-result-text')?.textContent,
      alert:document.querySelector('.ai-sidebar .warning-text[role="alert"]')?.textContent,
    })`);
    if (result.alert) throw new Error(result.alert);
    return result.text;
  }, 'rendered image answer from the sidebar', 180_000);
  assert.match(shown.trim(), /^blue[.!]?$/i);
  const shownPanel = await browser.evaluate(`document.querySelector('.ai-sidebar .ai-result')?.innerText`);
  assert.equal(/Vulkan · [1-9]\d* GPU layers/.test(shownPanel), backend === 'vulkan');
  evidence.ui = { text: shown, panel: shownPanel };

  if (backend === 'cpu') {
    await until(async () => (await snapshot()).ai.models.find(model => model.id === 'pro').state === 'installed', 'CPU vision worker unloaded');
    Object.assign(evidence, { projectorPicker: true, imagePicker: true, forgedFileRejected: true, unloaded: true });
  } else {
    // A second real File control gives the fixture the opaque grant for direct ownership assertions.
    await browser.evaluate(`(() => { const picker = document.createElement('input'); picker.type = 'file'; picker.id = 'vision-fixture-input'; document.body.append(picker); })()`);
    await inputFile('#vision-fixture-input', image);
    const grant = await browser.evaluate(`window.sapifortis.attachAiVision(document.querySelector('#vision-fixture-input').files[0], 'image')`);
    assert.ok(grant.ok && grant.visionAttachment?.token, JSON.stringify(grant));
    const request = { type: 'ai:run', requestId: randomUUID(), task: 'assistant', model: 'pro', generationMode: 'fast',
      vision: grant.visionAttachment.token, prompt };
    const mixed = await dispatch({ ...request, web: { explicit: true, depth: 'quick' } });
    assert.equal(mixed.ok, false);
    evidence.freeMiBBeforeReplayProbe = await waitForMemory();
    const response = await browser.evaluate(`(async () => {
      const action = ${JSON.stringify(request)};
      const chunks = [];
      const unsubscribe = window.sapifortis.onAiToken(event => { if (event.requestId === action.requestId) chunks.push(event.text); });
      try { return { response: await window.sapifortis.invoke(action), chunks }; } finally { unsubscribe(); }
    })()`, 180_000);
    evidence.response = response;
    assert.ok(response.response.ok, JSON.stringify(response.response));
    assert.match(response.response.ai.text.trim(), /^blue[.!]?$/i);
    assert.equal(response.chunks.join(''), response.response.ai.text);
    assert.equal(response.response.ai.inferenceBackend.effective, backend);
    assert.equal(response.response.ai.inferenceBackend.offloadedLayers > 0, backend === 'vulkan');
    const replay = await dispatch({ ...request, requestId: randomUUID() });
    assert.equal(replay.ok, false);
    await until(async () => (await snapshot()).ai.models.find(model => model.id === 'pro').state === 'installed', 'vision worker unloaded');
    const cancelGrant = await browser.evaluate(`window.sapifortis.attachAiVision(document.querySelector('#vision-fixture-input').files[0], 'image')`);
    assert.ok(cancelGrant.ok && cancelGrant.visionAttachment?.token, JSON.stringify(cancelGrant));
    const cancelId = randomUUID();
    await waitForMemory();
    const inFlight = dispatch({ ...request, requestId: cancelId, vision: cancelGrant.visionAttachment.token,
      prompt: 'Describe this image in three short lines.' }, 60_000);
    await until(async () => (await snapshot()).ai.models.find(model => model.id === 'pro').state === 'running', 'image run before Stop', 30_000);
    assert.ok((await dispatch({ type: 'ai:cancel', requestId: cancelId })).ok);
    assert.equal((await inFlight).ok, false);
    await until(async () => (await snapshot()).ai.models.find(model => model.id === 'pro').state === 'installed', 'vision Stop reclaimed worker');
    Object.assign(evidence, { projectorPicker: true, imagePicker: true, forgedFileRejected: true, webMixRejected: true,
      replayRejected: true, stopUnloaded: true, unloaded: true });
  }
} catch (error) {
  Object.assign(evidence, { error: error.message, stack: error.stack });
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } finally {
    if (dirname(directory) === tmpdir()) await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
  await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence));
}
